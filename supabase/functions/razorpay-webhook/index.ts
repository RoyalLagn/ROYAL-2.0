import {
  constantTimeEqual,
  corsHeaders,
  hmacHex,
  json,
  requireEnv,
  safeProviderPayload,
  serviceClient,
} from "../_shared/subscriptions.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const rawBody = await request.text();
  let eventRowId: string | null = null;
  let eventType = "unknown";
  let providerEventId = "unknown";
  try {
    const receivedSignature = (request.headers.get("x-razorpay-signature") ?? "").toLowerCase();
    const expectedSignature = await hmacHex(requireEnv("RAZORPAY_WEBHOOK_SECRET"), rawBody);
    if (!receivedSignature || !constantTimeEqual(receivedSignature, expectedSignature)) {
      return json({ error: "Invalid webhook signature" }, 401);
    }
    const payload = JSON.parse(rawBody);
    eventType = String(payload.event ?? "unknown");
    const paymentEntity = payload?.payload?.payment?.entity;
    const refundEntity = payload?.payload?.refund?.entity;
    const orderEntity = payload?.payload?.order?.entity;
    const orderId = paymentEntity?.order_id ?? orderEntity?.id;
    providerEventId = request.headers.get("x-razorpay-event-id")
      ?? `${eventType}:${refundEntity?.id ?? paymentEntity?.id ?? orderId ?? await hmacHex("royallagn-event", rawBody)}`;
    const admin = serviceClient();
    const { data: eventRow, error: eventError } = await admin.from("subscription_webhook_events").insert({
      provider: "razorpay",
      provider_event_id: providerEventId,
      event_type: eventType,
      safe_payload: safeProviderPayload(payload),
    }).select("id").single();
    if (eventError?.code === "23505") {
      const { data: existingEvent, error: existingEventError } = await admin
        .from("subscription_webhook_events")
        .select("id,processing_status,received_at")
        .eq("provider", "razorpay")
        .eq("provider_event_id", providerEventId)
        .single();
      if (existingEventError) throw existingEventError;
      if (["processed", "ignored"].includes(existingEvent.processing_status)) {
        return json({ received: true, idempotent: true });
      }
      const receivedRecently = existingEvent.processing_status === "received"
        && Date.now() - new Date(existingEvent.received_at).getTime() < 5 * 60 * 1000;
      if (receivedRecently) {
        return json({ error: "Webhook event is already being processed" }, 409);
      }
      const { data: retryEvent, error: retryError } = await admin
        .from("subscription_webhook_events")
        .update({ processing_status: "received", error_message: null, processed_at: null })
        .eq("id", existingEvent.id)
        .in("processing_status", ["failed", "received"])
        .select("id")
        .maybeSingle();
      if (retryError) throw retryError;
      if (!retryEvent) return json({ error: "Webhook event retry could not be claimed" }, 409);
      eventRowId = retryEvent.id;
    } else if (eventError) {
      throw eventError;
    } else {
      eventRowId = eventRow.id;
    }

    const paymentLookup = admin.from("subscription_payments").select("id,vendor_id,amount,amount_minor,currency,payment_status,razorpay_order_id,razorpay_payment_id,metadata");
    const { data: payment, error: paymentLookupError } = orderId
      ? await paymentLookup.eq("razorpay_order_id", orderId).maybeSingle()
      : refundEntity?.payment_id
        ? await paymentLookup.eq("razorpay_payment_id", refundEntity.payment_id).maybeSingle()
        : { data: null, error: null };
    if (paymentLookupError) throw paymentLookupError;
    if (!payment) {
      const featuredLookup = admin.from("featured_vendor_payments").select("id,placement_id,vendor_id,amount_minor,currency,payment_status,razorpay_order_id,razorpay_payment_id,metadata");
      const { data: featured, error: featuredLookupError } = orderId
        ? await featuredLookup.eq("razorpay_order_id", orderId).maybeSingle()
        : refundEntity?.payment_id
          ? await featuredLookup.eq("razorpay_payment_id", refundEntity.payment_id).maybeSingle()
          : { data: null, error: null };
      if (featuredLookupError) throw featuredLookupError;
      if (!featured) {
        // Check if event belongs to a direct booking
        const bookingLookup = admin.from("vendor_bookings").select("id, booking_id, ticket_id, booking_status, payment_status, vendor_id, customer_id, customer_name, event_type, event_date, advance_amount, booking_fee_amount, total_amount, razorpay_order_id, razorpay_payment_id");
        let { data: booking, error: bookingLookupError } = orderId
          ? await bookingLookup.eq("razorpay_order_id", orderId).maybeSingle()
          : (refundEntity?.payment_id || paymentEntity?.id)
            ? await bookingLookup.eq("razorpay_payment_id", refundEntity?.payment_id || paymentEntity.id).maybeSingle()
            : { data: null, error: null };
        if (bookingLookupError) throw bookingLookupError;
        const reservationId = paymentEntity?.notes?.booking_record_id || orderEntity?.notes?.booking_record_id;
        if (!booking && orderId && /^[0-9a-f-]{36}$/i.test(reservationId || "")) {
          const {data:orphan,error:orphanError}=await admin.from("vendor_bookings").select("*").eq("id",reservationId).maybeSingle();
          if(orphanError) throw orphanError;
          if(orphan && !orphan.razorpay_order_id && Number(paymentEntity?.amount)===Math.round(Number(orphan.booking_fee_amount)*100) && paymentEntity?.currency==="INR") {
            const {data:linked,error:linkError}=await admin.from("vendor_bookings").update({razorpay_order_id:orderId})
              .eq("id",orphan.id).is("razorpay_order_id",null).select("*").maybeSingle();
            if(linkError) throw linkError;
            if(!linked) throw new Error("Booking order reconciliation was not confirmed; retry webhook");
            booking=linked;
          }
        }
        if (!booking && reservationId) throw new Error("Booking payment reservation could not be reconciled; retry webhook");

        if (booking) {
          if (["payment.captured", "order.paid"].includes(eventType) && paymentEntity?.id) {
            const expectedPaise=Math.round(Number(booking.booking_fee_amount || booking.advance_amount)*100);
            if (paymentEntity.order_id!==booking.razorpay_order_id || Number(paymentEntity.amount)!==expectedPaise
              || paymentEntity.currency!=="INR" || paymentEntity.status!=="captured" || expectedPaise<=0) {
              throw new Error("Booking webhook payment does not match the stored gateway order");
            }
            const {data:finalized,error:finalizeError}=await admin.rpc("finalize_verified_booking_payment",{
              p_booking_id:booking.id,p_payment_id:paymentEntity.id,p_order_id:paymentEntity.order_id,p_method:paymentEntity.method ?? null,
            });
            if(finalizeError) throw finalizeError;
            if(!finalized?.success) throw new Error("Booking payment finalization was not confirmed");
            const costs = {
              ...(Number.isSafeInteger(paymentEntity.fee) && paymentEntity.fee >= 0 ? { gateway_fee_minor: paymentEntity.fee } : {}),
              ...(Number.isSafeInteger(paymentEntity.tax) && paymentEntity.tax >= 0 ? { gateway_tax_minor: paymentEntity.tax } : {}),
            };
            if(Object.keys(costs).length) {
              const {error:costError}=await admin.from("vendor_bookings").update(costs).eq("id",booking.id).eq("razorpay_payment_id",paymentEntity.id);
              if(costError) throw costError;
            }
          } else if (eventType === "payment.failed") {
            const {error:failedError}=await admin.from("vendor_bookings").update({payment_status:"failed"})
              .eq("id",booking.id).eq("booking_status","pending_payment").in("payment_status",["pending","failed"]);
            if(failedError) throw failedError;
          } else if (["refund.processed","refund.failed"].includes(eventType)) {
            if (!refundEntity?.id || refundEntity.payment_id!==booking.razorpay_payment_id || refundEntity.currency!=="INR") throw new Error("Refund payment mismatch");
            const {error:refundError}=await admin.rpc("reconcile_booking_gateway_refund",{
              p_booking_id:booking.id,p_payment_id:refundEntity.payment_id,p_refund_id:refundEntity.id,
              p_amount_minor:refundEntity.amount,p_status:eventType==="refund.processed"?"refunded":"failed",
            });
            if(refundError) throw refundError;
          }
          const {error:eventSaveError}=await admin.from("subscription_webhook_events").update({ processing_status: "processed", processed_at: new Date().toISOString() }).eq("id", eventRowId);
          if(eventSaveError) throw eventSaveError;
          return json({ received: true, reconciled_booking: booking.booking_id });
        }

        await admin.from("subscription_webhook_events").update({ processing_status: "ignored", processed_at: new Date().toISOString() }).eq("id", eventRowId);
        return json({ received: true, ignored: true });
      }
      if (["payment.captured", "order.paid"].includes(eventType) && paymentEntity?.id) {
        if (paymentEntity.order_id !== featured.razorpay_order_id || Number(paymentEntity.amount) !== Number(featured.amount_minor)
          || String(paymentEntity.currency) !== String(featured.currency) || paymentEntity.status !== "captured") {
          throw new Error("Featured webhook payment details do not match the server order");
        }
        await admin.from("featured_vendor_payments").update({ payment_status: "captured", razorpay_payment_id: paymentEntity.id,
          payment_method: paymentEntity.method ?? null, paid_at: paymentEntity.created_at ? new Date(Number(paymentEntity.created_at) * 1000).toISOString() : new Date().toISOString() })
          .eq("id", featured.id).in("payment_status", ["created", "pending", "authorized", "captured", "failed"]);
        const featuredCosts = {
          ...(Number.isSafeInteger(paymentEntity.fee) && paymentEntity.fee >= 0 ? { gateway_fee_minor: paymentEntity.fee } : {}),
          ...(Number.isSafeInteger(paymentEntity.tax) && paymentEntity.tax >= 0 ? { gateway_tax_minor: paymentEntity.tax } : {}),
        };
        if(Object.keys(featuredCosts).length) {
          const {error:costError}=await admin.from("featured_vendor_payments").update(featuredCosts).eq("id",featured.id).eq("razorpay_payment_id",paymentEntity.id);
          if(costError) throw costError;
        }
        const { error: activationError } = await admin.rpc("activate_verified_featured_payment", {
          target_payment_id: featured.id, verified_payment_id: paymentEntity.id, verified_method: paymentEntity.method ?? null,
        });
        if (activationError) throw activationError;
      } else if (eventType === "payment.authorized" && paymentEntity?.id) {
        if (paymentEntity.order_id !== featured.razorpay_order_id || Number(paymentEntity.amount) !== Number(featured.amount_minor) || String(paymentEntity.currency) !== String(featured.currency)) {
          throw new Error("Featured authorized payment does not match the server order");
        }
        await admin.from("featured_vendor_payments").update({ payment_status: "authorized", razorpay_payment_id: paymentEntity.id,
          payment_method: paymentEntity.method ?? null }).eq("id", featured.id).in("payment_status", ["created", "pending", "failed"]);
      } else if (eventType === "payment.failed") {
        await admin.from("featured_vendor_payments").update({ payment_status: "failed", razorpay_payment_id: paymentEntity?.id ?? null,
          failure_code: paymentEntity?.error_code ?? "payment_failed", failure_reason: paymentEntity?.error_description ?? "Payment failed" })
          .eq("id", featured.id).in("payment_status", ["created", "pending", "authorized"]);
        await admin.from("featured_vendor_placements").update({ status: "cancelled", updated_at: new Date().toISOString() })
          .eq("id", featured.placement_id).eq("status", "reserved");
      } else if (eventType === "refund.processed") {
        if (!refundEntity?.id || refundEntity.payment_id !== featured.razorpay_payment_id) throw new Error("Featured refund does not match the verified payment");
        const refundMinor = Number(refundEntity.amount);
        if (!Number.isSafeInteger(refundMinor) || refundMinor <= 0 || refundMinor > Number(featured.amount_minor)) throw new Error("Invalid featured refund amount");
        const metadata = featured.metadata ?? {};
        const base = Number(metadata.refund_base_minor ?? (metadata.refund_amounts_minor ? 0 : metadata.refunded_amount_minor ?? 0));
        const amounts = { ...(metadata.refund_amounts_minor ?? {}), [refundEntity.id]: refundMinor };
        const total = Math.min(Number(featured.amount_minor), base + Object.values(amounts).reduce<number>((sum, amount) => sum + Number(amount), 0));
        const full = total >= Number(featured.amount_minor);
        const {error:refundSaveError}=await admin.from("featured_vendor_payments").update({
          payment_status: full ? "refunded" : featured.payment_status,
          metadata: {...metadata,refund_base_minor:base,refund_amounts_minor:amounts,refunded_amount_minor:total,latest_refund_id:refundEntity.id},
        }).eq("id",featured.id);
        if(refundSaveError) throw refundSaveError;
        if(full) {
          const {error:placementError}=await admin.from("featured_vendor_placements").update({status:"cancelled",ends_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",featured.placement_id);
          if(placementError) throw placementError;
        }
      }
      await admin.from("subscription_webhook_events").update({ processing_status: "processed", processed_at: new Date().toISOString() }).eq("id", eventRowId);
      return json({ received: true, product: "featured_placement" });
    }

    if (["payment.captured", "order.paid"].includes(eventType) && paymentEntity?.id) {
      if (paymentEntity.order_id !== payment.razorpay_order_id
        || Number(paymentEntity.amount) !== Number(payment.amount_minor)
        || String(paymentEntity.currency) !== String(payment.currency)
        || paymentEntity.status !== "captured") {
        throw new Error("Webhook payment details do not match the server order");
      }
      if (payment.payment_status === "verified" && payment.razorpay_payment_id !== paymentEntity.id) {
        throw new Error("Payment was already verified with a different Razorpay payment ID");
      }
      // Razorpay's payment entity carries its own actual gateway fee/tax
      // (in paise) once captured. Only store what Razorpay actually reports —
      // never default a missing value to 0, so the finance dashboard can
      // show "Unavailable" instead of a fabricated figure.
      const gatewayFeeMinor = typeof paymentEntity.fee === "number" ? paymentEntity.fee : null;
      const gatewayTaxMinor = typeof paymentEntity.tax === "number" ? paymentEntity.tax : null;
      if (payment.payment_status === "verified" && (gatewayFeeMinor !== null || gatewayTaxMinor !== null)) {
        const {error:costError}=await admin.from("subscription_payments").update({
          ...(gatewayFeeMinor !== null ? {gateway_fee_minor:gatewayFeeMinor} : {}),
          ...(gatewayTaxMinor !== null ? {gateway_tax_minor:gatewayTaxMinor} : {}),
        }).eq("id",payment.id).eq("razorpay_payment_id",paymentEntity.id);
        if(costError) throw costError;
      }
      if (payment.payment_status !== "verified") {
        const paidAt = paymentEntity.created_at
          ? new Date(Number(paymentEntity.created_at) * 1000).toISOString()
          : new Date().toISOString();
        await admin.from("subscription_payments").update({
          payment_status: "captured",
          razorpay_payment_id: paymentEntity.id,
          payment_method: paymentEntity.method ?? null,
          paid_at: paidAt,
          failure_code: null,
          failure_reason: null,
          ...(gatewayFeeMinor !== null ? { gateway_fee_minor: gatewayFeeMinor } : {}),
          ...(gatewayTaxMinor !== null ? { gateway_tax_minor: gatewayTaxMinor } : {}),
        }).eq("id", payment.id).in("payment_status", ["created", "pending", "authorized", "captured", "failed"]);
      }
      const { error: activationError } = await admin.rpc("activate_verified_subscription_payment", {
        target_payment_id: payment.id,
        verified_payment_id: paymentEntity.id,
        verified_payment_method: paymentEntity.method ?? null,
        verification_metadata: { verified_via: "razorpay_webhook", provider_event_id: providerEventId },
      });
      if (activationError) throw activationError;
    } else if (eventType === "payment.authorized" && paymentEntity?.id) {
      if (paymentEntity.order_id !== payment.razorpay_order_id
        || Number(paymentEntity.amount) !== Number(payment.amount_minor)
        || String(paymentEntity.currency) !== String(payment.currency)) {
        throw new Error("Authorized payment details do not match the server order");
      }
      await admin.from("subscription_payments").update({
        payment_status: "authorized",
        razorpay_payment_id: paymentEntity.id,
        payment_method: paymentEntity.method ?? null,
        failure_code: null,
        failure_reason: null,
      }).eq("id", payment.id).in("payment_status", ["created", "pending", "failed"]);
    } else if (eventType === "payment.failed") {
      await admin.from("subscription_payments").update({
        payment_status: "failed",
        razorpay_payment_id: paymentEntity?.id ?? null,
        failure_code: paymentEntity?.error_code ?? "payment_failed",
        failure_reason: paymentEntity?.error_description ?? "Payment failed",
      }).eq("id", payment.id).in("payment_status", ["created", "pending", "authorized"]);
    } else if (eventType === "refund.processed") {
      if (!refundEntity?.id || refundEntity.payment_id !== payment.razorpay_payment_id) {
        throw new Error("Refund does not match the verified Razorpay payment");
      }
      const previousRefundMinor = Number(payment.metadata?.refunded_amount_minor ?? 0);
      const eventRefundMinor = Number(refundEntity.amount);
      if (!Number.isSafeInteger(eventRefundMinor) || eventRefundMinor <= 0) throw new Error("Invalid refund amount");
      const refundedAmountMinor = Math.min(payment.amount_minor, previousRefundMinor + eventRefundMinor);
      const fullyRefunded = refundedAmountMinor >= payment.amount_minor;
      await admin.from("subscription_payments").update({
        payment_status: fullyRefunded ? "refunded" : "partially_refunded",
        refunded_at: refundEntity?.created_at ? new Date(Number(refundEntity.created_at) * 1000).toISOString() : new Date().toISOString(),
        metadata: {
          ...(payment.metadata ?? {}),
          refunded_amount_minor: refundedAmountMinor,
          refunded_amount: refundedAmountMinor / 100,
          latest_refund_id: refundEntity?.id ?? null,
        },
      }).eq("id", payment.id);
    }
    await admin.from("subscription_webhook_events").update({
      payment_id: payment.id,
      processing_status: "processed",
      processed_at: new Date().toISOString(),
    }).eq("id", eventRowId);
    return json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed";
    if (eventRowId) {
      try {
        await serviceClient().from("subscription_webhook_events").update({
          processing_status: "failed",
          error_message: message.slice(0, 500),
          processed_at: new Date().toISOString(),
        }).eq("id", eventRowId);
      } catch {
        // The safe structured log below remains available if persistence fails.
      }
    }
    console.error("[razorpay-webhook]", { eventType, providerEventId, message });
    return json({ error: "Webhook processing failed" }, 500);
  }
});
