import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  MessageCircle,
  Phone,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react-native";
import AddOfflineBookingModal from "@/components/vendor/AddOfflineBookingModal";
import VendorHeader from "@/components/vendor/VendorHeader";
import Pressable from "@/components/InteropSafePressable";
import { useAppTheme } from "@/components/ThemeProvider";
import { vendorTheme } from "@/components/vendor/VendorTheme";
import { useVendorWorkspace } from "@/hooks/useVendorWorkspace";
import { brandPalette } from "@/constants/brandPalette";
import { typeScale, typeLeading } from "@/constants/typography";
import {
  VendorBookingService,
  type VendorBooking,
} from "@/services/vendorBookings";
import { isContactUnlocked } from "@/lib/bookingCancellationPolicy";
import { BookingDetailsModal } from "@/components/booking/BookingDetailsModal";

const PINK = brandPalette.light.primary;
const GREEN = "#16A34A";
const GOLD = "#D97706";
const RED = "#DC2626";

type TabKey = "pending" | "confirmed" | "cancelled";

const money = (val?: number | null) => `₹${Number(val || 0).toLocaleString("en-IN")}`;

const formatDate = (dateStr: string) => {
  if (!dateStr) return "—";
  try {
    const [year, month, day] = dateStr.split("-").map(Number);
    const d = new Date(year, month - 1, day);
    return d.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
};

const getDaysUntil = (dateStr: string) => {
  try {
    const [year, month, day] = dateStr.split("-").map(Number);
    const eventTime = new Date(year, month - 1, day).getTime();
    const nowTime = new Date().setHours(0, 0, 0, 0);
    const diffDays = Math.ceil((eventTime - nowTime) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return "Event completed";
    if (diffDays === 0) return "Event is TODAY";
    if (diffDays === 1) return "Event tomorrow";
    return `Event in ${diffDays} days`;
  } catch {
    return "";
  }
};

export default function VendorBookings() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { width } = useWindowDimensions();
  const desktop = width >= 760;
  const { colorScheme } = useAppTheme();
  const colors = vendorTheme[colorScheme];
  const isDark = colorScheme === "dark";
  const { data: workspaceData, refresh: refreshWorkspace } = useVendorWorkspace();

  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (params.tab === "confirmed" || params.tab === "cancelled" || params.tab === "pending") {
      return params.tab;
    }
    return "pending";
  });

  useEffect(() => {
    if (params.tab === "confirmed" || params.tab === "cancelled" || params.tab === "pending") {
      setActiveTab(params.tab);
    }
  }, [params.tab]);
  const [loading, setLoading] = useState(true);
  const [bookings, setBookings] = useState<VendorBooking[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Reject modal state
  const [rejectingBooking, setRejectingBooking] = useState<VendorBooking | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectSubmitting, setRejectSubmitting] = useState(false);
  const [showAddOfflineModal, setShowAddOfflineModal] = useState(false);
  const [selectedDetailsBookingRef, setSelectedDetailsBookingRef] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!workspaceData.vendor?.id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const list = await VendorBookingService.getVendorBookings(workspaceData.vendor.id);
      setBookings(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Unable to load bookings. Please try again.");
      console.warn("Could not load vendor bookings", err);
    } finally {
      setLoading(false);
    }
  }, [workspaceData.vendor?.id]);

  useEffect(() => {
    void loadData();
    if (!workspaceData.vendor?.id) return;
    const unsubscribe = VendorBookingService.subscribeToBookings(() => {
      void loadData();
    }, { vendorId: workspaceData.vendor.id });
    return unsubscribe;
  }, [loadData, workspaceData.vendor?.id]);

  const counts = useMemo(() => ({
    pending: bookings.filter((b) =>
      b.booking_status === "VENDOR_PENDING" ||
      b.booking_status === "vendor_pending" ||
      b.booking_status === "pending_vendor_confirmation"
    ).length,
    confirmed: bookings.filter((b) =>
      b.booking_status === "ACCEPTED" ||
      b.booking_status === "confirmed"
    ).length,
    cancelled: bookings.filter((b) =>
      b.booking_status === "VENDOR_REJECTED" ||
      b.booking_status === "CUSTOMER_CANCELLED" ||
      b.booking_status === "ADMIN_CANCELLED" ||
      b.booking_status === "cancelled_by_vendor" ||
      b.booking_status === "cancelled" ||
      b.booking_status === "cancelled_by_customer"
    ).length,
  }), [bookings]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((item) => {
      if (activeTab === "pending") {
        const isVendorPending =
          item.booking_status === "VENDOR_PENDING" ||
          item.booking_status === "vendor_pending" ||
          item.booking_status === "pending_vendor_confirmation";
        if (!isVendorPending) return false;
      } else if (activeTab === "confirmed") {
        if (item.booking_status !== "ACCEPTED" && item.booking_status !== "confirmed") return false;
      } else if (activeTab === "cancelled") {
        const isCancelledStatus =
          item.booking_status === "VENDOR_REJECTED" ||
          item.booking_status === "CUSTOMER_CANCELLED" ||
          item.booking_status === "ADMIN_CANCELLED" ||
          item.booking_status === "cancelled_by_vendor" ||
          item.booking_status === "cancelled" ||
          item.booking_status === "cancelled_by_customer";
        if (!isCancelledStatus) return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        item.customer_name.toLowerCase().includes(q) ||
        item.customer_phone.includes(q) ||
        item.package_title.toLowerCase().includes(q) ||
        item.ticket_id.toLowerCase().includes(q)
      );
    });
  }, [activeTab, bookings, searchQuery]);

  const handleAccept = async (item: VendorBooking) => {
    if (!workspaceData.vendor?.id) return;
    setBusyActionId(item.id);
    try {
      // 1. Atomically accept booking via RPC (unlocks contacts, transitions referral commission, notifies customer)
      await VendorBookingService.vendorAcceptBooking(item.id);

      await loadData();
      void refreshWorkspace();
      Alert.alert(
        "Booking Accepted!",
        `Accepted for ${item.customer_name}. Client contacts have been unlocked, Official E-Ticket #${item.ticket_id} is active, and date ${formatDate(item.event_date)} is confirmed.`
      );
    } catch (err) {
      Alert.alert("Action failed", err instanceof Error ? err.message : "Unable to accept booking.");
    } finally {
      setBusyActionId(null);
    }
  };

  const submitRejection = async () => {
    if (!rejectingBooking) return;

    if (rejectingBooking.booking_status === "ACCEPTED" || rejectingBooking.booking_status === "confirmed") {
      Alert.alert(
        "Action Unavailable",
        "This booking has already been accepted. Platform cancellation is disabled. Please contact RoyalLagn Admin or coordinate directly with the customer."
      );
      setRejectingBooking(null);
      return;
    }

    setRejectSubmitting(true);
    try {
      // Atomically decline booking via RPC: sets VENDOR_REJECTED, enqueues 100% refund, voids pending referral commission
      await VendorBookingService.vendorRejectBooking(
        rejectingBooking.id,
        rejectReason.trim() || "Declined by vendor"
      );

      const clientName = rejectingBooking.customer_name;
      const feeAmt = money(rejectingBooking.booking_fee_amount ?? rejectingBooking.advance_amount);

      setRejectingBooking(null);
      setRejectReason("");
      await loadData();
      void refreshWorkspace();
      Alert.alert(
        "Booking Declined",
        `Booking for ${clientName} has been declined. The customer has been notified and a 100% refund of ${feeAmt} has been queued for Admin processing.`
      );
    } catch (err) {
      Alert.alert("Action failed", err instanceof Error ? err.message : "Unable to decline booking.");
    } finally {
      setRejectSubmitting(false);
    }
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <VendorHeader unread={workspaceData.notifications.filter((n) => !n.is_read).length} />

      <FlatList
        data={filteredBookings}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, desktop && styles.desktopContent]}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            {loadError ? (
              <View accessibilityRole="alert" style={[styles.packageDetailsStrip, { backgroundColor: colors.surfaceSoft, gap: 12 }]}>
                <Text style={{ color: colors.text, lineHeight: 20 }}>{loadError}</Text>
                <Pressable accessibilityRole="button" onPress={() => void loadData()} style={[styles.detailsBtn, { borderColor: colors.border, alignSelf: "flex-start" }]}>
                  <RefreshCw size={16} color={colors.pink} /><Text style={{ color: colors.pink }}>Retry bookings</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={[styles.topRow, !desktop && styles.mobileTopRow]}>
              <View style={[styles.flex, !desktop && styles.mobileHeading]}>
                <Text style={[styles.eyebrow, { color: colors.pink }]}>DIRECT BOOKING PLATFORM</Text>
                <Text style={[styles.title, { color: colors.text }]}>Booking Confirmations</Text>
                <Text style={[styles.subtitle, { color: colors.muted }]}>
                  Review pending booking connection requests and manage confirmed client tickets.
                </Text>
              </View>
              <View style={[styles.headerRightActions, !desktop && styles.mobileHeaderRightActions]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Record Offline Booking"
                  onPress={() => setShowAddOfflineModal(true)}
                  style={({ pressed }) => [
                    styles.addOfflineBtn,
                    !desktop && styles.mobileAddOfflineBtn,
                    { backgroundColor: colors.pink },
                    pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
                  ]}
                >
                  <Plus size={15} color="#FFFFFF" strokeWidth={2.5} />
                  <Text style={styles.addOfflineBtnText}>Record Offline Booking</Text>
                </Pressable>

                <Pressable
                  accessibilityLabel="Refresh bookings"
                  onPress={() => void loadData()}
                  style={[styles.refreshIconBtn, !desktop && styles.mobileRefreshIconBtn, { backgroundColor: colors.surfaceSoft }]}
                >
                  <RefreshCw size={17} color={colors.pink} />
                </Pressable>
              </View>
            </View>

            {/* Search Input */}
            <View style={[styles.searchRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Search size={18} color={colors.pink} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search by client name, mobile or ticket #..."
                placeholderTextColor={colors.muted}
                style={[styles.searchInput, { color: colors.text }]}
              />
              {searchQuery ? (
                <Pressable onPress={() => setSearchQuery("")}>
                  <X size={17} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>

            {/* The 3 Mandatory Tabs */}
            <View style={[styles.tabsWrap, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              {/* Tab 1: Pending Confirmation */}
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel="Pending Confirmation"
                onPress={() => setActiveTab("pending")}
                style={[styles.tabItem, activeTab === "pending" && styles.tabItemActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.tabLabel, activeTab === "pending" && styles.tabLabelActive]}
                >
                  {desktop ? "Pending Confirmation" : "Pending"}
                </Text>
                <View
                  style={[
                    styles.countBadge,
                    activeTab === "pending"
                      ? styles.countBadgeActive
                      : isDark
                      ? styles.countBadgePendingDark
                      : styles.countBadgePendingLight,
                  ]}
                >
                  <Text
                    style={[
                      styles.countBadgeText,
                      activeTab === "pending"
                        ? styles.countBadgeTextActive
                        : isDark
                        ? styles.countBadgePendingTextDark
                        : styles.countBadgePendingTextLight,
                    ]}
                  >
                    {counts.pending}
                  </Text>
                </View>
              </Pressable>

              {/* Tab 2: Confirmed bookings */}
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel="Confirmed bookings"
                onPress={() => setActiveTab("confirmed")}
                style={[styles.tabItem, activeTab === "confirmed" && styles.tabItemActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.tabLabel, activeTab === "confirmed" && styles.tabLabelActive]}
                >
                  {desktop ? "Confirmed Bookings" : "Confirmed"}
                </Text>
                <View
                  style={[
                    styles.countBadge,
                    activeTab === "confirmed"
                      ? styles.countBadgeActive
                      : isDark
                      ? styles.countBadgeConfirmedDark
                      : styles.countBadgeConfirmedLight,
                  ]}
                >
                  <Text
                    style={[
                      styles.countBadgeText,
                      activeTab === "confirmed"
                        ? styles.countBadgeTextActive
                        : isDark
                        ? styles.countBadgeConfirmedTextDark
                        : styles.countBadgeConfirmedTextLight,
                    ]}
                  >
                    {counts.confirmed}
                  </Text>
                </View>
              </Pressable>

              {/* Tab 3: Cancelled bookings */}
              <Pressable
                accessibilityRole="tab"
                accessibilityLabel="Cancelled bookings"
                onPress={() => setActiveTab("cancelled")}
                style={[styles.tabItem, activeTab === "cancelled" && styles.tabItemActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.tabLabel, activeTab === "cancelled" && styles.tabLabelActive]}
                >
                  {desktop ? "Cancelled Bookings" : "Cancelled"}
                </Text>
                <View
                  style={[
                    styles.countBadge,
                    activeTab === "cancelled"
                      ? styles.countBadgeActive
                      : isDark
                      ? styles.countBadgeCancelledDark
                      : styles.countBadgeCancelledLight,
                  ]}
                >
                  <Text
                    style={[
                      styles.countBadgeText,
                      activeTab === "cancelled"
                        ? styles.countBadgeTextActive
                        : isDark
                        ? styles.countBadgeCancelledTextDark
                        : styles.countBadgeCancelledTextLight,
                    ]}
                  >
                    {counts.cancelled}
                  </Text>
                </View>
              </Pressable>
            </View>

            <View style={styles.tabHeadingRow}>
              <Text style={[styles.tabSectionTitle, { color: colors.text }]}>
                {activeTab === "pending"
                  ? "Bookings Pending For Confirmation"
                  : activeTab === "confirmed"
                  ? "Confirmed Bookings"
                  : "Cancelled Bookings"}
              </Text>
              <View style={[styles.tabSectionCountBadge, { backgroundColor: colors.surfaceSoft }]}>
                <Text style={[styles.tabSectionCount, { color: colors.pink }]}>
                  {filteredBookings.length} {filteredBookings.length === 1 ? "record" : "records"}
                </Text>
              </View>
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const isBusy = busyActionId === item.id;
          const countdown = getDaysUntil(item.event_date);
          const isPlatformBooking = item.booking_fee_amount != null;

          return (
            <View
              style={[
                styles.bookingCard,
                { backgroundColor: colors.surface, borderColor: activeTab === "confirmed" ? GREEN : activeTab === "pending" ? GOLD : colors.border },
              ]}
            >
              {/* Card Top Strip */}
              <View style={styles.cardHeader}>
                <View style={styles.flex}>
                  <View style={styles.tagRow}>
                    <View style={styles.ticketPill}>
                      <Text selectable style={styles.ticketPillText}>#{item.ticket_id}</Text>
                    </View>
                    {item.source === "offline" ? (
                      <View style={styles.offlinePill}>
                        <Text style={styles.offlinePillText}>MANUAL / OFFLINE</Text>
                      </View>
                    ) : null}
                    {countdown ? (
                      <View style={[styles.countdownPill, { backgroundColor: colors.surfaceSoft }]}>
                        <Clock size={11} color={colors.pink} />
                        <Text style={[styles.countdownText, { color: colors.pink }]}>{countdown}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.clientName, { color: colors.text }]}>{item.customer_name}</Text>
                  <Text style={[styles.eventOccasion, { color: colors.muted }]}>
                    {item.event_type} · {formatDate(item.event_date)}
                  </Text>
                </View>

                {/* Contact details / Phone button: Strictly locked until 5-day cutoff */}
                {(() => {
                  const contactsUnlocked = isContactUnlocked(
                    item.booking_status,
                    item.cancellation_cutoff_at,
                    item.event_start_at,
                    item.event_date
                  );
                  if (contactsUnlocked && item.customer_phone) {
                    return (
                      <View style={styles.clientContactButtons}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Call ${item.customer_name}`}
                          onPress={() => void Linking.openURL(`tel:${item.customer_phone}`)}
                          style={[styles.contactCircle, { backgroundColor: colors.surfaceSoft }]}
                        >
                          <Phone size={16} color={colors.pink} />
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`WhatsApp ${item.customer_name}`}
                          onPress={() => {
                            const clean = item.customer_phone.replace(/\D/g, "");
                            const phone = clean.startsWith("91") ? clean : `91${clean}`;
                            void Linking.openURL(`https://api.whatsapp.com/send?phone=${phone}&text=Hi%20${encodeURIComponent(item.customer_name)},%20regarding%20your%20RoyalLagn%20booking%20#${item.ticket_id}`);
                          }}
                          style={[styles.contactCircle, { backgroundColor: "#DCFCE7" }]}
                        >
                          <MessageCircle size={16} color="#15803D" />
                        </Pressable>
                      </View>
                    );
                  }
                  return (
                    <View style={[styles.lockedContactPill, { backgroundColor: isDark ? "#2D1D13" : "#FEF3C7" }]}>
                      <Lock size={12} color="#D97706" />
                      <Text style={[styles.lockedContactPillText, { color: "#D97706" }]}>Contact Locked</Text>
                    </View>
                  );
                })()}
              </View>

              {/* Package & Addons breakdown */}
              <View style={[styles.packageDetailsStrip, { backgroundColor: colors.surfaceSoft }]}>
                <View style={styles.flex}>
                  <Text style={[styles.pkgTitle, { color: colors.text }]}>{item.package_title}</Text>
                  {item.add_ons && item.add_ons.length > 0 ? (
                    <Text style={[styles.addonsText, { color: colors.muted }]}>
                      + {item.add_ons.length} {item.add_ons.length === 1 ? "Add-on" : "Add-ons"} ({item.add_ons.map((a) => a.title).join(", ")})
                    </Text>
                  ) : null}
                  {item.special_notes ? (
                    <Text style={[styles.notesText, { color: colors.muted }]}>Note: {item.special_notes}</Text>
                  ) : null}
                </View>
              </View>

              {/* Financial Split Grid */}
              <View style={styles.financeGrid}>
                <View style={styles.finTile}>
                  <Text style={[styles.finLabel, { color: colors.muted }]}>TOTAL</Text>
                  <Text style={[styles.finAmount, { color: colors.text }]}>{money(item.total_amount)}</Text>
                </View>
                <View style={[styles.finTile, isPlatformBooking ? styles.finTileCommission : styles.finTileAdvance]}>
                  <Text style={isPlatformBooking ? styles.finLabelCommission : styles.finLabelAdv}>
                    {isPlatformBooking ? "PLATFORM BOOKING COMMISSION" : "RECORDED PAYMENT"}
                  </Text>
                  <Text style={isPlatformBooking ? styles.finAmountCommission : styles.finAmountAdv}>
                    {money(item.booking_fee_amount ?? item.advance_amount)}
                  </Text>
                </View>
                <View style={[styles.finTile, isPlatformBooking ? styles.finTileVendorAmount : styles.finTileDue]}>
                  <Text style={isPlatformBooking ? styles.finLabelVendorAmount : styles.finLabelDue}>
                    {isPlatformBooking ? "YOUR BOOKING AMOUNT" : "REMAINING BALANCE"}
                  </Text>
                  <Text style={isPlatformBooking ? styles.finAmountVendorAmount : styles.finAmountDue}>
                    {money(isPlatformBooking ? (item.total_amount - (item.booking_fee_amount || 0)) : item.due_amount)}
                  </Text>
                </View>
              </View>

              {/* Card Footer Actions according to Tab */}
              {activeTab === "pending" ? (
                <View style={styles.cardActionsRow}>
                  <Pressable
                    onPress={() => setSelectedDetailsBookingRef(item.id || item.booking_id || item.ticket_id)}
                    style={[styles.detailsBtn, { borderColor: colors.border }]}
                  >
                    <FileText size={14} color={colors.pink} />
                    <Text style={[styles.detailsBtnText, { color: colors.pink }]}>Details</Text>
                  </Pressable>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => setRejectingBooking(item)}
                    style={[styles.declineBtn, isBusy && styles.btnDisabled]}
                  >
                    <XCircle size={16} color={RED} />
                    <Text style={styles.declineBtnText}>Decline</Text>
                  </Pressable>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleAccept(item)}
                    style={[styles.acceptBtn, isBusy && styles.btnDisabled]}
                  >
                    {isBusy ? (
                      <ActivityIndicator color="#FFF" size="small" />
                    ) : (
                      <>
                        <CheckCircle2 size={16} color="#FFF" />
                        <Text style={styles.acceptBtnText}>Accept</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              ) : activeTab === "confirmed" ? (
                <View style={styles.cardActionsRow}>
                  <Pressable
                    onPress={() => setSelectedDetailsBookingRef(item.id || item.booking_id || item.ticket_id)}
                    style={[styles.detailsBtn, { borderColor: colors.border }]}
                  >
                    <FileText size={14} color={colors.pink} />
                    <Text style={[styles.detailsBtnText, { color: colors.pink }]}>Details</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => router.push({ pathname: "/ticket", params: { booking_id: item.booking_id, ticket_id: item.ticket_id } })}
                    style={styles.viewTicketBtn}
                  >
                    <ReceiptText size={15} color="#FFF" />
                    <Text style={styles.viewTicketBtnText}>E-Ticket</Text>
                  </Pressable>
                  <View style={[styles.lockedNoticePill, { backgroundColor: isDark ? "#064E3B" : "#DCFCE7" }]}>
                    <ShieldCheck size={12} color={GREEN} />
                    <Text style={[styles.lockedNoticePillText, { color: GREEN }]}>Confirmed · Active</Text>
                  </View>
                </View>
              ) : (
                <View style={styles.cancelledContainer}>
                  <View style={styles.cancelledStrip}>
                    <AlertCircle size={14} color={RED} />
                    <Text style={styles.cancelledReasonText}>
                      Reason: {item.rejection_reason || item.admin_cancellation_reason || (item.booking_status === "CUSTOMER_CANCELLED" ? "Cancelled by customer" : item.booking_status === "ADMIN_CANCELLED" ? "Cancelled by admin" : "Declined by vendor")}
                    </Text>
                  </View>
                  <View style={styles.refundInfoRow}>
                    <View style={[styles.refundBadge, { backgroundColor: item.refund_status === "refunded" ? "#DCFCE7" : "#FEF3C7" }]}>
                      <Text style={[styles.refundBadgeText, { color: item.refund_status === "refunded" ? "#166534" : "#92400E" }]}>
                        {item.refund_status === "refunded" ? "● Refund Completed" : "● 100% Refund Queued (Credited within 72 hrs)"}
                      </Text>
                    </View>
                    <Text style={[styles.refundAmountText, { color: colors.text }]}>
                      Fee Refundable: {money(item.booking_fee_amount ?? item.advance_amount)}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setSelectedDetailsBookingRef(item.id || item.booking_id || item.ticket_id)}
                    style={[styles.detailsBtn, { borderColor: colors.border, marginTop: 8 }]}
                  >
                    <FileText size={14} color={colors.pink} />
                    <Text style={[styles.detailsBtnText, { color: colors.pink }]}>View Full Details</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <View style={[styles.emptyBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <ActivityIndicator color={PINK} size="large" />
              <Text style={[styles.emptyText, { color: colors.muted }]}>Loading booking requests…</Text>
            </View>
          ) : loadError ? null : (
            <View
              style={[
                styles.emptyBox,
                {
                  backgroundColor: isDark ? colors.surface : "#FFF9FB",
                  borderColor: isDark ? colors.border : "#FFE0EC",
                },
              ]}
            >
              <View
                style={[
                  styles.emptyIconCircle,
                  {
                    backgroundColor:
                      activeTab === "pending"
                        ? isDark
                          ? "rgba(22, 163, 74, 0.15)"
                          : "#DCFCE7"
                        : activeTab === "confirmed"
                        ? isDark
                          ? "rgba(231, 60, 120, 0.15)"
                          : "#FFE4EE"
                        : isDark
                        ? "rgba(255, 255, 255, 0.08)"
                        : "#F1F5F9",
                  },
                ]}
              >
                {activeTab === "pending" ? (
                  <ShieldCheck size={32} color={isDark ? "#4ADE80" : GREEN} />
                ) : activeTab === "confirmed" ? (
                  <CheckCircle2 size={32} color={colors.pink} />
                ) : (
                  <FileText size={32} color={colors.muted} />
                )}
              </View>
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {activeTab === "pending"
                  ? "All Caught Up!"
                  : activeTab === "confirmed"
                  ? "No Confirmed Bookings Yet"
                  : "No Cancelled Bookings"}
              </Text>
              <Text style={[styles.emptySubtitle, { color: colors.muted }]}>
                {activeTab === "pending"
                  ? "There are currently no booking requests waiting for your confirmation."
                  : activeTab === "confirmed"
                  ? "Confirmed customer bookings will appear here with instant E-Tickets."
                  : "Cancelled or declined bookings will be archived here."}
              </Text>
            </View>
          )
        }
      />

      {/* Reject Modal */}
      <Modal
        visible={Boolean(rejectingBooking)}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectingBooking(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Decline Booking Request</Text>
              <Pressable onPress={() => setRejectingBooking(null)}>
                <X size={20} color={colors.text} />
              </Pressable>
            </View>
            <Text style={[styles.modalCopy, { color: colors.muted }]}>
              Please enter the reason for cancelling {rejectingBooking?.customer_name}{"'s"} booking.
            </Text>
            <View style={{ backgroundColor: "#FEF3C7", padding: 10, borderRadius: 10, borderLeftWidth: 3, borderLeftColor: "#D97706" }}>
              <Text style={{ fontSize: 12, color: "#92400E", fontWeight: "600", lineHeight: 16 }}>
                Customer Notice: The collected booking fee ({money(rejectingBooking?.advance_amount)}) will be refunded to the customer within 72 hours.
              </Text>
            </View>

            <TextInput
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder="e.g. Date already booked for another event / Pricing conflict..."
              placeholderTextColor={colors.muted}
              multiline
              numberOfLines={3}
              style={[styles.modalInput, { backgroundColor: colors.surfaceSoft, borderColor: colors.border, color: colors.text }]}
            />

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setRejectingBooking(null)}
                style={[styles.modalCancelBtn, { borderColor: colors.border }]}
              >
                <Text style={[styles.modalCancelText, { color: colors.text }]}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={rejectSubmitting}
                onPress={submitRejection}
                style={styles.modalConfirmBtn}
              >
                {rejectSubmitting ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.modalConfirmText}>Confirm Decline</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {workspaceData.vendor?.id ? (
        <AddOfflineBookingModal
          visible={showAddOfflineModal}
          vendorId={workspaceData.vendor.id}
          initialDate={new Date().toISOString().split("T")[0]}
          onClose={() => setShowAddOfflineModal(false)}
          onSuccess={() => {
            void loadData();
            void refreshWorkspace();
          }}
        />
      ) : null}

      {/* Booking Details Modal with 5-day Cancellation Lock & Contact Details */}
      <BookingDetailsModal
        visible={Boolean(selectedDetailsBookingRef)}
        bookingRef={selectedDetailsBookingRef || ""}
        role="vendor"
        dark={isDark}
        onClose={() => setSelectedDetailsBookingRef(null)}
        onBookingUpdated={() => {
          void loadData();
          void refreshWorkspace();
        }}
        onOpenTicket={(ticketId) => {
          router.push({ pathname: "/ticket", params: { ticket_id: ticketId } });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 18, paddingBottom: 32, gap: 20 },
  listHeader: { gap: 20, width: "100%" },
  mobileHeading: { flex: 0, width: "100%" },
  desktopContent: { maxWidth: 840, alignSelf: "center", width: "100%", paddingHorizontal: 24 },
  flex: { flex: 1, minWidth: 0 },

  lockedContactPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  lockedContactPillText: {
    fontSize: 10,
    fontWeight: "700",
  },
  detailsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 48,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  detailsBtnText: {
    fontSize: 12,
    fontWeight: "800",
  },
  lockedNoticePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    minHeight: 48,
    paddingVertical: 10,
    borderRadius: 10,
  },
  lockedNoticePillText: {
    fontSize: 11,
    fontWeight: "700",
  },

  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" },
  mobileTopRow: { flexDirection: "column", alignItems: "stretch", gap: 16 },
  headerRightActions: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" },
  mobileHeaderRightActions: { width: "100%", flexWrap: "nowrap", justifyContent: "flex-start" },
  addOfflineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 15,
    minHeight: 48,
    paddingVertical: 11,
    borderRadius: 12,
    shadowColor: PINK,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 3,
  },
  mobileAddOfflineBtn: { flex: 1, justifyContent: "center" },
  addOfflineBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  title: { fontSize: typeScale.sectionTitle, lineHeight: typeLeading.sectionTitle, fontWeight: "800", marginTop: 4, letterSpacing: -0.3 },
  subtitle: { fontSize: typeScale.bodyCompact, marginTop: 7, lineHeight: typeLeading.bodyCompact },
  refreshIconBtn: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  mobileRefreshIconBtn: { width: 48, height: 48 },

  searchRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 15, minHeight: 52 },
  searchInput: { flex: 1, fontSize: typeScale.metadata, fontWeight: "600" },

  tabsWrap: {
    flexDirection: "row",
    borderRadius: 14,
    borderWidth: 1,
    padding: 5,
    gap: 5,
    alignItems: "center",
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 52,
    paddingVertical: 10,
    paddingHorizontal: 5,
    borderRadius: 10,
  },
  tabItemActive: {
    backgroundColor: PINK,
    shadowColor: PINK,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  tabLabel: {
    lineHeight: 18,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "700",
    color: "#64748B",
    letterSpacing: -0.1,
  },
  tabLabelActive: {
    color: "#FFFFFF",
  },
  countBadge: {
    minWidth: 20,
    minHeight: 22,
    flexShrink: 0,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  countBadgeActive: {
    backgroundColor: "rgba(255, 255, 255, 0.28)",
  },
  countBadgePendingLight: {
    backgroundColor: "#FEF3C7",
  },
  countBadgePendingDark: {
    backgroundColor: "rgba(245, 158, 11, 0.2)",
  },
  countBadgePendingTextLight: {
    color: "#B45309",
  },
  countBadgePendingTextDark: {
    color: "#FDE68A",
  },
  countBadgeConfirmedLight: {
    backgroundColor: "#DCFCE7",
  },
  countBadgeConfirmedDark: {
    backgroundColor: "rgba(16, 185, 129, 0.2)",
  },
  countBadgeConfirmedTextLight: {
    color: "#15803D",
  },
  countBadgeConfirmedTextDark: {
    color: "#6EE7B7",
  },
  countBadgeCancelledLight: {
    backgroundColor: "#F1F5F9",
  },
  countBadgeCancelledDark: {
    backgroundColor: "rgba(255, 255, 255, 0.1)",
  },
  countBadgeCancelledTextLight: {
    color: "#64748B",
  },
  countBadgeCancelledTextDark: {
    color: "#9CA3AF",
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: "800",
  },
  countBadgeTextActive: {
    color: "#FFFFFF",
  },

  tabHeadingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    marginTop: 10,
    paddingHorizontal: 2,
  },
  tabSectionTitle: {
    flex: 1,
    minWidth: 0,
    lineHeight: 21,
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  tabSectionCountBadge: {
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
  },
  tabSectionCount: {
    fontSize: 11,
    fontWeight: "700",
  },

  bookingCard: {
    padding: 18,
    borderRadius: 18,
    borderWidth: 1.5,
    gap: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  cardHeader: { flexDirection: "column", alignItems: "stretch", gap: 12 },
  tagRow: { flexDirection: "row", gap: 7, flexWrap: "wrap", marginBottom: 6 },
  ticketPill: { backgroundColor: "#F3E8FF", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  ticketPillText: { color: "#7E22CE", fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  offlinePill: { backgroundColor: "#FEF3C7", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  offlinePillText: { color: "#B45309", fontSize: 9, fontWeight: "800" },
  countdownPill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  countdownText: { fontSize: 10, fontWeight: "700" },
  clientName: { fontSize: typeScale.sectionTitle, lineHeight: typeLeading.sectionTitle, fontWeight: "700" },
  eventOccasion: { fontSize: 12, lineHeight: 18, marginTop: 4 },

  clientContactButtons: { flexDirection: "row", gap: 6 },
  contactCircle: { width: 48, height: 48, borderRadius: 10, alignItems: "center", justifyContent: "center" },

  packageDetailsStrip: { padding: 14, borderRadius: 12 },
  pkgTitle: { fontSize: typeScale.body, lineHeight: typeLeading.body, fontWeight: "700" },
  addonsText: { fontSize: typeScale.metadata, lineHeight: typeLeading.metadata, marginTop: 4 },
  notesText: { fontSize: typeScale.metadata, lineHeight: typeLeading.metadata, fontStyle: "italic", marginTop: 4 },

  financeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  finTile: { flexGrow: 1, flexBasis: 120, minWidth: 0, minHeight: 76, padding: 12, borderRadius: 12, backgroundColor: "#F8FAFC", alignItems: "center", justifyContent: "center" },
  finLabel: { fontSize: 9, fontWeight: "700" },
  finAmount: { fontSize: 13, fontWeight: "800", marginTop: 2 },
  finTileAdvance: { backgroundColor: "#DCFCE7" },
  finLabelAdv: { color: "#15803D", fontSize: 9, fontWeight: "800" },
  finAmountAdv: { color: "#15803D", fontSize: 14, fontWeight: "900", marginTop: 2 },
  finTileCommission: { backgroundColor: "#FFF1ED" },
  finLabelCommission: { color: "#B93815", fontSize: 9, fontWeight: "800", textAlign: "center" },
  finAmountCommission: { color: "#C2410C", fontSize: 14, fontWeight: "900", marginTop: 2 },
  finTileVendorAmount: { backgroundColor: "#DCFCE7" },
  finLabelVendorAmount: { color: "#15803D", fontSize: 9, fontWeight: "800", textAlign: "center" },
  finAmountVendorAmount: { color: "#15803D", fontSize: 14, fontWeight: "900", marginTop: 2 },
  finTileDue: { backgroundColor: "#FFF7ED" },
  finLabelDue: { color: "#9A3412", fontSize: 9, fontWeight: "800" },
  finAmountDue: { color: "#C2410C", fontSize: 14, fontWeight: "900", marginTop: 2 },

  cardActionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 6 },
  declineBtn: { flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: "#FCA5A5" },
  declineBtnText: { color: RED, fontSize: typeScale.caption, fontWeight: "700" },
  acceptBtn: { flex: 2, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, borderRadius: 12, backgroundColor: PINK },
  acceptBtnText: { color: "#FFF", fontSize: typeScale.caption, fontWeight: "800" },
  btnDisabled: { opacity: 0.6 },

  viewTicketBtn: { flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 12, borderRadius: 12, backgroundColor: PINK },
  viewTicketBtnText: { color: "#FFF", fontSize: typeScale.caption, fontWeight: "800" },

  cancelledStrip: { flexDirection: "row", alignItems: "center", gap: 6, padding: 8, borderRadius: 10, backgroundColor: "#FEE2E2" },
  cancelledReasonText: { flex: 1, minWidth: 0, color: RED, fontSize: 12, lineHeight: 18, fontWeight: "600" },

  emptyBox: {
    paddingVertical: 36,
    paddingHorizontal: 20,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 6,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 17, fontWeight: "800", letterSpacing: -0.2 },
  emptySubtitle: { fontSize: typeScale.caption, textAlign: "center", maxWidth: 340, lineHeight: 19 },
  emptyText: { fontSize: typeScale.caption },

  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", padding: 20 },
  modalBox: { width: "100%", maxWidth: 460, borderRadius: 20, borderWidth: 1, padding: 20, gap: 12 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  modalTitle: { fontSize: typeScale.bodyCompact, fontWeight: "700" },
  modalCopy: { fontSize: typeScale.caption, lineHeight: 18 },
  modalInput: { borderWidth: 1, borderRadius: 12, padding: 12, minHeight: 70, textAlignVertical: "top", fontSize: typeScale.metadata },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  modalCancelBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 11, borderRadius: 12, borderWidth: 1 },
  modalCancelText: { fontSize: typeScale.caption, fontWeight: "700" },
  modalConfirmBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 11, borderRadius: 12, backgroundColor: RED },
  modalConfirmText: { color: "#FFF", fontSize: typeScale.caption, fontWeight: "700" },
  cancelledContainer: { gap: 8, marginTop: 4 },
  refundInfoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 },
  refundBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  refundBadgeText: { fontSize: 11, fontWeight: "700" },
  refundAmountText: { fontSize: 11, fontWeight: "700" },
  cancelConfirmedBtn: { paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: "#FCA5A5", justifyContent: "center", alignItems: "center" },
  cancelConfirmedText: { color: RED, fontSize: typeScale.caption, fontWeight: "700" },
});
