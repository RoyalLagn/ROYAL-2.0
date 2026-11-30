import React, { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View, type DimensionValue } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, Banknote, CheckCircle2, Clock3, Copy, Gift, RefreshCw, ShieldCheck, Users } from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import AdminFooter from "@/components/AdminFooter";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminState";
import { ResponsiveContainer } from "@/components/responsive/ResponsiveContainer";
import { AdminUserService, type AdminPublicUser } from "@/services/adminUsers";
import { adminErrorMessage } from "@/services/adminErrors";
import { ReferralCommissionService, type ReferralDashboardData } from "@/services/referralCommission";
import { adminPalette } from "@/theme";

export default function AdminUserReferral() {
  const router = useRouter();
  const { userId } = useLocalSearchParams<{ userId?: string }>();
  const { width } = useWindowDimensions();
  const [user, setUser] = useState<AdminPublicUser | null>(null);
  const [data, setData] = useState<ReferralDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    if (!userId) {
      setError("A customer was not selected.");
      setLoading(false);
      return;
    }
    if (refresh) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const [profile, referral] = await Promise.all([
        AdminUserService.get(userId),
        ReferralCommissionService.getReferralDashboardData(userId),
      ]);
      setUser(profile);
      setData(referral);
    } catch (reason) {
      setError(adminErrorMessage(reason, "Unable to load this customer's referral dashboard."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 72 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={adminPalette.brand} />}
      >
        <ResponsiveContainer>
          <AdminPageHeader
            title={user ? `${user.full_name}'s Referral Dashboard` : "Customer Referral Dashboard"}
            subtitle="Read-only admin view — customer login is not required"
            action={<View className="flex-row gap-2"><Pressable accessibilityRole="button" accessibilityLabel="Back to users" onPress={() => router.replace("/AdminUsers" as never)} className="min-w-11 min-h-11 px-3 rounded-xl border border-border bg-card flex-row items-center justify-center gap-2"><ArrowLeft size={18} className="text-primary" /><Text className="text-foreground text-xs font-bold">Users</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Refresh referral dashboard" onPress={() => void load(true)} className="w-11 h-11 rounded-xl border border-border bg-card items-center justify-center"><RefreshCw size={18} className="text-primary" /></Pressable></View>}
          />

          {loading ? <AdminLoadingState label="Loading referral activity…" /> : error ? <AdminErrorState message={error} onRetry={() => void load()} /> : !data ? <AdminEmptyState title="Referral profile unavailable" message="This customer does not have referral activity yet." /> : (
            <View className="gap-4">
              <View className="bg-card border border-border rounded-2xl p-4 flex-row items-start gap-3">
                <View className="w-11 h-11 rounded-xl bg-primary/10 items-center justify-center"><ShieldCheck size={20} className="text-primary" /></View>
                <View className="flex-1 min-w-0"><Text className="text-foreground font-bold">Secure admin access</Text><Text className="text-muted-foreground text-xs leading-5 mt-1">You are viewing this customer's referral account with your admin session. No customer impersonation or account mutation is performed.</Text></View>
              </View>

              <View className="flex-row flex-wrap gap-3">
                <Metric label="Available balance" value={money(data.profile.earnedBalance)} icon={Banknote} basis={width < 700 ? "47%" : "23%"} />
                <Metric label="Pending earnings" value={money(data.profile.pendingEarnings)} icon={Clock3} basis={width < 700 ? "47%" : "23%"} />
                <Metric label="Paid out" value={money(data.profile.totalPaidOut)} icon={CheckCircle2} basis={width < 700 ? "47%" : "23%"} />
                <Metric label="Successful referrals" value={String(data.profile.successfulReferrals)} icon={Users} basis={width < 700 ? "47%" : "23%"} />
              </View>

              <View className="bg-card border border-border rounded-2xl p-4 gap-3">
                <Text className="text-foreground text-lg font-bold">Referral identity</Text>
                <InfoRow label="Referral code" value={data.profile.referralCode} copy />
                <InfoRow label="Referral link" value={data.profile.referralUrl} copy />
                <InfoRow label="Total referrals" value={String(data.profile.totalReferrals)} />
                <InfoRow label="Reserved for withdrawal" value={money(data.profile.reservedBalance)} />
              </View>

              <View className="bg-card border border-border rounded-2xl p-4">
                <Text className="text-foreground text-lg font-bold">Payout destination</Text>
                {data.paymentDestination ? <View className="mt-3 gap-2"><InfoRow label="Beneficiary" value={data.paymentDestination.beneficiaryName} /><InfoRow label="UPI ID" value={data.paymentDestination.upiId} /><InfoRow label="Mobile" value={data.paymentDestination.mobile || "Not provided"} /><InfoRow label="Verification status" value={pretty(data.paymentDestination.status)} /></View> : <Text className="text-muted-foreground text-xs mt-2">No payout destination added.</Text>}
              </View>

              <View className="bg-card border border-border rounded-2xl p-4">
                <Text className="text-foreground text-lg font-bold">Commission history</Text>
                {!data.commissions.length ? <Text className="text-muted-foreground text-xs mt-2">No referral commissions yet.</Text> : <View className="mt-3 gap-2">{data.commissions.map((item) => <HistoryRow key={item.id} title={item.ticketId || `Booking ${item.bookingId}`} detail={`${pretty(item.status)} · ${pretty(item.payoutStatus)}`} amount={money(item.referrerReward)} date={item.createdAt} />)}</View>}
              </View>

              <View className="bg-card border border-border rounded-2xl p-4">
                <Text className="text-foreground text-lg font-bold">Withdrawal history</Text>
                {!data.payoutRequests.length ? <Text className="text-muted-foreground text-xs mt-2">No withdrawal requests yet.</Text> : <View className="mt-3 gap-2">{data.payoutRequests.map((item) => <HistoryRow key={item.id} title={item.beneficiaryName} detail={pretty(item.status)} amount={money(item.amount)} date={item.requestedAt} />)}</View>}
              </View>
            </View>
          )}
        </ResponsiveContainer>
      </ScrollView>
      <AdminFooter />
    </SafeAreaView>
  );
}

function Metric({ label, value, icon: Icon, basis }: { label: string; value: string; icon: typeof Gift; basis: DimensionValue }) {
  return <View className="bg-card border border-border rounded-2xl p-4 min-h-28" style={{ flexBasis: basis, flexGrow: 1 }}><View className="w-9 h-9 rounded-xl bg-primary/10 items-center justify-center"><Icon size={18} className="text-primary" /></View><Text className="text-foreground text-xl font-bold mt-3">{value}</Text><Text className="text-muted-foreground text-caption mt-1">{label}</Text></View>;
}

function InfoRow({ label, value, copy = false }: { label: string; value: string; copy?: boolean }) {
  return <View className="bg-background border border-border rounded-xl p-3 flex-row items-center gap-3"><View className="flex-1 min-w-0"><Text className="text-muted-foreground text-caption font-semibold">{label}</Text><Text className="text-foreground text-xs font-bold mt-1" selectable>{value}</Text></View>{copy ? <Pressable accessibilityRole="button" accessibilityLabel={`Copy ${label}`} onPress={() => void Clipboard.setStringAsync(value)} className="w-11 h-11 rounded-xl items-center justify-center hover:bg-muted"><Copy size={17} className="text-primary" /></Pressable> : null}</View>;
}

function HistoryRow({ title, detail, amount, date }: { title: string; detail: string; amount: string; date: string }) {
  return <View className="bg-background border border-border rounded-xl p-3 flex-row items-center gap-3"><View className="flex-1 min-w-0"><Text className="text-foreground text-xs font-bold" numberOfLines={1}>{title}</Text><Text className="text-muted-foreground text-caption mt-1">{detail} · {formatDate(date)}</Text></View><Text className="text-primary text-sm font-bold">{amount}</Text></View>;
}

const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(value || 0));
const pretty = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
const formatDate = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); };
