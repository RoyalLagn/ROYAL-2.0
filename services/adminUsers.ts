import { supabase } from "@/services/supabase";

export type AdminPublicUser = {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  profile_image: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminUserActivitySummary = {
  bookings: number;
  refunds: number;
  enquiries: number;
};

const columns = "id,full_name,email,phone,profile_image,is_active,created_at,updated_at";

export const AdminUserService = {
  async list(): Promise<AdminPublicUser[]> {
    const { data, error } = await supabase
      .from("profiles")
      .select(columns)
      .eq("role", "public_user")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return (data ?? []) as AdminPublicUser[];
  },

  async get(userId: string): Promise<AdminPublicUser> {
    const { data, error } = await supabase
      .from("profiles")
      .select(columns)
      .eq("id", userId)
      .eq("role", "public_user")
      .single();
    if (error) throw error;
    return data as AdminPublicUser;
  },

  async getActivitySummary(userId: string): Promise<AdminUserActivitySummary> {
    const [bookings, refunds, enquiries] = await Promise.all([
      supabase.from("vendor_bookings").select("id", { count: "exact", head: true }).eq("customer_id", userId),
      supabase.from("booking_refund_requests").select("id", { count: "exact", head: true }).eq("customer_id", userId),
      supabase.from("vendor_enquiries").select("id", { count: "exact", head: true }).eq("customer_id", userId),
    ]);
    const error = bookings.error ?? refunds.error ?? enquiries.error;
    if (error) throw error;
    return {
      bookings: bookings.count ?? 0,
      refunds: refunds.count ?? 0,
      enquiries: enquiries.count ?? 0,
    };
  },

  async setActive(userId: string, isActive: boolean): Promise<void> {
    const { data, error } = await supabase
      .from("profiles")
      .update({ is_active: isActive })
      .eq("id", userId)
      .eq("role", "public_user")
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("User profile was not found or cannot be updated.");
  },

  subscribe(onChange: () => void) {
    const channel = supabase
      .channel(`admin-public-users-${Date.now()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        (payload) => {
          const row = (payload.new ?? payload.old) as { role?: string };
          if (!row.role || row.role === "public_user") onChange();
        },
      )
      .subscribe();
    return () => {
      void channel.unsubscribe();
      void supabase.removeChannel(channel);
    };
  },
};
