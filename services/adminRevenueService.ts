import { subscribeAdminTables } from "@/services/adminRealtime";
import { Platform } from "react-native";
import { supabase } from "@/services/supabase";
import { allocateEquity, normalizeRevenue, REVENUE_SOURCES, summarizeRevenue, type RevenuePayment } from "@/lib/adminRevenue";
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
  subscriptions: NewSubscription[];
  expenses: { id: string; amount: number; occurred_on: string; label: string; source: string }[];
  taxes: { id: string; amount: number; tax_type: string; is_estimate: boolean; name: string; rate_percentage: number | null; taxable_base: number | null }[];
};

function relatedName(value: unknown, key: "business_name" | "name" | "city" | "location", fallback: string) {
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
    const [paymentRows, subscriptionRows, bookingRows, featuredRows, expenseRows, taxRows] = await Promise.all([
      fetchAllRows((from, to) => supabase.from("subscription_payments")
        .select("id,vendor_id,amount,original_amount,discount_amount,currency,payment_status,payment_method,razorpay_order_id,razorpay_payment_id,paid_at,verified_at,created_at,metadata,gateway_fee_minor,gateway_tax_minor,vendors(business_name,city),subscription_plans(name)")
        .in("payment_status", ["verified", "partially_refunded", "refunded"])
        .gte("verified_at", start).lt("verified_at", end).order("verified_at").order("id").range(from, to)),
      fetchAllRows((from, to) => supabase.from("vendor_subscriptions")
        .select("id,vendor_id,status,access_source,start_date,expiry_date,created_at,vendors(business_name),subscription_plans!vendor_subscriptions_plan_id_fkey(name)")
        .gte("created_at", start).lt("created_at", end).order("created_at").order("id").range(from, to)),
      fetchAllRows((from, to) => inWindow(supabase.from("vendor_bookings")
        .select("id,vendor_id,source,package_title,booking_fee_amount,advance_amount,referral_commission_amount,booking_status,payment_status,refund_status,refund_amount,razorpay_order_id,razorpay_payment_id,payment_method,paid_at,created_at,gateway_fee_minor,gateway_tax_minor,vendors(business_name,city)")
        .eq("source", "online").in("payment_status", ["paid_advance", "paid_booking_fee", "paid", "refunded"]))
        .order("created_at").order("id").range(from, to)),
      fetchAllRows((from, to) => inWindow(supabase.from("featured_vendor_payments")
        .select("id,vendor_id,amount,currency,payment_status,payment_method,razorpay_order_id,razorpay_payment_id,paid_at,created_at,metadata,gateway_fee_minor,gateway_tax_minor,vendors(business_name,city)")
        .in("payment_status", ["captured", "verified", "partially_refunded", "refunded"]))
        .order("created_at").order("id").range(from, to)),
      fetchAllRows((from, to) => supabase.from("finance_transactions")
        .select("id,amount,occurred_on,counterparty,notes,source,finance_categories(name)")
        .eq("direction", "expense").eq("status", "recorded")
        .gte("occurred_on", start.slice(0, 10)).lt("occurred_on", end.slice(0, 10))
        .order("occurred_on").order("id").range(from, to)),
      fetchTaxRows(start.slice(0, 10), end.slice(0, 10)),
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
      ...featuredRows.map(row => normalizeRevenue("featured", row)),
    ].filter((row): row is RevenuePayment => row !== null);
    return {
      payments,
      subscriptions: subscriptionRows.map((row) => ({
        id: String(row.id), vendor_id: String(row.vendor_id),
        vendor_name: relatedName(row.vendors, "business_name", "Unknown vendor"),
        plan_name: relatedName(row.subscription_plans, "name", "Subscription plan"),
        status: String(row.status), access_source: String(row.access_source),
        start_date: row.start_date ? String(row.start_date) : null,
        expiry_date: row.expiry_date ? String(row.expiry_date) : null,
        created_at: String(row.created_at),
      })),
      expenses: expenseRows.map((row) => ({
        id: String(row.id), amount: Number(row.amount ?? 0), occurred_on: String(row.occurred_on),
        label: relatedName(row.finance_categories, "name", String(row.counterparty || row.notes || "Recorded expense")),
        source: String(row.source || "manual"),
      })),
      taxes: taxRows.map((row) => ({
        id: String(row.id), amount: Number(row.amount ?? 0), tax_type: String(row.tax_type || "Recorded tax"), is_estimate: Boolean(row.is_estimate),
        name: String(row.tax_name || row.tax_type || "Recorded tax"),
        rate_percentage: row.rate_percentage == null ? null : Number(row.rate_percentage),
        taxable_base: row.taxable_base == null ? null : Number(row.taxable_base),
      })),
    };
  },

  subscribe(onChange: () => void) {
    return subscribeAdminTables("admin-revenue", ["admin_equity_splits", "subscription_payments", "vendor_subscriptions", "subscription_plans", "vendors", "vendor_bookings", "featured_vendor_payments", "referral_commissions", "booking_refund_requests", "finance_transactions", "finance_tax_records"], onChange);
  },

  async addExpense(input: { name: string; amount: number; occurredOn: string }) {
    const name = input.name.trim();
    if (!name || name.length > 120) throw new Error("Enter an expense name up to 120 characters.");
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Enter an expense amount greater than zero.");
    const userId = (await supabase.auth.getUser()).data.user?.id ?? null;
    let { data: category, error: categoryError } = await supabase.from("finance_categories")
      .select("id").eq("direction", "expense").ilike("name", name).maybeSingle();
    if (categoryError) throw categoryError;
    if (!category) {
      const created = await supabase.from("finance_categories").insert({ name, group_name: "Custom", direction: "expense", is_system: false, is_active: true }).select("id").single();
      if (created.error) throw created.error;
      category = created.data;
    }
    const { error } = await supabase.from("finance_transactions").insert({
      occurred_on: input.occurredOn, direction: "expense", category_id: category.id, amount: input.amount,
      tax_amount: 0, gateway_fee: 0, source: "manual", counterparty: name, is_recurring: false,
      status: "recorded", created_by: userId, updated_by: userId,
    });
    if (error) throw error;
  },

  async addPercentageTax(input: { name: string; rate: number; taxableBase: number; periodStart: string; periodEnd: string }) {
    const name = input.name.trim();
    if (!name || name.length > 120) throw new Error("Enter a tax name up to 120 characters.");
    if (!Number.isFinite(input.rate) || input.rate <= 0 || input.rate > 100) throw new Error("Enter a tax rate greater than 0% and up to 100%.");
    const taxableBase = Math.max(0, input.taxableBase);
    const amount = Math.round(taxableBase * input.rate) / 100;
    const userId = (await supabase.auth.getUser()).data.user?.id ?? null;
    const { error } = await supabase.from("finance_tax_records").insert({
      period_start: input.periodStart, period_end: input.periodEnd, tax_type: "other_provision",
      tax_name: name, rate_percentage: input.rate, taxable_base: taxableBase, amount, is_estimate: true,
      notes: `Calculated at ${input.rate}% of selected-period net revenue before tax.`, created_by: userId, updated_by: userId,
    });
    if (error) throw error;
  },

  downloadExcel(input: {
    periodLabel: string;
    start: Date;
    endExclusive: Date;
    payments: RevenuePayment[];
    subscriptions: NewSubscription[];
    equity: EquityMember[];
  }) {
    if (Platform.OS !== "web" || typeof document === "undefined") {
      throw new Error("Excel report download is available in the web Admin Panel.");
    }
    const summary = summarizeRevenue(input.payments);
    const allocations = allocateEquity(summary.allocatable, input.equity);
    const sheets = [
      sheet("Summary", [
        ["RoyalLagn Combined Revenue & Equity Report"], ["Period", input.periodLabel],
        ["From (inclusive)", input.start.toISOString()], ["To (exclusive)", input.endExclusive.toISOString()],
        ["Gross collections", summary.gross], ["Completed refunds", summary.refunds], ["Refund reserve", summary.refundReserve],
        ["Referral allocation", summary.referrals], ["Recorded gateway fees incl GST", summary.gatewayFees],
        ["Net for equity", summary.net], ["Equity allocation base", summary.allocatable],
        ["Missing gateway fees", summary.missingFees], ["Records requiring review", summary.incomplete],
        ["Status", summary.incomplete ? "Provisional — unresolved payment details" : "Calculated from recorded payment data"],
        ["Basis", "Receipt-date selection; deductions reflect latest recorded status. Before operating expenses and company taxes. Calculated allocation only, not a payout."],
        ["New subscriptions", input.subscriptions.length],
      ]),
      sheet("Revenue Sources", [
        ["Source", "Gross", "Refunds", "Refund reserve", "Referral allocation", "Recorded gateway fees", "Net for equity", "Missing fees"],
        ...REVENUE_SOURCES.map(source => { const value = summarizeRevenue(input.payments.filter(row => row.source === source.key));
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

async function fetchTaxRows(start: string, end: string) {
  try {
    return await fetchAllRows((from, to) => supabase.from("finance_tax_records")
      .select("id,amount,tax_type,is_estimate,period_start,period_end,tax_name,rate_percentage,taxable_base")
      .lt("period_start", end).gte("period_end", start).order("period_start").order("id").range(from, to));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause || "");
    if (!/tax_name|rate_percentage|taxable_base|schema cache/i.test(message)) throw cause;
    return fetchAllRows((from, to) => supabase.from("finance_tax_records")
      .select("id,amount,tax_type,is_estimate,period_start,period_end")
      .lt("period_start", end).gte("period_end", start).order("period_start").order("id").range(from, to));
  }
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
