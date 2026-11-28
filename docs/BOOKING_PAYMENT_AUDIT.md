# RoyalLagn booking and payment audit — 28 November 2026

The initial audit and follow-up fixes are implemented. Two database migrations and the current three booking/payment Edge Functions are deployed to the live RoyalLagn project. The user confirmed all old bookings were test data and authorized their removal. That reset is complete and verified. Production readiness is still blocked by real Razorpay Test Mode/end-to-end execution, signed-in UI/device validation, and release of the updated frontend; no real financial transactions were initiated.

## Scope and evidence

Reviewed public profile → package/date selection → checkout, both offline entry modals, booking services, vendor transaction summaries, customer/vendor/admin booking screens, cancellation/refund RPCs, Supabase RLS/grants/triggers, native/web Razorpay wrappers, deployed function source, and live booking schema/data. No real charge or refund was initiated. Live test inserts were rolled back; a subsequent query confirmed zero test records remained.

## Existing implementation retained

- Public vendor profiles already have functional package selection, availability and checkout components.
- Web uses the Razorpay Checkout SDK; native uses `react-native-razorpay` in installed native builds. Expo Go cannot run the native payment module.
- Server-created Razorpay orders, callback HMAC verification, payment fetch/capture, signed webhooks, realtime subscriptions and customer/vendor/admin booking reads already exist.
- The current product uses tiered platform connection fees, including zero-fee bookings below ₹2,999. Older scripts/comments describing a universal 30% advance are not evidence of current behavior.
- Paid online booking lifecycle remains `pending_payment` → `ADMIN_PENDING` → `VENDOR_PENDING` → `ACCEPTED`. A booking is deliberately hidden from the vendor's action queue until admin forwarding; the customer and admin can see the intermediate record.
- Existing cancellation, contact unlock, referral and administrative refund workflows were reused.

## Findings and changes

| Finding / root cause | Implemented change |
|---|---|
| Offline insert failures became local `local_*` records and were returned as success | Owned database RPC; errors propagate; success requires a UUID returned by the database |
| Vendor/admin/customer reads merged a shared cache with live records | Booking reads now use Supabase only; obsolete local cache read/write helpers removed |
| Offline retries used fresh timestamp IDs | Deterministic intent keys, database serialization and retry chains; cancelled bookings can be booked again without duplicating retries |
| Offline advance defaulted to 30%; payment status was always paid | Explicit received amount, default zero; pending/advance/full status and due amount derived from actual received amount |
| Zero received could be reported as the full amount in transaction history | Zero remains zero; notes derive status from the received amount; cancellation does not imply completed refund |
| Zero-fee RPC relied on `auth.uid()` while called through a service client | Server reservation explicitly stores the authenticated customer ID, including zero-fee bookings |
| Add-on prices came from the client; selected inactive packages could pass | Packages/add-ons resolved from active vendor-owned database records; client prices ignored |
| Read-then-insert availability checks were not atomic | Vendor-scoped database locks and insert/update availability enforcement |
| Calendar only recognized legacy statuses | Calendar includes admin/vendor pending and accepted statuses plus active payment locks |
| Checkout and webhook finalized to different statuses | Both call the same service-only finalizer and preserve admin verification |
| Webhook did not validate booking amount/currency and ignored database failures | Validate captured status, order, amount and INR; propagate failures for event retry |
| Lost database write after Razorpay order creation could return an unusable checkout | Check write errors; claim order creation once; recover by Razorpay receipt; retain ambiguous reservations |
| Verification memory disappeared on reload | Persist owner/vendor-scoped recovery references before checkout; owner-authenticated gateway reconciliation and My Bookings retry action |
| A failed Razorpay attempt rejected the outer promise while Checkout stayed open | Keep promise pending for an in-modal retry; settle once on success/dismissal |
| Late capture could disappear or collide with another booking | Record captured payment and queue a full refund when cancelled or unavailable |
| Paid-booking shortcut bypassed validation; null customer ownership was accepted | Verify signature/order even for retries; require the authenticated owner, with a service-only backend exception |
| Broad table grants and public RPC execution allowed bypasses | Revoke direct client booking mutation, anonymous mutation RPCs, client zero-fee/finalization and referral-recording bypasses |
| Cancellation could queue a refund for a never-paid reservation | Only recorded online gateway payments create gateway-refund requests |
| Booking refunds were not matched by refund payment ID in webhook lookup | Match refund payment ID; reconcile full requested refund and booking status atomically |
| Manual refund marking could silently fall back to a less strict RPC | Remove fallback; require completed transaction reference; make completion idempotent |
| Historical accepted records could still have pending payments | New forward/accept operations require verified payment or a genuine zero-fee record; historical data is preserved for reconciliation |

## Database and deployment

Migrations are aligned with the versions recorded by the Supabase migration tool:

- `20261128032438_booking_payment_reliability.sql`
- `20261128032705_booking_retry_after_cancellation.sql`

Added `checkout_request_key`, `checkout_order_claimed_at`, `payment_method`, `paid_at`, unique request/order/payment indexes, availability guard, reservation/offline RPCs and refund reconciliation. Updated existing lifecycle functions and grants. Historical bookings were initially preserved; the subsequent explicitly authorized test-data cleanup below removed them. No payment was invented or arbitrarily marked paid.

Deployed functions: `create-booking-order` version 25, `verify-booking-payment` version 23, `razorpay-webhook` version 43. Existing function-level JWT configuration remains unchanged: the booking functions authenticate in their bodies; webhooks authenticate the signed body.

Frontend changes are in the workspace and local development app. Production web/native bundles were not published by this task; users on old builds need an updated release.

## Tests and their limits

| Scenario | Evidence |
|---|---|
| Public profile, package selection, opening checkout, guest sign-in requirement | Actual browser at the supplied localhost URL; zero browser errors observed |
| Offline persistence, same-input retry, vendor RLS visibility, admin RLS visibility, blocked calendar, overlapping booking rejection | Actual live Supabase RPCs under vendor/admin JWT claims and roles inside a rolled-back transaction; no real user login/browser impersonation |
| Direct client mutation and anonymous cancellation/finalization restrictions | Actual live privilege queries |
| Malformed booking requests and forged webhook | Actual deployed HTTP endpoints: 400, 400, 401 respectively; no booking/charge created |
| Offline ownership, received amount validation, zero received, zero-fee owner linkage, cancellation and calendar release | Isolated real PostgreSQL tests using captured table columns and existing business functions; auth/visibility/referral side-effect helpers are test stubs |
| Duplicate retry and competing date reservations | Two actual simultaneous local PostgreSQL connections: same retry returned one ID; conflicting buyers admitted exactly one booking |
| Captured payment, repeat finalization, database failure/retry, pending/failed/authorized states, wrong owner/signature/order/amount/currency | Production handler code executed with mocked Supabase/Razorpay adapters; these are not real payment transactions |
| Receipt/order-write failure, authoritative add-on pricing, inactive packages, zero-fee no-gateway path | Production order handler with mocked gateway/database |
| Signed booking webhook mismatch/finalization failure/retry and refund lookup | Production webhook handler with mocked providers/database |
| Late capture after expiry, full refund reconciliation and repeat refund event | Real local SQL business functions with fixture provider IDs; no gateway money movement |
| Failed SDK attempt followed by success, dismissal/cancellation | Web checkout wrapper executed against a mocked Razorpay browser SDK |
| General regression | TypeScript check passed; smoke suite passed; transaction-domain suite passed; lint had 0 errors and 133 warnings |

Safe JavaScript regression checks are included in `npm run test:smoke`. The SQL and concurrency scripts are intentionally separate and target an isolated database only. For local reproduction, initialize PostgreSQL on port 55439 with socket `/tmp`, create database `booking_release`, run `python3 scripts/prepare-booking-test-db.py`, load `/tmp/royallagn-booking-bootstrap.sql`, run `scripts/test-booking-reliability.sql`, then `node scripts/test-booking-concurrency.mjs`. Use a fresh isolated database; the concurrency fixture is intentionally committed only there.

## Remaining release requirements

1. Release the updated web/native frontend. A native build, rather than Expo Go, is required for actual native Checkout testing.
2. Run controlled real Razorpay payment, bank-decline, cancellation, interrupted-network, delayed-webhook and refund tests with authenticated customer/vendor/admin accounts. These were not performed because Test Mode credentials are unavailable; the user explicitly chose to continue available checks and report gateway testing blocked. The credential helper now supports explicit server-side `RAZORPAY_MODE=test` with a matching `rzp_test_` pair in an isolated test environment. Default mode remains live, cross-mode keys are rejected, and no production secrets/mode were changed.
3. Verify in the Razorpay Dashboard that the webhook points to `https://fymdrjcinqvmjthdwrtd.supabase.co/functions/v1/razorpay-webhook`, its configured secret matches the server, and payment/refund events are enabled. The endpoint rejected a forged signature, but dashboard configuration and actual Razorpay delivery were not inspected.
4. Confirm the intended automatic capture policy. Callback verification can reconcile an authorized payment, but server-only recovery when the user never returns depends on the provider capture policy and webhook delivery.
5. Refund initiation remains manual in Razorpay. The app queues/tracks refunds and records completed references; its admin completion action does not call a money-transfer API. Partial refunds do not auto-complete a full-refund request and require manual review. A verified full refund webhook synchronizes completion.
6. **Resolved by authorized cleanup:** the user confirmed all historical bookings were tests. The 23 old bookings and their scoped related records were removed after dependency review and backup. The prior inconsistent historical booking counts no longer apply.
7. RoyalLagn-Staging is missing required booking tables and cannot currently provide a faithful hosted E2E environment. Align its schema before using it for release validation.
8. The Supabase advisor still reports pre-existing project-wide findings outside this booking patch, including three functions with mutable search paths and disabled leaked-password protection. Booking anonymous-mutation exposure was reduced; this task does not certify the rest of the project's API surface.

## Follow-up: authorized test reset and final validation

### Deleted records

The cleanup used a single transaction, a reviewed list of booking IDs, row-count assertions, and preservation checks. Its backup is at `.local-backups/booking-reset-20261128/booking-records.json` (git-ignored, file mode 0600, directory mode 0700). No server credentials are included in that backup.

| Record type | Old test records deleted |
|---|---:|
| Vendor/customer booking rows, including gateway references and soft locks | 23 |
| Booking refund requests | 3 |
| Booking referral commissions | 2 |
| Customer booking/referral notifications attributable to booking tests | 119 |
| Vendor booking notifications | 14 |
| Admin booking notifications | 46 |
| Emergency reports | 0 present |
| Booking-linked finance transactions / webhook rows | 0 found |

That is 207 old database records, including 179 notifications. Booking transaction history is derived from booking rows, so it has no separate booking-transaction table to clear. The six manual `vendor_availability` rows were all preserved; temporary reservation locks disappear with the deleted booking rows. Commission deletion used the existing balance-reconciliation trigger for the two affected referral profiles. Unrelated referral payout history, attributions, and accounts were preserved.

Protected-table fingerprints/counts were checked inside the transaction. Final counts: 46 auth accounts, 27 profiles, 12 vendors, 3 packages, 15 vendor subscriptions, 9 subscription payments, 3 featured payments, and 6 manual calendar entries. Other subscription, finance and payout records were unchanged. No Razorpay API cleanup, refund, capture, or order creation was performed.

Final live checks found **0 bookings, 0 refund requests, 0 booking commissions, 0 emergency reports, 0 scoped booking notifications, and no orphaned booking dependents**. Calendar queries across vendors returned zero booking-derived blocked days. A temporary, committed offline verification fixture created after reset was also deleted; it is not included in the 23 old bookings above. Existing clients' browser storage cannot be remotely erased; the obsolete booking cache is no longer read, the current browser cache was checked, and deleted reservation references are handled safely during recovery.

### Additional fixes

- Bounded Razorpay web SDK loading to 15 seconds, removed failed script elements/listeners, and shared in-flight loading so interrupted loads can be retried.
- Preserved gateway recovery codes by cloning the HTTP response before reading the error message. Previously the body was consumed, silently dropping pending/missing-booking metadata.
- Authenticate verification callers before database lookup. Distinguish database lookup failure (503) from a genuinely deleted booking (`BOOKING_NOT_FOUND`, 404), so a temporary outage does not erase recovery state.
- Clear genuinely deleted reservation references, while retaining payment recovery after temporary failures.
- Browser storage write/cleanup failures after payment no longer prevent authoritative verification or redirect after successful verification. Durable order-reference storage is still required before opening Checkout. These React component storage-error branches were code-reviewed, not fault-injected in an authenticated browser.
- Send late-payment/refund results to the cancelled bookings tab.
- Reject invalid end dates as a validation error and check paid-checkout configuration before reserving dates.
- Added explicit, isolated server Test Mode support. No live keys, webhook secrets or operating mode were changed.

### Actual follow-up results and limitations

| Check | Result and evidence level |
|---|---|
| Cleanup and protected data | Actual live transaction committed; scoped row-count assertions and protected-table fingerprints passed; final zero/orphan checks passed |
| Offline save across sessions | Actual booking committed through the owned RPC; another vendor-scoped database session read it and retried to the same ID; an independent admin-scoped session read it; date blocked; fixture then deleted |
| Offline received amounts | Actual live rollback tests for 0 / 300 / 1000 received against 1000 total; correct pending / paid-advance / paid statuses and balances; invalid negative amount rejected |
| Profile checkout on web | Actual supplied URL opened; package selection and Checkout opened; guest sign-in requirement present; desktop/mobile viewport checks; no browser console errors |
| Deployed negative HTTP checks | Malformed create/verify returned 400; forged webhook returned 401; unauthenticated recovery returned 401 |
| Privileged HTTP recovery probe | Local service-role credential can read REST but the deployed Edge service-auth path returns 401; the privileged nonexistent-booking probe could not complete. The exact configuration mismatch was not established. No auth checks were weakened and no credentials were changed |
| Database-only/mocked recovery | Service adapters verified missing-confirmation/save errors, no local-only writes, dashboard read errors, pending/deleted recovery-code propagation and verified response handling |
| SDK failure/retry | Isolated DOM/SDK adapters verified script error, timeout, retry, shared load, cleanup, and failed-attempt retry/cancel behavior |
| Native wrapper | Mocked native-module tests verified lazy import, unsupported Expo Go/runtime error, SDK arguments and cancellation propagation; not actual Android/iOS SDK execution |
| Web / Android / iOS compatibility | `expo export --platform all --no-bytecode` completed for all three targets using current code; this is JavaScript/assets bundling, not a signed native build or device test. Existing iOS Podfile.lock includes react-native-razorpay 2.3.1 and Android generated autolinking lists the Razorpay package |
| Regression | Smoke suite and TypeScript passed; lint 0 errors / 133 warnings; exported artifacts scanned for configured server credentials and none were found |
| Real Razorpay scenarios | **Blocked:** no Test Mode key pair; user chose available checks only. Successful/failed/pending/cancelled transactions, deductions, real delayed/missing webhooks, network recovery and refunds have unit/SQL evidence only, not actual gateway proof |
| Signed-in customer/vendor/admin browser journeys | **Not executed:** no suitable authenticated test login sessions supplied. Database role/RLS tests do not substitute for these UI journeys |

For privileged HTTP diagnostics, investigate the local credential/server-auth mismatch and configure a server credential accepted by the function's service path, or use genuine signed-in test customer sessions. Do not substitute a service key into the frontend. The public anon key and local server key were checked to be distinct with their expected roles; neither was exposed in output.

The two prior schema migrations remain the only booking schema changes. Cleanup was one-time data maintenance, not an automatically replayed destructive migration. The new recovery/configuration changes are code-only. Web/native production releases were not published. Real Test Mode payment/refund runs, Razorpay Dashboard webhook/capture settings, staging schema alignment and installed-device testing remain release requirements. No production-ready certification is made.

## References used for implementation decisions

- [Razorpay Test and Live modes](https://razorpay.com/docs/payments/dashboard/test-live-modes)
- [Razorpay Standard Checkout integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps)
- [Razorpay order retrieval and receipt filter](https://razorpay.com/docs/api/orders/fetch-all)
- [Supabase database function security and privileges](https://supabase.com/docs/guides/database/functions)
