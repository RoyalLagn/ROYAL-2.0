import { useSubscription } from "@/context/SubscriptionContext";
import {VendorNetSummary} from "@/components/vendor/VendorNetSummary";
import {expensesForPeriod} from "@/lib/vendorBookingReport";
import { useVendorBookingReport } from "@/hooks/useVendorBookingReport";
import { bookingDate, inVendorPeriod, validVendorPeriod, vendorReportSeries, summarizeVendorBookings, type VendorPeriodMode } from "@/lib/vendorBookingReport";
import { revenueDateKey } from "@/lib/adminRevenue";
import { VendorPeriodSelector, VendorBookingSummary } from "@/components/vendor/VendorBookingSummary";
import AddOfflineBookingModal from "@/components/vendor/AddOfflineBookingModal";
import VendorExpenseEntryModal from "@/components/vendor/VendorExpenseEntryModal";
import React, { useCallback, useMemo, useState } from "react";
import {
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { CalendarPlus, ReceiptText, ShieldAlert } from "lucide-react-native";
import { useAppTheme } from "@/components/ThemeProvider";
import { useVendorWorkspace } from "@/hooks/useVendorWorkspace";
import { getMyFeaturedPlacements, type FeaturedPlacement } from "@/services/featuredVendorPlacements";
import { useVendorNotifications } from "@/context/VendorNotificationContext";
import PageLoader from "@/components/loading/PageLoader";
import AnimatedPressable from "@/components/animated/AnimatedPressable";
import VendorDashboardReveal from "@/components/vendor/VendorDashboardReveal";
import { MotionStagger } from "@/utils/motion";

// CRM Components
import VendorCrmHeroCard from "@/components/vendor/crm/VendorCrmHeroCard";
import VendorCrmPlanCard from "@/components/vendor/crm/VendorCrmPlanCard";
import VendorCrmMetricsGrid from "@/components/vendor/crm/VendorCrmMetricsGrid";
import VendorCrmBookingsChart from "@/components/vendor/crm/VendorCrmBookingsChart";
import VendorCrmStatusDonut from "@/components/vendor/crm/VendorCrmStatusDonut";
import VendorCrmPublicProfile from "@/components/vendor/crm/VendorCrmPublicProfile";
import VendorCrmQuickActions from "@/components/vendor/crm/VendorCrmQuickActions";

const DAY_MS = 86_400_000;

export default function VendorDashboard() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { colorScheme } = useAppTheme();
  const isDark = colorScheme === "dark";
  const isDesktop = width >= 900;
  const pagePad = isDesktop ? 24 : 16;
  const pageGap = isDesktop ? 20 : 16;
  const blockStyle = { width: "100%" as const, maxWidth: "100%" as const, minWidth: 0 };

  const { data, loading, error, refresh } = useVendorWorkspace();
  const subscription = useSubscription();
  const { notifications, markAsRead } = useVendorNotifications();

  // Live Bookings & Placements
  const report = useVendorBookingReport(data.vendor?.id);
  const refreshReport = report.refresh;
  const today = revenueDateKey(new Date().toISOString());
  const [periodMode, setPeriodMode] = useState<VendorPeriodMode>("monthly");
  const [periodKey, setPeriodKey] = useState(today.slice(0,7));
  const [showOffline, setShowOffline] = useState(false);
  const [showExpense, setShowExpense] = useState(false);
  const [featuredPlacements, setFeaturedPlacements] = useState<FeaturedPlacement[]>([]);
  const vendorBookings = useMemo(() => report.bookings.filter(b => inVendorPeriod(bookingDate(b), periodMode, periodKey)), [report.bookings, periodMode, periodKey]);
  const periodValid = validVendorPeriod(periodMode, periodKey);
  const reportReady = periodValid && !report.loading && !report.error;
  const changePeriodMode = (mode: VendorPeriodMode) => { setPeriodMode(mode); setPeriodKey(mode === "yearly" ? (periodKey || today).slice(0,4) : periodKey.length === 4 ? `${periodKey}-${today.slice(5,7)}` : (periodKey || today).slice(0,7)); };
  useFocusEffect(
    useCallback(() => {
      void refresh();
      void refreshReport();
      void subscription.refresh();
      void getMyFeaturedPlacements()
        .then(setFeaturedPlacements)
        .catch(() => setFeaturedPlacements([]));
    }, [refresh, refreshReport, subscription.refresh])
  );

  const activeFeaturedPlacement = useMemo(
    () =>
      featuredPlacements.find(
        (placement) =>
          placement.status === "active" && new Date(placement.ends_at ?? 0).getTime() > Date.now()
      ),
    [featuredPlacements]
  );

  const vendorName = data.vendor?.business_name || "Your business";
  const isVerified = Boolean(data.vendor?.is_verified ?? false);
  const pincode = data.vendor?.pincode || null;
  const featuredPincode = activeFeaturedPlacement?.pincode || null;
  const slug = data.vendor?.slug || "";

  // Membership and featured promotion are independent purchases.
  const planName = subscription.access?.plan_name || (subscription.loading ? "Loading…" : "Unavailable");
  const accessStatus = subscription.error ? "Unable to load plan · View details"
    : !subscription.access ? "View plan details"
    : !subscription.access.has_access ? "Access expired · View details"
    : subscription.access.expiry_date && subscription.access.days_remaining != null
      ? `${subscription.access.days_remaining} days remaining`
      : "Access: Ongoing";

  const summary = useMemo(() => summarizeVendorBookings(vendorBookings), [vendorBookings]);
  const pendingBookings = summary.pending;
  const confirmedBookings = summary.confirmed;
  const cancelledBookings = summary.cancelled;
  const totalBookings = summary.totalCount;
  const recentBookings = vendorBookings.filter(b => b.created_at && Date.now()-Date.parse(b.created_at) >= 0 && Date.now()-Date.parse(b.created_at) <= 30*DAY_MS).length;
  const totalEarnings = summary.bookingValue;
  const chartData = useMemo(() => vendorReportSeries(vendorBookings, periodMode, periodKey), [vendorBookings, periodMode, periodKey]);
  const statusSegments = [
    {label:"Confirmed",count:summary.confirmed,color:"#E91E63"},
    {label:"Pending",count:summary.pending,color:"#FBCFE8"},
    {label:"Completed",count:summary.completed,color:"#10B981"},
    {label:"Cancelled",count:summary.cancelled,color:"#9CA3AF"},
  ].map(item=>({...item,percentage:totalBookings ? Math.round(item.count/totalBookings*100) : 0}));

  // Subscription Expiry Warning Modal
  const expiryWarning =
    notifications.find((item) => item.kind === "elite_expiry_warning" && !item.is_read) ?? null;
  const warningDays =
    typeof expiryWarning?.metadata.days_remaining === "number"
      ? expiryWarning.metadata.days_remaining
      : 5;

  const closeExpiryWarning = () => {
    if (expiryWarning) void markAsRead(expiryWarning.id);
  };

  const renewElite = () => {
    closeExpiryWarning();
    router.push({ pathname: "/VendorSubscription", params: { plan: "premium", source: "expiry-warning" } });
  };

  if (loading && !data.vendor) {
    return <PageLoader />;
  }

  return (
    <View style={[styles.root, isDark && styles.rootDark]}>
      {/* Subscription Expiry Warning Modal */}
      <Modal
        visible={Boolean(expiryWarning)}
        transparent
        animationType="fade"
        onRequestClose={closeExpiryWarning}
        accessibilityViewIsModal
      >
        <View style={styles.warningBackdrop}>
          <View style={[styles.warningDialog, isDark && styles.dialogDark]}>
            <View style={styles.warningIcon}>
              <ShieldAlert size={28} color="#D97706" />
            </View>
            <Text style={[styles.warningTitle, isDark && styles.textDark]}>
              Your {planName} plan ends in {warningDays} {warningDays === 1 ? "day" : "days"}
            </Text>
            <Text style={styles.warningBody}>
              Renew before it ends to retain your verified listing priority ranking and unlimited portfolio images.
            </Text>
            <AnimatedPressable
              accessibilityRole="button"
              onPress={renewElite}
              pressScale={0.97}
              style={styles.warningPrimaryBtn}
            >
              <Text style={styles.warningPrimaryText}>Continue Plan</Text>
            </AnimatedPressable>
            <AnimatedPressable
              accessibilityRole="button"
              onPress={closeExpiryWarning}
              pressScale={0.97}
              style={styles.warningSecondaryBtn}
            >
              <Text style={[styles.warningSecondaryText, isDark && styles.textDark]}>
                I understand
              </Text>
            </AnimatedPressable>
          </View>
        </View>
      </Modal>

      {data.vendor?.id ? <AddOfflineBookingModal visible={showOffline} vendorId={data.vendor.id} onClose={()=>setShowOffline(false)} onSuccess={()=>{ void refreshReport(); void refresh(); }} /> : null}
      {data.vendor?.id ? <VendorExpenseEntryModal visible={showExpense} vendorId={data.vendor.id} onClose={()=>setShowExpense(false)} onSuccess={()=>{ void refreshReport(); void refresh(); }} /> : null}
      {/* Main Dashboard Content Area */}
      <View style={styles.mainColumn}>
        {/* Scrollable Dashboard Grid */}
        <ScrollView
          showsVerticalScrollIndicator={false}
          style={styles.scroller}
          contentContainerStyle={[
            styles.scrollContent,
            {
              padding: pagePad,
              gap: pageGap,
              // The workspace shell lays out the bottom navigation below this
              // scroll area, so its height must not be reserved a second time.
              paddingBottom: isDesktop ? 24 : 16,
            },
            isDesktop && styles.scrollContentDesktop,
          ]}
          refreshControl={
            <RefreshControl refreshing={loading || report.loading} onRefresh={() => { void refresh(); void refreshReport(); }} tintColor="#E91E63" />
          }
        >
          <VendorDashboardReveal delay={0} style={blockStyle}>
            <View style={[styles.row, isDesktop ? styles.rowHeroDesktop : styles.rowStacked, { gap: pageGap }]}>
              <View style={[styles.col, isDesktop && { flex: 1.85 }]}>
                <VendorCrmHeroCard
                  vendorName={vendorName}
                  isVerified={isVerified}
                  pincode={pincode}
                  featuredPincode={featuredPincode}
                  averageRating={data.stats?.averageRating}
                  reviewCount={data.stats?.reviewCount}
                  onPressReviews={() => router.push("/VendorReviews" as any)}
                  compact={!isDesktop}
                />
              </View>

              <View style={[styles.col, isDesktop && { flex: 1 }]}>
                <VendorCrmPlanCard
                  planName={planName}
                  accessStatus={accessStatus}
                  compact={!isDesktop}
                />
              </View>
            </View>
          </VendorDashboardReveal>

          <VendorPeriodSelector mode={periodMode} value={periodKey} onMode={changePeriodMode} onValue={setPeriodKey} compact={!isDesktop} />
          {error ? <Text style={{color:"#B4234D"}}>{error}</Text> : null}
          {!periodValid ? <Text style={{color:"#B4234D"}}>Enter a valid {periodMode === "monthly" ? "month (YYYY-MM)" : "year (YYYY)"}.</Text> : report.error ? <AnimatedPressable accessibilityRole="button" onPress={()=>void report.refresh()}><Text style={{color:"#B4234D"}}>{report.error} · Retry</Text></AnimatedPressable> : report.loading ? <Text style={{color:isDark?"#FFF":"#625768"}}>Loading booking records…</Text> : null}
          <View style={styles.primaryActions}>
            <AnimatedPressable accessibilityRole="button" onPress={()=>setShowOffline(true)} style={[styles.primaryAction, isDark && styles.primaryActionDark]}><CalendarPlus size={18} color="#C71654" /><Text style={[styles.primaryActionText, isDark && styles.textDark]}>Add offline booking</Text></AnimatedPressable>
            <AnimatedPressable accessibilityRole="button" onPress={()=>setShowExpense(true)} style={[styles.primaryAction, isDark && styles.primaryActionDark]}><ReceiptText size={18} color="#C71654" /><Text style={[styles.primaryActionText, isDark && styles.textDark]}>Add expense</Text></AnimatedPressable>
          </View>
          {reportReady ? <>
          <VendorBookingSummary bookings={vendorBookings} />
          <VendorNetSummary bookings={vendorBookings} expenses={expensesForPeriod(report.expenses,periodMode,periodKey)} />
          <VendorDashboardReveal delay={MotionStagger.item} style={blockStyle}>
            <VendorCrmMetricsGrid
              pendingBookings={pendingBookings}
              confirmedBookings={confirmedBookings}
              cancelledBookings={cancelledBookings}
              recentBookings={recentBookings}
              totalBookings={totalBookings}
              totalEarnings={totalEarnings}
              periodLabel={periodKey}
            />
          </VendorDashboardReveal>

          <VendorDashboardReveal delay={MotionStagger.item * 2} style={blockStyle}>
            {isDesktop ? (
              <View style={[styles.row, styles.row3ColDesktop]}>
                <View style={[styles.col, { flex: 1.35 }]}>
                  <VendorCrmBookingsChart data={chartData} periodLabel={periodKey} />
                </View>
                <View style={[styles.col, { flex: 1 }]}>
                  <VendorCrmStatusDonut
                    totalCount={totalBookings}
                    segments={statusSegments}
                  />
                </View>
              </View>
            ) : (
              <View style={{ gap: pageGap, width: "100%", minWidth: 0 }}>
                <VendorCrmBookingsChart data={chartData} periodLabel={periodKey} />
                <VendorCrmStatusDonut
                  totalCount={totalBookings}
                  segments={statusSegments}
                />
              </View>
            )}
          </VendorDashboardReveal>

          </> : null}
          <VendorDashboardReveal delay={MotionStagger.item * 3} style={blockStyle}>
            {isDesktop ? (
              <View style={[styles.row, styles.row3ColDesktop]}>
                <View style={[styles.col, { flex: 1.1 }]}>
                  <VendorCrmPublicProfile
                    slug={slug}
                    businessName={vendorName}
                  />
                </View>
                <View style={[styles.col, { flex: 1 }]}>
                  <VendorCrmQuickActions />
                </View>
              </View>
            ) : (
              <View style={{ gap: pageGap, width: "100%", minWidth: 0 }}>
                <VendorCrmPublicProfile slug={slug} businessName={vendorName} />
                <VendorCrmQuickActions />
              </View>
            )}
          </VendorDashboardReveal>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: "100%",
    maxWidth: "100%",
    backgroundColor: "#FFF5F8",
    overflow: "hidden",
  },
  rootDark: {
    backgroundColor: "#111827",
  },
  crmContainer: {
    flex: 1,
    flexDirection: "row",
    height: "100%",
    width: "100%",
  },
  mainColumn: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    height: "100%",
    width: "100%",
    maxWidth: "100%",
    backgroundColor: "#FFF8FA",
    overflow: "hidden",
  },
  scroller: {
    flex: 1,
    width: "100%",
    minWidth: 0,
    minHeight: 0,
  },
  scrollContent: {
    width: "100%",
    maxWidth: "100%",
    minWidth: 0,
    boxSizing: "border-box" as any,
  },
  scrollContentDesktop: {
    maxWidth: 1400,
    alignSelf: "center",
    width: "100%",
  },
  row: {
    width: "100%",
    maxWidth: "100%",
    minWidth: 0,
  },
  rowStacked: {
    flexDirection: "column",
    gap: 14,
  },
  rowHeroDesktop: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 20,
  },
  row3ColDesktop: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 20,
  },
  col: {
    flex: 1,
    minWidth: 0,
  },
  primaryActions: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  primaryAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#F3B3CB",
    backgroundColor: "#FFFFFF",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  primaryActionDark: {
    backgroundColor: "#201D26",
    borderColor: "#554959",
  },
  primaryActionText: {
    color: "#7A173A",
    fontSize: 12,
    fontWeight: "800",
    flexShrink: 1,
    textAlign: "center",
  },
  textDark: {
    color: "#F9FAFB",
  },
  // Mobile Drawer Backdrop
  drawerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    flexDirection: "row",
  },
  drawerBackdropClick: {
    flex: 1,
  },
  drawerSheet: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 280,
    maxWidth: "85%",
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
  },
  // Expiry Dialog
  warningBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  warningDialog: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 22,
    alignItems: "center",
    textAlign: "center",
  },
  dialogDark: {
    backgroundColor: "#1F2937",
  },
  warningIcon: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: "#FEF3C7",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  warningTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#111827",
    textAlign: "center",
    marginBottom: 8,
  },
  warningBody: {
    fontSize: 13,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 18,
  },
  warningPrimaryBtn: {
    width: "100%",
    backgroundColor: "#E91E63",
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 8,
  },
  warningPrimaryText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "800",
  },
  warningSecondaryBtn: {
    width: "100%",
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: "center",
  },
  warningSecondaryText: {
    color: "#6B7280",
    fontSize: 13,
    fontWeight: "600",
  },
});
