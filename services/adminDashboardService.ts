import type { DashboardPeriod } from "@/lib/adminDashboardPeriod";
import { revenueDateKey } from "@/lib/adminRevenue";
import { supabase } from "@/services/supabase";
import { subscribeAdminTables } from "@/services/adminRealtime";
import type {
  AdminDashboardSnapshot,
  DashboardActivity,
  DashboardHealth,
  DashboardSection,
  DashboardStatistics,
  RecentPublicUser,
  RecentVendorApplication,
} from "@/types/adminDashboard";

const CACHE_TTL = 30_000;
let cache: AdminDashboardSnapshot | null = null;
let request: Promise<AdminDashboardSnapshot> | null = null;
let realtimeOnline = false;
let invalidation = 0;

const startOfToday = () => {
  const day = revenueDateKey(new Date().toISOString());
  return new Date(`${day}T00:00:00+05:30`).toISOString();
};

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to load this dashboard section.";

async function count(
  table: string,
  filters: (query: any) => any = (query) => query,
) {
  const result = await filters(
    supabase.from(table).select("id", { count: "exact", head: true }),
  );
  if (result.error) throw result.error;
  return result.count ?? 0;
}

async function loadRatings(period?: DashboardPeriod): Promise<{ rating: number }[]> {
  const rows: { rating: number }[] = [];
  for (let from = 0; ; from += 500) {
    let query = supabase.from("reviews").select("rating").order("id").range(from, from + 499);
    if (period) query = query.gte("created_at", period.start.toISOString()).lt("created_at", period.endExclusive.toISOString());
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < 500) return rows;
  }
}

async function loadStatistics(period?: DashboardPeriod): Promise<DashboardStatistics> {
  const today = period?.start.toISOString() ?? startOfToday();
  const during = (q: any, column = "created_at") => period ? q.gte(column, today).lt(column, period.endExclusive.toISOString()) : q.gte(column, today);
  const scoped = (q: any) => period ? during(q) : q;
  const [
    publicUsers,
    totalVendors,
    pendingApplications,
    pendingVendorDeletionRequests,
    approvedVendors,
    rejectedApplications,
    categories,
    reviews,
    ratings,
    todayPublicRegistrations,
    todayVendorRegistrations,
    todayApplications,
    todayApprovals,
    todayRejections,
    todayReviews,
    incompleteVendorProfiles,
    expiredSubscriptions,
    pendingBookings,
    totalBookings,
    pendingReferralVerifications,
    pendingReferralWithdrawals,
  ] = await Promise.all([
    count("profiles", (q) => scoped(q.eq("role", "public_user"))),
    count("vendors", scoped),
    count("vendor_applications", (q) => q.eq("status", "pending")),
    count("account_deletion_requests", (q) =>
      q.eq("account_type", "vendor").in("status", ["pending", "verified", "processing"]),
    ),
    count("vendors", (q) => q.eq("is_verified", true)),
    count("vendor_applications", (q) => q.eq("status", "rejected")),
    count("categories"),
    count("reviews", scoped),
    loadRatings(period),
    count("profiles", (q) => during(q.eq("role", "public_user"))),
    count("profiles", (q) => during(q.eq("role", "vendor"))),
    count("vendor_applications", (q) => during(q, "submitted_at")),
    count("vendor_applications", (q) => during(q.eq("status", "approved"), "reviewed_at")),
    count("vendor_applications", (q) => during(q.eq("status", "rejected"), "reviewed_at")),
    count("reviews", (q) => during(q)),
    count("vendors", (q) => q.or("description.is.null,logo_url.is.null")),
    supabase.rpc("admin_subscription_metrics").then(({ data, error }) => {
      if (error || !data) throw error || new Error("Subscription metrics unavailable.");
      return Number(data.expired ?? 0);
    }),
    count("vendor_bookings", (q) =>
      q.in("booking_status", ["ADMIN_PENDING", "admin_pending", "VENDOR_PENDING", "vendor_pending", "pending_vendor_confirmation", "pending", "pending_payment"]),
    ),
    count("vendor_bookings"),
    count("customer_payment_destinations", (q) => q.eq("status", "pending")),
    count("referral_payout_requests", (q) =>
      q.in("status", ["requested", "under_review", "approved", "processing", "payment_pending"]),
    ),
  ]);
  const values = ratings.map((item) => Number(item.rating));
  const averageRating = values.length
    ? values.reduce((sum, rating) => sum + rating, 0) / values.length
    : 0;
  return {
    publicUsers,
    totalVendors,
    pendingApplications,
    pendingVendorDeletionRequests,
    approvedVendors,
    rejectedApplications,
    categories,
    reviews,
    averageRating,
    todayPublicRegistrations,
    todayVendorRegistrations,
    todayApplications,
    todayApprovals,
    todayRejections,
    todayReviews,
    incompleteVendorProfiles,
    expiredSubscriptions,
    pendingBookings,
    totalBookings,
    pendingReferralVerifications,
    pendingReferralWithdrawals,
  };
}

async function loadApplications(): Promise<RecentVendorApplication[]> {
  const { data, error } = await supabase
    .from("vendor_applications")
    .select("id,business_name,full_name,status,submitted_at,reviewed_at,categories(name)")
    .order("submitted_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  return (data ?? []).map((item: any) => ({
    id: item.id,
    businessName: item.business_name,
    ownerName: item.full_name,
    category: Array.isArray(item.categories)
      ? item.categories[0]?.name ?? "Uncategorized"
      : item.categories?.name ?? "Uncategorized",
    submittedAt: item.submitted_at,
    reviewedAt: item.reviewed_at,
    status: item.status,
  }));
}

async function loadUsers(): Promise<RecentPublicUser[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id,full_name,email,profile_image,created_at,is_active")
    .eq("role", "public_user")
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  return (data ?? []).map((item) => ({
    id: item.id,
    fullName: item.full_name,
    email: item.email,
    profileImage: item.profile_image,
    createdAt: item.created_at,
    isActive: item.is_active,
  }));
}

async function loadActivity(
  applications: RecentVendorApplication[],
  users: RecentPublicUser[],
): Promise<DashboardActivity[]> {
  const { data: reviews, error } = await supabase
    .from("reviews")
    .select("id,created_at,profiles(full_name)")
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  const events: DashboardActivity[] = [
    ...users.map((user) => ({
      id: `user-${user.id}`,
      kind: "user" as const,
      action: "Public user registered",
      actor: user.fullName,
      target: user.email,
      createdAt: user.createdAt,
    })),
    ...applications.map((application) => ({
      id: `application-${application.id}`,
      kind: application.status === "approved"
        ? "approved" as const
        : application.status === "rejected"
          ? "rejected" as const
          : "application" as const,
      action: application.status === "approved"
        ? "Vendor Approved"
        : application.status === "rejected"
          ? "Vendor Rejected"
          : "Vendor Submitted Application",
      actor: application.status === "pending" ? application.ownerName : "Administrator",
      target: application.businessName,
      createdAt: application.status === "pending"
        ? application.submittedAt
        : application.reviewedAt ?? application.submittedAt,
    })),
    ...(reviews ?? []).map((review: any) => ({
      id: `review-${review.id}`,
      kind: "review" as const,
      action: "Review submitted",
      actor: Array.isArray(review.profiles)
        ? review.profiles[0]?.full_name ?? "Public user"
        : review.profiles?.full_name ?? "Public user",
      target: "Vendor review",
      createdAt: review.created_at,
    })),
  ];
  return events
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 8);
}

async function loadHealth(): Promise<DashboardHealth> {
  const [database, auth] = await Promise.all([
    supabase.from("categories").select("id", { head: true, count: "exact" }),
    supabase.auth.getSession(),
  ]);
  return {
    supabase: database.error ? "unavailable" : "online",
    database: database.error ? "unavailable" : "online",
    authentication: auth.error ? "unavailable" : "online",
    realtime: realtimeOnline ? "online" : "unavailable",
    mediaStorage:
      process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME
        ? "configured"
        : "unavailable",
    smtp: "unavailable",
    lastCheckedAt: new Date().toISOString(),
  };
}

async function section<T>(loader: () => Promise<T>): Promise<DashboardSection<T>> {
  try {
    return { data: await loader(), error: null };
  } catch (error) {
    return { data: null, error: message(error) };
  }
}

async function fetchSnapshot(): Promise<AdminDashboardSnapshot> {
  const [statistics, applications, users, health] = await Promise.all([
    section(loadStatistics),
    section(loadApplications),
    section(loadUsers),
    section(loadHealth),
  ]);
  const activity = applications.data && users.data
    ? await section(() => loadActivity(applications.data!, users.data!))
    : {
        data: null,
        error: applications.error || users.error || "Activity dependencies failed.",
      };
  return { statistics, applications, users, activity, health, loadedAt: Date.now() };
}

export const AdminDashboardService = {
  loadPeriodStatistics: (period: DashboardPeriod) => section(() => loadStatistics(period)),
  async load(force = false) {
    if (!force && cache && Date.now() - cache.loadedAt < CACHE_TTL) return cache;
    if (request) return request;
    request = (async () => {
      for (;;) {
        const version = invalidation;
        const result = await fetchSnapshot();
        if (version === invalidation) return result;
      }
    })()
      .then((snapshot) => {
        cache = snapshot;
        return snapshot;
      })
      .finally(() => { request = null; });
    return request;
  },
  invalidate() {
    invalidation++;
    cache = null;
  },
  subscribe(onChange: () => void, onStatus: (online: boolean) => void) {
    return subscribeAdminTables("admin-dashboard", [
      "vendor_applications", "profiles", "reviews", "vendors", "categories",
      "account_deletion_requests", "vendor_subscriptions", "subscription_plans",
      "vendor_bookings", "customer_payment_destinations", "referral_payout_requests",
    ], onChange, (online) => { realtimeOnline = online; onStatus(online); });
  },
};
