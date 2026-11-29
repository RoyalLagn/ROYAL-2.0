/**
 * Public booking package prices are rates for each selected event day.
 *
 * Package metadata such as `fixed`, `per event`, or a duration label describes
 * the package itself; it must not disable the booking's multi-day multiplier.
 * This rule is shared by the UI and authoritative order creation so the amount
 * shown to the customer always matches the amount persisted and charged.
 */
export function isPerDayBookingPackage(_pkg: {duration_label?: string | null; price_type?: string | null}): boolean {
  return true;
}
