export type RevenueSource = "subscription" | "booking" | "featured";
export const REVENUE_SOURCES: { key: RevenueSource; label: string }[] = [
  { key: "subscription", label: "Subscriptions" },
  { key: "booking", label: "Booking Commission" },
  { key: "featured", label: "Featured Listings" },
];
export type RevenuePayment = {
  id: string; source: RevenueSource; vendor_id: string; vendor_name: string; plan_name: string;
  amount: number; original_amount: number; discount_amount: number; currency: string; payment_status: string;
  payment_method: string | null; razorpay_order_id: string | null; razorpay_payment_id: string | null;
  paid_at: string | null; verified_at: string | null; created_at: string; revenue_date: string;
  refunded_amount: number; refund_reserve: number; referral_amount: number; gateway_fee: number | null;
  net_amount: number; issues: string[];
  business_status?: string | null; area?: string | null;
};
export type RevenueSummary = {
  gross: number; refunds: number; refundReserve: number; referrals: number; gatewayFees: number;
  net: number; allocatable: number; missingFees: number; incomplete: number; count: number;
};
export type EquityAllocation = { id?: string; name: string; equity_percentage: number; amount: number };
type Row = Record<string, any>;
const minor = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || !Number.isSafeInteger(Math.round(parsed * 100))) throw new Error("Invalid revenue amount in payment records.");
  return Math.round(parsed * 100);
};
const relation = (value: unknown, key: string, fallback: string) => {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? String((row as Row)[key] || fallback) : fallback;
};

/** Receipt-date reporting: deductions reflect the latest recorded state of those receipts. */
export function normalizeRevenue(source: RevenueSource, row: Row, commission?: Row): RevenuePayment | null {
  const status = String(row.payment_status || "").toLowerCase();
  if (source === "subscription" && (!row.verified_at || !["verified", "partially_refunded", "refunded"].includes(status))) return null;
  if (source === "featured" && (!["captured", "verified", "partially_refunded", "refunded"].includes(status) || !row.razorpay_payment_id)) return null;
  if (source === "booking" && (row.source !== "online" || !["paid_advance", "paid_booking_fee", "paid", "refunded"].includes(status) || !row.razorpay_payment_id)) return null;
  if (row.currency && row.currency !== "INR") throw new Error("Revenue report supports INR payments only.");
  const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const gross = minor(source === "booking" ? (row.booking_fee_amount ?? row.advance_amount ?? 0) : row.amount);
  if (source === "booking" && gross === 0) return null;
  const issues: string[] = [];
  const refundedStatus = status === "refunded" || ["refunded", "refund_successful"].includes(String(row.refund_status || "").toLowerCase());
  const refundMinor = source === "booking" ? (refundedStatus ? minor(row.refund_amount ?? gross / 100) : 0)
    : metadata.refunded_amount_minor != null ? minor(Number(metadata.refunded_amount_minor) / 100)
    : metadata.refunded_amount != null ? minor(metadata.refunded_amount) : refundedStatus ? gross : 0;
  const refunded = Math.min(gross, refundMinor);
  const cancellation = /cancel|reject/i.test(row.booking_status || "");
  const commissionReleased = commission && ["cancelled", "reversed"].includes(String(commission.status));
  const referral = source === "booking" && !commissionReleased && !(cancellation && commission?.status !== "earned")
    ? Math.min(gross - refunded, minor(commission?.referrer_reward ?? row.referral_commission_amount ?? 0)) : 0;
  let reserve = source === "booking" && ["pending", "processing", "failed", "refund_pending", "refund_processing", "refund_failed"].includes(String(row.refund_status || "").toLowerCase())
    ? Math.min(gross - refunded, minor(row.refund_amount ?? gross / 100)) : 0;
  if (status === "partially_refunded" && !refundMinor) {
    issues.push("Refund amount unavailable");
    reserve = gross - refunded;
  }
  const rawFee = row.gateway_fee_minor ?? metadata.gateway_fee_minor;
  // Razorpay's fee already includes GST; gateway_tax_minor is informational, never deducted twice.
  const fee = gross === 0 ? 0 : rawFee == null ? null : minor(Number(rawFee) / 100);
  if (fee === null) issues.push("Gateway fee unavailable");
  const date = source === "subscription" ? row.verified_at : row.paid_at || row.created_at;
  if (!date || !Number.isFinite(Date.parse(date))) throw new Error("Revenue receipt date is unavailable.");
  if (source !== "subscription" && !row.paid_at) issues.push("Receipt date uses creation date");
  const amount = gross / 100;
  return {
    id: `${source}:${row.id}`, source, vendor_id: String(row.vendor_id), vendor_name: relation(row.vendors, "business_name", "Unknown vendor"),
    plan_name: source === "subscription" ? relation(row.subscription_plans, "name", "Subscription plan") : source === "booking" ? String(row.package_title || "Booking fee") : "Featured listing",
    amount, original_amount: Number(row.original_amount ?? amount), discount_amount: Number(row.discount_amount ?? 0), currency: "INR", payment_status: status,
    payment_method: row.payment_method || null, razorpay_order_id: row.razorpay_order_id || null, razorpay_payment_id: row.razorpay_payment_id || null,
    paid_at: row.paid_at || null, verified_at: row.verified_at || null, created_at: row.created_at, revenue_date: date,
    refunded_amount: refunded / 100, refund_reserve: reserve / 100, referral_amount: referral / 100,
    gateway_fee: fee === null ? null : fee / 100, net_amount: (gross - refunded - reserve - referral - (fee ?? 0)) / 100, issues,
    business_status: source === "booking" ? String(row.booking_status || "") : source === "subscription" ? String(row.payment_status || "") : String(row.payment_status || ""),
    area: relation(row.vendors, "city", "") || relation(row.vendors, "location", "") || null,
  };
}

export function summarizeRevenue(payments: RevenuePayment[]): RevenueSummary {
  const sum = (get: (row: RevenuePayment) => number) => payments.reduce((total, row) => total + Math.round(get(row) * 100), 0) / 100;
  const net = sum(row => row.net_amount);
  return { gross: sum(row => row.amount), refunds: sum(row => row.refunded_amount), refundReserve: sum(row => row.refund_reserve),
    referrals: sum(row => row.referral_amount), gatewayFees: sum(row => row.gateway_fee ?? 0), net, allocatable: Math.max(0, net),
    missingFees: payments.filter(row => row.gateway_fee === null).length, incomplete: payments.filter(row => row.issues.length > 0).length, count: payments.length };
}

/** Largest-remainder allocation keeps the sum exact to the paise, including one-paise totals. */
export function allocateEquity(amount: number, members: { id?: string; name: string; equity_percentage: number }[]): EquityAllocation[] {
  const weights = members.map(member => Math.round(member.equity_percentage * 10000));
  if (!members.length || weights.some((weight,i) => weight <= 0 || Math.abs(members[i].equity_percentage * 10000 - weight) > 0.000001) || weights.reduce((sum, value) => sum + value, 0) !== 1000000
    || members.some(member => !member.name.trim() || !Number.isFinite(member.equity_percentage) || member.equity_percentage <= 0 || member.equity_percentage > 100)
    || new Set(members.map(member => member.name.trim().toLowerCase())).size !== members.length) throw new Error("Save a unique equity split totaling 100%.");
  const total = minor(Math.max(0, amount));
  const shares = weights.map(weight => Number(BigInt(total) * BigInt(weight) / 1000000n));
  const rank = weights.map((weight, i) => ({ i, remainder: Number(BigInt(total) * BigInt(weight) % 1000000n) })).sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  const rest = total - shares.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < rest; i++) shares[rank[i].i]++;
  return members.map((member, i) => ({ ...member, amount: shares[i] / 100 }));
}

export function revenueDateKey(value: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(value));
  const part = (name: string) => parts.find(item => item.type === name)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
