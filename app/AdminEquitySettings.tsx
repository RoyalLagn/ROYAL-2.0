import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, CheckCircle2, Plus, Save, Trash2, Users } from "lucide-react-native";
import { useRouter } from "expo-router";
import AdminFooter from "@/components/AdminFooter";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import { ResponsiveContainer } from "@/components/responsive/ResponsiveContainer";
import { AdminRevenueService, type EquityMember } from "@/services/adminRevenueService";

type DraftMember = { key: string; id?: string; name: string; percentage: string };
const blank = (): DraftMember => ({ key: `new-${Date.now()}-${Math.random()}`, name: "", percentage: "" });

export default function AdminEquitySettings() {
  const router = useRouter();
  const [members, setMembers] = useState<DraftMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const rows = await AdminRevenueService.listEquity();
      setMembers(rows.length ? rows.map((row) => ({ key: row.id || row.name, id: row.id, name: row.name, percentage: String(row.equity_percentage) })) : [blank()]);
      setDirty(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load equity settings."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const total = useMemo(() => members.reduce((sum, member) => sum + (Number(member.percentage) || 0), 0), [members]);
  const scaledTotal = members.reduce((sum, member) => sum + Math.round((Number(member.percentage) || 0) * 10000), 0);
  const names = members.map((member) => member.name.trim().toLowerCase()).filter(Boolean);
  const valid = members.length > 0 && scaledTotal === 1_000_000 && new Set(names).size === members.length && members.every((member) => member.name.trim() && /^\d+(\.\d{0,4})?$/.test(member.percentage) && Number(member.percentage) > 0 && Number(member.percentage) <= 100);
  const update = (key: string, changes: Partial<DraftMember>) => { setDirty(true); setMembers((current) => current.map((item) => item.key === key ? { ...item, ...changes } : item)); };
  const remove = (key: string) => { setDirty(true); setMembers((current) => current.length === 1 ? [blank()] : current.filter((item) => item.key !== key)); };
  const save = async () => {
    if (!valid) return Alert.alert("Check equity split", "Every member needs a unique name and the percentages must total exactly 100%.");
    setSaving(true);
    try {
      const saved = await AdminRevenueService.saveEquity(members.map((item): EquityMember => ({ id: item.id, name: item.name.trim(), equity_percentage: Number(item.percentage) })));
      setMembers(saved.map((row) => ({ key: row.id || row.name, id: row.id, name: row.name, percentage: String(row.equity_percentage) })));
      setDirty(false);
      Alert.alert("Equity split saved", "Dashboard income allocation now uses this split.");
    } catch (cause) { Alert.alert("Unable to save", cause instanceof Error ? cause.message : "Please try again."); }
    finally { setSaving(false); }
  };

  return <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={{ paddingBottom: 72 }}>
      <ResponsiveContainer>
        <AdminPageHeader title="Edit equity" subtitle="Configure the partner split used after expenses and tax" action={<Pressable accessibilityRole="button" accessibilityLabel="Back to settings" onPress={() => router.replace("/AdminSettings" as never)} className="min-h-11 px-3 rounded-xl border border-border bg-card flex-row items-center gap-2"><ArrowLeft size={18} className="text-primary" /><Text className="text-foreground text-xs font-bold">Settings</Text></Pressable>} />
        <View className="bg-card border border-border rounded-2xl p-4 mb-4 flex-row gap-3">
          <View className="w-11 h-11 rounded-xl bg-primary/10 items-center justify-center"><Users size={20} className="text-primary" /></View>
          <View className="flex-1"><Text className="text-foreground font-bold">Combined income allocation</Text><Text className="text-muted-foreground text-xs leading-5 mt-1">The dashboard applies this split only to net revenue after recorded expenses and tax. Percentages must total exactly 100%.</Text></View>
        </View>
        {loading ? <AdminLoadingState label="Loading equity split…" /> : error ? <AdminErrorState message={error} onRetry={() => void load()} /> : <>
          <View className="bg-card border border-border rounded-2xl overflow-hidden">
            <View className="flex-row px-4 py-3 bg-muted/60"><Text className="text-muted-foreground text-caption font-bold flex-1">PARTNER</Text><Text className="text-muted-foreground text-caption font-bold w-36">EQUITY</Text><View className="w-11" /></View>
            {members.map((member) => <View key={member.key} className="flex-row items-center px-4 py-3 border-t border-border gap-3"><TextInput accessibilityLabel="Partner name" value={member.name} onChangeText={(name) => update(member.key, { name })} placeholder="Partner name" placeholderTextColor="#7A8190" className="flex-1 min-h-11 text-foreground" /><View className="w-36 min-h-11 rounded-xl border border-border bg-background px-3 flex-row items-center"><TextInput accessibilityLabel={`Equity percentage for ${member.name || "partner"}`} value={member.percentage} onChangeText={(percentage) => update(member.key, { percentage: percentage.replace(/[^0-9.]/g, "") })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#7A8190" className="flex-1 text-foreground" /><Text className="text-muted-foreground">%</Text></View><Pressable accessibilityRole="button" accessibilityLabel={`Remove ${member.name || "partner"}`} onPress={() => remove(member.key)} className="w-11 h-11 rounded-xl items-center justify-center active:bg-red-500/10"><Trash2 size={17} color="#DC2626" /></Pressable></View>)}
          </View>
          <View className="flex-row flex-wrap items-center gap-3 mt-4">
            <Pressable accessibilityRole="button" onPress={() => { setDirty(true); setMembers((current) => [...current, blank()]); }} className="min-h-11 px-4 rounded-xl bg-primary/10 flex-row items-center gap-2"><Plus size={17} className="text-primary" /><Text className="text-primary text-xs font-bold">Add partner</Text></Pressable>
            <View className={valid ? "min-h-11 px-4 rounded-xl bg-emerald-500/10 flex-row items-center gap-2" : "min-h-11 px-4 rounded-xl bg-amber-500/10 flex-row items-center gap-2"}><CheckCircle2 size={16} color={valid ? "#168A5B" : "#B76A00"} /><Text className={valid ? "text-emerald-700 text-xs font-bold" : "text-amber-700 text-xs font-bold"}>Total {total.toFixed(2)}%</Text></View>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !valid || !dirty || saving }} disabled={!valid || !dirty || saving} onPress={() => void save()} className={!valid || !dirty || saving ? "min-h-11 px-5 rounded-xl bg-primary/35 flex-row items-center gap-2 ml-auto" : "min-h-11 px-5 rounded-xl bg-primary flex-row items-center gap-2 ml-auto"}><Save size={17} color="#FFFFFF" /><Text className="text-white text-xs font-bold">{saving ? "Saving…" : dirty ? "Save split" : "Saved"}</Text></Pressable>
          </View>
        </>}
      </ResponsiveContainer>
    </ScrollView>
    <AdminFooter activeTab="profile" />
  </SafeAreaView>;
}
