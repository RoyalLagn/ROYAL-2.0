import { Platform } from "react-native";
import { allocateEquity, summarizeRevenue, type RevenuePayment } from "@/lib/adminRevenue";
import { AdminRevenueService, type EquityMember, type NewSubscription, type RevenueDataset } from "@/services/adminRevenueService";
import { AdminUserService, type AdminPublicUser } from "@/services/adminUsers";
import { AdminVendorService } from "@/services/adminVendorService";
import { ReferralCommissionService, type ReferralPayoutRequest } from "@/services/referralCommission";
import { VendorBookingService, type VendorBooking } from "@/services/vendorBookings";
import type { AdminVendorRecord } from "@/types/adminVendors";

export type AdminReportData = {
  revenue: RevenueDataset;
  equity: EquityMember[];
  bookings: VendorBooking[];
  users: AdminPublicUser[];
  vendors: AdminVendorRecord[];
  withdrawals: ReferralPayoutRequest[];
};

export type ReportFinancials = {
  gross: number;
  bookingRevenue: number;
  subscriptionRevenue: number;
  featuredRevenue: number;
  expenses: number;
  netBeforeTax: number;
  taxes: number;
  netAfterTax: number;
};

export function reportFinancials(data: AdminReportData): ReportFinancials {
  const source = (name: RevenuePayment["source"]) => summarizeRevenue(data.revenue.payments.filter((row) => row.source === name)).gross;
  const total = summarizeRevenue(data.revenue.payments);
  const expenses = sum(data.revenue.expenses.map((row) => row.amount));
  const netBeforeTax = total.gross - expenses;
  const taxes = sum(data.revenue.taxes.map((row) => row.rate_percentage == null ? row.amount : Math.max(0, netBeforeTax) * row.rate_percentage / 100));
  return {
    gross: total.gross,
    bookingRevenue: source("booking"),
    subscriptionRevenue: source("subscription"),
    featuredRevenue: source("featured"),
    expenses,
    netBeforeTax,
    taxes,
    netAfterTax: netBeforeTax - taxes,
  };
}

export const AdminReportService = {
  async load(start: Date, endExclusive: Date): Promise<AdminReportData> {
    const [revenue, equity, allBookings, users, vendors, withdrawals] = await Promise.all([
      AdminRevenueService.load(start, endExclusive),
      AdminRevenueService.listEquity(),
      VendorBookingService.listAllBookingsForAdmin(),
      AdminUserService.list(),
      listAllVendors(),
      ReferralCommissionService.listAdminWithdrawalRequests(),
    ]);
    const from = start.getTime();
    const to = endExclusive.getTime();
    const inPeriod = (value?: string | null) => value ? Date.parse(value) >= from && Date.parse(value) < to : false;
    return {
      revenue,
      equity,
      bookings: allBookings.filter((row) => inPeriod(row.created_at)),
      users,
      vendors,
      withdrawals: withdrawals.filter((row) => inPeriod(row.requestedAt)),
    };
  },

  downloadExcel(input: ReportExportInput) {
    ensureWebDownload();
    const { data } = input;
    const totals = reportFinancials(data);
    const allocations = safeAllocations(totals.netAfterTax, data.equity);
    const sheets = [
      sheet("Summary", [
        ["RoyalLagn Admin Report"], ["Period", input.periodLabel],
        ["Gross revenue", totals.gross], ["Booking revenue", totals.bookingRevenue],
        ["Subscription revenue", totals.subscriptionRevenue], ["Featured vendor revenue", totals.featuredRevenue],
        ["Expenses", totals.expenses], ["Net profit before tax", totals.netBeforeTax],
        ["Taxes", totals.taxes], ["Net profit after tax", totals.netAfterTax],
      ]),
      sheet("Revenue", [["Source", "Vendor", "Product", "Receipt date", "Gross", "Refunded", "Gateway fee", "Net"], ...data.revenue.payments.map(row => [labelSource(row.source), row.vendor_name, row.plan_name, row.revenue_date, row.amount, row.refunded_amount, row.gateway_fee ?? "Unavailable", row.net_amount])]),
      sheet("Expenses", [["Expense", "Date", "Source", "Amount"], ...data.revenue.expenses.map(row => [row.label, row.occurred_on, row.source, row.amount]), ["Net profit before tax", "", "", totals.netBeforeTax]]),
      sheet("Taxes", [["Tax", "Rate", "Calculated base", "Amount"], ...data.revenue.taxes.map(row => [row.name, row.rate_percentage == null ? "Recorded" : `${row.rate_percentage}%`, row.taxable_base ?? totals.netBeforeTax, taxAmount(row, totals.netBeforeTax)]), ["Net profit after tax", "", "", totals.netAfterTax]]),
      sheet("Equity Split", [["Partner", "Percentage", "Amount"], ...allocations.map(row => [row.name, row.equity_percentage, row.amount])]),
      sheet("Bookings", [["Ticket", "Customer", "Vendor", "Package", "Event date", "Status", "Payment", "Total"], ...data.bookings.map(row => [row.ticket_id || row.booking_id, row.customer_name, row.vendor_name || "", row.package_title, row.event_date, row.booking_status, row.payment_status, row.total_amount])]),
      sheet("Subscribers", [["Vendor", "Plan", "Tier", "Status", "Start", "Expiry"], ...data.revenue.subscriptions.map(row => [row.vendor_name, row.plan_name, subscriberTier(row), row.status, row.start_date || "", row.expiry_date || ""])]),
      sheet("Featured Vendors", [["Vendor", "Area", "Receipt date", "Status", "Revenue"], ...data.revenue.payments.filter(row => row.source === "featured").map(row => [row.vendor_name, row.area || "Unspecified", row.revenue_date, row.payment_status, row.net_amount])]),
      sheet("Users", [["Name", "Email", "Phone", "Status", "Registered"], ...data.users.map(row => [row.full_name, row.email, row.phone || "", row.is_active ? "Active" : "Inactive", row.created_at])]),
      sheet("Vendors", [["Business", "Owner", "Email", "Phone", "City", "State", "Verification", "Plan", "Registered"], ...data.vendors.map(row => [row.business_name, row.owner_name, row.email || "", row.phone || "", row.city, row.state, row.is_verified ? "Verified" : row.application_status, row.plan_name, row.registered_at])]),
      sheet("Referral Withdrawals", [["Beneficiary", "Mobile", "Amount", "Status", "Requested", "Paid", "Reference"], ...data.withdrawals.map(row => [row.beneficiaryName, row.mobile, row.amount, row.status, row.requestedAt, row.paidAt || "", row.transactionRef || ""])]),
    ];
    const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets.join("")}</Workbook>`;
    downloadBlob(new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" }), filename(input, "xls"));
  },

  async downloadPdf(input: ReportExportInput) {
    ensureWebDownload();
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "mm", format: "a4" });
    const totals = reportFinancials(input.data);
    const allocations = safeAllocations(totals.netAfterTax, input.data.equity);
    let y = 16;
    const pageWidth = 210;
    const margin = 14;
    const addPageIfNeeded = (height = 8) => { if (y + height > 284) { pdf.addPage(); y = 16; } };
    const title = (value: string) => { addPageIfNeeded(13); pdf.setFont("helvetica", "bold"); pdf.setFontSize(13); pdf.setTextColor(15, 49, 92); pdf.text(value, margin, y); y += 7; };
    const row = (cells: unknown[], widths: number[], header = false) => {
      const lines = cells.map((cell, index) => pdf.splitTextToSize(String(cell ?? ""), widths[index] - 3));
      const height = Math.max(7, Math.max(...lines.map(value => value.length)) * 4.2 + 2);
      addPageIfNeeded(height);
      if (header) { pdf.setFillColor(237, 242, 248); pdf.rect(margin, y - 4.5, pageWidth - margin * 2, height, "F"); }
      let x = margin;
      pdf.setFont("helvetica", header ? "bold" : "normal"); pdf.setFontSize(header ? 8 : 7.5); pdf.setTextColor(35, 48, 68);
      lines.forEach((value, index) => { pdf.text(value, x + 1.5, y); x += widths[index]; });
      y += height;
    };
    const table = (heading: string, headers: string[], rows: unknown[][], widths: number[]) => { title(heading); row(headers, widths, true); rows.forEach(item => row(item, widths)); y += 3; };
    pdf.setFont("helvetica", "bold"); pdf.setFontSize(20); pdf.setTextColor(15, 49, 92); pdf.text("RoyalLagn Admin Report", margin, y); y += 7;
    pdf.setFont("helvetica", "normal"); pdf.setFontSize(9); pdf.setTextColor(88, 101, 120); pdf.text(input.periodLabel, margin, y); y += 10;
    table("Revenue summary", ["Metric", "Amount"], [["Combined gross revenue", money(totals.gross)], ["Booking revenue", money(totals.bookingRevenue)], ["Subscription revenue", money(totals.subscriptionRevenue)], ["Featured vendor revenue", money(totals.featuredRevenue)]], [120, 62]);
    table("Expenses & net profit before tax", ["Expense", "Date", "Amount"], [...input.data.revenue.expenses.map(item => [item.label, item.occurred_on, money(item.amount)]), ["NET PROFIT BEFORE TAX", "", money(totals.netBeforeTax)]], [96, 45, 41]);
    table("Taxes & net profit after tax", ["Tax", "Rate", "Amount"], [...input.data.revenue.taxes.map(item => [item.name, item.rate_percentage == null ? "Recorded" : `${item.rate_percentage}%`, money(taxAmount(item, totals.netBeforeTax))]), ["NET PROFIT AFTER TAX", "", money(totals.netAfterTax)]], [96, 45, 41]);
    table("Equity split", ["Partner", "Equity", "Amount"], allocations.map(item => [item.name, `${item.equity_percentage}%`, money(item.amount)]), [96, 45, 41]);
    drawRevenueGraph(pdf, input.data.revenue.payments, margin, () => y, value => { y = value; }, addPageIfNeeded);
    table("Bookings", ["Ticket", "Customer / vendor", "Status", "Total"], input.data.bookings.map(item => [item.ticket_id || item.booking_id, `${item.customer_name} / ${item.vendor_name || "Vendor"}`, item.booking_status, money(item.total_amount)]), [45, 72, 38, 27]);
    table("Subscribers", ["Vendor", "Plan / tier", "Status", "Started"], input.data.revenue.subscriptions.map(item => [item.vendor_name, `${item.plan_name} / ${subscriberTier(item)}`, item.status, item.start_date || item.created_at]), [58, 50, 32, 42]);
    table("Featured vendors", ["Vendor", "Area", "Status", "Revenue"], input.data.revenue.payments.filter(item => item.source === "featured").map(item => [item.vendor_name, item.area || "Unspecified", item.payment_status, money(item.net_amount)]), [62, 47, 40, 33]);
    table("Users", ["Name", "Email", "Phone", "Status"], input.data.users.map(item => [item.full_name, item.email, item.phone || "", item.is_active ? "Active" : "Inactive"]), [48, 70, 38, 26]);
    table("Vendors", ["Business", "Area", "Plan", "Status"], input.data.vendors.map(item => [item.business_name, [item.city, item.state].filter(Boolean).join(", "), item.plan_name, item.is_verified ? "Verified" : item.application_status]), [64, 54, 32, 32]);
    table("Referral withdrawals", ["Beneficiary", "Requested", "Status", "Amount"], input.data.withdrawals.map(item => [item.beneficiaryName, item.requestedAt, item.status, money(item.amount)]), [62, 52, 38, 30]);
    pdf.save(filename(input, "pdf"));
  },
};

type ReportExportInput = { periodLabel: string; start: Date; endExclusive: Date; data: AdminReportData };

async function listAllVendors() {
  const rows: AdminVendorRecord[] = [];
  for (let page = 1; ; page += 1) {
    const result = await AdminVendorService.list({ query: "", status: "all", verification: "all", plan: "all", categoryId: null, stateId: null, districtId: null, talukaId: null, updatedToday: false, sort: "newest", page, pageSize: 100 }, true);
    rows.push(...result.rows);
    if (rows.length >= result.total || !result.rows.length) return rows;
  }
}

function safeAllocations(amount: number, equity: EquityMember[]) {
  try { return allocateEquity(Math.max(0, amount), equity); } catch { return []; }
}
function taxAmount(row: RevenueDataset["taxes"][number], base: number) { return row.rate_percentage == null ? row.amount : Math.max(0, base) * row.rate_percentage / 100; }
function subscriberTier(row: NewSubscription) { return /free/i.test(row.plan_name) || row.access_source === "free" ? "Free" : "Premium"; }
function labelSource(value: RevenuePayment["source"]) { return value === "booking" ? "Booking" : value === "subscription" ? "Subscription" : "Featured vendor"; }
function sum(values: number[]) { return values.reduce((total, value) => total + Math.round(Number(value || 0) * 100), 0) / 100; }
function money(value: number) { return `INR ${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function ensureWebDownload() { if (Platform.OS !== "web" || typeof document === "undefined") throw new Error("Report download is available in the web Admin Panel."); }
function filename(input: ReportExportInput, extension: string) { return `royallagn-admin-report-${input.start.toISOString().slice(0, 10)}-${new Date(input.endExclusive.getTime() - 1).toISOString().slice(0, 10)}.${extension}`; }
function downloadBlob(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.style.display = "none"; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function escapeXml(value: unknown) { return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&apos;"); }
function sheet(name: string, rows: unknown[][]) { const body = rows.map(row => `<Row>${row.map(value => `<Cell><Data ss:Type="${typeof value === "number" && Number.isFinite(value) ? "Number" : "String"}">${escapeXml(value)}</Data></Cell>`).join("")}</Row>`).join(""); return `<Worksheet ss:Name="${escapeXml(name)}"><Table>${body}</Table></Worksheet>`; }

function drawRevenueGraph(pdf: any, payments: RevenuePayment[], margin: number, getY: () => number, setY: (value: number) => void, addPageIfNeeded: (height?: number) => void) {
  addPageIfNeeded(58);
  let y = getY();
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(13); pdf.setTextColor(15, 49, 92); pdf.text("Revenue graph", margin, y); y += 8;
  const grouped = new Map<string, number>();
  payments.forEach(item => { const key = item.revenue_date.slice(0, 10); grouped.set(key, (grouped.get(key) || 0) + item.net_amount); });
  const points = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (!points.length) { pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.text("No verified revenue in this period.", margin, y); setY(y + 8); return; }
  const chartWidth = 176, chartHeight = 38, max = Math.max(1, ...points.map(([, value]) => value));
  pdf.setDrawColor(203, 213, 225); pdf.rect(margin, y, chartWidth, chartHeight);
  pdf.setDrawColor(15, 84, 139); pdf.setLineWidth(0.7);
  points.forEach(([, value], index) => { const x = margin + (points.length === 1 ? chartWidth / 2 : index * chartWidth / (points.length - 1)); const py = y + chartHeight - value / max * (chartHeight - 4) - 2; if (index) { const prev = points[index - 1][1]; const px = margin + (index - 1) * chartWidth / (points.length - 1); const prevY = y + chartHeight - prev / max * (chartHeight - 4) - 2; pdf.line(px, prevY, x, py); } pdf.circle(x, py, 0.8, "F"); });
  setY(y + chartHeight + 8);
}
