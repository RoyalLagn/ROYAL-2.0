// Aggregate runner for the safe, non-credentialed local domain/smoke checks.
// Deliberately excludes `test:profile-e2e`, which needs staging Supabase
// credentials in `.env` and hits a real backend.
import { spawnSync } from "node:child_process";

const CHECKS = [
  { name: "admin-period-commission", script: "scripts/test-admin-period-commission.mjs", strip: false },
  { name: "expenses-guides-admin-revenue", script: "scripts/test-expenses-guides-admin-revenue.mjs", strip: false },
  { name: "booking-referral-location", script: "scripts/test-booking-referral-location.mjs", strip: false },
  { name: "vendor-reporting", script: "scripts/test-vendor-reporting.mjs", strip: true },
  { name: "admin-data-integrity", script: "scripts/test-admin-data-integrity.mjs", strip: false },
  { name: "revenue-provider-costs", script: "scripts/test-revenue-provider-costs.mjs", strip: false },
  { name: "admin-revenue", script: "scripts/test-admin-revenue.mjs", strip: true },
  { name: "profile-smoke", script: "scripts/smoke-profile-propagation.mjs", strip: false },
  { name: "subscriptions", script: "scripts/test-subscription-domain.mjs", strip: true },
  { name: "razorpay-credentials", script: "scripts/test-razorpay-credentials.mjs", strip: true },
  { name: "booking-service-failures", script: "scripts/test-booking-service-failures.cjs", strip: false },
  { name: "checkout-platform-failures", script: "scripts/test-checkout-platform-failures.mjs", strip: false },
  { name: "razorpay-checkout-retry", script: "scripts/test-razorpay-checkout-retry.mjs", strip: false },
  { name: "booking-edge-reliability", script: "scripts/test-booking-edge-reliability.mjs", strip: true },
  { name: "customer-booking-isolation", script: "scripts/test-customer-booking-isolation.cjs", strip: false },
  { name: "booking-payment-handler", script: "scripts/test-booking-payment-handler.mjs", strip: false },
  { name: "packages", script: "scripts/test-package-domain.mjs", strip: true },
  { name: "contacts", script: "scripts/test-contact-actions.mjs", strip: true },
  { name: "external-links", script: "scripts/test-external-link-normalization.mjs", strip: true },
  { name: "safe-navigation", script: "scripts/test-safe-navigation.mjs", strip: true },
  { name: "locations", script: "scripts/test-location-domain.mjs", strip: true },
  { name: "location-discovery", script: "scripts/test-location-discovery-domain.mjs", strip: true },
  { name: "geo-pincode-taluka-mapping", script: "scripts/test-geo-pincode-taluka-mapping.mjs", strip: false },
  { name: "auth-validation", script: "scripts/test-auth-validation.mjs", strip: true },
  { name: "marketing-card-pdf", script: "scripts/test-marketing-card-pdf.mjs", strip: true },
  { name: "regression-guards", script: "scripts/test-regression-guards.mjs", strip: false },
];

let failures = 0;

for (const check of CHECKS) {
  const args = check.strip
    ? ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--experimental-strip-types", check.script]
    : [check.script];
  console.log(`\n--- ${check.name} ---`);
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (result.status !== 0) {
    failures += 1;
    console.error(`FAILED: ${check.name}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}

console.log("\nAll smoke checks passed.");
