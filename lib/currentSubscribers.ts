type Subscription = { vendor_id: string; created_at: string; status: string; plan_name: string; expiry_date: string | null; access_source: string };

/** Revenue history keeps its purchased plan; the subscriber list shows current access. */
export function currentSubscribers<T extends Subscription>(rows: T[], now = Date.now()): T[] {
  const vendors = new Map<string, T>();
  for (const row of [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    if (vendors.has(row.vendor_id)) continue;
    if (["pending", "failed"].includes(row.status)) continue;
    const active = ["active", "trial", "launch_offer", "past_due", "grace_period", "cancelled"].includes(row.status)
      && (!row.expiry_date || Date.parse(row.expiry_date) > now);
    vendors.set(row.vendor_id, active ? row : { ...row, plan_name: "Free", status: "active", access_source: "free_fallback" });
  }
  return [...vendors.values()];
}
