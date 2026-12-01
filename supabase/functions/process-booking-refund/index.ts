import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

function requireEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object" && "message" in error) return String(error.message || fallback);
  return fallback;
}

function serviceClient() {
  return createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function userClient(authorization: string) {
  return createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function razorpayAuthorization() {
  const mode = Deno.env.get("RAZORPAY_MODE")?.trim() || "live";
  if (!["live", "test"].includes(mode)) throw new Error("RAZORPAY_MODE must be live or test");
  const keyId = requireEnv("RAZORPAY_KEY_ID");
  const keySecret = requireEnv("RAZORPAY_KEY_SECRET");
  if (!new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(keyId)) throw new Error(`Expected a Razorpay ${mode} key`);
  return { header: `Basic ${btoa(`${keyId}:${keySecret}`)}` };
}

type GatewayRefund = {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: "pending" | "processed" | "failed";
  receipt?: string | null;
  error_description?: string | null;
};

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function providerJson(response: Response) {
  try { return await response.json(); } catch { return {}; }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authorization = request.headers.get("Authorization") || "";
    if (!/^Bearer\s+\S+/i.test(authorization)) return json({ error: "Administrator sign-in required" }, 401);
    const client = userClient(authorization);
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user) return json({ error: "Administrator sign-in required" }, 401);

    const body = await request.json().catch(() => ({}));
    const bookingId = String(body.bookingId ?? body.booking_id ?? "").trim();
    if (!validUuid(bookingId)) return json({ error: "Valid booking ID is required" }, 400);

    const { data: claim, error: claimError } = await client.rpc("claim_booking_refund_for_gateway", { p_booking_id: bookingId });
    if (claimError) throw claimError;
    if (claim?.already_refunded) return json({ success: true, status: "processed", alreadyRefunded: true });
    if (claim?.already_processing) return json({ success: true, status: "pending", alreadyProcessing: true, refundId: claim.provider_refund_id ?? null });

    const paymentId = String(claim?.payment_id ?? "");
    const receipt = String(claim?.receipt ?? "");
    const amountMinor = Number(claim?.amount_minor);
    if (!/^pay_[A-Za-z0-9]+$/.test(paymentId) || !receipt || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new Error("Claimed refund data is invalid");
    }

    const razorpay = razorpayAuthorization();
    let refund: GatewayRefund | null = null;

    // Recover a provider refund created just before a network/process failure.
    const lookupResponse = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds`, {
      headers: { Authorization: razorpay.header },
    });
    if (lookupResponse.ok) {
      const lookup = await providerJson(lookupResponse);
      refund = (Array.isArray(lookup?.items) ? lookup.items : []).find((item: GatewayRefund) => item.receipt === receipt) ?? null;
    }

    if (!refund) {
      const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: "POST",
        headers: { Authorization: razorpay.header, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amountMinor,
          speed: "normal",
          receipt,
          notes: { booking_id: bookingId, refund_request_id: String(claim.request_id), initiated_by: user.id },
        }),
      });
      const payload = await providerJson(response);
      if (!response.ok) {
        const message = String(payload?.error?.description || payload?.error?.reason || "Razorpay rejected the refund request");
        await serviceClient().from("booking_refund_requests").update({
          status: "failed", gateway_status: "failed", failure_reason: message.slice(0, 500), updated_at: new Date().toISOString(),
        }).eq("id", claim.request_id).eq("status", "processing");
        await serviceClient().from("vendor_bookings").update({ refund_status: "failed", refund_notes: message.slice(0, 500) }).eq("id", bookingId);
        return json({ error: message }, response.status >= 400 && response.status < 500 ? 400 : 502);
      }
      refund = payload as GatewayRefund;
    }

    if (!refund || !/^rfnd_[A-Za-z0-9]+$/.test(refund.id) || refund.payment_id !== paymentId
        || Number(refund.amount) !== amountMinor || refund.currency !== "INR"
        || !["pending", "processed", "failed"].includes(refund.status)) {
      throw new Error("Razorpay returned an invalid refund response");
    }

    const { data: recorded, error: recordError } = await serviceClient().rpc("record_booking_gateway_refund_result", {
      p_booking_id: bookingId,
      p_payment_id: paymentId,
      p_refund_id: refund.id,
      p_amount_minor: amountMinor,
      p_status: refund.status,
      p_failure_reason: refund.error_description ?? null,
    });
    if (recordError) throw recordError;

    return json({
      success: true,
      status: refund.status,
      refundId: refund.id,
      refundAmount: amountMinor / 100,
      result: recorded,
    });
  } catch (error) {
    console.error("[process-booking-refund]", { message: errorMessage(error, "Refund initiation failed") });
    return json({ error: errorMessage(error, "Unable to initiate automatic refund") }, 400);
  }
});

