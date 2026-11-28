import type { DashboardPeriod } from "@/lib/adminDashboardPeriod";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { AlertTriangle, CheckCircle2, Download, IndianRupee, Plus, RefreshCw, Trash2 } from "lucide-react-native";
import { DashboardWidget } from "@/components/admin/dashboard/DashboardWidget";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import AdminChart from "@/components/admin/revenue/AdminChart";
import { AdminRevenueService, type EquityMember, type RevenueDataset, type RevenuePayment } from "@/services/adminRevenueService";
import { allocateEquity, revenueDateKey, REVENUE_SOURCES, summarizeRevenue, type RevenueSource } from "@/lib/adminRevenue";
import { adminPalette } from "@/theme";
import { DateField } from "@/components/admin/crm/ui/DateField";
import { typeStyles } from "@/constants/typography";
import { royalAdmin, royalAdminThemeVars } from "@/components/admin/dashboard/adminDashboardTheme";

type FilterMode = "month" | "year" | "month_range" | "date_range";
type DraftMember = { key: string; id?: string; name: string; percentage: string };
type Period = { start: Date; endExclusive: Date; label: string; error?: string };
const PINK = adminPalette.brand;

export function EquityRevenueDashboard({ royal = false, dashboardPeriod }: { royal?: boolean; dashboardPeriod?: DashboardPeriod }) {
  const now = new Date();
  const currentMonth = monthKey(now);
  const previousMonth = new Date(Date.UTC(Number(currentMonth.slice(0,4)),Number(currentMonth.slice(5,7))-2,1)).toISOString().slice(0,7);
  const [source, setSource] = useState<RevenueSource | "all">("all");
  const [mode, setMode] = useState<FilterMode>("month");
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentMonth.slice(0,4));
  const [fromMonth, setFromMonth] = useState(currentMonth);
  const [toMonth, setToMonth] = useState(currentMonth);
  const [fromDate, setFromDate] = useState(`${currentMonth}-01`);
  const [toDate, setToDate] = useState(todayKey(now));
  const [compareA, setCompareA] = useState(currentMonth);
  const [compareB, setCompareB] = useState(previousMonth);
  const [members, setMembers] = useState<DraftMember[]>([]);
  const [dirty, setDirty] = useState(false);
  const [dataset, setDataset] = useState<RevenueDataset>({ payments: [], subscriptions: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const loadSequence = useRef(0);
  const { width } = useWindowDimensions();
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  const period: Period = useMemo(() => dashboardPeriod ?? resolvePeriod(mode, { month, year, fromMonth, toMonth, fromDate, toDate }), [dashboardPeriod, fromDate, fromMonth, mode, month, toDate, toMonth, year]);
  const compareRangeA = useMemo(() => monthRange(compareA), [compareA]);
  const compareRangeB = useMemo(() => monthRange(compareB), [compareB]);
  const windowRange = useMemo(() => {
    const ranges = [period, compareRangeA, compareRangeB].filter((item) => !item.error);
    return {
      start: new Date(Math.min(...ranges.map((item) => item.start.getTime()))),
      endExclusive: new Date(Math.max(...ranges.map((item) => item.endExclusive.getTime()))),
    };
  }, [compareRangeA, compareRangeB, period]);

  const load = useCallback(async () => {
    const requestSequence = ++loadSequence.current;
    if (period.error || compareRangeA.error || compareRangeB.error) { setLoading(false); return; }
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
  }, [compareRangeA.error, compareRangeB.error, period.error, windowRange.endExclusive, windowRange.start]);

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

  return <DashboardWidget royal={royal} title="Equity Split & Revenue" subtitle="Subscription, booking commission and featured revenue with combined equity allocation" icon={IndianRupee} onRefresh={() => void load()} allowOverflow>
    <View style={royal ? royalAdminThemeVars : undefined}>
    {dashboardPeriod ? <Text className="text-muted-foreground text-xs">Dashboard period: {period.label} · IST receipt dates</Text> : <PeriodFilters mode={mode} setMode={setMode} values={{ month, year, fromMonth, toMonth, fromDate, toDate }} setters={{ setMonth, setYear, setFromMonth, setToMonth, setFromDate, setToDate }} error={period.error} onRefresh={() => { setLoading(true); void load(); }} />}
    {loading ? <AdminLoadingState label="Loading revenue records…" /> : error ? <AdminErrorState message={error} onRetry={() => { setLoading(true); void load(); }} /> : <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 16 }} accessibilityRole="tablist">
        {[{key:"all" as const,label:"All Revenue"},...REVENUE_SOURCES].map(tab => <Pressable key={tab.key}
          accessibilityRole="tab" accessibilityState={{selected:source===tab.key}} aria-selected={source===tab.key} accessibilityLabel={tab.label}
          onPress={() => setSource(tab.key)} className={source===tab.key ? "px-4 min-h-12 rounded-xl bg-primary items-center justify-center" : "px-4 min-h-12 rounded-xl bg-primary/10 items-center justify-center"}>
          <Text className={source===tab.key ? "text-white text-xs font-bold" : "text-primary text-xs font-bold"}>{tab.label}</Text>
        </Pressable>)}
      </ScrollView>
      <View className="flex-row flex-wrap gap-3"><Metric label="Gross collections" value={money(summary.gross)} /><Metric label={summary.incomplete ? "Net for equity · Provisional" : "Net for equity"} value={money(summary.net)} /><Metric label="Received payments" value={String(summary.count)} /></View>
      <View className="mt-4">
        <DeductionRow label="Completed refunds" amount={summary.refunds} />
        <DeductionRow label="Pending / failed refund reserve" amount={summary.refundReserve} />
        <DeductionRow label="Referral allocation" amount={summary.referrals} />
        <DeductionRow label={`Recorded gateway fees (GST included)${summary.missingFees ? ` · ${summary.missingFees} unavailable` : ""}`} amount={summary.gatewayFees} />
      </View>
      <Text className="text-muted-foreground text-xs mt-3">Net for equity = collections − refunds − refund reserves − referral allocation − recorded gateway fees. Before operating expenses and company taxes.</Text>
      <Text className="text-muted-foreground text-xs mt-1">Receipts dated in {period.label} (IST); deductions reflect their latest recorded status. {summary.incomplete ? `${summary.incomplete} payment record(s) need review; unknown costs are not confirmed as zero.` : "All shown deductions are based on recorded payment details."}</Text>
      {source === "all" ? <>
        <SectionTitle title="Revenue by source" subtitle="Source totals add up to the combined net used for equity allocation" />
        {width < 700 ? <View>
          {REVENUE_SOURCES.map(item => {const total=summarizeRevenue(selectedPayments.filter(payment=>payment.source===item.key));return <View key={item.key} className="py-3 border-b border-border">
            <View className="flex-row justify-between gap-3"><Text className="text-foreground text-sm font-semibold flex-1">{item.label}</Text><Text className="text-foreground text-sm font-semibold">{money(total.net)}{total.incomplete ? " *" : ""}</Text></View>
            <Text className="text-muted-foreground text-xs mt-1">Gross {money(total.gross)} · Deductions {money(total.gross-total.net)}</Text>
          </View>;})}
          <View className="flex-row justify-between gap-3 py-3"><Text className="text-foreground text-sm font-bold">Combined net</Text><Text className="text-foreground text-sm font-bold">{money(combined.net)}</Text></View>
        </View> : <ScrollView horizontal><View style={{minWidth:700,flex:1}}>
          <View className="flex-row py-3 border-b border-border"><TableHeader flex={1.8}>Source</TableHeader><TableHeader flex={1} align="right">Gross</TableHeader><TableHeader flex={1.2} align="right">Deductions</TableHeader><TableHeader flex={1.3} align="right">Net for equity</TableHeader></View>
          {REVENUE_SOURCES.map(item => {const total=summarizeRevenue(selectedPayments.filter(payment=>payment.source===item.key));return <View key={item.key} className="flex-row py-3 border-b border-border"><TableCell flex={1.8}>{item.label}</TableCell><TableCell flex={1} align="right">{money(total.gross)}</TableCell><TableCell flex={1.2} align="right">{money(total.gross-total.net)}</TableCell><TableCell flex={1.3} align="right">{money(total.net)}{total.incomplete ? " *" : ""}</TableCell></View>;})}
          <View className="flex-row py-3"><TableCell flex={1.8}>Combined total</TableCell><TableCell flex={1} align="right">{money(combined.gross)}</TableCell><TableCell flex={1.2} align="right">{money(combined.gross-combined.net)}</TableCell><TableCell flex={1.3} align="right">{money(combined.net)}</TableCell></View>
        </View></ScrollView>}
      </> : null}

      <SectionTitle title="Equity split" subtitle="A saved split totaling exactly 100% determines every holder’s calculated share" />
      <View className="bg-background rounded-xl border border-border overflow-hidden"><View className="flex-row px-3 py-2 bg-muted/60"><Text className="text-muted-foreground text-metadata font-bold uppercase flex-1">Name</Text><Text className="text-muted-foreground text-metadata font-bold uppercase w-32">Equity percentage</Text><View className="w-11" /></View>{members.map((member) => <View key={member.key} className="flex-row items-center px-3 py-2 border-t border-border"><TextInput value={member.name} maxLength={120} onChangeText={(name) => updateMember(member.key, { name })} editable={!saving} placeholder="Member name" placeholderTextColor="#91868B" className="flex-1 h-11 text-foreground mr-3" /><View className="w-32 h-11 rounded-xl bg-card border border-border flex-row items-center px-3"><TextInput value={member.percentage} onChangeText={(percentage) => updateMember(member.key, { percentage: percentage.replace(/[^0-9.]/g, "") })} editable={!saving} style={{minWidth:0,width:0,flex:1}} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#91868B" className="flex-1 text-foreground" /><Text className="text-muted-foreground">%</Text></View><Pressable disabled={saving} accessibilityLabel={`Remove ${member.name || "member"}`} onPress={() => removeMember(member.key)} className="w-11 h-11 rounded-xl items-center justify-center active:bg-red-500/10" style={({ pressed }) => pressed ? { transform: [{ scale: 0.97 }] } : undefined}><Trash2 size={16} color="#D33B55" /></Pressable></View>)}</View>
      <View className="flex-row flex-wrap items-center gap-3 mt-3"><Pressable disabled={saving} onPress={() => { dirtyRef.current = true; setDirty(true); setMembers((current) => [...current, blankMember()]); }} className="min-h-11 px-4 rounded-xl bg-primary/10 flex-row items-center justify-center"><Plus size={16} color={royal ? royalAdmin.navy : PINK} /><Text className="text-primary text-xs font-bold ml-2">Add member</Text></Pressable><View className={validSplit ? "min-h-11 px-4 rounded-xl bg-emerald-500/10 flex-row items-center justify-center" : "min-h-11 px-4 rounded-xl bg-amber-500/10 flex-row items-center justify-center"}>{validSplit ? <CheckCircle2 size={16} color="#168A5B" /> : <AlertTriangle size={16} color="#B76A00" />}<Text className={validSplit ? "text-emerald-700 text-xs font-bold ml-2" : "text-amber-700 text-xs font-bold ml-2"}>Total {totalEquity.toFixed(2)}%{totalEquity < 100 ? ` · ${(100 - totalEquity).toFixed(2)}% remaining` : totalEquity > 100 ? ` · ${(totalEquity - 100).toFixed(2)}% over` : validSplit ? " · Valid" : " · Check percentages"}</Text></View><Pressable disabled={!validSplit || saving || !dirty} onPress={() => void save()} className={!validSplit || saving || !dirty ? "min-h-11 px-5 rounded-xl bg-primary/35 items-center justify-center ml-auto" : "min-h-11 px-5 rounded-xl bg-primary items-center justify-center ml-auto"}><Text className="text-white text-xs font-bold">{saving ? "Saving…" : dirty ? "Save split" : "Saved"}</Text></Pressable></View>

      {!validPrecision ? <Text className="text-amber-700 text-xs mt-2">Enter equity percentages with up to four decimal places.</Text> : null}
      <SectionTitle title="Combined income allocation" subtitle={`${dirty ? "Unsaved split preview" : "Saved equity split"} · All three revenue sources · ${period.label}`} />
      <Text className="text-muted-foreground text-xs mb-3">Allocation base: {money(revenue)}{combined.incomplete ? " · Provisional until payment details are complete" : ""}. Calculated shares only; no money is transferred. {combined.net < 0 ? "The period has a net loss, so no positive income is allocated." : ""}</Text>
      <View className="bg-background rounded-xl border border-border overflow-hidden"><View className="flex-row px-3 py-3 bg-muted/60"><TableHeader flex={1.4}>Name</TableHeader><TableHeader flex={1}>Equity</TableHeader><TableHeader flex={1.2} align="right">Calculated income</TableHeader></View>{members.map((member) => <View key={`income-${member.key}`} className="flex-row px-3 py-3 border-t border-border"><TableCell flex={1.4}>{member.name || "Unnamed"}</TableCell><TableCell flex={1}>{Number(member.percentage || 0).toFixed(2)}%</TableCell><TableCell flex={1.2} align="right">{validSplit ? money(allocations[members.indexOf(member)].amount) : "—"}</TableCell></View>)}</View>

      <View className={width >= 980 ? "flex-row gap-4 mt-6" : "gap-4 mt-6"}><ChartCard title="Net revenue overview" subtitle={`${sourceLabel} · ${period.label}`} wide={width >= 980}><AdminChart type="line" labels={overviewSeries.labels} datasets={[{ label: "Net for equity", data: overviewSeries.values, ...(royal ? { borderColor: royalAdmin.blue, backgroundColor: "rgba(8,120,232,.08)" } : {}) }]} currency /></ChartCard><ChartCard title="New subscription trend" subtitle={`${selectedSubscriptions.length} created in selected period`} wide={width >= 980}><AdminChart type="line" labels={subscriptionSeries.labels} datasets={[{ label: "New subscriptions", data: subscriptionSeries.values, borderColor: royal ? royalAdmin.gold : "#C58A22", backgroundColor: royal ? "rgba(197,138,24,.12)" : "rgba(197,138,34,.18)" }]} /></ChartCard></View>

      <SectionTitle title="Revenue comparison" subtitle="Compare any two calendar months" />
      <View className="flex-row flex-wrap gap-3 mb-3"><CalendarFilter label="Month A" value={`${compareA}-01`} onChange={(value) => setCompareA(value.slice(0, 7))} displayValue={formatMonth(compareA)} /><CalendarFilter label="Month B" value={`${compareB}-01`} onChange={(value) => setCompareB(value.slice(0, 7))} displayValue={formatMonth(compareB)} /></View>
      {compareRangeA.error || compareRangeB.error ? <Text className="text-red-500 text-xs mb-3">{compareRangeA.error || compareRangeB.error}</Text> : <ChartCard title={`${compareRangeA.label} vs ${compareRangeB.label}`} subtitle={`${sourceLabel} · Net for equity`}><AdminChart type="bar" labels={[compareRangeA.label, compareRangeB.label]} datasets={[{ label: "Net for equity", data: comparisonValues }]} currency height={220} /></ChartCard>}

      <SectionTitle title={`${sourceLabel} receipts`} subtitle={`Latest ${Math.min(visiblePayments.length,10)} of ${visiblePayments.length} · Full details in the all-source Excel report`} />
      {visiblePayments.length === 0 ? <Text className="text-muted-foreground text-sm py-4">No received payments for this source and period. Pending and failed attempts are excluded.</Text> : [...visiblePayments].sort((a,b)=>b.revenue_date.localeCompare(a.revenue_date)).slice(0,10).map(payment => <View key={payment.id} className="py-3 border-b border-border flex-row gap-3">
        <View className="flex-1"><Text className="text-foreground text-sm font-semibold">{payment.vendor_name}</Text><Text className="text-muted-foreground text-xs mt-1">{payment.plan_name} · {formatDay(revenueDateKey(payment.revenue_date))}</Text>{payment.issues.length ? <Text className="text-amber-700 text-xs mt-1">{payment.issues.join(" · ")}</Text> : null}</View>
        <View style={{alignItems:"flex-end"}}><Text className="text-foreground text-sm font-semibold">{money(payment.net_amount)}</Text><Text className="text-muted-foreground text-xs mt-1">Gross {money(payment.amount)}</Text></View>
      </View>)}

      <SectionTitle title="Excel report download" subtitle="All sources: gross, deductions, net, equity allocation and payment details" />
      <View className="bg-background border border-border rounded-xl p-4 flex-row flex-wrap items-center gap-3"><View className="w-11 h-11 rounded-xl bg-emerald-500/10 items-center justify-center"><Download size={19} color="#168A5B" /></View><View className="flex-1 min-w-52"><Text className="text-foreground font-bold">{period.label}</Text><Text className="text-muted-foreground text-xs mt-1">{selectedPayments.length} received payments · {money(revenue)} combined allocation base{combined.incomplete ? " · Provisional" : ""}</Text></View><Pressable accessibilityRole="button" accessibilityHint={!validSplit || dirty ? "Save a valid equity split before downloading" : "Downloads the selected revenue report"} onPress={download} className={period.error || !validSplit || dirty ? "min-h-11 px-5 rounded-xl bg-emerald-600/60 items-center justify-center" : "min-h-11 px-5 rounded-xl bg-emerald-600 items-center justify-center"} style={({ pressed }) => pressed ? { transform: [{ scale: 0.97 }] } : undefined}><Text className="text-white text-xs font-bold">Download Excel</Text></Pressable></View>
    </>}
    </View>
  </DashboardWidget>;
}

function PeriodFilters({ mode, setMode, values, setters, error, onRefresh }: any) {
  return <View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{(["month", "year", "month_range", "date_range"] as FilterMode[]).map((item) => <Pressable key={item} onPress={() => setMode(item)} className={mode === item ? "px-4 min-h-11 rounded-xl bg-primary items-center justify-center" : "px-4 min-h-11 rounded-xl bg-primary/10 items-center justify-center"}><Text className={mode === item ? "text-white text-xs font-bold" : "text-primary text-xs font-bold"}>{item === "month_range" ? "Month range" : item === "date_range" ? "Date range" : item.charAt(0).toUpperCase() + item.slice(1)}</Text></Pressable>)}</ScrollView><View className="flex-row flex-wrap items-end gap-3 mt-3">{mode === "month" ? <CalendarFilter label="Month" value={`${values.month}-01`} onChange={(value) => setters.setMonth(value.slice(0, 7))} displayValue={formatMonth(values.month)} /> : null}{mode === "year" ? <CalendarFilter label="Year" value={`${values.year}-01-01`} onChange={(value) => setters.setYear(value.slice(0, 4))} displayValue={values.year} /> : null}{mode === "month_range" ? <><CalendarFilter label="From month" value={`${values.fromMonth}-01`} onChange={(value) => setters.setFromMonth(value.slice(0, 7))} displayValue={formatMonth(values.fromMonth)} /><CalendarFilter label="To month" value={`${values.toMonth}-01`} onChange={(value) => setters.setToMonth(value.slice(0, 7))} displayValue={formatMonth(values.toMonth)} minimumDate={`${values.fromMonth}-01`} /></> : null}{mode === "date_range" ? <><CalendarFilter label="From date" value={values.fromDate} onChange={setters.setFromDate} displayValue={formatDay(values.fromDate)} /><CalendarFilter label="To date" value={values.toDate} onChange={setters.setToDate} displayValue={formatDay(values.toDate)} minimumDate={values.fromDate} /></> : null}<Pressable accessibilityLabel="Refresh revenue" onPress={onRefresh} className="w-12 h-12 mb-3 rounded-xl bg-card border border-border items-center justify-center"><RefreshCw size={17} className="text-primary" /></Pressable></View>{error ? <Text className="text-red-500 text-xs mt-2">{error}</Text> : null}</View>;
}
function CalendarFilter({ label, value, onChange, displayValue, minimumDate }: { label: string; value: string; onChange: (value: string) => void; displayValue: string; minimumDate?: string }) { return <View className="min-w-44 flex-1"><DateField label={label} value={value} onChange={onChange} displayValue={displayValue} minimumDate={minimumDate} /></View>; }
function DeductionRow({label,amount}:{label:string;amount:number}) {return <View className="flex-row justify-between gap-3 py-2 border-b border-border"><Text className="text-muted-foreground text-xs flex-1">{label}</Text><Text className="text-foreground text-xs font-semibold">{money(amount)}</Text></View>;}
function Metric({ label, value }: { label: string; value: string }) { return <View className="flex-1 min-w-36 bg-background border border-border rounded-xl p-4"><Text className="text-muted-foreground text-metadata font-semibold">{label}</Text><Text className="text-foreground mt-1" style={typeStyles.metric}>{value}</Text></View>; }
function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) { return <View className="mt-7 mb-3"><Text className="text-foreground font-bold">{title}</Text><Text className="text-muted-foreground text-xs mt-1">{subtitle}</Text></View>; }
function TableHeader({ children, flex, align }: { children: React.ReactNode; flex: number; align?: "right" }) { return <Text className="text-muted-foreground text-caption font-bold uppercase" style={{ flex, textAlign: align }}>{children}</Text>; }
function TableCell({ children, flex, align }: { children: React.ReactNode; flex: number; align?: "right" }) { return <Text className="text-foreground text-xs" numberOfLines={1} style={{ flex, textAlign: align }}>{children}</Text>; }
function ChartCard({ title, subtitle, children, wide }: { title: string; subtitle: string; children: React.ReactNode; wide?: boolean }) { return <View className="bg-background border border-border rounded-xl p-4" style={wide ? { flex: 1, minWidth: 0 } : undefined}><Text className="text-foreground font-bold">{title}</Text><Text className="text-muted-foreground text-metadata mt-1 mb-3">{subtitle}</Text>{children}</View>; }
function blankMember(): DraftMember { return { key: `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: "", percentage: "" }; }
function toDraft(member: EquityMember): DraftMember { return { key: member.id || `member-${member.name}`, id: member.id, name: member.name, percentage: String(member.equity_percentage) }; }
function money(value: number) { return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function monthKey(value: Date) { return revenueDateKey(value.toISOString()).slice(0,7); }
function todayKey(value: Date) { return revenueDateKey(value.toISOString()); }
function formatMonth(value: string) { const date = new Date(`${value}-01T00:00:00Z`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }); }
function formatDay(value: string) { const date = new Date(`${value}T00:00:00Z`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
function monthRange(value: string): Period { const match = /^(\d{4})-(\d{2})$/.exec(value); if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return { start: new Date(0), endExclusive: new Date(0), label: value || "Invalid month", error: "Use month format YYYY-MM." }; const year = Number(match[1]), month = Number(match[2]) - 1; const start = new Date(Date.UTC(year, month, 1)-19800000), endExclusive = new Date(Date.UTC(year, month + 1, 1)-19800000); return { start, endExclusive, label: start.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) }; }
function dateRange(from: string, to: string): Period { const valid = /^\d{4}-\d{2}-\d{2}$/; if (!valid.test(from) || !valid.test(to)) return { start: new Date(0), endExclusive: new Date(0), label: "Invalid date range", error: "Use date format YYYY-MM-DD." }; const start = new Date(`${from}T00:00:00.000+05:30`), end = new Date(`${to}T00:00:00.000+05:30`); if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || revenueDateKey(start.toISOString()) !== from || revenueDateKey(end.toISOString()) !== to || start > end) return { start, endExclusive: end, label: "Invalid date range", error: "Enter real calendar dates with the end on or after the start." }; const endExclusive = new Date(end); endExclusive.setUTCDate(endExclusive.getUTCDate() + 1); return { start, endExclusive, label: `${start.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} – ${end.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` }; }
function resolvePeriod(mode: FilterMode, input: Record<string, string>): Period { if (mode === "month") return monthRange(input.month); if (mode === "year") { if (!/^\d{4}$/.test(input.year)) return { start: new Date(0), endExclusive: new Date(0), label: input.year || "Invalid year", error: "Use year format YYYY." }; const value = Number(input.year); return { start: new Date(Date.UTC(value, 0, 1)-19800000), endExclusive: new Date(Date.UTC(value + 1, 0, 1)-19800000), label: input.year }; } if (mode === "date_range") return dateRange(input.fromDate, input.toDate); const first = monthRange(input.fromMonth), last = monthRange(input.toMonth); if (first.error || last.error) return { ...first, error: first.error || last.error }; if (first.start >= last.endExclusive) return { ...first, error: "The ending month must be on or after the starting month." }; return { start: first.start, endExclusive: last.endExclusive, label: `${first.label} – ${last.label}` }; }
function inRange(date: string, period: Period) { const time = Date.parse(date); return !period.error && time >= period.start.getTime() && time < period.endExclusive.getTime(); }
function sumPayments(payments: RevenuePayment[], period: Period) { return payments.filter((payment) => inRange(payment.revenue_date, period)).reduce((sum, payment) => sum + payment.net_amount, 0); }
function series<T>(period: Period, items: T[], dateOf: (item: T) => string, valueOf: (item: T) => number) { const daily = (period.endExclusive.getTime() - period.start.getTime()) / 86_400_000 <= 92; const labels: string[] = [], keys: string[] = []; const cursor = new Date(period.start); while (cursor < period.endExclusive && labels.length < 400) { const key = daily ? revenueDateKey(cursor.toISOString()) : revenueDateKey(cursor.toISOString()).slice(0, 7); keys.push(key); labels.push(daily ? cursor.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : cursor.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" })); if (daily) cursor.setUTCDate(cursor.getUTCDate() + 1); else { const key=revenueDateKey(cursor.toISOString()); cursor.setTime(Date.UTC(Number(key.slice(0,4)),Number(key.slice(5,7)),1)-19800000); } } const values = keys.map((key) => items.filter((item) => revenueDateKey(dateOf(item)).slice(0, daily ? 10 : 7) === key).reduce((sum, item) => sum + valueOf(item), 0)); return { labels, values }; }
