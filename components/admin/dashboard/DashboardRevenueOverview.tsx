import type { DashboardPeriod } from "@/lib/adminDashboardPeriod";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { CalendarDays, Download, IndianRupee, RefreshCw } from "lucide-react-native";
import { DateField } from "@/components/admin/crm/ui/DateField";
import AdminChart from "@/components/admin/revenue/AdminChart";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import { useAdminDashboard } from "@/context/AdminDashboardContext";
import { allocateEquity, revenueDateKey, summarizeRevenue, type RevenuePayment } from "@/lib/adminRevenue";
import { AdminRevenueService, type EquityMember, type RevenueDataset } from "@/services/adminRevenueService";
import { adminPalette } from "@/theme";

type Period = { start: Date; endExclusive: Date; label: string };
type Financials = ReturnType<typeof calculateFinancials>;

export function DashboardRevenueOverview({ period, operationalOverview }: { period: DashboardPeriod; operationalOverview: React.ReactNode }) {
  const now = new Date();
  const currentMonth = revenueDateKey(now.toISOString()).slice(0, 7);
  const [day, setDay] = useState(revenueDateKey(now.toISOString()));
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentMonth.slice(0, 4));
  const [daily, setDaily] = useState<Financials | null>(null);
  const [monthly, setMonthly] = useState<Financials | null>(null);
  const [yearly, setYearly] = useState<Financials | null>(null);
  const [dataset, setDataset] = useState<RevenueDataset | null>(null);
  const [equity, setEquity] = useState<EquityMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const dayRange = useMemo(() => dayPeriod(day), [day]);
  const monthRangeValue = useMemo(() => monthPeriod(month), [month]);
  const yearRange = useMemo(() => yearPeriod(year), [year]);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [dayData, monthData, yearData, selectedData, members] = await Promise.all([
        AdminRevenueService.load(dayRange.start, dayRange.endExclusive),
        AdminRevenueService.load(monthRangeValue.start, monthRangeValue.endExclusive),
        AdminRevenueService.load(yearRange.start, yearRange.endExclusive),
        AdminRevenueService.load(period.start, period.endExclusive),
        AdminRevenueService.listEquity(),
      ]);
      setDaily(calculateFinancials(dayData)); setMonthly(calculateFinancials(monthData)); setYearly(calculateFinancials(yearData));
      setDataset(selectedData); setEquity(members);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load dashboard revenue."); }
    finally { setLoading(false); }
  }, [dayRange.endExclusive, dayRange.start, monthRangeValue.endExclusive, monthRangeValue.start, period.endExclusive, period.start, yearRange.endExclusive, yearRange.start]);

  useEffect(() => { const timer = setTimeout(() => void load(), 180); return () => clearTimeout(timer); }, [load]);
  useEffect(() => AdminRevenueService.subscribe(() => void load()), [load]);

  const current = dataset ? calculateFinancials(dataset) : null;
  const sources = dataset ? {
    booking: summarizeRevenue(dataset.payments.filter((item) => item.source === "booking")).net,
    subscription: summarizeRevenue(dataset.payments.filter((item) => item.source === "subscription")).net,
    featured: summarizeRevenue(dataset.payments.filter((item) => item.source === "featured")).net,
  } : { booking: 0, subscription: 0, featured: 0 };
  const overviewSeries = dataset ? makeSeries(period, dataset.payments, (item) => item.revenue_date, (item) => item.net_amount) : emptySeries;
  const subscriptionSeries = dataset ? makeSeries(period, dataset.subscriptions, (item) => item.created_at, () => 1) : emptySeries;
  const validEquity = equity.length > 0 && Math.round(equity.reduce((sum, item) => sum + item.equity_percentage, 0) * 10000) === 1_000_000;
  const allocation = current && validEquity ? allocateEquity(Math.max(0, current.netAfterTax), equity) : [];

  const download = () => {
    if (!dataset || !current) return;
    if (!validEquity) return Alert.alert("Equity split required", "Open Settings → Edit equity and save a split totaling 100% before downloading.");
    AdminRevenueService.downloadExcel({ periodLabel: period.label, start: period.start, endExclusive: period.endExclusive, payments: dataset.payments, subscriptions: dataset.subscriptions, equity });
  };

  return <View className="gap-5">
    <View>
      <Text className="text-foreground text-xl font-bold">Revenue dashboard</Text>
      <Text className="text-muted-foreground text-xs mt-1">Verified receipts with recorded expenses and tax provisions</Text>
    </View>

    <View className="flex-row flex-wrap gap-3">
      <PeriodCard title="Daily revenue" label={formatDay(day)} value={daily} loading={loading} selector={<DateField label="Day" value={day} onChange={setDay} displayValue={formatDay(day)} />} />
      <PeriodCard title="Monthly revenue" label={formatMonth(month)} value={monthly} loading={loading} selector={<DateField label="Month" value={`${month}-01`} onChange={(value) => setMonth(value.slice(0, 7))} displayValue={formatMonth(month)} />} />
      <PeriodCard title="Yearly revenue" label={year} value={yearly} loading={loading} selector={<DateField label="Year" value={`${year}-01-01`} onChange={(value) => setYear(value.slice(0, 4))} displayValue={year} />} />
    </View>

    <View className="bg-card border border-border rounded-2xl p-4">
      <CompactPeriodSelector />
      {error ? <AdminErrorState message={error} onRetry={() => void load()} /> : loading || !current ? <AdminLoadingState label="Loading selected-period revenue…" /> : <View className="flex-row flex-wrap gap-2 mt-4">
        <Metric label="Total revenue" value={current.totalRevenue} />
        <Metric label="Bookings revenue" value={sources.booking} />
        <Metric label="Subscription revenue" value={sources.subscription} />
        <Metric label="Featured vendors revenue" value={sources.featured} />
        <Metric label="Expenses" value={current.expenses} negative />
        <Metric label="Net revenue before tax" value={current.netBeforeTax} />
        <Metric label="Net revenue after tax" value={current.netAfterTax} strong />
      </View>}
    </View>

    <Section title="Combined income allocation" subtitle={`${period.label} · net revenue after expenses and tax`}>
      <View className="border border-border rounded-xl overflow-hidden">
        <View className="flex-row bg-muted/60 px-3 py-3"><Header flex={1.4}>Partner</Header><Header flex={1}>Equity</Header><Header flex={1.2} right>Amount</Header></View>
        {!equity.length ? <Text className="text-muted-foreground text-xs p-4">No equity split is saved. Add it from Settings → Edit equity.</Text> : equity.map((member, index) => <View key={member.id || member.name} className="flex-row px-3 py-3 border-t border-border"><Cell flex={1.4}>{member.name}</Cell><Cell flex={1}>{member.equity_percentage.toFixed(2)}%</Cell><Cell flex={1.2} right>{validEquity && allocation[index] ? money(allocation[index].amount) : "—"}</Cell></View>)}
      </View>
    </Section>

    {operationalOverview}

    <Section title="Net revenue overview" subtitle={`${period.label} · net revenue by receipt date`}>
      <AdminChart type="line" labels={overviewSeries.labels} datasets={[{ label: "Net revenue", data: overviewSeries.values }]} currency />
    </Section>

    <View className="flex-row flex-wrap gap-4">
      <Section title="New subscription trend" subtitle={`${dataset?.subscriptions.length ?? 0} new subscription record(s)`} flex><AdminChart type="line" labels={subscriptionSeries.labels} datasets={[{ label: "New subscriptions", data: subscriptionSeries.values }]} /></Section>
      <Section title="Revenue comparison" subtitle="Selected-period net revenue by source" flex><AdminChart type="bar" labels={["Bookings", "Subscriptions", "Featured"]} datasets={[{ label: "Net revenue", data: [sources.booking, sources.subscription, sources.featured] }]} currency /></Section>
    </View>

    <Section title="All revenue receipts" subtitle={`${dataset?.payments.length ?? 0} verified receipt(s) · ${period.label}`}>
      {!dataset?.payments.length ? <Text className="text-muted-foreground text-xs py-6 text-center">No verified revenue receipts in this period.</Text> : <ScrollView horizontal showsHorizontalScrollIndicator={false}><View className="min-w-[720px] flex-1"><View className="flex-row bg-muted/60 px-3 py-3"><Header flex={1.5}>Source</Header><Header flex={2}>Vendor / record</Header><Header flex={1.3}>Receipt date</Header><Header flex={1} right>Gross</Header><Header flex={1} right>Net</Header></View>{dataset.payments.map((payment) => <ReceiptRow key={payment.id} payment={payment} />)}</View></ScrollView>}
      <View className="flex-row items-center gap-3 mt-4 pt-4 border-t border-border"><View className="w-10 h-10 rounded-xl bg-primary/10 items-center justify-center"><Download size={18} className="text-primary" /></View><View className="flex-1"><Text className="text-foreground text-sm font-bold">Download revenue report</Text><Text className="text-muted-foreground text-caption mt-1">Receipts, deductions and combined allocation</Text></View><Pressable accessibilityRole="button" onPress={download} disabled={!dataset || loading} className={!dataset || loading ? "min-h-11 px-4 rounded-xl bg-primary/35 items-center justify-center" : "min-h-11 px-4 rounded-xl bg-primary items-center justify-center"}><Text className="text-white text-xs font-bold">Download Excel</Text></Pressable></View>
    </Section>
  </View>;
}

function CompactPeriodSelector() {
  const { periodMode, setPeriodMode, periodDay, setPeriodDay, period } = useAdminDashboard();
  return <View className="gap-3"><View className="flex-row flex-wrap items-center gap-2"><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityRole="tablist">{(["daily", "monthly", "yearly"] as const).map((mode) => <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: periodMode === mode }} onPress={() => setPeriodMode(mode)} className={periodMode === mode ? "min-h-11 px-4 rounded-xl bg-primary items-center justify-center" : "min-h-11 px-4 rounded-xl bg-primary/10 items-center justify-center"}><Text className={periodMode === mode ? "text-white text-xs font-bold capitalize" : "text-primary text-xs font-bold capitalize"}>{mode}</Text></Pressable>)}</ScrollView><View className="flex-1 min-w-56"><DateField label="Selected period" value={periodDay} onChange={setPeriodDay} displayValue={period.label} /></View></View><Text className="text-muted-foreground text-caption">IST · Revenue uses verified payment receipt dates.</Text></View>;
}

function PeriodCard({ title, label, value, loading, selector }: { title: string; label: string; value: Financials | null; loading: boolean; selector: React.ReactNode }) {
  return <View className="bg-card border border-border rounded-2xl p-4 min-w-72 flex-1"><View className="flex-row items-center gap-3 mb-3"><View className="w-10 h-10 rounded-xl bg-primary/10 items-center justify-center"><CalendarDays size={18} className="text-primary" /></View><View className="flex-1"><Text className="text-foreground text-sm font-bold">{title}</Text><Text className="text-muted-foreground text-caption mt-0.5">{label}</Text></View></View>{selector}<View className="border border-border rounded-xl overflow-hidden mt-3"><Line label="Gross revenue" value={value?.gross} loading={loading} /><Line label="Expenses" value={value?.expenses} loading={loading} negative /><Line label="Net revenue before tax" value={value?.netBeforeTax} loading={loading} /><Line label="Tax" value={value?.tax} loading={loading} negative /><Line label="Net revenue after tax" value={value?.netAfterTax} loading={loading} strong last /></View></View>;
}

function Line({ label, value, loading, negative, strong, last }: { label: string; value?: number; loading: boolean; negative?: boolean; strong?: boolean; last?: boolean }) { return <View className={`${last ? "" : "border-b border-border"} ${strong ? "bg-primary/5" : "bg-background"} px-3 py-2.5 flex-row gap-3`}><Text className={strong ? "text-foreground text-xs font-bold flex-1" : "text-muted-foreground text-xs flex-1"}>{label}</Text><Text className={negative ? "text-red-600 text-xs font-bold" : strong ? "text-primary text-xs font-bold" : "text-foreground text-xs font-semibold"}>{loading || value == null ? "—" : `${negative ? "− " : ""}${money(value)}`}</Text></View>; }
function Metric({ label, value, negative, strong }: { label: string; value: number; negative?: boolean; strong?: boolean }) { return <View className={strong ? "min-w-40 flex-1 bg-primary/10 border border-primary/20 rounded-xl p-3" : "min-w-40 flex-1 bg-background border border-border rounded-xl p-3"}><Text className="text-muted-foreground text-caption font-semibold">{label}</Text><Text className={negative ? "text-red-600 text-base font-bold mt-1" : strong ? "text-primary text-base font-bold mt-1" : "text-foreground text-base font-bold mt-1"}>{negative ? "− " : ""}{money(value)}</Text></View>; }
function Section({ title, subtitle, children, flex }: { title: string; subtitle: string; children: React.ReactNode; flex?: boolean }) { return <View className="bg-card border border-border rounded-2xl p-4" style={flex ? { flex: 1, minWidth: 300 } : undefined}><Text className="text-foreground text-base font-bold">{title}</Text><Text className="text-muted-foreground text-caption mt-1 mb-4">{subtitle}</Text>{children}</View>; }
function Header({ children, flex, right }: { children: React.ReactNode; flex: number; right?: boolean }) { return <Text className="text-muted-foreground text-caption font-bold uppercase" style={{ flex, textAlign: right ? "right" : "left" }}>{children}</Text>; }
function Cell({ children, flex, right }: { children: React.ReactNode; flex: number; right?: boolean }) { return <Text className="text-foreground text-xs" numberOfLines={1} style={{ flex, textAlign: right ? "right" : "left" }}>{children}</Text>; }
function ReceiptRow({ payment }: { payment: RevenuePayment }) { return <View className="flex-row px-3 py-3 border-t border-border"><Cell flex={1.5}>{payment.source === "booking" ? "Booking" : payment.source === "subscription" ? "Subscription" : "Featured vendor"}</Cell><Cell flex={2}>{payment.vendor_name}</Cell><Cell flex={1.3}>{formatDay(revenueDateKey(payment.revenue_date))}</Cell><Cell flex={1} right>{money(payment.amount)}</Cell><Cell flex={1} right>{money(payment.net_amount)}</Cell></View>; }

function calculateFinancials(dataset: RevenueDataset) { const revenue = summarizeRevenue(dataset.payments); const expenses = dataset.expenses.reduce((sum, item) => sum + item.amount, 0); const netBeforeTax = revenue.net - expenses; const tax = dataset.taxes.reduce((sum, item) => sum + (item.rate_percentage == null ? item.amount : Math.max(0, netBeforeTax) * item.rate_percentage / 100), 0); return { gross: revenue.gross, totalRevenue: revenue.net, expenses, netBeforeTax, tax, netAfterTax: netBeforeTax - tax }; }
function dayPeriod(value: string): Period { const start = new Date(`${value}T00:00:00+05:30`); return { start, endExclusive: new Date(start.getTime() + 86_400_000), label: formatDay(value) }; }
function monthPeriod(value: string): Period { const [year, month] = value.split("-").map(Number); return { start: new Date(Date.UTC(year, month - 1, 1) - 19_800_000), endExclusive: new Date(Date.UTC(year, month, 1) - 19_800_000), label: formatMonth(value) }; }
function yearPeriod(value: string): Period { const year = Number(value); return { start: new Date(Date.UTC(year, 0, 1) - 19_800_000), endExclusive: new Date(Date.UTC(year + 1, 0, 1) - 19_800_000), label: value }; }
const emptySeries = { labels: [] as string[], values: [] as number[] };
function makeSeries<T>(period: Period, items: T[], dateOf: (item: T) => string, valueOf: (item: T) => number) { const daily = (period.endExclusive.getTime() - period.start.getTime()) / 86_400_000 <= 92; const labels: string[] = [], keys: string[] = []; const cursor = new Date(period.start); while (cursor < period.endExclusive && labels.length < 400) { const key = revenueDateKey(cursor.toISOString()).slice(0, daily ? 10 : 7); keys.push(key); labels.push(daily ? cursor.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : cursor.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" })); daily ? cursor.setUTCDate(cursor.getUTCDate() + 1) : cursor.setUTCMonth(cursor.getUTCMonth() + 1); } return { labels, values: keys.map((key) => items.filter((item) => revenueDateKey(dateOf(item)).slice(0, daily ? 10 : 7) === key).reduce((sum, item) => sum + valueOf(item), 0)) }; }
function formatDay(value: string) { const date = new Date(`${value}T00:00:00Z`); return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
function formatMonth(value: string) { const date = new Date(`${value}-01T00:00:00Z`); return date.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }); }
function money(value: number) { return `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
