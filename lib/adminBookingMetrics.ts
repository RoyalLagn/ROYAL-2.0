type Booking = { source?: string; booking_status: string; payment_status?: string; razorpay_payment_id?: string | null; booking_fee_amount?: number; advance_amount?: number; refund_amount?: number | null; refund_status?: string | null };

export const isAdminPendingBooking = (b: Booking) => ["ADMIN_PENDING", "admin_pending", "pending_payment", "pending"].includes(b.booking_status);
export const isVendorPendingBooking = (b: Booking) => ["VENDOR_PENDING", "vendor_pending", "pending_vendor_confirmation"].includes(b.booking_status);
export const isConfirmedBooking = (b: Booking) => ["ACCEPTED", "accepted", "confirmed", "completed"].includes(b.booking_status);
export const isCancelledBooking = (b: Booking) => ["CUSTOMER_CANCELLED", "ADMIN_CANCELLED", "VENDOR_REJECTED", "customer_cancelled", "admin_cancelled", "vendor_rejected", "cancelled_by_vendor", "cancelled_by_customer", "cancelled"].includes(b.booking_status);
export const hasCollectedBookingPayment = (b: Booking) => b.source === "online" && Boolean(b.razorpay_payment_id) && ["paid_advance", "paid_booking_fee", "paid", "refunded"].includes(b.payment_status || "");
export const collectedBookingFee = (b: Booking) => hasCollectedBookingPayment(b) ? Number(b.booking_fee_amount ?? b.advance_amount ?? 0) : 0;
export const isRefundedBooking = (b: Booking) => ["refunded", "refund_successful"].includes((b.refund_status || "").toLowerCase());
export const isPendingBookingRefund = (b: Booking) => hasCollectedBookingPayment(b) && Number(b.refund_amount || 0) > 0 && ["pending", "processing", "failed", "refund_pending", "refund_processing", "refund_failed"].includes((b.refund_status || "").toLowerCase());
