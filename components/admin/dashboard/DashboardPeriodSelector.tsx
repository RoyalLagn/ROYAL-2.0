import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAdminDashboard } from '@/context/AdminDashboardContext';
import { DateField } from '@/components/admin/crm/ui/DateField';
import type { DashboardPeriodMode } from '@/lib/adminDashboardPeriod';
export function DashboardPeriodSelector() {
  const {periodMode, setPeriodMode, periodDay, setPeriodDay, period} = useAdminDashboard();
  return <View className="bg-card border border-border rounded-2xl p-4 gap-3">
    <Text className="text-foreground font-bold">Dashboard period</Text>
    <View className="flex-row flex-wrap gap-2" accessibilityRole="tablist">
      {(['daily','monthly','yearly'] as DashboardPeriodMode[]).map(mode => <Pressable key={mode} accessibilityRole="tab" accessibilityLabel={`${mode} dashboard period`} accessibilityState={{selected: periodMode === mode}} onPress={() => setPeriodMode(mode)} className={periodMode === mode ? 'bg-primary rounded-xl px-4 min-h-11 items-center justify-center' : 'bg-primary/10 rounded-xl px-4 min-h-11 items-center justify-center'}><Text className={periodMode === mode ? 'text-white font-bold' : 'text-primary font-bold'}>{mode[0].toUpperCase()+mode.slice(1)}</Text></Pressable>)}
    </View>
    <DateField label="Select period date" value={periodDay} onChange={setPeriodDay} displayValue={period.label} />
    <Text className="text-muted-foreground text-xs">IST · Bookings by entry date; registrations and reviews by creation date; revenue by payment receipt date. Categories and Pending Tasks show the current workload.</Text>
  </View>;
}
