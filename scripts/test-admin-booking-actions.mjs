import assert from "node:assert/strict";
import fs from "node:fs";

const metricsSource = fs.readFileSync(new URL("../lib/adminBookingMetrics.ts", import.meta.url), "utf8");
const screenSource = fs.readFileSync(new URL("../app/AdminBookings.tsx", import.meta.url), "utf8");

assert.match(
  metricsSource,
  /shouldShowAdminVerificationActions\s*=\s*\(b:\s*Booking\)\s*=>\s*isAdminPendingBooking\(b\)/,
  "Admin verification actions must be available for every booking shown in that queue"
);
assert.match(
  screenSource,
  /shouldShowAdminVerificationActions\(item\)/,
  "AdminBookings must use the shared action-visibility rule"
);
assert.doesNotMatch(
  screenSource,
  /adminPending\s*&&\s*!paymentPending\s*&&/,
  "Payment display state must not hide Admin Verification actions"
);
assert.match(screenSource, /<Text style=\{styles\.forwardToVendorBtnText\}>Send to Vendor<\/Text>/);
assert.match(screenSource, /<Text style=\{styles\.adminCancelBtnText\}>Cancel & Refund<\/Text>/);

console.log("Admin booking action visibility checks passed.");
