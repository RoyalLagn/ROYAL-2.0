import {
  corsHeaders,
  errorMessage,
  json,
  serviceClient,
  razorpayAuthorization,
  hmacHex,
  constantTimeEqual,
  resolveCallerUser,
} from "../_shared/subscriptions.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json({ error: "A JSON object is required." }, 400);
      }
      body = parsed;
    } catch {
      return json({ error: "Invalid JSON request body." }, 400);
    }
    const bookingRecordId = String(body.bookingRecordId ?? "").trim();
    const bookingId = String(body.bookingId ?? "").trim();
    let razorpayOrderId = String(body.razorpayOrderId ?? body.razorpay_order_id ?? "").trim();
    let razorpayPaymentId = String(body.razorpayPaymentId ?? body.razorpay_payment_id ?? "").trim();
    const razorpaySignature = String(body.razorpaySignature ?? body.razorpay_signature ?? "").trim();

    if ((!bookingRecordId && !bookingId) || (body.recover !== true && (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature))) {
      return json({ error: "Booking reference, Order ID, Payment ID, and Cryptographic Signature are required." }, 400);
    }

    if (!/^[A-Za-z0-9_-]+$/.test(bookingRecordId || bookingId)) return json({error:"Invalid booking reference"},400);
    // 2. Caller Authorization & Ownership Verification:
    // If booking is associated with a registered customer account, enforce caller ownership
    let callerUser: any = null;
    let isServiceRole = false;
    try {
      const caller = await resolveCallerUser(request);
      callerUser = caller.user;
      isServiceRole = caller.isServiceRole;
    } catch (authErr) {
      return json({ error: errorMessage(authErr, "Invalid authentication session token") }, 401);
    }

    if (!isServiceRole && !callerUser) return json({error:"Authentication required"},401);

    // 1. Fetch booking record safely (preventing Postgres UUID syntax errors)
    const admin = serviceClient();
    let query = admin.from("vendor_bookings").select("*");
    const isRecordUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingRecordId);
    const isBookingIdUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId);

    if (isRecordUuid) {
      query = query.eq("id", bookingRecordId);
    } else if (bookingId && !isBookingIdUuid) {
      query = query.eq("booking_id", bookingId);
    } else if (isBookingIdUuid) {
      query = query.or(`id.eq.${bookingId},booking_id.eq.${bookingId}`);
    } else if (bookingRecordId) {
      query = query.or(`booking_id.eq.${bookingRecordId},ticket_id.eq.${bookingRecordId}`);
    }

    const { data: booking, error: fetchErr } = await query.maybeSingle();

    if (fetchErr) {
      console.error("Booking lookup failed:", fetchErr);
      return json({error:"Booking lookup temporarily unavailable. Retry verification; do not pay again."},503);
    }
    if (!booking) return json({error:"Booking record no longer exists",code:"BOOKING_NOT_FOUND"},404);

    if (!isServiceRole) {
      if (!callerUser) {
        return json({ error: "Authentication required: Please sign in to verify booking payment." }, 401);
      }
      if (!booking.customer_id || callerUser.id !== booking.customer_id) {
        return json({ error: "Security violation: You do not own this booking reservation." }, 403);
      }
    }

    if (booking.source !== "online" || !booking.razorpay_order_id) return json({error:"No gateway order is linked to this booking"},400);
    const razorpay = razorpayAuthorization();
    if (body.recover === true) {
      razorpayOrderId = booking.razorpay_order_id;
      const recovered = await fetch(`https://api.razorpay.com/v1/orders/${razorpayOrderId}/payments`, {headers:{Authorization:razorpay.header}});
      if (!recovered.ok) return json({error:"Gateway reconciliation unavailable. Retry verification; do not pay again."},503);
      const payments = await recovered.json();
      const captured = payments.items?.find((p:any)=>p.status === "captured" || p.status === "authorized");
      if (!captured) return json({error:"Payment is not yet captured. Retry verification if your account was debited.",gatewayStatus:"pending"},409);
      razorpayPaymentId = captured.id;
    } else {
      if (booking.razorpay_order_id !== razorpayOrderId) return json({error:"Order ID does not match this booking"},400);
      const expectedSignature = await hmacHex(razorpay.keySecret, `${booking.razorpay_order_id}|${razorpayPaymentId}`);
      if (!constantTimeEqual(expectedSignature, razorpaySignature)) return json({error:"Cryptographic signature mismatch"},400);
    }
    if (!/^pay_[A-Za-z0-9]+$/.test(razorpayPaymentId)) return json({error:"Invalid payment ID"},400);

    // 4. Server-Side Gateway API Verification:
    // Fetch payment entity directly from Razorpay to guarantee payment exists, is captured, and matches server amount
    const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${razorpayPaymentId}`, {
      method: "GET",
      headers: {
        "Authorization": razorpay.header,
      },
    });

    if (!rzpRes.ok) {
      const errText = await rzpRes.text();
      console.error("Razorpay payment lookup failed:", errText);
      return json({ error: "Payment verification failed: Transaction not found on Razorpay gateway." }, 400);
    }

    const paymentEntity = await rzpRes.json();

    // Verify Payment Entity belongs to the expected order
    if (paymentEntity.order_id !== razorpayOrderId) {
      return json({ error: "Security violation: Payment order does not match booking order." }, 400);
    }

    if (booking.razorpay_order_id && booking.razorpay_order_id !== razorpayOrderId) {
      return json({ error: "Security violation: Order ID mismatch with booked reservation." }, 400);
    }

    // Verify Currency
    if (String(paymentEntity.currency).toUpperCase() !== "INR") {
      return json({ error: `Unsupported payment currency: ${paymentEntity.currency}` }, 400);
    }

    // Verify Payment Amount matches server-calculated booking fee in paise
    const expectedFee = Number(booking.booking_fee_amount || booking.advance_amount || 0);
    const expectedPaise = Math.round(expectedFee * 100);
    if (expectedPaise <= 0) {
      return json({ error: "Invalid booking fee amount in database record." }, 400);
    }

    if (Number(paymentEntity.amount) !== expectedPaise) {
      return json({
        error: `Security violation: Gateway payment amount (${paymentEntity.amount} paise) does not match expected booking fee (${expectedPaise} paise).`,
      }, 400);
    }

    // 5. Verify Payment Status & Reconcile Capture:
    // Only 'captured' payments can be treated as successfully paid fees.
    // If the payment is only 'authorized', attempt to reconcile capture with Razorpay.
    if (paymentEntity.status === "authorized") {
      try {
        const captureRes = await fetch(`https://api.razorpay.com/v1/payments/${razorpayPaymentId}/capture`, {
          method: "POST",
          headers: {
            "Authorization": razorpay.header,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            amount: expectedPaise,
            currency: "INR",
          }),
        });

        if (captureRes.ok) {
          const captureData = await captureRes.json();
          if (captureData?.status) {
            Object.assign(paymentEntity, captureData);
          }
        } else {
          const captureErr = await captureRes.text();
          console.warn("Razorpay server-side capture response:", captureErr);
        }
      } catch (capErr) {
        console.warn("Error reconciling payment capture with Razorpay:", capErr);
      }
    }

    if (paymentEntity.status !== "captured") {
      return json({
        error: `Payment cannot be finalized. Gateway payment status is '${paymentEntity.status}'. Payment must be captured by Razorpay before fee is confirmed.`,
        gatewayStatus: paymentEntity.status,
      }, 400);
    }

    // 5. Authoritative Atomic Database Payment Finalization
    // finalize_connection_booking_fee is the authoritative database path.
    // It enforces row-locking, ownership, status transition to ADMIN_PENDING, notifications, and referral commission.
    const { data: finalizeData, error: finalizeError } = await admin.rpc("finalize_verified_booking_payment", {
      p_booking_id: booking.id,
      p_payment_id: razorpayPaymentId,
      p_order_id: razorpayOrderId,
      p_method: paymentEntity.method ?? null,
    });

    if (finalizeError) {
      console.error("Payment finalization RPC error:", finalizeError);
      return json({ error: `Payment finalization failed: ${finalizeError.message}` }, 500);
    }

    if (!finalizeData || !finalizeData.success) {
      return json({ error: "Payment finalization failed: unexpected database result" }, 500);
    }

    let reportingPending = false;
    const costs = {
      ...(Number.isSafeInteger(paymentEntity.fee) && paymentEntity.fee >= 0 ? { gateway_fee_minor: paymentEntity.fee } : {}),
      ...(Number.isSafeInteger(paymentEntity.tax) && paymentEntity.tax >= 0 ? { gateway_tax_minor: paymentEntity.tax } : {}),
    };
    if (Object.keys(costs).length) {
      const { error: costError } = await admin.from("vendor_bookings").update(costs).eq("id", booking.id).eq("razorpay_payment_id", razorpayPaymentId);
      if (costError) {
        console.warn("Booking gateway costs pending reconciliation:", costError);
        reportingPending = true;
      }
    }

    return json({
      success: true,
      bookingId: finalizeData.booking_id || booking.booking_id,
      ticketId: finalizeData.ticket_id || booking.ticket_id,
      bookingStatus: finalizeData.booking_status || "ADMIN_PENDING",
      bookingFeeAmount: finalizeData.booking_fee_amount || expectedFee,
      advanceAmount: finalizeData.booking_fee_amount || expectedFee,
      dueAmount: booking.due_amount,
      refundPending: finalizeData.refund_pending === true,
      reportingPending,
    });
  } catch (err) {
    console.error("Error verifying payment:", err);
    return json({ error: errorMessage(err, "Failed to verify booking payment") }, 500);
  }
});
