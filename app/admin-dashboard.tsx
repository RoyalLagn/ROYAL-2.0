import React from "react";
import { RefreshControl, ScrollView, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AdminFooter from "@/components/AdminFooter";
import { AdminDashboardProvider, useAdminDashboard } from "@/context/AdminDashboardContext";
import { DashboardHeader } from "@/components/admin/dashboard/DashboardHeader";
import { StatisticsGrid } from "@/components/admin/dashboard/StatisticsGrid";
import {
  DashboardEmpty,
} from "@/components/admin/dashboard/DashboardStates";
import { DashboardWidget } from "@/components/admin/dashboard/DashboardWidget";
import { PendingTasks } from "@/components/admin/dashboard/PendingTasks";
import { LayoutGrid, ListTodo } from "lucide-react-native";
import { ResponsiveContainer } from "@/components/responsive/ResponsiveContainer";
import { ResponsiveSection } from "@/components/responsive/ResponsiveSection";
import { DashboardRevenueOverview } from "@/components/admin/dashboard/DashboardRevenueOverview";
import { useAppTheme } from "@/components/ThemeProvider";

function DashboardContent() {
  const { snapshot, loading, refreshing, refresh, period, periodStatistics, periodLoading } = useAdminDashboard();
  const { colorScheme } = useAppTheme();
  const { width } = useWindowDimensions();
  const statistics = periodStatistics?.data;
  const desktop = width >= 1120;
  const updatedAt = snapshot?.loadedAt ?? Date.now();
  const royal = colorScheme !== "dark";
  return (
    <SafeAreaView className={royal ? undefined : "flex-1 bg-background"} style={{ flex: 1, backgroundColor: royal ? "#F5F8FC" : undefined }} edges={["top", "left", "right"]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        // Native momentum keeps the admin workspace feeling deliberate on
        // touch devices while the content remains a normal, accessible scroll.
        decelerationRate="normal"
        contentContainerStyle={{ paddingBottom: 72 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      >
        <DashboardHeader royal={royal} refreshing={refreshing} onRefresh={() => void refresh()} />

        <ResponsiveContainer style={{ maxWidth: 1600, alignSelf: "center" }}>
          <ResponsiveSection style={{ zIndex: 10 }}>
            <DashboardRevenueOverview
              period={period}
              operationalOverview={<View className={desktop ? "flex-row gap-4 items-start" : "gap-4"}>
                <View style={{ flex: 1, minWidth: 0 }}><DashboardWidget royal={royal} title="Platform Overview" subtitle={`${period.label} · Updated ${new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`} icon={LayoutGrid} loading={periodLoading} error={periodStatistics?.error} onRefresh={() => void refresh()}>{statistics ? <StatisticsGrid statistics={statistics} royal={royal} /> : <DashboardEmpty message="Statistics are currently unavailable." />}</DashboardWidget></View>
                <View style={{ flex: 1, minWidth: 0 }}><DashboardWidget royal={royal} title="Pending Tasks" subtitle="Current administrator workload" icon={ListTodo} loading={loading && !snapshot} error={snapshot?.statistics.error || snapshot?.health.error} onRefresh={() => void refresh()}>{snapshot?.statistics.data ? <PendingTasks statistics={snapshot.statistics.data} royal={royal} /> : <DashboardEmpty message="Tasks are unavailable." />}</DashboardWidget></View>
              </View>}
            />
          </ResponsiveSection>
        </ResponsiveContainer>
      </ScrollView>
      <AdminFooter activeTab="dashboard" />
    </SafeAreaView>
  );
}

export default function AdminDashboard() {
  return (
    <AdminDashboardProvider>
      <DashboardContent />
    </AdminDashboardProvider>
  );
}
