import React, { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AdminFooter from "@/components/AdminFooter";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import { DateField } from "@/components/admin/crm/ui/DateField";
import { FinanceTransactions } from "@/components/admin/finance/FinanceTransactions";
import { AdminFinanceService } from "@/services/adminFinanceService";
import { adminErrorMessage } from "@/services/adminErrors";
import { revenueDateKey } from "@/lib/adminRevenue";
import type { FinanceMonthData } from "@/types/adminFinance";

export default function AdminExpenses() {
  const [month, setMonth] = useState(`${revenueDateKey(new Date().toISOString()).slice(0, 7)}-01`);
  const [data, setData] = useState<FinanceMonthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    setError(null);
    try {
      const result = await AdminFinanceService.loadMonth(month);
      if (request === sequence.current) setData(result);
    } catch (cause) { if (request === sequence.current) setError(adminErrorMessage(cause, "Unable to load expenses. Please retry.")); }
  }, [month]);
  const invalidate = useCallback(() => { sequence.current++; }, []);
  useEffect(() => { setData(null); void load(); const unsubscribe = AdminFinanceService.subscribe(() => void load()); return () => { invalidate(); unsubscribe(); }; }, [load, invalidate]);
  return <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
    <AdminPageHeader title="Expenses" subtitle="Record monthly costs used in net revenue and equity distribution" />
    <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100, width: "100%", maxWidth: 1400, alignSelf: "center" }}>
      <View style={{ maxWidth: 420 }}><DateField label="Expense month" value={month} onChange={value => setMonth(`${value.slice(0, 7)}-01`)} displayValue={new Date(`${month}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })} /></View>
      <Text className="text-muted-foreground mb-5">Add workers payments, travelling allowance, recharges, office rent, Wi-Fi, electricity, marketing, or a custom category. Only recorded costs count toward net revenue, on their expense date.</Text>
      {error ? <AdminErrorState message={error} onRetry={() => void load()} /> : !data ? <AdminLoadingState label="Loading expenses…" /> : <FinanceTransactions data={data} direction="expense" onChanged={load} />}
    </ScrollView>
    <AdminFooter activeTab="finance" />
  </SafeAreaView>;
}
