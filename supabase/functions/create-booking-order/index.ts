import {issueBookingReferralToken,verifyBookingReferralToken,findBookingReferrer} from "../_shared/bookingReferral.ts";
import {checkRateLimit} from "../_shared/rateLimit.ts";
import { isPerDayBookingPackage } from "../_shared/bookingPriceRules.ts";
import {
  corsHeaders,
  errorMessage,
  json,
  hmacHex,
  serviceClient,
  razorpayAuthorization,
  resolveCallerUser,
} from "../_shared/subscriptions.ts";

function calculateEventDays(startDateStr: string, endDateStr: string): number {
  const cleanStart = startDateStr.slice(0, 10);
  const cleanEnd = (endDateStr || startDateStr).slice(0, 10);
  if (cleanStart === cleanEnd) return 1;

  const [startY, startM, startD] = cleanStart.split("-").map(Number);
  const [endY, endM, endD] = cleanEnd.split("-").map(Number);
  if (!startY || !startM || !startD || !endY || !endM || !endD) return 1;

  const startUtc = Date.UTC(startY, startM - 1, startD);
  const endUtc = Date.UTC(endY, endM - 1, endD);
  const diffMs = endUtc - startUtc;
  if (diffMs < 0) return 1;

  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  return Math.max(1, diffDays + 1);
}

function calculateCommissionSlab(totalAmount: number) {
  const rounded = Math.round(Number(totalAmount || 0));
  if (rounded < 2999) return { refReward: 0, rlComm: 0, fee: 0, slab: "0 – 2,998" };
  if (rounded < 10000) return { refReward: 250, rlComm: 250, fee: 500, slab: "2,999 – 9,999" };
  if (rounded < 30000) return { refReward: 500, rlComm: 500, fee: 1000, slab: "10,000 – 29,999" };
  if (rounded < 50000) return { refReward: 1000, rlComm: 1000, fee: 2000, slab: "30,000 – 49,999" };
  if (rounded < 70000) return { refReward: 2000, rlComm: 2000, fee: 4000, slab: "50,000 – 69,999" };
  if (rounded < 100000) return { refReward: 3000, rlComm: 3000, fee: 6000, slab: "70,000 – 99,999" };
  if (rounded < 130000) return { refReward: 4000, rlComm: 4000, fee: 8000, slab: "1,00,000 – 1,29,999" };
  if (rounded < 150000) return { refReward: 5000, rlComm: 5000, fee: 10000, slab: "1,30,000 – 1,49,999" };
  return { refReward: 6000, rlComm: 6000, fee: 12000, slab: "1,50,000 and above" };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const admin = serviceClient();
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "JSON object required" }, 400);

    const vendorId = String(body.vendorId ?? "").trim();
    const startDate = String(body.startDate ?? "").slice(0, 10);
    const endDate = String(body.endDate ?? startDate).slice(0, 10);
    const customerName = String(body.customerName ?? "").trim();
    const customerPhone = String(body.customerPhone ?? "").replace(/\D/g, "");
    const customerEmail = body.customerEmail ? String(body.customerEmail).trim() : null;
    // Authenticate caller: require a valid authenticated customer session
    let authenticatedUser: any = null;
    let isServiceRole = false;
    try {
      const caller = await resolveCallerUser(request);
      authenticatedUser = caller.user;
      isServiceRole = caller.isServiceRole;
    } catch (authErr) {
      return json({ error: errorMessage(authErr, "Invalid authentication session token") }, 401);
    }

    if (!isServiceRole && !authenticatedUser) {
      return json({ error: "Authentication required: Please sign in to book a service." }, 401);
    }

    let customerId: string | null = null;
    if (authenticatedUser) {
      customerId = authenticatedUser.id;
      // If client provided a customerId, it MUST match authenticated user session
      if (body.customerId && String(body.customerId).trim() !== authenticatedUser.id) {
        return json({ error: "Security violation: customerId does not match authenticated user session." }, 403);
      }
    } else if (isServiceRole) {
      customerId = body.customerId ? String(body.customerId).trim() : null;
    }

    if (body.action === "prepare-referral") {
      if (!authenticatedUser || !customerId || !vendorId) return json({error:"Sign in and select a vendor before preparing a referral."},401);
      if (!await checkRateLimit(admin, `booking-referral:${customerId}`, 30, 600)) return json({error:"Too many referral checks. Try again shortly."},429);
      const code=String(body.referralCode||"").trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,64}$/.test(code)) return json({error:"Invalid referral link code"},400);
      try { await findBookingReferrer(admin,code,customerId); return json(await issueBookingReferralToken(code,customerId,vendorId)); }
      catch(cause) { return json({error:errorMessage(cause,"Unable to validate referral link")},400); }
    }
    let referralCode: string | null = null;
    if (body.referralToken) {
      try { referralCode=await verifyBookingReferralToken(String(body.referralToken),String(customerId),vendorId); await findBookingReferrer(admin,referralCode,String(customerId)); }
      catch(cause) { return json({error:errorMessage(cause,"Referral verification failed")},400); }
      if (body.referralCode && String(body.referralCode).trim().toUpperCase() !== referralCode) return json({error:"Referral code cannot be changed for this booking."},400);
    } else if (body.referralCode) return json({error:"Referral code must come from a verified referral link."},400);

    const eventType = String(body.eventType ?? "Wedding").trim();
    const specialNotes = body.specialNotes ? String(body.specialNotes).trim() : null;
    const selectedPackageIds = Array.isArray(body.selectedPackageIds) ? body.selectedPackageIds : [];
    let addOns = Array.isArray(body.addOns) ? body.addOns : [];

    // 5-Day Cancellation Lock & Contact Details
    const rawStartAt = body.eventStartAt ? String(body.eventStartAt).trim() : `${startDate}T10:00:00+05:30`;
    const eventStartAt = rawStartAt.includes("T") ? rawStartAt : `${rawStartAt}T10:00:00+05:30`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)
      || !Number.isFinite(Date.parse(eventStartAt)) || !Number.isFinite(Date.parse(`${startDate}T00:00:00Z`))
      || !Number.isFinite(Date.parse(`${endDate}T00:00:00Z`)) || new Date(`${startDate}T00:00:00Z`).toISOString().slice(0,10) !== startDate
      || new Date(`${endDate}T00:00:00Z`).toISOString().slice(0,10) !== endDate
      || eventStartAt.slice(0,10) !== startDate || calculateEventDays(startDate,endDate)>730) {
      return json({ error: "Invalid event dates or start time" },400);
    }
    const cancellationCutoffAt = new Date(new Date(eventStartAt).getTime() - 120 * 60 * 60 * 1000).toISOString();
    const customerContactNumber = body.customerContactNumber ? String(body.customerContactNumber).trim() : customerPhone;
    const customerWhatsappNumber = body.customerWhatsappNumber ? String(body.customerWhatsappNumber).trim() : customerContactNumber;
    const serviceMapUrl = body.serviceMapUrl ? String(body.serviceMapUrl).trim() : null;
    const bookingDescription = body.bookingDescription ? String(body.bookingDescription).trim() : specialNotes;

    // 1. Validation
    if (!vendorId) {
      return json({ error: "Vendor ID is required" }, 400);
    }
    if (!customerName || customerPhone.length < 10) {
      return json({ error: "Valid customer name and 10-digit phone number are required" }, 400);
    }
    if (!startDate || startDate < new Date().toISOString().slice(0, 10)) {
      return json({ error: "Event start date must be in the future" }, 400);
    }
    if (endDate < startDate) {
      return json({ error: "Event end date cannot be earlier than start date" }, 400);
    }

    // 2. Validate Vendor exists and is active
    const { data: vendor, error: vendorErr } = await admin
      .from("vendors")
      .select("id, business_name, contact_phone, is_verified, management_status")
      .eq("id", vendorId)
      .maybeSingle();

    if (vendorErr || !vendor) {
      return json({ error: "Vendor not found" }, 404);
    }
    if (!vendor.is_verified || (vendor.management_status && vendor.management_status !== "active")) {
      return json({ error: "Vendor is not active" }, 400);
    }

    // 4. Fetch authoritative packages from database
    let packagesData: any[] = [];
    if (selectedPackageIds.length > 0) {
      const { data: pkgs, error: pkgsErr } = await admin
        .from("vendor_services")
        .select("id, title, price, discounted_price, price_type, duration_label, service_category, is_active, status")
        .eq("vendor_id", vendorId)
        .in("id", selectedPackageIds);

      if (pkgsErr) throw pkgsErr;
      packagesData = pkgs ?? [];
    }

    if (selectedPackageIds.length && (new Set(selectedPackageIds).size !== selectedPackageIds.length
      || packagesData.length !== selectedPackageIds.length || packagesData.some(p => !p.is_active || p.status !== "active"))) {
      return json({ error: "Selected packages are unavailable" },400);
    }
    // Fallback: if no package selected, fetch first active package for vendor or base rate
    if (packagesData.length === 0) {
      const { data: defaultPkgs } = await admin
        .from("vendor_services")
        .select("id, title, price, discounted_price, price_type, duration_label, service_category")
        .eq("vendor_id", vendorId)
        .eq("status", "active")
        .eq("is_active", true)
        .limit(1);

      if (defaultPkgs && defaultPkgs.length > 0) {
        packagesData = defaultPkgs;
      }
    }

    if (!packagesData.length) return json({ error: "Select an active package before booking" },400);
    if (packagesData.some(p => !Number.isFinite(Number(p.discounted_price ?? p.price)) || Number(p.discounted_price ?? p.price)<=0)) {
      return json({ error: "Package price is invalid" },400);
    }
    if (addOns.length) {
      const ids = addOns.map((a: any) => a.id);
      const { data: items, error: itemsError } = await admin.from("vendor_service_items")
        .select("id,service_id,title,price,item_type").in("id",ids).in("service_id",packagesData.map(p=>p.id));
      if (itemsError) throw itemsError;
      if (new Set(ids).size !== ids.length || items?.length !== ids.length || items.some(i=>i.item_type!=="add_on" || !Number.isFinite(Number(i.price)) || Number(i.price)<0)) {
        return json({ error: "Selected add-ons are unavailable" },400);
      }
      addOns = items.map(i=>({id:i.id,title:i.title,price:Number(i.price)}));
    }
    // 5. Server-side price calculation
    const totalDays = calculateEventDays(startDate, endDate);

    const snapshotItems = packagesData.map((pkg) => {
      const unitPrice = Number(pkg.discounted_price ?? pkg.price ?? 0);
      const isPerDay = isPerDayBookingPackage(pkg);
      const daysApplied = isPerDay ? totalDays : 1;
      const subtotal = Math.round(unitPrice * daysApplied);

      return {
        id: pkg.id,
        title: pkg.title,
        unit_price: unitPrice,
        is_per_day: isPerDay,
        days_applied: daysApplied,
        subtotal,
        duration_label: pkg.duration_label || null,
        service_category: pkg.service_category || null,
      };
    });

    const packagesTotal = snapshotItems.reduce((sum, item) => sum + item.subtotal, 0);
    const addOnsTotal = addOns.reduce((sum: number, item: any) => sum + (Number(item.price) || 0), 0);
    const grandTotal = Math.max(0, Math.round(packagesTotal + addOnsTotal));

    // 5b. Authoritative Commission Slab Calculation
    const slab = calculateCommissionSlab(grandTotal);

    // Verify referral attribution if code provided
    let referralAllocation = 0;
    let royallagnAllocation = slab.fee;
    let hasValidReferral = false;

    hasValidReferral = Boolean(referralCode);

    if (hasValidReferral) {
      referralAllocation = slab.refReward;
      royallagnAllocation = slab.rlComm;
    }

    const bookingFee = slab.fee;
    const vendorDue = Math.max(0, grandTotal - bookingFee);
    const bookingFeePaise = bookingFee * 100;
    // Configuration errors must fail before reserving dates.
    const razorpay = bookingFee > 0 ? razorpayAuthorization() : null;
    const primaryTitle = snapshotItems.map((p) => p.title).join(" + ") || "Wedding Service";

    // The key binds retries to the authenticated owner and the exact checkout.
    const requestKey = await hmacHex("royallagn-checkout-v1", JSON.stringify({
      customerId,vendorId,startDate,endDate,customerName,customerPhone,customerEmail,eventType,
      snapshotItems,addOns,specialNotes,referralCode,eventStartAt,customerContactNumber,customerWhatsappNumber,serviceMapUrl,bookingDescription,
    }));
    const bookingId = `bkg_${crypto.randomUUID()}`;
    const ticketId = `RL-${crypto.randomUUID()}`;
    const softLockExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    // Insert pending_payment booking with 15-minute soft lock
    const { data: newBooking, error: insertErr } = await admin.rpc("reserve_booking_checkout", {
      p_request_key: requestKey,
      p_payload: {
        booking_id: bookingId,
        ticket_id: ticketId,
        vendor_id: vendorId,
        customer_id: customerId || null,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        event_date: startDate,
        start_date: startDate,
        end_date: endDate,
        total_days: totalDays,
        event_type: eventType,
        package_id: snapshotItems[0]?.id || null,
        package_title: primaryTitle,
        package_price: packagesTotal,
        selected_packages: snapshotItems,
        add_ons: addOns,
        special_notes: specialNotes,
        total_amount: grandTotal,
        booking_fee_amount: bookingFee,
        referral_commission_amount: referralAllocation,
        royallagn_commission_amount: royallagnAllocation,
        advance_amount: bookingFee,
        due_amount: vendorDue,
        booking_status: "pending_payment",
        payment_status: "pending",
        soft_lock_expires_at: softLockExpiresAt,
        referral_code: referralCode,
        referral_link_verified: Boolean(referralCode),
        booking_referral_policy: 2,
        source: "online",
        event_start_at: eventStartAt,
        cancellation_cutoff_at: cancellationCutoffAt,
        customer_contact_number: customerContactNumber,
        customer_whatsapp_number: customerWhatsappNumber,
        service_map_url: serviceMapUrl,
        booking_description: bookingDescription,
      },
    });

    if (insertErr) return json({ error: insertErr.message }, insertErr.code === "23P01" ? 409 : 400);
    if (!newBooking?.id) throw new Error("Reservation was not persisted");
    const responsePayload = {
      success:true,bookingRecordId:newBooking.id,bookingId:newBooking.booking_id,ticketId:newBooking.ticket_id,
      bookingStatus:newBooking.booking_status,bookingFeeAmount:bookingFee,advanceAmount:bookingFee,dueAmount:vendorDue,grandTotal,totalDays,
    };
    if (bookingFee===0) return json({...responsePayload,isZeroFee:true});
    if (["paid_advance","paid_booking_fee","paid","refunded"].includes(newBooking.payment_status)) return json({...responsePayload,alreadyProcessed:true});
    if (/cancel|reject/i.test(newBooking.booking_status)) return json({error:"This booking is cancelled. Contact support before attempting another payment."},409);
    if (!razorpay) throw new Error("Gateway configuration unavailable");
    if (newBooking.razorpay_order_id) return json({...responsePayload,orderId:newBooking.razorpay_order_id,keyId:razorpay.keyId,currency:"INR",amountMinor:bookingFeePaise,softLockExpiresAt:newBooking.soft_lock_expires_at});
    const {data:claim,error:claimError}=await admin.from("vendor_bookings").update({checkout_order_claimed_at:new Date().toISOString()})
      .eq("id",newBooking.id).is("checkout_order_claimed_at",null).select("id").maybeSingle();
    if (claimError) throw claimError;
    if (!claim) {
      // A previous request may have created an order but lost the database response.
      const recovered=await fetch(`https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(newBooking.id)}`,{headers:{Authorization:razorpay.header}});
      if (!recovered.ok) throw new Error("Unable to reconcile the previous order. Retry shortly; do not pay again.");
      const orders=await recovered.json();
      const order=orders.items?.find((o:any)=>o.receipt===newBooking.id && o.amount===bookingFeePaise && o.currency==="INR");
      if (!order) return json({error:"Order creation is still being reconciled. Retry shortly; no new payment has been requested."},409);
      const {error:saveError}=await admin.from("vendor_bookings").update({razorpay_order_id:order.id}).eq("id",newBooking.id);
      if(saveError) throw saveError;
      return json({...responsePayload,orderId:order.id,keyId:razorpay.keyId,currency:"INR",amountMinor:bookingFeePaise});
    }

    // 8. Create Razorpay Order for Booking Fee
    let razorpayOrderId = "";
    try {
      const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          "Authorization": razorpay.header,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: bookingFeePaise,
          currency: "INR",
          receipt: newBooking.id,
          payment_capture: 1,
          notes: {
            booking_record_id: newBooking.id,
            booking_id: newBooking.booking_id,
            ticket_id: newBooking.ticket_id,
            vendor_id: vendorId,
            customer_name: customerName,
            customer_phone: customerPhone,
            event_date: startDate,
            booking_fee: bookingFee,
            grand_total: grandTotal,
          },
        }),
      });

      if (!rzpRes.ok) {
        const errBody = await rzpRes.text();
        console.error("Razorpay order creation failed:", errBody);
        const {error:resetError}=await admin.from("vendor_bookings").update({checkout_order_claimed_at:null}).eq("id",newBooking.id);
        if(resetError) throw resetError;
        return json({ error: `Razorpay order creation failed (${rzpRes.status}): ${errBody}` }, 400);
      }

      const orderData = await rzpRes.json();
      if (!orderData?.id) {

        return json({ error: "Razorpay order creation returned an invalid order ID" }, 400);
      }
      razorpayOrderId = orderData.id;
    } catch (rzpErr) {
      // Preserve ambiguous gateway orders for receipt-based recovery, never delete the reservation.
      throw rzpErr;
    }

    // Update razorpay_order_id on booking
    const {error:orderSaveError} = await admin.from("vendor_bookings")
      .update({ razorpay_order_id: razorpayOrderId }).eq("id", newBooking.id);
    if (orderSaveError) throw new Error("Order created; database confirmation delayed. Retry the same booking to recover safely.");

    // Return safe checkout payload to client
    return json({
      success: true,
      bookingRecordId: newBooking.id,
      bookingId:newBooking.booking_id,
      ticketId:newBooking.ticket_id,
      orderId: razorpayOrderId,
      keyId: razorpay.keyId,
      currency: "INR",
      amountMinor: bookingFeePaise,
      bookingFeeAmount: bookingFee,
      advanceAmount: bookingFee,
      dueAmount: vendorDue,
      grandTotal,
      totalDays,
      softLockExpiresAt,
    });
  } catch (err) {
    console.error("Error creating booking order:", err);
    return json({ error: errorMessage(err, "Failed to create booking order") }, 500);
  }
});
