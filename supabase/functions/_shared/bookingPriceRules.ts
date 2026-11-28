/** Shared by checkout and authoritative order creation. Day labels take precedence;
 * explicit fixed/per-event prices apply once, all other package rates apply per day. */
export function isPerDayBookingPackage(pkg: {duration_label?: string | null; price_type?: string | null}): boolean {
  const duration=(pkg.duration_label || '').toLowerCase();
  if (duration.includes('day') || duration.includes('daily')) return true;
  if (duration.includes('event') || duration.includes('fixed') || (pkg.price_type || '').toLowerCase()==='fixed') return false;
  return true;
}
