import { subscribeAdminTables } from "@/services/adminRealtime";
import { Platform } from "react-native";
import { supabase } from "@/services/supabase";
import { allocateEquity, revenueDateKey, normalizeRevenue, REVENUE_SOURCES, summarizeRevenue, type RevenuePayment } from "@/lib/adminRevenue";
export type { RevenuePayment } from "@/lib/adminRevenue";

export type EquityMember = {
  id?: string;
  name: string;
  equity_percentage: number;
  display_order?: number;
  updated_at?: string;
};

export type NewSubscription = {
  id: string;
  vendor_id: string;
  vendor_name: string;
  plan_name: string;
  status: string;
  access_source: string;
  start_date: string | null;
  expiry_date: string | null;
  created_at: string;
};

export type RevenueDataset = {
  payments: RevenuePayment[];
  expenses?: { id: string; occurred_on: string; amount: number }[];
  subscriptions: NewSubscription[];
};

function relatedName(value: unknown, key: "business_name" | "name", fallback: string) {
  const relation = Array.isArray(value) ? value[0] : value;
  if (!relation || typeof relation !== "object") return fallback;
  return String((relation as Record<string, unknown>)[key] || fallback);
}

export const AdminRevenueService = {
  async listEquity(): Promise<EquityMember[]> {
    const { data, error } = await supabase
      .from("admin_equity_splits")
      .select("id,name,equity_percentage,display_order,updated_at")
      .order("display_order")
      .order("created_at");
    if (error) throw error;
    return (data ?? []).map((row) => ({
      ...row,
      equity_percentage: Number(row.equity_percentage),
    })) as EquityMember[];
  },

  async saveEquity(members: EquityMember[]): Promise<EquityMember[]> {
    const payload = members.map((member) => ({
      id: member.id ?? null,
      name: member.name.trim(),
      equity_percentage: Number(member.equity_percentage),
    }));
    const { data, error } = await supabase.rpc("admin_save_equity_split_v2", { p_members: payload });
    if (error) throw error;
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      equity_percentage: Number(row.equity_percentage),
      display_order: Number(row.display_order),
      updated_at: String(row.updated_at),
    }));
  },

  async load(startInclusive: Date, endExclusive: Date): Promise<RevenueDataset> {
    const start = startInclusive.toISOString();
    const end = endExclusive.toISOString();
    const inWindow = (query: any) => query.or(`and(paid_at.gte.${start},paid_at.lt.${end}),and(paid_at.is.null,created_at.gte.${start},created_at.lt.${end})`);
    const [paymentRows, subscriptionRows, bookingRows, expenses] = await Promise.all([
      fetchAllRows((from, to) => supabase.from("subscription_payments")
        .select("id,vendor_id,amount,original_amount,discount_amount,currency,payment_status,payment_method,razorpay_order_id,razorpay_payment_id,paid_at,verified_at,created_at,metadata,gateway_fee_minor,gateway_tax_minor,vendors(business_name),subscription_plans(name)")
        .in("payment_status", ["verified", "partially_refunded", "refunded"])
        .gte("verified_at", start).lt("verified_at", end).order("verified_at").order("id").range(from, to)),
      fetchAllRows((from, to) => supabase.from("vendor_subscriptions")
        .select("id,vendor_id,status,access_source,start_date,expiry_date,created_at,vendors(business_name),subscription_plans!vendor_subscriptions_plan_id_fkey(name)")
        .gte("created_at", start).lt("created_at", end).order("created_at").order("id").range(from, to)),
      fetchAllRows((from, to) => inWindow(supabase.from("vendor_bookings")
        .select("id,vendor_id,source,package_title,booking_fee_amount,advance_amount,referral_commission_amount,booking_status,payment_status,refund_status,refund_amount,razorpay_order_id,razorpay_payment_id,payment_method,paid_at,created_at,gateway_fee_minor,gateway_tax_minor,vendors(business_name)")
        .eq("source", "online").in("payment_status", ["paid_advance", "paid_booking_fee", "paid", "refunded"]))
        .order("created_at").order("id").range(from, to)),
      fetchAllRows((from, to) => supabase.from("finance_transactions").select("id,occurred_on,amount")
        .eq("direction", "expense").eq("status", "recorded").gte("occurred_on", revenueDateKey(start)).lt("occurred_on", revenueDateKey(end))
        .order("occurred_on").order("id").range(from, to)),
    ]);
    const commissions: Record<string, Record<string, unknown>> = {};
    for (let offset = 0; offset < bookingRows.length; offset += 100) {
      const ids = bookingRows.slice(offset, offset + 100).map(row => String(row.id));
      const rows = await fetchAllRows((from, to) => supabase.from("referral_commissions")
        .select("booking_record_id,status,referrer_reward").in("booking_record_id", ids).order("booking_record_id").range(from, to));
      rows.forEach(row => { commissions[String(row.booking_record_id)] = row; });
    }
    const payments = [
      ...paymentRows.map(row => normalizeRevenue("subscription", row)),
      ...bookingRows.map(row => normalizeRevenue("booking", row, commissions[String(row.id)])),
    ].filter((row): row is RevenuePayment => row !== null);
    return {
      payments,
      expenses: expenses.map(row => ({ id: String(row.id), occurred_on: String(row.occurred_on), amount: Number(row.amount) })),
      subscriptions: subscriptionRows.map((row) => ({
        id: String(row.id), vendor_id: String(row.vendor_id),
        vendor_name: relatedName(row.vendors, "business_name", "Unknown vendor"),
        plan_name: relatedName(row.subscription_plans, "name", "Subscription plan"),
        status: String(row.status), access_source: String(row.access_source),
        start_date: row.start_date ? String(row.start_date) : null,
        expiry_date: row.expiry_date ? String(row.expiry_date) : null,
        created_at: String(row.created_at),
      })),
    };
  },

  subscribe(onChange: () => void) {
    return subscribeAdminTables("admin-revenue", ["finance_transactions", "admin_equity_splits", "subscription_payments", "vendor_subscriptions", "subscription_plans", "vendors", "vendor_bookings", "featured_vendor_payments", "referral_commissions", "booking_refund_requests"], onChange);
  },

  downloadExcel(input: {
    periodLabel: string;
    start: Date;
    endExclusive: Date;
    payments: RevenuePayment[];
    subscriptions: NewSubscription[];
    equity: EquityMember[];
    operatingExpenses?: number;
  }) {
    if (Platform.OS !== "web" || typeof document === "undefined") {
      throw new Error("Excel report download is available in the web Admin Panel.");
    }
    const summary = summarizeRevenue(input.payments);
    const operatingExpenses = input.operatingExpenses ?? 0;
    const netRevenue = Math.round((summary.net - operatingExpenses) * 100) / 100;
    const allocations = allocateEquity(Math.max(0, netRevenue), input.equity);
    const sheets = [
      sheet("Summary", [
        ["RoyalLagn Combined Revenue & Equity Report"], ["Period", input.periodLabel],
        ["From (inclusive)", input.start.toISOString()], ["To (exclusive)", input.endExclusive.toISOString()],
        ["Gross collections", summary.gross], ["Completed refunds", summary.refunds], ["Refund reserve", summary.refundReserve],
        ["Referral allocation", summary.referrals], ["Recorded gateway fees incl GST", summary.gatewayFees],
        ["Gross revenue after payment deductions", summary.net], ["Operating expenses", operatingExpenses], ["Net revenue", netRevenue], ["Equity allocation base", Math.max(0, netRevenue)],
        ["Missing gateway fees", summary.missingFees], ["Records requiring review", summary.incomplete],
        ["Status", summary.incomplete ? "Provisional — unresolved payment details" : "Calculated from recorded payment data"],
        ["Basis", "Receipt-date selection; deductions reflect latest recorded status. After operating expenses; before company taxes. Calculated allocation only, not a payout."],
        ["New subscriptions", input.subscriptions.length],
      ]),
      sheet("Revenue Sources", [
        ["Source", "Gross", "Refunds", "Refund reserve", "Referral allocation", "Recorded gateway fees", "Net for equity", "Missing fees"],
        ...REVENUE_SOURCES.filter(source => source.key !== "featured").map(source => { const value = summarizeRevenue(input.payments.filter(row => row.source === source.key));
          return [source.label, value.gross, value.refunds, value.refundReserve, value.referrals, value.gatewayFees, value.net, value.missingFees]; }),
      ]),
      sheet("Income Distribution", [
        ["Name", "Equity Percentage", "Calculated allocation", "Basis"],
        ...allocations.map(member => [member.name, member.equity_percentage, member.amount, summary.incomplete ? "Provisional combined net" : "Combined net"]),
      ]),
      sheet("Payment Details", [
        ["Payment record", "Source", "Vendor", "Product", "Gross", "Refunded", "Refund reserve", "Referral allocation", "Gateway fee incl GST", "Net for equity", "Currency", "Method", "Razorpay Order ID", "Razorpay Payment ID", "Receipt Date", "Review"],
        ...input.payments.map(payment => [payment.id, payment.source, payment.vendor_name, payment.plan_name, payment.amount, payment.refunded_amount, payment.refund_reserve,
          payment.referral_amount, payment.gateway_fee ?? "Unavailable", payment.net_amount, payment.currency, payment.payment_method || "", payment.razorpay_order_id || "", payment.razorpay_payment_id || "", payment.revenue_date, payment.issues.join("; ")]),
      ]),
      sheet("New Subscriptions", [
        ["Subscription ID", "Vendor", "Plan", "Status", "Access Source", "Start Date", "Expiry Date", "Created At"],
        ...input.subscriptions.map(subscription => [subscription.id, subscription.vendor_name, subscription.plan_name, subscription.status, subscription.access_source, subscription.start_date || "", subscription.expiry_date || "", subscription.created_at]),
      ]),
    ];
    const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets.join("")}</Workbook>`;
    const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `royallagn-revenue-${input.start.toISOString().slice(0, 10)}-${new Date(input.endExclusive.getTime() - 1).toISOString().slice(0, 10)}.xls`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  },
};

async function fetchAllRows(request: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }>) {
  const rows: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await request(from, from + pageSize - 1);
    if (error) throw new Error(error.message || "Unable to load revenue records.");
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function escapeXml(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function sheet(name: string, rows: unknown[][]) {
  const content = rows.map((row) => `<Row>${row.map((value) => {
    const numeric = typeof value === "number" && Number.isFinite(value);
    return `<Cell><Data ss:Type="${numeric ? "Number" : "String"}">${escapeXml(value)}</Data></Cell>`;
  }).join("")}</Row>`).join("");
  return `<Worksheet ss:Name="${escapeXml(name)}"><Table>${content}</Table></Worksheet>`;
}
