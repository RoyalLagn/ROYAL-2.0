import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FileText,
  Lock,
  LogIn,
  Package,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  XCircle,
} from "lucide-react-native";
import Pressable from "@/components/InteropSafePressable";
import { useMobileTabBarHeight } from "@/components/MobileTabBar";
import { useAppTheme } from "@/components/ThemeProvider";
import { usePublicAuth } from "@/context/PublicAuthContext";
import { brandPalette } from "@/constants/brandPalette";
import { typeScale, typeLeading } from "@/constants/typography";
import {
  VendorBookingService,
  getRefundStatusInfo,
  type VendorBooking,
} from "@/services/vendorBookings";
import LuxuryTicketModal from "@/components/booking/LuxuryTicketModal";
import BookingDetailsModal from "@/components/booking/BookingDetailsModal";

const PINK = brandPalette.light.primary;
const GREEN = "#16A34A";
const GOLD = "#D97706";
const RED = "#DC2626";

const money = (val?: number | null) => `₹${Number(val || 0).toLocaleString("en-IN")}`;

const formatDate = (dateStr?: string | null) => {
  if (!dateStr) return "—";
  try {
    const [year, month, day] = dateStr.slice(0, 10).split("-").map(Number);
    const d = new Date(year, month - 1, day);
    return d.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
};

type HistoryTab = "pending" | "confirmed" | "cancelled";

export default function CustomerBookingsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    bookingRecordId?: string;
    bookingId?: string;
    ticketId?: string;
    highlight?: string;
    tab?: HistoryTab;
  }>();

  const { colorScheme } = useAppTheme();
  const dark = colorScheme === "dark";
  const { width } = useWindowDimensions();
  const desktop = width >= 768;
  const tabBarHeight = useMobileTabBarHeight();
  const { session, isPublicAuthenticated, loading: authLoading } = usePublicAuth();
  const user = session?.user;

  // Canonical and fallback search identifiers
  const targetRecordId = useMemo(() => {
    if (params.bookingRecordId) return String(params.bookingRecordId).trim();
    if (params.highlight && /^[0-9a-f-]{36}$/i.test(params.highlight)) return String(params.highlight).trim();
    return undefined;
  }, [params.bookingRecordId, params.highlight]);

  const targetBookingId = useMemo(() => {
    if (params.bookingId) return String(params.bookingId).trim();
    if (params.highlight && !/^[0-9a-f-]{36}$/i.test(params.highlight) && !params.highlight.startsWith("RL-")) {
      return String(params.highlight).trim();
    }
    return undefined;
  }, [params.bookingId, params.highlight]);

  const targetTicketId = useMemo(() => {
    if (params.ticketId) return String(params.ticketId).trim();
    if (params.highlight && params.highlight.startsWith("RL-")) return String(params.highlight).trim();
    return undefined;
  }, [params.ticketId, params.highlight]);

  const hasTarget = Boolean(targetRecordId || targetBookingId || targetTicketId);

  const [activeTab, setActiveTab] = useState<HistoryTab>(() => {
    if (params.tab === "confirmed" || params.tab === "cancelled") return params.tab;
    return "pending";
  });
  const customerId = !authLoading && isPublicAuthenticated ? user?.id ?? null : null;
  const activeCustomerRef = useRef(customerId);
  activeCustomerRef.current = customerId;
  const bookingRequestRef = useRef(0);
  const [bookingRecords, setBookingRecords] = useState<VendorBooking[]>([]);
  const [bookingsOwner, setBookingsOwner] = useState<string | null>(null);
  const bookings = useMemo(
    () => customerId && bookingsOwner === customerId ? bookingRecords : [],
    [customerId, bookingsOwner, bookingRecords],
  );
  const [loadingBookings, setLoadingBookings] = useState(true);
  const [verifyingBookingId,setVerifyingBookingId] = useState<string | null>(null);
  const verificationLock = useRef(false);
  const retryPaymentVerification = async (booking: VendorBooking) => {
    if (verificationLock.current) return;
    verificationLock.current=true;
    setVerifyingBookingId(booking.id);
    try {
      await VendorBookingService.verifyBookingPayment({bookingRecordId:booking.id,razorpayOrderId:booking.razorpay_order_id || "",
        razorpayPaymentId:"",razorpaySignature:"",recover:true});
      await loadBookings();
    } catch(error) {
      Alert.alert("Payment Verification",error instanceof Error ? error.message : "Unable to verify payment. Retry shortly; do not pay again if debited.");
    } finally { verificationLock.current=false; setVerifyingBookingId(null); }
  };
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [selectedTicketBooking, setSelectedTicketBooking] = useState<VendorBooking | null>(null);
  const [selectedDetailsBookingRef, setSelectedDetailsBookingRef] = useState<string | null>(null);

  // Auto-targeting & highlight state
  const [highlightedCardId, setHighlightedCardId] = useState<string | null>(null);
  const [isLocatingTarget, setIsLocatingTarget] = useState(hasTarget);
  const [locatingFailed, setLocatingFailed] = useState(false);
  const retryCountRef = useRef(0);
  const cardYCoords = useRef<Record<string, number>>({});
  const scrollViewRef = useRef<ScrollView>(null);
  const hasHandledTarget = useRef(false);

  const toggleCardExpand = (cardKey: string) => {
    setExpandedCardIds((prev) => ({
      ...prev,
      [cardKey]: !prev[cardKey],
    }));
  };

  const palette = useMemo(() => ({
    background: dark ? "#070B14" : "#FFFFFF",
    surface: dark ? "#0E141F" : "#FFF9FB",
    surfaceSoft: dark ? "#1E2738" : "#FFF0F5",
    surfaceHighlight: dark ? "#2B1A24" : "#FEEFF4",
    text: dark ? "#F7F2F4" : "#171118",
    muted: dark ? "#AAA0A5" : "#6B6368",
    border: dark ? "#232C3D" : "#F1E1E7",
    cardBorder: dark ? "#3A2230" : "#F5D0DD",
  }), [dark]);

  const loadBookings = useCallback(async () => {
    const requestId = ++bookingRequestRef.current;
    if (!customerId) {
      setBookingRecords([]);
      setBookingsOwner(null);
      setLoadingBookings(false);
      return;
    }
    setLoadingBookings(true);
    try {
      const list = await VendorBookingService.getCustomerBookings(customerId);
      if (requestId !== bookingRequestRef.current || activeCustomerRef.current !== customerId) return;
      setBookingRecords(list);
      setBookingsOwner(customerId);
    } catch (err) {
      if (requestId === bookingRequestRef.current && activeCustomerRef.current === customerId) {
        setBookingRecords([]);
        setBookingsOwner(null);
      }
      console.warn("Could not load customer bookings", err);
    } finally {
      if (requestId === bookingRequestRef.current && activeCustomerRef.current === customerId) {
        setLoadingBookings(false);
      }
    }
  }, [customerId]);

  useEffect(() => {
    setSelectedTicketBooking(null);
    setSelectedDetailsBookingRef(null);
    setExpandedCardIds({});
    setHighlightedCardId(null);
    hasHandledTarget.current = false;
    void loadBookings();
    if (!customerId) return;
    const unsubscribe = VendorBookingService.subscribeToBookings(() => {
      void loadBookings();
    }, { customerId });
    return () => {
      bookingRequestRef.current += 1;
      unsubscribe();
    };
  }, [customerId, loadBookings]);

  useEffect(() => {
    if (!hasTarget || !customerId) return;

    // Match target booking in existing bookings array
    const matched = bookings.find((b) => {
      if (targetRecordId && b.id === targetRecordId) return true;
      if (targetBookingId && b.booking_id === targetBookingId) return true;
      if (targetTicketId && b.ticket_id === targetTicketId) return true;
      return false;
    });

    if (matched) {
      setIsLocatingTarget(false);
      setLocatingFailed(false);

      if (!hasHandledTarget.current) {
        hasHandledTarget.current = true;

        // Auto-select the correct tab
        if (isPendingStatus(matched.booking_status)) {
          setActiveTab("pending");
        } else if (isConfirmedStatus(matched.booking_status)) {
          setActiveTab("confirmed");
        } else if (isCancelledStatus(matched.booking_status)) {
          setActiveTab("cancelled");
        }

        const cardKey = String(matched.id || matched.booking_id || matched.ticket_id);
        setExpandedCardIds((prev) => ({ ...prev, [cardKey]: true }));
        setHighlightedCardId(cardKey);

        // Smooth scroll to card
        setTimeout(() => {
          const targetY = cardYCoords.current[cardKey];
          if (typeof targetY === "number" && scrollViewRef.current) {
            scrollViewRef.current.scrollTo({ y: Math.max(0, targetY - 20), animated: true });
          }
        }, 350);

        // Fade highlight after 4 seconds
        setTimeout(() => {
          setHighlightedCardId((current) => (current === cardKey ? null : current));
        }, 4000);
      }
    } else {
      // Not found yet. If retries < 3, schedule background refresh
      if (retryCountRef.current < 3) {
        setIsLocatingTarget(true);
        const timer = setTimeout(() => {
          retryCountRef.current += 1;
          void loadBookings();
        }, 900);
        return () => clearTimeout(timer);
      } else {
        // Retries exhausted: show informative recovery option
        setIsLocatingTarget(false);
        setLocatingFailed(true);
      }
    }
  }, [bookings, customerId, targetRecordId, targetBookingId, targetTicketId, hasTarget, loadBookings]);

  const refreshAll = async () => {
    await loadBookings();
  };

  const isPendingStatus = (status?: string | null) => {
    const s = (status || "").toLowerCase();
    return (
      s === "admin_pending" ||
      s === "vendor_pending" ||
      s === "pending" ||
      s === "pending_vendor_confirmation" ||
      s === "pending_payment"
    );
  };

  const isConfirmedStatus = (status?: string | null) => {
    const s = (status || "").toLowerCase();
    return s === "accepted" || s === "confirmed" || s === "completed";
  };

  const isCancelledStatus = (status?: string | null) => {
    const s = (status || "").toLowerCase();
    return (
      s === "customer_cancelled" ||
      s === "admin_cancelled" ||
      s === "vendor_rejected" ||
      s === "cancelled" ||
      s === "cancelled_by_vendor" ||
      s === "cancelled_by_customer"
    );
  };

  // Status counts for history badges
  const pendingCount = useMemo(
    () => bookings.filter((b) => isPendingStatus(b.booking_status)).length,
    [bookings]
  );

  const confirmedCount = useMemo(
    () => bookings.filter((b) => isConfirmedStatus(b.booking_status)).length,
    [bookings]
  );

  const cancelledCount = useMemo(
    () => bookings.filter((b) => isCancelledStatus(b.booking_status)).length,
    [bookings]
  );

  // Filtered booking records according to active tab
  const filteredBookings = useMemo(() => {
    if (activeTab === "pending") {
      return bookings.filter((b) => isPendingStatus(b.booking_status));
    }
    if (activeTab === "confirmed") {
      return bookings.filter((b) => isConfirmedStatus(b.booking_status));
    }
    if (activeTab === "cancelled") {
      return bookings.filter((b) => isCancelledStatus(b.booking_status));
    }
    return [];
  }, [bookings, activeTab]);

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: palette.background }]}>
      <ScrollView
        ref={scrollViewRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, desktop && styles.desktopContent, { paddingBottom: tabBarHeight + 28 }]}
        stickyHeaderIndices={[1]}
      >
        {/* Child 0: Page Header & Quick Metrics */}
        <View style={styles.topSection}>
          {/* Page Header */}
          <View style={styles.header}>
            <View style={styles.flex}>
              <View style={styles.eyebrowRow}>
                <Ticket size={16} color={PINK} />
                <Text style={[styles.eyebrowText, { color: PINK }]}>CUSTOMER DASHBOARD</Text>
              </View>
              <Text style={[styles.title, { color: palette.text }]}>My Bookings & History</Text>
              <Text style={[styles.subtitle, { color: palette.muted }]}>
                Track your wedding bookings, verification status, and access official luxury E-Tickets.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh bookings"
              onPress={refreshAll}
              style={[styles.refreshBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <RefreshCw size={17} color={PINK} />
            </Pressable>
          </View>

          {/* Quick Metrics Ribbon (Desktop/Tablet) */}
          <View style={[styles.statsRibbon, { backgroundColor: palette.surfaceSoft, borderColor: palette.border }]}>
            <View style={styles.statCell}>
              <Text style={[styles.statNum, { color: palette.text }]}>{bookings.length}</Text>
              <Text numberOfLines={2} style={[styles.statLabel, { color: palette.muted }]}>Total Bookings</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: palette.border }]} />
            <View style={styles.statCell}>
              <Text style={[styles.statNum, { color: GREEN }]}>{confirmedCount}</Text>
              <Text numberOfLines={2} style={[styles.statLabel, { color: palette.muted }]}>Confirmed</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: palette.border }]} />
            <View style={styles.statCell}>
              <Text style={[styles.statNum, { color: GOLD }]}>{pendingCount}</Text>
              <Text numberOfLines={2} style={[styles.statLabel, { color: palette.muted }]}>Pending</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: palette.border }]} />
            <View style={styles.statCell}>
              <Text style={[styles.statNum, { color: RED }]}>{cancelledCount}</Text>
              <Text numberOfLines={2} style={[styles.statLabel, { color: palette.muted }]}>Cancelled</Text>
            </View>
          </View>

          {/* Locating & Recovery Banners */}
          {isLocatingTarget ? (
            <View style={[styles.locatingBanner, { backgroundColor: palette.surfaceSoft, borderColor: PINK }]}>
              <ActivityIndicator size="small" color={PINK} style={{ marginRight: 10 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.locatingTitle, { color: palette.text }]}>Locating Your New Booking</Text>
                <Text style={[styles.locatingSubtitle, { color: palette.muted }]}>
                  Synchronizing ticket #{targetTicketId || targetBookingId || "..."} with your dashboard…
                </Text>
              </View>
            </View>
          ) : locatingFailed ? (
            <View style={[styles.locatingFailedBanner, { backgroundColor: dark ? "#2B1A24" : "#FEF2F2", borderColor: RED }]}>
              <AlertCircle size={18} color={RED} style={{ marginRight: 10, marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.locatingFailedTitle, { color: RED }]}>Booking Confirmation Received</Text>
                <Text style={[styles.locatingFailedSubtitle, { color: palette.muted }]}>
                  Your booking #{targetTicketId || targetBookingId || ""} was confirmed. If it is not visible below yet, tap Refresh to reload.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh bookings"
                onPress={() => {
                  retryCountRef.current = 0;
                  setLocatingFailed(false);
                  setIsLocatingTarget(true);
                  void loadBookings();
                }}
                style={[styles.retryRefreshBtn, { backgroundColor: PINK }]}
              >
                <Text style={styles.retryRefreshBtnText}>Refresh</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Guest reminder if not logged in */}
          {!isPublicAuthenticated && !authLoading ? (
            <View style={[styles.guestNotice, { backgroundColor: palette.surfaceHighlight, borderColor: palette.cardBorder }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.guestNoticeTitle, { color: PINK }]}>Sign in to view your bookings</Text>
                <Text style={[styles.guestNoticeDesc, { color: palette.muted }]}>
                  Log in to securely view your booking history and tickets.
                </Text>
              </View>
              <Pressable
                onPress={() => router.push("/Login")}
                style={[styles.loginMiniBtn, { backgroundColor: PINK }]}
              >
                <LogIn size={13} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.loginMiniBtnText}>Sign In</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Child 1: Sticky Highlighted Filter Toggle Bar (3 Tabs in 1 Line) */}
        <View
          style={[
            styles.stickyTabsWrapper,
            { backgroundColor: palette.background },
            Platform.select({
              web: {
                position: "sticky",
                top: 0,
                zIndex: 50,
              } as any,
            }),
          ]}
        >
          <View style={[styles.tabsTrackContainer, { backgroundColor: palette.surface, borderColor: dark ? "#374151" : "#FBCFE8" }]}>
            <View style={styles.tabsRowContent}>
              {/* 1. Pending Confirmation */}
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "pending" }}
                onPress={() => setActiveTab("pending")}
                style={({ pressed }) => [
                  styles.tabChip,
                  activeTab === "pending" ? styles.tabChipActivePending : styles.tabChipInactive,
                  pressed && activeTab !== "pending" && styles.tabChipPressed,
                ]}
              >
                <Clock
                  size={14}
                  color={activeTab === "pending" ? "#FFF" : GOLD}
                  strokeWidth={activeTab === "pending" ? 2.5 : 2.0}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabChipText,
                    activeTab === "pending" ? styles.tabChipTextActive : { color: palette.text },
                  ]}
                >
                  Pending ({pendingCount})
                </Text>
              </Pressable>

              {/* 2. Confirmed Bookings */}
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "confirmed" }}
                onPress={() => setActiveTab("confirmed")}
                style={({ pressed }) => [
                  styles.tabChip,
                  activeTab === "confirmed" ? styles.tabChipActiveConfirmed : styles.tabChipInactive,
                  pressed && activeTab !== "confirmed" && styles.tabChipPressed,
                ]}
              >
                <CheckCircle2
                  size={14}
                  color={activeTab === "confirmed" ? "#FFF" : GREEN}
                  strokeWidth={activeTab === "confirmed" ? 2.5 : 2.0}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabChipText,
                    activeTab === "confirmed" ? styles.tabChipTextActive : { color: palette.text },
                  ]}
                >
                  Confirmed ({confirmedCount})
                </Text>
              </Pressable>

              {/* 3. Cancelled Bookings */}
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "cancelled" }}
                onPress={() => setActiveTab("cancelled")}
                style={({ pressed }) => [
                  styles.tabChip,
                  activeTab === "cancelled" ? styles.tabChipActiveCancelled : styles.tabChipInactive,
                  pressed && activeTab !== "cancelled" && styles.tabChipPressed,
                ]}
              >
                <XCircle
                  size={14}
                  color={activeTab === "cancelled" ? "#FFF" : RED}
                  strokeWidth={activeTab === "cancelled" ? 2.5 : 2.0}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabChipText,
                    activeTab === "cancelled" ? styles.tabChipTextActive : { color: palette.text },
                  ]}
                >
                  Cancelled ({cancelledCount})
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Child 2: List Content */}
        <View style={styles.itemsContainer}>
          {loadingBookings ? (
            <View style={[styles.emptyBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <ActivityIndicator color={PINK} size="large" />
              <Text style={[styles.emptySubtitle, { color: palette.muted, marginTop: 12 }]}>
                Loading your booking records…
              </Text>
            </View>
          ) : filteredBookings.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={[styles.emptyIconBubble, { backgroundColor: palette.surfaceHighlight }]}>
                {activeTab === "pending" ? (
                  <Clock size={36} color={GOLD} />
                ) : activeTab === "confirmed" ? (
                  <CheckCircle2 size={36} color={GREEN} />
                ) : (
                  <XCircle size={36} color={RED} />
                )}
              </View>

              <Text style={[styles.emptyTitle, { color: palette.text }]}>
                {activeTab === "pending"
                  ? "No Pending Bookings"
                  : activeTab === "confirmed"
                  ? "No Confirmed Bookings Yet"
                  : "No Cancelled Bookings"}
              </Text>

              <Text style={[styles.emptySubtitle, { color: palette.muted }]}>
                {`You currently have no ${activeTab} bookings in your account history.`}
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explore vendors"
                onPress={() => router.push("/(tabs)/Categories")}
                style={styles.exploreBtn}
              >
                <Sparkles size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.exploreBtnText}>Explore Wedding Vendors</Text>
              </Pressable>
            </View>
          ) : (
            filteredBookings.map((booking) => {
              const statusLower = (booking.booking_status || "").toLowerCase();
              const isConfirmed = statusLower === "accepted" || statusLower === "confirmed" || statusLower === "completed";
              const isAdminPending = statusLower === "admin_pending";
              const isVendorPending = statusLower === "vendor_pending" || statusLower === "pending_vendor_confirmation" || statusLower === "pending";
              const isPendingPayment = statusLower === "pending_payment";
              const isPending = isAdminPending || isVendorPending || isPendingPayment;
              const isCustomerCancelled = statusLower === "customer_cancelled";
              const isAdminCancelled = statusLower === "admin_cancelled";
              const isVendorRejected = statusLower === "vendor_rejected";
              const isCancelled = isCustomerCancelled || isAdminCancelled || isVendorRejected || statusLower.startsWith("cancel");

              const feePaid = booking.booking_fee_amount ?? booking.advance_amount ?? 0;
              const refundInfo = getRefundStatusInfo(booking.refund_status);

              const isPlatformPaymentPaid =
                booking.payment_status === "paid_booking_fee" ||
                booking.payment_status === "paid_advance" ||
                booking.payment_status === "paid" ||
                booking.payment_status === "free_zero_fee" ||
                feePaid === 0;

              // Awaiting Vendor Acceptance:
              // Booking is pending, AND payment is verified (or zero fee), OR admin/vendor pending
              const isAwaitingVendorAcceptance =
                !isConfirmed &&
                !isCancelled &&
                (isPlatformPaymentPaid || isAdminPending || isVendorPending) &&
                statusLower !== "pending_payment";

              // Truly Payment Pending:
              // Only when platform payment has NOT been verified
              const isTrulyPaymentPending =
                !isPlatformPaymentPaid &&
                !isConfirmed &&
                !isCancelled &&
                statusLower === "pending_payment";

              const eventDateDisplay =
                booking.total_days && booking.total_days > 1
                  ? `${formatDate(booking.start_date || booking.event_date)} – ${formatDate(booking.end_date)} (${booking.total_days} Days)`
                  : formatDate(booking.event_date);

              const cardKey = String(booking.id || booking.booking_id || booking.ticket_id);
              const isExpanded = Boolean(expandedCardIds[cardKey]);

              return (
                <View
                  key={cardKey}
                  onLayout={(e) => {
                    cardYCoords.current[cardKey] = e.nativeEvent.layout.y;
                  }}
                  style={[
                    styles.bookingCard,
                    {
                      backgroundColor: palette.surface,
                      borderColor: highlightedCardId === cardKey ? PINK : palette.cardBorder,
                      borderWidth: highlightedCardId === cardKey ? 2 : 1,
                    },
                    highlightedCardId === cardKey && styles.highlightedCardGlow,
                  ]}
                >
                  {/* Card Header: Ticket Pill & Status Badge + Dropdown Button */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isExpanded ? "Minimize card" : "Maximize card"}
                    onPress={() => toggleCardExpand(cardKey)}
                    style={styles.cardTop}
                  >
                    <View style={styles.cardTopLeft}>
                      <View style={styles.ticketPill}>
                        <Text selectable style={styles.ticketPillText}>#{booking.ticket_id}</Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          isConfirmed
                            ? { backgroundColor: "#DCFCE7" }
                            : isAwaitingVendorAcceptance
                            ? { backgroundColor: "#FEF3C7" }
                            : isTrulyPaymentPending
                            ? { backgroundColor: "#FEF3C7" }
                            : { backgroundColor: "#FEE2E2" },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            isConfirmed
                              ? { color: "#15803D" }
                              : isAwaitingVendorAcceptance
                              ? { color: "#B45309" }
                              : isTrulyPaymentPending
                              ? { color: "#B45309" }
                              : { color: "#B91C1C" },
                          ]}
                        >
                          {isConfirmed
                            ? "CONFIRMED & UNLOCKED"
                            : isAwaitingVendorAcceptance
                            ? "AWAITING VENDOR ACCEPTANCE"
                            : isTrulyPaymentPending
                            ? "PAYMENT PENDING"
                            : isCustomerCancelled
                            ? "CANCELLED BY YOU"
                            : isAdminCancelled
                            ? "CANCELLED BY ADMIN"
                            : isVendorRejected
                            ? "DECLINED BY VENDOR"
                            : "CANCELLED"}
                        </Text>
                      </View>
                    </View>

                    {/* Dropdown Button to Maximize / Minimize */}
                    <View style={[styles.dropdownBtn, isExpanded && styles.dropdownBtnActive]}>
                      {isExpanded ? (
                        <ChevronUp size={16} color={PINK} strokeWidth={2.4} />
                      ) : (
                        <ChevronDown size={16} color={PINK} strokeWidth={2.4} />
                      )}
                    </View>
                  </Pressable>

                  {/* Vendor & Package Details */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isExpanded ? "Minimize card" : "Maximize card"}
                    onPress={() => toggleCardExpand(cardKey)}
                    style={styles.vendorHeaderRow}
                  >
                    <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                      <Text style={[styles.vendorName, { color: palette.text }]}>
                        {booking.vendor_name || "Wedding Vendor"}
                      </Text>
                      <Text numberOfLines={isExpanded ? undefined : 1} style={[styles.packageName, { color: palette.muted }]}>
                        {booking.package_title}
                      </Text>
                    </View>

                    {/* When minimized: Compact Price Badge on the right */}
                    {!isExpanded ? (
                      <View style={[styles.compactPriceBadge, { backgroundColor: palette.surfaceSoft }]}>
                        <Text style={[styles.compactPriceLabel, { color: palette.muted }]}>TOTAL</Text>
                        <Text style={[styles.compactPriceValue, { color: palette.text }]}>{money(booking.total_amount)}</Text>
                      </View>
                    ) : null}
                  </Pressable>

                  {/* When minimized: Summary row (Date & Paid on left, View Ticket button on right) */}
                  {!isExpanded ? (
                    <View style={styles.compactBottomRow}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={isExpanded ? "Minimize card" : "Maximize card"}
                        onPress={() => toggleCardExpand(cardKey)}
                        style={styles.compactMetaLeft}
                      >
                        <View style={styles.detailItem}>
                          <CalendarDays size={12} color={PINK} />
                          <Text style={[styles.compactMetaText, { color: palette.muted }]}>{eventDateDisplay}</Text>
                        </View>
                        <Text style={[styles.dot, { color: palette.muted }]}>•</Text>
                        <Text style={[styles.compactMetaText, { color: isPlatformPaymentPaid ? GREEN : GOLD, fontWeight: "700" }]}>
                          {feePaid === 0 ? "Fee: ₹0 (Free)" : `Fee: ${money(feePaid)} • ${isPlatformPaymentPaid ? "Paid" : "Pending"}`}
                        </Text>
                      </Pressable>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`View details for booking ${booking.ticket_id}`}
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            setSelectedDetailsBookingRef(booking.id || booking.ticket_id);
                          }}
                          style={[styles.minimizedDetailsBtn, { borderColor: PINK }]}
                        >
                          <FileText size={12} color={PINK} />
                          <Text style={[styles.minimizedDetailsBtnText, { color: PINK }]}>Details</Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`View ticket for booking ${booking.ticket_id}`}
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            setSelectedTicketBooking(booking);
                          }}
                          style={({ pressed }) => [
                            styles.minimizedTicketBtn,
                            pressed && styles.minimizedTicketBtnPressed,
                          ]}
                        >
                          <Ticket size={12} color="#FFF" />
                          <Text style={styles.minimizedTicketBtnText}>Ticket</Text>
                          <ChevronRight size={12} color="#FFF" strokeWidth={2.4} />
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {/* MAXIMIZED / EXPANDED CONTENT */}
                  {isExpanded ? (
                    <View style={styles.expandedContent}>
                      {/* Date & Event Type */}
                      <View style={styles.detailsRow}>
                        <View style={styles.detailItem}>
                          <CalendarDays size={14} color={PINK} />
                          <Text style={[styles.detailText, { color: palette.muted }]}>{eventDateDisplay}</Text>
                        </View>
                        {booking.event_type ? (
                          <>
                            <Text style={[styles.dot, { color: palette.muted }]}>•</Text>
                            <Text style={[styles.detailText, { color: palette.muted }]}>{booking.event_type}</Text>
                          </>
                        ) : null}
                      </View>

                      {/* Financial Breakdown (Total, Booking Fee, Direct Vendor Due) */}
                      <View style={[styles.financeStrip, { backgroundColor: palette.surfaceSoft }]}>
                        <View style={styles.financeCell}>
                          <Text style={[styles.finLabel, { color: palette.muted }]}>TOTAL VALUE</Text>
                          <Text style={[styles.finVal, { color: palette.text }]}>{money(booking.total_amount)}</Text>
                        </View>
                        <View style={styles.financeCell}>
                          <Text style={[styles.finLabel, { color: GREEN }]}>BOOKING FEE</Text>
                          <Text style={[styles.finVal, { color: GREEN }]}>
                            {feePaid === 0 ? "₹0 (Free)" : `${money(feePaid)} ${isPlatformPaymentPaid ? "• Paid" : ""}`}
                          </Text>
                        </View>
                        <View style={styles.financeCell}>
                          <Text style={[styles.finLabel, { color: GOLD }]}>DIRECT TO VENDOR</Text>
                          <Text style={[styles.finVal, { color: GOLD }]}>{money(booking.due_amount)}</Text>
                        </View>
                      </View>

                      {/* Status Explanation Banners */}
                      {isCancelled ? (
                        <View style={styles.cancelledBanner}>
                          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, marginBottom: 4 }}>
                            <Text style={styles.cancelledBannerTitle}>
                              🔴 {isVendorRejected ? "Declined by Vendor" : isAdminCancelled ? "Cancelled by Admin" : isCustomerCancelled ? "Cancelled by You" : "Cancelled"}
                            </Text>
                            {feePaid > 0 ? (
                              <View style={[styles.refundBadgePill, { backgroundColor: refundInfo.bgColor, borderColor: refundInfo.borderColor }]}>
                                <Text style={[styles.refundBadgePillText, { color: refundInfo.textColor }]}>
                                  ● {refundInfo.label}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.cancelledBannerText}>
                            {feePaid > 0
                              ? refundInfo.status === "completed"
                                ? `Full 100% refund of ${money(feePaid)} has been completed.`
                                : refundInfo.status === "processing"
                                ? `Our team is processing your ${money(feePaid)} booking fee refund.`
                                : refundInfo.status === "failed"
                                ? `Refund processing encountered an issue. Please contact RoyalLagn support for ticket #${booking.ticket_id}.`
                                : `If the vendor rejects your booking, you are eligible for a full refund of your RoyalLagn booking fee. Our team will process your refund, and you can track its status in My Bookings.`
                              : "Your zero-fee booking was cancelled."}
                          </Text>
                        </View>
                      ) : isAwaitingVendorAcceptance ? (
                        <View
                          style={[
                            styles.pendingInfoContainer,
                            {
                              backgroundColor: dark ? "#1C141D" : "#FFF7FA",
                              borderColor: dark ? "#382330" : "#FBCFE8",
                            },
                          ]}
                        >
                          {/* 1. Vendor Contact Locked */}
                          <View style={styles.pendingInfoRow}>
                            <View style={[styles.pendingInfoIconCircle, { backgroundColor: dark ? "#311826" : "#FCE7F3" }]}>
                              <Lock size={13} color={PINK} strokeWidth={2.4} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.pendingInfoTitle, { color: palette.text }]}>
                                Vendor Contact — Locked
                              </Text>
                              <Text style={[styles.pendingInfoDesc, { color: palette.muted }]}>
                                Once the vendor accepts your booking, their phone number and WhatsApp details will be available on your booking ticket.
                              </Text>
                            </View>
                          </View>

                          <View style={[styles.pendingInfoDivider, { backgroundColor: dark ? "#2E1C27" : "#F9D5E5" }]} />

                          {/* 2. Full Refund Protection */}
                          <View style={styles.pendingInfoRow}>
                            <View style={[styles.pendingInfoIconCircle, { backgroundColor: dark ? "#064E3B25" : "#DCFCE7" }]}>
                              <ShieldCheck size={14} color={GREEN} strokeWidth={2.4} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.pendingInfoTitle, { color: GREEN }]}>
                                Full Refund Protection
                              </Text>
                              <Text style={[styles.pendingInfoDesc, { color: palette.muted }]}>
                                If the vendor rejects your booking, you are eligible for a full refund of your RoyalLagn booking fee. Our team will process your refund, and you can track its status in My Bookings.
                              </Text>
                            </View>
                          </View>
                        </View>
                      ) : isTrulyPaymentPending ? (
                        <View style={styles.pendingBanner}>
                          <Text style={styles.pendingBannerTitle}>⏳ Payment Unverified</Text>
                          <Text style={styles.pendingBannerText}>
                            Your booking fee has not been verified. If debited, retry verification before making another payment.
                          </Text>
                          <Pressable accessibilityRole="button" accessibilityLabel={`Retry payment verification ${booking.ticket_id}`}
                            disabled={verifyingBookingId !== null} onPress={() => void retryPaymentVerification(booking)}>
                            <Text style={[styles.pendingBannerTitle,{color:PINK}]}>{verifyingBookingId===booking.id ? "Verifying Payment…" : "Retry Payment Verification"}</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <View style={styles.confirmedBanner}>
                          <Text style={styles.confirmedBannerTitle}>✓ Booking Confirmed & Contacts Unlocked</Text>
                          <Text style={styles.confirmedBannerText}>
                            Vendor has accepted your booking! Direct phone, WhatsApp, and Google Maps venue details are active. Present ticket #{booking.ticket_id} on event day.
                          </Text>
                        </View>
                      )}

                      {/* Card Footer CTAs: Booking Details & View E-Ticket */}
                      <View style={styles.cardFooterRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`View booking details ${booking.ticket_id}`}
                          onPress={() => setSelectedDetailsBookingRef(booking.id || booking.ticket_id)}
                          style={[styles.detailsCtaBtn, { borderColor: PINK }]}
                        >
                          <FileText size={14} color={PINK} />
                          <Text style={[styles.detailsCtaBtnText, { color: PINK }]}>Booking Details</Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`View ticket for booking ${booking.ticket_id}`}
                          onPress={() => setSelectedTicketBooking(booking)}
                          style={[styles.ticketCtaBtn, { backgroundColor: PINK }]}
                        >
                          <Ticket size={14} color="#FFFFFF" />
                          <Text style={styles.ticketCtaBtnText}>
                            {isCancelled
                              ? "Refund Details"
                              : isPending
                              ? "Status & Ticket"
                              : "View E-Ticket"}
                          </Text>
                          <ChevronRight size={14} color="#FFFFFF" />
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* 3D Popped-Up Luxury Ticket Modal */}
      <LuxuryTicketModal
        visible={Boolean(customerId && bookingsOwner === customerId && selectedTicketBooking)}
        booking={customerId && bookingsOwner === customerId ? selectedTicketBooking : null}
        onClose={() => setSelectedTicketBooking(null)}
        dark={dark}
      />

      {/* Booking Details Modal with 5-Day Cancellation Lock & Contact Details */}
      <BookingDetailsModal
        visible={Boolean(customerId && bookingsOwner === customerId && selectedDetailsBookingRef)}
        bookingRef={customerId && bookingsOwner === customerId ? selectedDetailsBookingRef || "" : ""}
        role="customer"
        dark={dark}
        onClose={() => setSelectedDetailsBookingRef(null)}
        onBookingUpdated={() => {
          void loadBookings();
        }}
        onOpenTicket={(ticketId) => {
          const b = bookings.find((item) => item.ticket_id === ticketId || item.id === ticketId);
          if (b) {
            setSelectedTicketBooking(b);
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 80, gap: 18 },
  desktopContent: { maxWidth: 840, alignSelf: "center", width: "100%" },
  flex: { flex: 1, minWidth: 0 },

  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 14,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  eyebrowText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  title: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 14,
    marginTop: 8,
    lineHeight: 21,
  },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  statsRibbon: {
    flexDirection: "row",
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 16,
    paddingHorizontal: 10,
    marginTop: 4,
    alignItems: "center",
  },
  statCell: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 4,
  },
  statNum: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: "800",
  },
  statLabel: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: "600",
    marginTop: 6,
    textAlign: "center",
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  statDivider: {
    width: 1,
    height: 36,
  },

  topSection: {
    gap: 14,
  },
  stickyTabsWrapper: {
    paddingTop: 4,
    paddingBottom: 8,
    zIndex: 50,
  },
  tabsTrackContainer: {
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 5,
    shadowColor: "#171118",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 7,
    elevation: 2,
  },
  tabsRowContent: {
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },
  tabChip: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 2,
    paddingVertical: 12,
    borderRadius: 11,
    borderWidth: 0,
  },
  tabChipInactive: {
    backgroundColor: "transparent",
    borderColor: "transparent",
  },
  tabChipPressed: {
    backgroundColor: "rgba(233, 30, 99, 0.08)",
  },
  tabChipActivePending: {
    backgroundColor: PINK,
  },
  tabChipActiveConfirmed: {
    backgroundColor: PINK,
  },
  tabChipActiveCancelled: {
    backgroundColor: PINK,
  },
  tabChipText: {
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  tabChipTextActive: {
    color: "#FFFFFF",
    fontWeight: "800",
  },
  itemsContainer: {
    gap: 16,
    marginTop: 6,
  },

  guestNotice: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    gap: 14,
    marginTop: 2,
  },
  guestNoticeTitle: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "800",
  },
  guestNoticeDesc: {
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  loginMiniBtn: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  loginMiniBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },

  bookingCard: {
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    gap: 12,
    ...Platform.select({
      web: { boxShadow: "0 4px 14px rgba(0,0,0,0.04)" },
      default: { elevation: 1 },
    }),
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cardTopLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    flexWrap: "wrap",
    paddingRight: 8,
  },
  dropdownBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(233, 30, 99, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(233, 30, 99, 0.16)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  dropdownBtnActive: {
    backgroundColor: "rgba(233, 30, 99, 0.16)",
    borderColor: PINK,
  },
  ticketPill: {
    backgroundColor: "#F6F0FF",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  ticketPillText: {
    color: "#7E22CE",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  statusPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "800",
    letterSpacing: 0.3,
  },

  vendorRow: {
    gap: 2,
    marginTop: 2,
  },
  vendorHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  vendorName: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: "800",
  },
  packageName: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 2,
    fontWeight: "600",
  },
  compactPriceBadge: {
    alignItems: "flex-end",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  compactPriceLabel: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  compactPriceValue: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
    marginTop: 2,
  },
  compactBottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 4,
    paddingTop: 12,
    flexWrap: "wrap",
  },
  compactMetaLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    flexWrap: "wrap",
  },
  compactMetaText: {
    fontSize: 13,
    lineHeight: 18,
  },
  minimizedTicketBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: PINK,
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    marginLeft: "auto",
    ...Platform.select({
      web: { boxShadow: "0 2px 6px rgba(225, 29, 72, 0.2)" },
      default: {
        elevation: 2,
        shadowColor: PINK,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.18,
        shadowRadius: 3,
      },
    }),
  },
  minimizedTicketBtnPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  minimizedTicketBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  expandedContent: {
    gap: 10,
    marginTop: 6,
  },

  detailsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  detailItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  detailText: {
    fontSize: 13,
  },
  dot: {
    fontSize: 13,
  },

  financeStrip: {
    flexDirection: "row",
    padding: 12,
    borderRadius: 14,
    justifyContent: "space-between",
  },
  financeCell: {
    alignItems: "center",
  },
  finLabel: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  finVal: {
    fontSize: 14,
    fontWeight: "800",
    marginTop: 3,
  },

  minimizedDetailsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  minimizedDetailsBtnText: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "700",
  },

  cardFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 8,
  },
  detailsCtaBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  detailsCtaBtnText: {
    fontSize: 12,
    fontWeight: "800",
  },
  ticketCtaBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  ticketCtaBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
    marginTop: 4,
  },
  viewTicketText: {
    fontSize: 13,
    fontWeight: "800",
  },

  confirmedBanner: {
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  confirmedBannerTitle: {
    color: "#166534",
    fontSize: 12,
    fontWeight: "800",
  },
  confirmedBannerText: {
    color: "#14532D",
    fontSize: 11,
    lineHeight: 16,
  },

  cancelledBanner: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  cancelledBannerTitle: {
    color: "#991B1B",
    fontSize: 12,
    fontWeight: "800",
  },
  cancelledBannerText: {
    color: "#7F1D1D",
    fontSize: 11,
    lineHeight: 16,
  },

  pendingBanner: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FCD34D",
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  pendingBannerTitle: {
    color: "#92400E",
    fontSize: 12,
    fontWeight: "800",
  },
  pendingBannerText: {
    color: "#78350F",
    fontSize: 11,
    lineHeight: 16,
  },

  enquiryCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
  },

  emptyBox: {
    padding: 40,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    marginTop: 16,
  },
  emptyIconBubble: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: "center",
    maxWidth: 340,
    lineHeight: 19,
  },
  exploreBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: PINK,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 8,
  },
  exploreBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  locatingBanner: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 12,
  },
  locatingTitle: {
    fontSize: 13,
    fontWeight: "800",
  },
  locatingSubtitle: {
    fontSize: 11,
    lineHeight: 15,
  },
  locatingFailedBanner: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 12,
  },
  locatingFailedTitle: {
    fontSize: 13,
    fontWeight: "800",
  },
  locatingFailedSubtitle: {
    fontSize: 11,
    lineHeight: 15,
  },
  retryRefreshBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    marginLeft: 8,
  },
  retryRefreshBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  highlightedCardGlow: {
    shadowColor: PINK,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  pendingInfoContainer: {
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    marginVertical: 12,
    gap: 10,
  },
  pendingInfoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  pendingInfoIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  pendingInfoTitle: {
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 2,
  },
  pendingInfoDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  pendingInfoDivider: {
    height: 1,
    width: "100%",
  },
  refundBadgePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  refundBadgePillText: {
    fontSize: 10,
    fontWeight: "800",
  },
});
