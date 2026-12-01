import { adminErrorMessage } from "@/services/adminErrors";
import { currentSubscribers } from "@/lib/currentSubscribers";
import type { DashboardPeriod } from "@/lib/adminDashboardPeriod";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { AlertTriangle, Calculator, CheckCircle2, Crown, Download, IndianRupee, Plus, ReceiptText, RefreshCw, Sparkles, Trash2, X } from "lucide-react-native";
import { DashboardWidget } from "@/components/admin/dashboard/DashboardWidget";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import AdminChart from "@/components/admin/revenue/AdminChart";
import { AdminRevenueService, type EquityMember, type NewSubscription, type RevenueDataset, type RevenuePayment } from "@/services/adminRevenueService";
import { allocateEquity, revenueDateKey, REVENUE_SOURCES, summarizeRevenue, type RevenueSource } from "@/lib/adminRevenue";
import { adminPalette } from "@/theme";
import { DateField } from "@/components/admin/crm/ui/DateField";
import { typeStyles } from "@/constants/typography";
import { royalAdmin, royalAdminThemeVars } from "@/components/admin/dashboard/adminDashboardTheme";

type FilterMode = "day" | "month" | "year";
type RevenueView = "total" | "booking" | "subscription" | "featured" | "costs";
type DraftMember = { key: string; id?: string; name: string; percentage: string };
type Period = { start: Date; endExclusive: Date; label: string; error?: string };
const PINK = adminPalette.brand;

export function EquityRevenueDashboard({ royal = false, dashboardPeriod }: { royal?: boolean; dashboardPeriod?: DashboardPeriod }) {
  const now = new Date();
  const currentMonth = monthKey(now);
  const previousMonth = new Date(Date.UTC(Number(currentMonth.slice(0,4)),Number(currentMonth.slice(5,7))-2,1)).toISOString().slice(0,7);
  const [source, setSource] = useState<RevenueSource | "all">("all");
  const [mode, setMode] = useState<FilterMode>("month");
  const [day, setDay] = useState(todayKey(now));
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentMonth.slice(0,4));
  const [activeView, setActiveView] = useState<RevenueView>("total");
  const [bookingFilter, setBookingFilter] = useState<"completed" | "cancelled">("completed");
  const [subscriberFilter, setSubscriberFilter] = useState<"all" | "premium" | "free">("all");
  const [featuredArea, setFeaturedArea] = useState("All");
  const [selectedSubscriber, setSelectedSubscriber] = useState<NewSubscription | null>(null);
  const [costTab, setCostTab] = useState<"expenses" | "taxes">("expenses");
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(todayKey(now));
  const [taxName, setTaxName] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [costSaving, setCostSaving] = useState(false);
  const [costError, setCostError] = useState<string | null>(null);
  const [compareA, setCompareA] = useState(currentMonth);
  const [compareB, setCompareB] = useState(previousMonth);
  const [members, setMembers] = useState<DraftMember[]>([]);
  const [dirty, setDirty] = useState(false);
  const [dataset, setDataset] = useState<RevenueDataset>({ payments: [], subscriptions: [], expenses: [], taxes: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const loadSequence = useRef(0);
  const { width } = useWindowDimensions();
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  const period: Period = useMemo(() => dashboardPeriod ?? resolvePeriod(mode, { day, month, year }), [dashboardPeriod, day, mode, month, year]);
  const compareRangeA = useMemo(() => monthRange(compareA), [compareA]);
  const compareRangeB = useMemo(() => monthRange(compareB), [compareB]);
  const windowRange = useMemo(() => ({ start: period.start, endExclusive: period.endExclusive }), [period]);

  const load = useCallback(async () => {
    const requestSequence = ++loadSequence.current;
    if (period.error) { setLoading(false); return; }
    setError(null);
    try {
      const [equity, revenue] = await Promise.all([
        AdminRevenueService.listEquity(),
        AdminRevenueService.load(windowRange.start, windowRange.endExclusive),
      ]);
      if (requestSequence !== loadSequence.current) return;
      setDataset(revenue);
      if (!dirtyRef.current) setMembers(equity.length ? equity.map(toDraft) : [blankMember()]);
    } catch (cause) {
      if (requestSequence !== loadSequence.current) return;
      const message = cause instanceof Error ? cause.message : "Unable to load revenue records.";
      setError(/admin_equity_splits|schema cache/i.test(message) ? "Equity storage is not available yet. Apply the pending Supabase migration, then refresh." : message);
    } finally { if (requestSequence === loadSequence.current) setLoading(false); }
  }, [period.error, windowRange.endExclusive, windowRange.start]);

  const invalidateLoad = useCallback(() => { loadSequence.current++; }, []);
  useEffect(() => { setLoading(true); const timer = setTimeout(() => void load(), 220); return () => { clearTimeout(timer); invalidateLoad(); }; }, [invalidateLoad, load]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = AdminRevenueService.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    });
    return () => { if (timer) clearTimeout(timer); unsubscribe(); };
  }, [load]);

  const totalEquity = useMemo(() => members.reduce((sum, member) => sum + (Number(member.percentage) || 0), 0), [members]);
  const scaledTotal = members.reduce((sum, member) => sum + Math.round(Number(member.percentage || 0) * 10000), 0);
  const validPrecision = members.every(member => /^\d+(\.\d{0,4})?$/.test(member.percentage));
  const names = members.map((member) => member.name.trim().toLowerCase()).filter(Boolean);
  const validSplit = members.length > 0 && validPrecision && scaledTotal === 1_000_000 && members.every((member) => member.name.trim() && Number(member.percentage) > 0 && Number(member.percentage) <= 100) && new Set(names).size === names.length;
  const selectedPayments = useMemo(() => dataset.payments.filter((payment) => inRange(payment.revenue_date, period)), [dataset.payments, period]);
  const selectedSubscriptions = useMemo(() => dataset.subscriptions.filter((subscription) => inRange(subscription.created_at, period)), [dataset.subscriptions, period]);
  const visiblePayments = useMemo(() => source === "all" ? selectedPayments : selectedPayments.filter(payment => payment.source === source), [selectedPayments, source]);
  const combined = useMemo(() => summarizeRevenue(selectedPayments), [selectedPayments]);
  const summary = useMemo(() => summarizeRevenue(visiblePayments), [visiblePayments]);
  const sourceLabel = source === "all" ? "All Revenue" : REVENUE_SOURCES.find(item => item.key === source)!.label;
  const allocations = validSplit ? allocateEquity(combined.allocatable, members.map(member => ({id:member.id,name:member.name,equity_percentage:Number(member.percentage)}))) : [];
  const revenue = combined.allocatable;
  const overviewSeries = useMemo(() => series(period, visiblePayments, (item) => item.revenue_date, (item) => item.net_amount), [period, visiblePayments]);
  const subscriptionSeries = useMemo(() => series(period, selectedSubscriptions, (item) => item.created_at, () => 1), [period, selectedSubscriptions]);
  const scopedPayments = source === "all" ? dataset.payments : dataset.payments.filter(payment => payment.source === source);
  const comparisonValues = [sumPayments(scopedPayments, compareRangeA), sumPayments(scopedPayments, compareRangeB)];
  const sourceTotals = useMemo(() => ({
    booking: summarizeRevenue(selectedPayments.filter((payment) => payment.source === "booking")),
    subscription: summarizeRevenue(selectedPayments.filter((payment) => payment.source === "subscription")),
    featured: summarizeRevenue(selectedPayments.filter((payment) => payment.source === "featured")),
  }), [selectedPayments]);
  const expenses = useMemo(() => dataset.expenses.reduce((sum, item) => sum + item.amount, 0), [dataset.expenses]);
  const profitBeforeTax = combined.net - expenses;
  const recordedTax = useMemo(() => dataset.taxes.reduce((sum, item) => sum + (item.rate_percentage == null ? item.amount : Math.max(0, profitBeforeTax) * item.rate_percentage / 100), 0), [dataset.taxes, profitBeforeTax]);
  const netAfterTax = profitBeforeTax - recordedTax;
  const afterTaxAllocations = validSplit ? allocateEquity(Math.max(0, netAfterTax), members.map(member => ({id:member.id,name:member.name,equity_percentage:Number(member.percentage)}))) : [];
  const bookingRows = useMemo(() => selectedPayments.filter((payment) => payment.source === "booking" && (bookingFilter === "cancelled" ? /cancel|reject|refund/i.test(payment.business_status || "") || payment.refunded_amount > 0 : /complete|confirm|accept/i.test(payment.business_status || ""))), [bookingFilter, selectedPayments]);
  const subscriberRows = useMemo(() => currentSubscribers(dataset.subscriptions).filter((item) => subscriberFilter === "all" || item.plan_name.toLowerCase().includes(subscriberFilter)), [dataset.subscriptions, subscriberFilter]);
  const featuredRows = useMemo(() => selectedPayments.filter((payment) => payment.source === "featured"), [selectedPayments]);
  const featuredAreas = useMemo(() => ["All", ...Array.from(new Set(featuredRows.map((item) => item.area || "Unspecified"))).sort()], [featuredRows]);
  const visibleFeaturedRows = featuredArea === "All" ? featuredRows : featuredRows.filter((item) => (item.area || "Unspecified") === featuredArea);
  const selectedPeriodStart = revenueDateKey(period.start.toISOString());
  const selectedPeriodEnd = revenueDateKey(new Date(period.endExclusive.getTime() - 1).toISOString());

  const saveExpense = async () => {
    setCostError(null); setCostSaving(true);
    try {
      if (expenseDate < selectedPeriodStart || expenseDate > selectedPeriodEnd) throw new Error(`Choose an expense date within ${period.label}.`);
      await AdminRevenueService.addExpense({ name: expenseName, amount: Number(expenseAmount), occurredOn: expenseDate });
      setExpenseName(""); setExpenseAmount(""); await load();
    } catch (cause) { setCostError(adminErrorMessage(cause, "Unable to save the expense.")); }
    finally { setCostSaving(false); }
  };
  const saveTax = async () => {
    setCostError(null); setCostSaving(true);
    try {
      await AdminRevenueService.addPercentageTax({ name: taxName, rate: Number(taxRate), taxableBase: profitBeforeTax, periodStart: selectedPeriodStart, periodEnd: selectedPeriodEnd });
      setTaxName(""); setTaxRate(""); await load();
    } catch (cause) { setCostError(adminErrorMessage(cause, "Unable to save the tax.")); }
    finally { setCostSaving(false); }
  };

  const updateMember = (key: string, changes: Partial<DraftMember>) => {
    dirtyRef.current = true;
    setDirty(true);
    setMembers((current) => current.map((member) => member.key === key ? { ...member, ...changes } : member));
  };
  const removeMember = (key: string) => {
    dirtyRef.current = true;
    setDirty(true);
    setMembers((current) => current.length === 1 ? [blankMember()] : current.filter((member) => member.key !== key));
  };
  const save = async () => {
    if (!validSplit) return Alert.alert("Equity split is not valid", "Names must be unique and total equity must equal exactly 100%.");
    setSaving(true);
    try {
      const saved = await AdminRevenueService.saveEquity(members.map((member) => ({ id: member.id, name: member.name, equity_percentage: Number(member.percentage) })));
      setMembers(saved.map(toDraft)); setDirty(false);
      Alert.alert("Equity split saved", "Income distribution now uses this saved split.");
    } catch (cause) {
      const databaseError = cause && typeof cause === "object" && "message" in cause ? String((cause as { message?: unknown }).message || "") : "";
      Alert.alert("Unable to save equity", databaseError || (cause instanceof Error ? cause.message : "Please try again."));
    }
    finally { setSaving(false); }
  };
  const download = () => {
    if (period.error) return Alert.alert("Check report period", period.error);
    if (!validSplit || dirty) return Alert.alert("Save a valid equity split", "The Excel report requires a saved split totaling exactly 100%.");
    try {
      AdminRevenueService.downloadExcel({ periodLabel: period.label, start: period.start, endExclusive: period.endExclusive, payments: selectedPayments, subscriptions: selectedSubscriptions, equity: members.map((member) => ({ id: member.id, name: member.name, equity_percentage: Number(member.percentage) })) });
    } catch (cause) { Alert.alert("Report unavailable", cause instanceof Error ? cause.message : "Unable to create the report."); }
  };

  const viewTabs: { key: RevenueView; label: string; icon: typeof IndianRupee }[] = [
    { key: "total", label: "Total Combined Revenue", icon: IndianRupee },
    { key: "booking", label: "Bookings", icon: ReceiptText },
    { key: "subscription", label: "Subscriptions", icon: Crown },
    { key: "featured", label: "Featured Vendors", icon: Sparkles },
    { key: "costs", label: "Expenses & Taxes", icon: Calculator },
  ];
  const chooseView = (view: RevenueView) => { setActiveView(view); setSource(view === "total" || view === "costs" ? "all" : view); };

  return <DashboardWidget royal={royal} title="Revenue Center" subtitle="Combined revenue, source details, expenses, tax and partner allocation" icon={IndianRupee} onRefresh={() => void load()} allowOverflow>
    <View style={royal ? royalAdminThemeVars : undefined}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 16 }} accessibilityRole="tablist">
      {viewTabs.map((tab) => { const Icon = tab.icon; const selected = activeView === tab.key; return <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => chooseView(tab.key)} className={selected ? "min-h-12 px-4 rounded-xl bg-primary flex-row items-center justify-center" : "min-h-12 px-4 rounded-xl bg-primary/10 flex-row items-center justify-center"}><Icon size={16} color={selected ? "#FFFFFF" : PINK} /><Text className={selected ? "text-white text-xs font-bold ml-2" : "text-primary text-xs font-bold ml-2"}>{tab.label}</Text></Pressable>; })}
    </ScrollView>
    {dashboardPeriod ? <Text className="text-muted-foreground text-xs">Dashboard period: {period.label} · IST receipt dates</Text> : <PeriodFilters mode={mode} setMode={setMode} values={{ day, month, year }} setters={{ setDay, setMonth, setYear }} error={period.error} onRefresh={() => { setLoading(true); void load(); }} />}
    {loading ? <AdminLoadingState label="Loading revenue records…" /> : error ? <AdminErrorState message={error} onRetry={() => { setLoading(true); void load(); }} /> : <>
      {activeView === "total" ? <>
      <View className="flex-row flex-wrap gap-3 mt-4"><Metric label="Total revenue" value={money(combined.net)} /><Metric label="Bookings revenue" value={money(sourceTotals.booking.net)} /><Metric label="Subscription revenue" value={money(sourceTotals.subscription.net)} /><Metric label="Featured vendors" value={money(sourceTotals.featured.net)} /></View>
      <SectionTitle title="Revenue result" subtitle={`${period.label} · verified receipts and recorded company costs`} />
      <View className="bg-background rounded-xl border border-border overflow-hidden">
        <FormulaRow label="Total revenue after payment deductions" value={combined.net} />
        <FormulaRow label="Less: recorded expenses" value={expenses} negative />
        <FormulaRow label="Net revenue before tax" value={profitBeforeTax} strong />
        <FormulaRow label={`Less: recorded tax${dataset.taxes.some((item) => item.is_estimate) ? " (includes estimates)" : ""}`} value={recordedTax} negative />
        <FormulaRow label="Net revenue after tax" value={netAfterTax} strong final />
      </View>
      <Text className="text-muted-foreground text-xs mt-3">Total revenue already excludes recorded refunds, refund reserves, referral allocation and gateway fees. Expenses and tax come only from recorded Finance entries.</Text>
      <SectionTitle title="Equity split" subtitle="A saved split totaling exactly 100% determines every holder’s calculated share" />
      <View className="bg-background rounded-xl border border-border overflow-hidden"><View className="flex-row px-3 py-2 bg-muted/60"><Text className="text-muted-foreground text-metadata font-bold uppercase flex-1">Name</Text><Text className="text-muted-foreground text-metadata font-bold uppercase w-32">Equity percentage</Text><View className="w-11" /></View>{members.map((member) => <View key={member.key} className="flex-row items-center px-3 py-2 border-t border-border"><TextInput value={member.name} maxLength={120} onChangeText={(name) => updateMember(member.key, { name })} editable={!saving} placeholder="Member name" placeholderTextColor="#91868B" className="flex-1 h-11 text-foreground mr-3" /><View className="w-32 h-11 rounded-xl bg-card border border-border flex-row items-center px-3"><TextInput value={member.percentage} onChangeText={(percentage) => updateMember(member.key, { percentage: percentage.replace(/[^0-9.]/g, "") })} editable={!saving} style={{minWidth:0,width:0,flex:1}} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#91868B" className="flex-1 text-foreground" /><Text className="text-muted-foreground">%</Text></View><Pressable disabled={saving} accessibilityLabel={`Remove ${member.name || "member"}`} onPress={() => removeMember(member.key)} className="w-11 h-11 rounded-xl items-center justify-center active:bg-red-500/10" style={({ pressed }) => pressed ? { transform: [{ scale: 0.97 }] } : undefined}><Trash2 size={16} color="#D33B55" /></Pressable></View>)}</View>
      <View className="flex-row flex-wrap items-center gap-3 mt-3"><Pressable disabled={saving} onPress={() => { dirtyRef.current = true; setDirty(true); setMembers((current) => [...current, blankMember()]); }} className="min-h-11 px-4 rounded-xl bg-primary/10 flex-row items-center justify-center"><Plus size={16} color={royal ? royalAdmin.navy : PINK} /><Text className="text-primary text-xs font-bold ml-2">Add member</Text></Pressable><View className={validSplit ? "min-h-11 px-4 rounded-xl bg-emerald-500/10 flex-row items-center justify-center" : "min-h-11 px-4 rounded-xl bg-amber-500/10 flex-row items-center justify-center"}>{validSplit ? <CheckCircle2 size={16} color="#168A5B" /> : <AlertTriangle size={16} color="#B76A00" />}<Text className={validSplit ? "text-emerald-700 text-xs font-bold ml-2" : "text-amber-700 text-xs font-bold ml-2"}>Total {totalEquity.toFixed(2)}%{totalEquity < 100 ? ` · ${(100 - totalEquity).toFixed(2)}% remaining` : totalEquity > 100 ? ` · ${(totalEquity - 100).toFixed(2)}% over` : validSplit ? " · Valid" : " · Check percentages"}</Text></View><Pressable disabled={!validSplit || saving || !dirty} onPress={() => void save()} className={!validSplit || saving || !dirty ? "min-h-11 px-5 rounded-xl bg-primary/35 items-center justify-center ml-auto" : "min-h-11 px-5 rounded-xl bg-primary items-center justify-center ml-auto"}><Text className="text-white text-xs font-bold">{saving ? "Saving…" : dirty ? "Save split" : "Saved"}</Text></Pressable></View>
      {!validPrecision ? <Text className="text-amber-700 text-xs mt-2">Enter equity percentages with up to four decimal places.</Text> : null}
      <SectionTitle title="Partner allocation" subtitle={`Net revenue after expenses and recorded tax · ${period.label}`} />
      <View className="bg-background rounded-xl border border-border overflow-hidden"><View className="flex-row px-3 py-3 bg-muted/60"><TableHeader flex={1.4}>Partner</TableHeader><TableHeader flex={1}>Equity</TableHeader><TableHeader flex={1.2} align="right">Amount</TableHeader></View>{members.map((member, index) => <View key={`income-${member.key}`} className="flex-row px-3 py-3 border-t border-border"><TableCell flex={1.4}>{member.name || "Unnamed"}</TableCell><TableCell flex={1}>{Number(member.percentage || 0).toFixed(2)}%</TableCell><TableCell flex={1.2} align="right">{validSplit ? money(afterTaxAllocations[index].amount) : "—"}</TableCell></View>)}</View>
      <SectionTitle title="Revenue trend" subtitle={`${period.label} · net after payment deductions`} />
      <ChartCard title="Combined revenue" subtitle={`${selectedPayments.length} verified receipt(s)`}><AdminChart type="line" labels={overviewSeries.labels} datasets={[{ label: "Net revenue", data: overviewSeries.values, ...(royal ? { borderColor: royalAdmin.blue, backgroundColor: "rgba(8,120,232,.08)" } : {}) }]} currency /></ChartCard>
      <SectionTitle title="Excel report download" subtitle="All sources, deductions, payment details and saved equity split" />
      <View className="bg-background border border-border rounded-xl p-4 flex-row flex-wrap items-center gap-3"><View className="w-11 h-11 rounded-xl bg-emerald-500/10 items-center justify-center"><Download size={19} color="#168A5B" /></View><View className="flex-1 min-w-52"><Text className="text-foreground font-bold">{period.label}</Text><Text className="text-muted-foreground text-xs mt-1">{selectedPayments.length} received payments · {money(revenue)} combined allocation base{combined.incomplete ? " · Provisional" : ""}</Text></View><Pressable accessibilityRole="button" accessibilityHint={!validSplit || dirty ? "Save a valid equity split before downloading" : "Downloads the selected revenue report"} onPress={download} className={period.error || !validSplit || dirty ? "min-h-11 px-5 rounded-xl bg-emerald-600/60 items-center justify-center" : "min-h-11 px-5 rounded-xl bg-emerald-600 items-center justify-center"} style={({ pressed }) => pressed ? { transform: [{ scale: 0.97 }] } : undefined}><Text className="text-white text-xs font-bold">Download Excel</Text></Pressable></View>
      </> : null}

      {activeView === "booking" ? <SourceList title="Bookings revenue" total={sourceTotals.booking.net} count={bookingRows.length} tabs={[{key:"completed",label:"Completed bookings"},{key:"cancelled",label:"Cancelled bookings"}]} selected={bookingFilter} onSelect={(value) => setBookingFilter(value as typeof bookingFilter)} rows={bookingRows} empty="No bookings in this status for the selected period." /> : null}

      {activeView === "subscription" ? <><SourceMetric title="Subscription revenue" value={sourceTotals.subscription.net} count={selectedSubscriptions.length} /><FilterTabs tabs={[{key:"all",label:"All"},{key:"premium",label:"Premium"},{key:"free",label:"Free"}]} selected={subscriberFilter} onSelect={(value) => setSubscriberFilter(value as typeof subscriberFilter)} />
        <SectionTitle title="Subscribers" subtitle={`${subscriberRows.length} subscriber(s) · select a row for full details`} />
        {subscriberRows.length ? subscriberRows.map((item) => <Pressable key={item.id} accessibilityRole="button" onPress={() => setSelectedSubscriber(item)} className="min-h-16 py-3 border-b border-border flex-row items-center gap-3"><View className="w-10 h-10 rounded-xl bg-primary/10 items-center justify-center"><Crown size={17} color={PINK} /></View><View className="flex-1"><Text className="text-foreground text-sm font-semibold">{item.vendor_name}</Text><Text className="text-muted-foreground text-xs mt-1">{item.plan_name} · {formatDay(revenueDateKey(item.created_at))}</Text></View><Text className="text-primary text-xs font-bold">View details</Text></Pressable>) : <EmptyRows message="No current subscribers match this filter." />}
      </> : null}

      {activeView === "featured" ? <><SourceMetric title="Featured vendors revenue" value={sourceTotals.featured.net} count={featuredRows.length} /><FilterTabs tabs={featuredAreas.map((area) => ({key:area,label:area}))} selected={featuredArea} onSelect={setFeaturedArea} />
        <SectionTitle title="Featured vendors" subtitle={`${visibleFeaturedRows.length} vendor payment(s) in ${featuredArea === "All" ? "all areas" : featuredArea}`} />
        {visibleFeaturedRows.length ? visibleFeaturedRows.map((payment) => <PaymentRow key={payment.id} payment={payment} />) : <EmptyRows message="No featured vendors match this area and period." />}
      </> : null}

      {activeView === "costs" ? <>
        <View className="flex-row flex-wrap gap-3 mt-4"><Metric label="Total expenses" value={money(expenses)} /><Metric label="Total taxes" value={money(recordedTax)} /><Metric label="Net revenue before tax" value={money(profitBeforeTax)} /><Metric label="Net revenue after tax" value={money(netAfterTax)} /></View>
        <Text className="text-muted-foreground text-xs mt-3">Equity is calculated only after both totals above are deducted. Percentage taxes use the selected period’s current net revenue before tax.</Text>
        <FilterTabs tabs={[{key:"expenses",label:"Expenses"},{key:"taxes",label:"Taxes"}]} selected={costTab} onSelect={(value) => { setCostTab(value as typeof costTab); setCostError(null); }} />
        {costError ? <View className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 mt-4"><Text className="text-red-700 text-xs">{costError}</Text></View> : null}

        {costTab === "expenses" ? <>
          <SectionTitle title="Add expense" subtitle="Create a custom recorded expense for the selected reporting period" />
          <View className="bg-background border border-border rounded-xl p-4">
            <View className={width >= 760 ? "flex-row gap-3" : "gap-3"}>
              <Field label="Expense name" value={expenseName} onChangeText={setExpenseName} placeholder="Marketing, rent, salary…" />
              <Field label="Amount" value={expenseAmount} onChangeText={(value) => setExpenseAmount(value.replace(/[^0-9.]/g, ""))} placeholder="0.00" keyboardType="decimal-pad" prefix="₹" />
              <View className="flex-1 min-w-44"><CalendarFilter label="Expense date" value={expenseDate} onChange={setExpenseDate} displayValue={formatDay(expenseDate)} /></View>
            </View>
            <Pressable accessibilityRole="button" disabled={costSaving} onPress={() => void saveExpense()} className={costSaving ? "min-h-12 px-5 rounded-xl bg-primary/40 items-center justify-center mt-4 self-start" : "min-h-12 px-5 rounded-xl bg-primary items-center justify-center mt-4 self-start"}><Text className="text-white text-xs font-bold">{costSaving ? "Saving…" : "Add expense"}</Text></Pressable>
          </View>
          <SectionTitle title="Expense records" subtitle={`${dataset.expenses.length} recorded expense(s) · ${period.label}`} />
          {dataset.expenses.length ? dataset.expenses.map((item) => <View key={item.id} className="min-h-16 py-3 border-b border-border flex-row items-center gap-3"><View className="flex-1"><Text className="text-foreground text-sm font-semibold">{item.label}</Text><Text className="text-muted-foreground text-xs mt-1">{formatDay(item.occurred_on)} · {item.source === "manual" ? "Custom expense" : item.source}</Text></View><Text className="text-red-600 text-sm font-bold">− {money(item.amount)}</Text></View>) : <EmptyRows message="No expenses recorded for this period. Add the first expense above." />}
        </> : <>
          <SectionTitle title="Add percentage tax" subtitle={`Calculated on ${money(Math.max(0, profitBeforeTax))} net revenue before tax for ${period.label}`} />
          <View className="bg-background border border-border rounded-xl p-4">
            <View className={width >= 760 ? "flex-row gap-3" : "gap-3"}>
              <Field label="Tax name" value={taxName} onChangeText={setTaxName} placeholder="GST provision, local tax…" />
              <Field label="Tax percentage" value={taxRate} onChangeText={(value) => setTaxRate(value.replace(/[^0-9.]/g, ""))} placeholder="0.00" keyboardType="decimal-pad" suffix="%" />
              <View className="flex-1 min-w-44 bg-muted/60 border border-border rounded-xl px-4 py-3"><Text className="text-muted-foreground text-xs">Calculated tax</Text><Text className="text-foreground text-lg font-bold mt-1">{money(Math.max(0, profitBeforeTax) * (Number(taxRate) || 0) / 100)}</Text></View>
            </View>
            <Pressable accessibilityRole="button" disabled={costSaving} onPress={() => void saveTax()} className={costSaving ? "min-h-12 px-5 rounded-xl bg-primary/40 items-center justify-center mt-4 self-start" : "min-h-12 px-5 rounded-xl bg-primary items-center justify-center mt-4 self-start"}><Text className="text-white text-xs font-bold">{costSaving ? "Saving…" : "Add tax"}</Text></Pressable>
          </View>
          <SectionTitle title="Tax records" subtitle={`${dataset.taxes.length} recorded tax item(s) · recalculated on current pre-tax revenue`} />
          {dataset.taxes.length ? dataset.taxes.map((item) => { const currentAmount = item.rate_percentage == null ? item.amount : Math.max(0, profitBeforeTax) * item.rate_percentage / 100; return <View key={item.id} className="min-h-16 py-3 border-b border-border flex-row items-center gap-3"><View className="flex-1"><Text className="text-foreground text-sm font-semibold">{item.name}</Text><Text className="text-muted-foreground text-xs mt-1">{item.rate_percentage == null ? "Recorded amount" : `${item.rate_percentage}% of current pre-tax revenue`}{item.is_estimate ? " · Estimate" : ""}</Text></View><Text className="text-red-600 text-sm font-bold">− {money(currentAmount)}</Text></View>; }) : <EmptyRows message="No taxes recorded for this period. Add the first percentage tax above." />}
        </>}
      </> : null}
    </>}
    <SubscriberDetailsModal subscription={selectedSubscriber} payment={selectedSubscriber ? selectedPayments.find((item) => item.source === "subscription" && item.vendor_id === selectedSubscriber.vendor_id) : undefined} onClose={() => setSelectedSubscriber(null)} />
    </View>
  </DashboardWidget>;
}

function PeriodFilters({ mode, setMode, values, setters, error, onRefresh }: any) {
  return <View className="mb-4"><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{(["day", "month", "year"] as FilterMode[]).map((item) => <Pressable key={item} accessibilityRole="tab" accessibilityState={{selected:mode===item}} onPress={() => setMode(item)} className={mode === item ? "px-4 min-h-11 rounded-xl bg-primary items-center justify-center" : "px-4 min-h-11 rounded-xl bg-primary/10 items-center justify-center"}><Text className={mode === item ? "text-white text-xs font-bold" : "text-primary text-xs font-bold"}>{item === "day" ? "Daily" : item === "month" ? "Monthly" : "Yearly"}</Text></Pressable>)}</ScrollView><View className="flex-row flex-wrap items-end gap-3 mt-3">{mode === "day" ? <CalendarFilter label="Date" value={values.day} onChange={setters.setDay} displayValue={formatDay(values.day)} /> : null}{mode === "month" ? <CalendarFilter label="Month" value={`${values.month}-01`} onChange={(value) => setters.setMonth(value.slice(0, 7))} displayValue={formatMonth(values.month)} /> : null}{mode === "year" ? <CalendarFilter label="Year" value={`${values.year}-01-01`} onChange={(value) => setters.setYear(value.slice(0, 4))} displayValue={values.year} /> : null}<Pressable accessibilityLabel="Refresh revenue" onPress={onRefresh} className="w-12 h-12 mb-3 rounded-xl bg-card border border-border items-center justify-center"><RefreshCw size={17} color={PINK} /></Pressable></View>{error ? <Text className="text-red-500 text-xs mt-2">{error}</Text> : null}</View>;
}
function CalendarFilter({ label, value, onChange, displayValue, minimumDate }: { label: string; value: string; onChange: (value: string) => void; displayValue: string; minimumDate?: string }) { return <View className="min-w-44 flex-1"><DateField label={label} value={value} onChange={onChange} displayValue={displayValue} minimumDate={minimumDate} /></View>; }
function Field({label,value,onChangeText,placeholder,keyboardType,prefix,suffix}:{label:string;value:string;onChangeText:(value:string)=>void;placeholder:string;keyboardType?:"decimal-pad";prefix?:string;suffix?:string}) { return <View className="flex-1 min-w-44"><Text className="text-foreground text-xs font-semibold mb-2">{label}</Text><View className="min-h-12 bg-card border border-border rounded-xl px-3 flex-row items-center">{prefix ? <Text className="text-muted-foreground mr-2">{prefix}</Text> : null}<TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#91868B" keyboardType={keyboardType} className="flex-1 text-foreground py-3" />{suffix ? <Text className="text-muted-foreground ml-2">{suffix}</Text> : null}</View></View>; }
function DeductionRow({label,amount}:{label:string;amount:number}) {return <View className="flex-row justify-between gap-3 py-2 border-b border-border"><Text className="text-muted-foreground text-xs flex-1">{label}</Text><Text className="text-foreground text-xs font-semibold">{money(amount)}</Text></View>;}
function FormulaRow({label,value,negative,strong,final}:{label:string;value:number;negative?:boolean;strong?:boolean;final?:boolean}) { return <View className={final ? "flex-row justify-between gap-3 px-4 py-4 bg-primary/5 border-t border-border" : "flex-row justify-between gap-3 px-4 py-3 border-b border-border"}><Text className={strong || final ? "text-foreground text-sm font-bold flex-1" : "text-muted-foreground text-sm flex-1"}>{label}</Text><Text className={negative ? "text-red-600 text-sm font-semibold" : strong || final ? "text-foreground text-sm font-bold" : "text-foreground text-sm font-semibold"}>{negative ? "− " : ""}{money(value)}</Text></View>; }
function Metric({ label, value }: { label: string; value: string }) { return <View className="flex-1 min-w-36 bg-background border border-border rounded-xl p-4"><Text className="text-muted-foreground text-metadata font-semibold">{label}</Text><Text className="text-foreground mt-1" style={typeStyles.metric}>{value}</Text></View>; }
function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) { return <View className="mt-7 mb-3"><Text className="text-foreground font-bold">{title}</Text><Text className="text-muted-foreground text-xs mt-1">{subtitle}</Text></View>; }
function TableHeader({ children, flex, align }: { children: React.ReactNode; flex: number; align?: "right" }) { return <Text className="text-muted-foreground text-caption font-bold uppercase" style={{ flex, textAlign: align }}>{children}</Text>; }
function TableCell({ children, flex, align }: { children: React.ReactNode; flex: number; align?: "right" }) { return <Text className="text-foreground text-xs" numberOfLines={1} style={{ flex, textAlign: align }}>{children}</Text>; }
function ChartCard({ title, subtitle, children, wide }: { title: string; subtitle: string; children: React.ReactNode; wide?: boolean }) { return <View className="bg-background border border-border rounded-xl p-4" style={wide ? { flex: 1, minWidth: 0 } : undefined}><Text className="text-foreground font-bold">{title}</Text><Text className="text-muted-foreground text-metadata mt-1 mb-3">{subtitle}</Text>{children}</View>; }
function FilterTabs({tabs,selected,onSelect}:{tabs:{key:string;label:string}[];selected:string;onSelect:(value:string)=>void}) { return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8,paddingTop:16}} accessibilityRole="tablist">{tabs.map((tab)=><Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{selected:selected===tab.key}} onPress={()=>onSelect(tab.key)} className={selected===tab.key ? "min-h-11 px-4 rounded-xl bg-primary items-center justify-center" : "min-h-11 px-4 rounded-xl bg-primary/10 items-center justify-center"}><Text className={selected===tab.key ? "text-white text-xs font-bold" : "text-primary text-xs font-bold"}>{tab.label}</Text></Pressable>)}</ScrollView>; }
function SourceMetric({title,value,count}:{title:string;value:number;count:number}) { return <View className="flex-row flex-wrap gap-3 mt-4"><Metric label={title} value={money(value)} /><Metric label="Verified records" value={String(count)} /></View>; }
function PaymentRow({payment}:{payment:RevenuePayment}) { return <View className="min-h-16 py-3 border-b border-border flex-row items-center gap-3"><View className="flex-1"><Text className="text-foreground text-sm font-semibold">{payment.vendor_name}</Text><Text className="text-muted-foreground text-xs mt-1">{payment.plan_name} · {payment.area || "Area not specified"} · {formatDay(revenueDateKey(payment.revenue_date))}</Text><Text className="text-muted-foreground text-xs mt-1">{payment.business_status || payment.payment_status}</Text></View><View style={{alignItems:"flex-end"}}><Text className="text-foreground text-sm font-bold">{money(payment.net_amount)}</Text><Text className="text-muted-foreground text-xs mt-1">Gross {money(payment.amount)}</Text></View></View>; }
function EmptyRows({message}:{message:string}) { return <View className="min-h-28 items-center justify-center border border-border rounded-xl bg-background mt-3 px-4"><Text className="text-muted-foreground text-sm text-center">{message}</Text></View>; }
function SourceList({title,total,count,tabs,selected,onSelect,rows,empty}:{title:string;total:number;count:number;tabs:{key:string;label:string}[];selected:string;onSelect:(value:string)=>void;rows:RevenuePayment[];empty:string}) { return <><SourceMetric title={title} value={total} count={count}/><FilterTabs tabs={tabs} selected={selected} onSelect={onSelect}/><SectionTitle title={tabs.find((item)=>item.key===selected)?.label || title} subtitle={`${rows.length} booking(s) in ${count ? "the selected status" : "this period"}`} />{rows.length ? rows.map((payment)=><PaymentRow key={payment.id} payment={payment}/>) : <EmptyRows message={empty}/>}</>; }
function SubscriberDetailsModal({subscription,payment,onClose}:{subscription:NewSubscription|null;payment?:RevenuePayment;onClose:()=>void}) { return <Modal transparent visible={Boolean(subscription)} animationType="fade" onRequestClose={onClose}><View className="flex-1 bg-black/40 items-center justify-center p-4"><View className="w-full max-w-xl bg-background rounded-2xl border border-border p-5"><View className="flex-row items-start gap-3"><View className="w-11 h-11 rounded-xl bg-primary/10 items-center justify-center"><Crown size={19} color={PINK}/></View><View className="flex-1"><Text className="text-foreground text-lg font-bold">{subscription?.vendor_name}</Text><Text className="text-muted-foreground text-xs mt-1">Subscriber details</Text></View><Pressable accessibilityLabel="Close subscriber details" onPress={onClose} className="w-11 h-11 rounded-xl bg-muted items-center justify-center"><X size={18} color="#676E7C"/></Pressable></View><View className="mt-4 border border-border rounded-xl overflow-hidden"><DetailRow label="Plan" value={subscription?.plan_name || "—"}/><DetailRow label="Status" value={subscription?.status || "—"}/><DetailRow label="Access source" value={subscription?.access_source || "—"}/><DetailRow label="Start date" value={subscription?.start_date ? formatDay(revenueDateKey(subscription.start_date)) : "Not recorded"}/><DetailRow label="Expiry date" value={subscription?.expiry_date ? formatDay(revenueDateKey(subscription.expiry_date)) : "Not recorded"}/><DetailRow label="Revenue" value={payment ? money(payment.net_amount) : "No verified payment in period"}/><DetailRow label="Payment method" value={payment?.payment_method || "Not recorded"} last/></View></View></View></Modal>; }
function DetailRow({label,value,last}:{label:string;value:string;last?:boolean}) { return <View className={last ? "flex-row justify-between gap-4 px-4 py-3" : "flex-row justify-between gap-4 px-4 py-3 border-b border-border"}><Text className="text-muted-foreground text-xs flex-1">{label}</Text><Text className="text-foreground text-xs font-semibold text-right flex-1">{value}</Text></View>; }
function blankMember(): DraftMember { return { key: `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: "", percentage: "" }; }
function toDraft(member: EquityMember): DraftMember { return { key: member.id || `member-${member.name}`, id: member.id, name: member.name, percentage: String(member.equity_percentage) }; }
function money(value: number) { return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function monthKey(value: Date) { return revenueDateKey(value.toISOString()).slice(0,7); }
function todayKey(value: Date) { return revenueDateKey(value.toISOString()); }
function formatMonth(value: string) { const date = new Date(`${value}-01T00:00:00Z`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }); }
function formatDay(value: string) { const date = new Date(`${value}T00:00:00Z`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
function monthRange(value: string): Period { const match = /^(\d{4})-(\d{2})$/.exec(value); if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return { start: new Date(0), endExclusive: new Date(0), label: value || "Invalid month", error: "Use month format YYYY-MM." }; const year = Number(match[1]), month = Number(match[2]) - 1; const start = new Date(Date.UTC(year, month, 1)-19800000), endExclusive = new Date(Date.UTC(year, month + 1, 1)-19800000); return { start, endExclusive, label: start.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) }; }
function dateRange(from: string, to: string): Period { const valid = /^\d{4}-\d{2}-\d{2}$/; if (!valid.test(from) || !valid.test(to)) return { start: new Date(0), endExclusive: new Date(0), label: "Invalid date range", error: "Use date format YYYY-MM-DD." }; const start = new Date(`${from}T00:00:00.000+05:30`), end = new Date(`${to}T00:00:00.000+05:30`); if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || revenueDateKey(start.toISOString()) !== from || revenueDateKey(end.toISOString()) !== to || start > end) return { start, endExclusive: end, label: "Invalid date range", error: "Enter real calendar dates with the end on or after the start." }; const endExclusive = new Date(end); endExclusive.setUTCDate(endExclusive.getUTCDate() + 1); return { start, endExclusive, label: `${start.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} – ${end.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` }; }
function resolvePeriod(mode: FilterMode, input: Record<string, string>): Period { if (mode === "day") return dateRange(input.day, input.day); if (mode === "month") return monthRange(input.month); if (!/^\d{4}$/.test(input.year)) return { start: new Date(0), endExclusive: new Date(0), label: input.year || "Invalid year", error: "Use year format YYYY." }; const value = Number(input.year); return { start: new Date(Date.UTC(value, 0, 1)-19800000), endExclusive: new Date(Date.UTC(value + 1, 0, 1)-19800000), label: input.year }; }
function inRange(date: string, period: Period) { const time = Date.parse(date); return !period.error && time >= period.start.getTime() && time < period.endExclusive.getTime(); }
function sumPayments(payments: RevenuePayment[], period: Period) { return payments.filter((payment) => inRange(payment.revenue_date, period)).reduce((sum, payment) => sum + payment.net_amount, 0); }
function series<T>(period: Period, items: T[], dateOf: (item: T) => string, valueOf: (item: T) => number) { const daily = (period.endExclusive.getTime() - period.start.getTime()) / 86_400_000 <= 92; const labels: string[] = [], keys: string[] = []; const cursor = new Date(period.start); while (cursor < period.endExclusive && labels.length < 400) { const key = daily ? revenueDateKey(cursor.toISOString()) : revenueDateKey(cursor.toISOString()).slice(0, 7); keys.push(key); labels.push(daily ? cursor.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : cursor.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" })); if (daily) cursor.setUTCDate(cursor.getUTCDate() + 1); else { const key=revenueDateKey(cursor.toISOString()); cursor.setTime(Date.UTC(Number(key.slice(0,4)),Number(key.slice(5,7)),1)-19800000); } } const values = keys.map((key) => items.filter((item) => revenueDateKey(dateOf(item)).slice(0, daily ? 10 : 7) === key).reduce((sum, item) => sum + valueOf(item), 0)); return { labels, values }; }
