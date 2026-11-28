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
| Checkout and webhook finalized to different statuses | Both call the s≥≥≥ame service-only finalizer and preserve admin verification |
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

## Subsequent dashboard revenue update

The Equity Split & Revenue dashboard was subsequently expanded to subscription, booking-fee and featured receipts, with combined calculated equity allocation. See `docs/ARCHITECTURE.md` for its receipt-cohort/net-revenue definition. Migration `20261128045201_revenue_gateway_costs.sql` adds nullable cost-reporting fields only. Reporting callbacks now retain provider fee/tax details; a reporting-only cost-write failure cannot undo an already persisted paid booking. Later deployed versions are `verify-booking-payment` 25, `verify-featured-placement-payment` 26 and `razorpay-webhook` 44. No old test bookings were restored and no actual payment/refund was initiated.

## Admin revenue, subscriptions and realtime follow-up — 28 November 2026

Scope: dashboard overview and booking widget, Equity Split & Revenue, Finance navigation, subscription management, payments/refund queues, their Supabase reads and realtime dependencies. This is not an exhaustive test of every CRM, marketing, moderation or settings action in the wider admin portal.

### Findings and fixes

- Ten tables used by admin listeners were absent from `supabase_realtime`: equity splits, vendor subscriptions, plans/billing options/features/feature definitions/offers/events, featured payments and account deletion requests. Applied `20261128051927_admin_revenue_realtime_links.sql`; no row data, RLS policies or grants were changed. All required publication memberships now exist.
- Shared `subscribeAdminTables` reloads authoritative queries on database events, reconnect, native resume and web focus, with debouncing, cleanup and a 60-second reconciliation fallback. Subscription changes also watch billing options, feature permissions and offers; booking/refund queues now update together. Database events never increment money counters locally.
- Dashboard subscription expiry used the empty legacy `subscriptions` table. It now uses the same current-subscription RPC as subscription management. Historical expired subscriptions do not incorrectly count as currently expired vendors. Current metrics: 12 active vendors (11 Free, 1 Premium), zero currently expired; three expired historical subscription rows are retained.
- Removed silent zero fallbacks for failed booking/referral counts. Booking widgets, Bookings and Payments queues show errors and unavailable totals instead of false empty/success states. Stale subscription/revenue responses are guarded; dashboard invalidation during a request triggers reconciliation. Review averages now paginate beyond the default API row cap.
- Subscription payment and admin booking/refund lists paginate deterministically instead of silently truncating financial totals. A later-page error rejects the result.
- Dashboard booking tabs now recognize canonical admin/vendor pending, ACCEPTED and cancellation statuses. Collected platform fees exclude unpaid attempts, offline vendor cash and bookings without a provider payment reference. Booking volume remains a separately labelled booking-value measure; active-booking referral/platform allocation is before gateway fees.
- Payment queues use recorded refund amounts and states, not an assumed 30% advance or cancellation-only refund eligibility. Removed the mapper's invented refund-amount fallback. The existing manual refund-recording RPC requires a completed external transaction reference; the Payments modal now collects that reference and explicitly describes recording an external refund, not initiating one. No financial action was performed during this audit.
- `/AdminFinance` previously opened a hypothetical calculator with preset vendor counts and fixed price/cost assumptions. It now defaults to the existing actual combined-revenue component. The existing calculator remains in an explicitly separate estimates tab, starts without a vendor-count assumption and is labelled as hypothetical. It never writes actual revenue or tax records. Existing legacy Finance ledger modules are not presented as a complete all-source ledger: their automatic receipt sync covers subscriptions only.

### Actual database evidence (read-only)

- Five verified subscription receipts: INR 2,709.12 gross; recorded gateway fees INR 52.17; one missing fee.
- Three featured receipts: INR 2,997 gross; all three lack recorded gateway costs. These are database-recorded receipts, not an independent reconciliation against Razorpay bank settlements or proof that historical payments were live-mode payments.
- Zero bookings, nine subscription payment rows including failed attempts, three featured payment rows, five equity holders totalling 100%. No audit fixtures were inserted into the application database.
- Verified subscription amounts match their existing subscription Finance ledger entries (zero missing/mismatched receipt links).
- Admin-role SQL transaction could read the joins and RPCs used by these screens. A non-admin customer-role transaction saw zero equity/subscription-payment/featured-payment rows and received null admin metrics. This tests database authorization with scoped role claims, not an authenticated browser sign-in.
- All required realtime tables are published and retain RLS. Security advisor findings are unchanged from before the migration: nine informational policy-free backup/legacy tables, three mutable-search-path warnings, executable SECURITY DEFINER warnings (86 anon / 202 authenticated, which require function-specific authorization review), and disabled leaked-password protection. No new security findings were introduced. These pre-existing warnings prevent claiming a blanket security certification. Advisor references: [search paths](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable), [executable functions](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable), [password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

### Validation and limits

- `scripts/test-admin-data-integrity.mjs`: paid/unpaid/offline accounting, canonical statuses, real error sections, 1,201-payment pagination, later-page failure, realtime burst/reconnect/error/focus/resume/fallback/disposal passed with isolated database/transport adapters.
- Existing booking-service failure/recovery tests and the complete credential-free smoke suite passed. TypeScript passed; lint: zero errors, 133 existing warnings.
- Browser: existing source tabs/exact equity/Excel test passed; two additional Finance actual-data/focus-refresh/error-recovery/mobile and booking/payment error-state tests passed. All API responses/session identities in these browser tests were isolated fixtures; fixtures are not imported by production UI.
- Web, Android and iOS Expo exports passed. This verifies bundling, not physical-device runtime/payment execution.
- Publication/RLS configuration was checked against the deployed database. Actual cross-device authenticated WebSocket event delivery was not exercised because no signed-in admin test session was available; reconnect/fallback logic was tested through isolated transport adapters and browser focus.
- Four historical receipts lack gateway costs: equity net must remain visibly provisional until actual provider costs are reconciled. No assumed fee was fabricated.
- Razorpay Test Mode end-to-end verification remains blocked by the previously reported test-environment credential configuration. No real payment/refund/capture/payout was initiated. Calculated equity shares remain allocations, not bank transfers or after-tax distributable profit.

## Vendor dashboard/report follow-up — 28 November 2026

Authorized scope: monthly/yearly dashboard filter; online/offline booking financial cards; direct offline entry; daily/monthly/yearly report tab/export; duration pricing; related consistency fixes. **Year-end deletion/archival and Premium-expiry media behavior were explicitly excluded and were not changed.**

Implemented:

- Dashboard period controls filter booking counts, source cards, status chart and booking graph by event start date (IST). Multi-day bookings are counted once. Added separate app/offline active booking count, contracted value, recorded platform/offline collections and pending balance; retained useful existing status cards. Removed fake sample counts and the hardcoded `18%` growth claim. Renamed uncollected “earnings” to active booking value; graph ring/axis now reflects real values.
- Dashboard action opens the existing offline-entry modal. It still reports success only after server persistence. Successful entry refreshes cards/workspace. Calendar realtime events now refresh effective locks as well as booking rows. Existing manual availability exceptions are preserved.
- Protected, navigation-linked `/VendorReports`: daily/monthly/yearly selectors, source summaries, cancellations/status tally, graph, recorded platform expenses and CSV download. CSV includes graph data and spreadsheet formula-injection protection. Other operating expenses are explicitly unavailable, not assumed zero. Incomplete refund/date records make expense totals provisional. Web downloads CSV; Android/iOS use temporary-file sharing. No PDF or new expense-entry feature was added.
- Vendor booking reads now paginate beyond the API row cap. Shared report readers retain vendor ownership filters/RLS, fail visibly and reconcile after realtime events, reconnect, resume/focus and periodic fallback.
- Found three inconsistent duration calculations: the compatibility calculator only multiplied labels containing “day”; checkout header always showed a multiplier; server used a different fixed/default rule. They now share the existing canonical daily/fixed rule in `_shared/bookingPriceRules.ts`. Every daily package multiplies; fixed/per-event packages and add-ons apply once. Also fixed initial end-date reuse after editing dates. Backend `create-booking-order` deployed as version 26, preserving its existing JWT/explicit caller-validation configuration. No schema migration was required.

Validation evidence:

- Actual Supabase owner-role rollback transaction: `create_offline_booking` inserted a booking inside the transaction, retry with identical details returned the same ID, due balance was INR 7,500 from total INR 10,000/received INR 2,500, and `get_vendor_availability_calendar` returned `booking_blocked=true`. Rolled back all test writes. A subsequent query found zero rows with the rollback-test name; six manual availability records remained. Live account activity may change unrelated booking/payment counts; none was deleted by this task.
- Reviewed deployed booking trigger, owner authorization, relevant fields and authenticated SELECT grants. Existing booking lock and retry logic was reused; no local booking persistence or media-retention behavior was introduced.
- New `test-vendor-reporting.mjs` passes: online/offline paid and pending balances, cancellations, once-only event cohorts, valid/invalid dates, IST expense boundaries/refunds, CSV formula safety and multi-package pricing agreement.
- Extended actual Edge handler test (mocked provider/database): four days applies to every daily package, fixed service/add-on apply once; server total and package snapshots match. Existing ownership, authoritative pricing, conflict/failure and zero-fee tests continue to pass.
- Browser test (isolated API fixtures): dashboard monthly/yearly filters/source balances, no fake growth label, direct offline modal, failed save retains form, retry succeeds and refreshes dashboard, report CSV contents, daily report, mobile layout and API-failure state pass. Existing admin revenue/Excel/failure-recovery browser regressions pass: four browser tests total. Browser fixtures are never inserted into live Supabase and do not simulate gateway success.
- Credential-free smoke suite and TypeScript pass. Lint: zero errors, 130 existing warnings. Web/Android/iOS Expo exports pass; native file-sharing behavior was code-reviewed/bundled, not tested on physical devices.
- Payment/provider tests remain isolated adapters. Actual Razorpay Test Mode transactions and authenticated cross-device WebSocket delivery remain unverified under the previously documented environment/session limitations. No real payment/refund/payout was initiated.

## Venue picker and approved referral-policy update — 28 November 2026

The user explicitly selected **commission only for referral-link bookings**, with no historical inviter commission on new direct bookings.

- Added Select Location to the booking form: an interactive map/pin picker, optional explicit GPS selection, confirmation before URL autofill, and preserved manual Google Maps URL entry. A default map center never becomes a booking venue. Cancel/load failure preserves the existing URL. Coordinate bounds and map-message origin/source are checked; native top-level navigation is restricted.
- Found/fixed an actual map-rendering problem during visual QA: the opaque iframe sandbox omitted a usable HTTP referrer and the tile provider returned blocked images. The trusted fixed iframe now sends the host referrer; actual tiles were subsequently rendered and tested. Also bundled Leaflet locally after external-CDN loading proved unreliable, and added tile-load failure reporting with a retry/manual-entry fallback.
- Referral input is always read-only. Link visits fill and lock the code; direct visits leave it empty even if historical device/account referral data exists. Current visit context is carried through the existing in-app login journey and consumed after a successful booking, without reusing account first-touch data for future direct visits.
- Added authenticated, rate-limited referral proof preparation on the existing booking endpoint. Customer/vendor-bound, expiring HMAC proofs are validated before reservation/payment. Manual codes without proof, code swapping, wrong owner/vendor, expired/tampered proofs and self-referrals are rejected. Public referral links are inherently shareable; proof preparation does not claim to establish a browser's external referrer provenance.
- Applied migration `20261128092832_booking_link_referral_policy.sql` and deployed `create-booking-order` version 27. Existing bookings remain v1; new bookings are v2 with a verified-link flag. New direct commissions do not fall back to account attribution. Locked referral context is protected by a database trigger. Existing historical commissions/first-touch analytics were not rewritten or reversed. A new-policy ledger write failure propagates for the existing payment recovery path rather than silently losing commission credit.
- Added Expo-compatible WebView 13.15.0 and Leaflet 1.9.4 with exact dependency/lockfile entries; the licensed map library is bundled without runtime CDN access. Custom Android/iOS binaries need a rebuild to include that native module; no native project files were regenerated. Physical-device interaction is not claimed as tested.

Evidence:

- Real HMAC tests pass for valid claims, tampering, expiry, wrong customer/vendor and invalid/self-referrer lookup. Coordinate/URL validation tests pass. The actual Edge handler adapter rejects a bare manual code and snapshots direct bookings with null code/verified=false/policy=2.
- Actual Supabase rollback policy transaction passes: a direct booking with historical attribution created no commission; a verified-link booking credited its current link inviter instead of the old account inviter; repeat processing created one ledger row; an authenticated caller could not remove locked context. These are SQL-only fixtures, not gateway verification. All writes were rolled back; zero policy-test rows remained and existing commission count stayed unchanged.
- Actual reservation-RPC rollback test passes for direct and verified-link policy-v2 snapshots, without a provider call. Relevant RLS/grants remain intact; anon/authenticated cannot execute the commission RPC. Pre/post security-advisor counts are unchanged from the documented pre-existing findings.
- Browser tests use isolated booking APIs/session fixtures and the actual map library/provider: direct field stays empty/read-only despite a historical stored code, linked field is filled/read-only, map pin selection generates the URL, explicit mocked GPS selection generates the expected venue URL, and tile-load failure preserves the previous URL with confirmation disabled. Tile responses/rendering are checked; no real GPS or financial action is used by the tests. Vendor/admin reporting regressions also pass.
- TypeScript and credential-free smoke checks pass; lint has zero errors and 130 existing warnings. Web/Android/iOS Expo exports pass. Native WebView/file/permission behavior still needs physical-device validation; actual Razorpay test transactions remain blocked by the previously documented Test Mode setup.
- Year-end deletion/archival and Premium-expiry media behavior remain outside scope and unchanged.

### Repeated location/referral validation — 28 November 2026

At the user's request, repeated the location/referral checks rather than relying on the first successful run. Expanded browser coverage to include denied GPS access and recovery after blocked map tiles while preserving the previously entered URL.

Repeated testing exposed two picker edge cases. An early map click could precede the tile-ready event and produce a misleading load error; it now reports a loading state and clears that state when tiles are ready. Reopening a picker could briefly initialize from the previous GPS center, and non-Error geolocation failures lost their useful message. Each opening now mounts an isolated fresh picker session, ignores stale GPS completion after closing, and preserves plain-object permission-error messages. Tests wait for actual Leaflet tile-loaded events before selecting the venue.

After the fixes: all nine browser runs (three scenarios repeated three times, one worker) passed, including phone-width linked checkout, actual map tiles/pin selection, explicit mocked GPS success/denial, read-only direct/link referral fields, tile failure and recovery, cancel preserving the old URL, and confirmation disabled without a selected location. Five consecutive real-HMAC/coordinate test runs passed. The actual Edge handler adapter and full credential-free smoke suite passed. Two additional actual Supabase policy rollback runs passed for direct/no-old-inviter credit, link inviter selection, commission idempotency and locked-code protection; final read-only validation found zero policy/reservation test rows, the policy-v2 default and guard trigger, and no anonymous commission-RPC execution privilege. All SQL test writes were rolled back; no provider payment/refund/payout was initiated. Browser booking APIs and GPS remain isolated fixtures, not real gateway/device tests.


### Vendor expenses, guides and admin booking metrics — 28 November 2026

Implemented monthly, customizable operating expenses with add/edit/delete, persistence confirmation, stable-ID retry and a dashboard shortcut. Dashboard/report net booked revenue deducts included online platform fees and recorded business/platform expenses from active contracted value. It is explicitly before tax, includes unpaid balances and does not represent cash profit. Existing subscription/featured receipts are included automatically; the UI warns against entering them twice.

Applied `20261128102312_vendor_expenses_and_video_guides.sql`: owner-scoped expense table, immutable audit fields, audience-separated guide configuration, admin-only guide updates and Realtime publication. Both real video URL settings remain empty until supplied. Public/vendor guide pages, floating shortcuts and Admin Help configuration are ready; no placeholder video or playback claim is used.

Admin Bookings now scrolls as one page with sticky status tabs. Its KPIs exclude vendor service value and distinguish quoted fees, collected platform revenue, referral allocation and platform share before gateway fees. Actual database review found the ₹126,000 booking with ₹8,000 quoted fee still pending payment, without provider payment ID/paid timestamp: quoted ₹8,000 and collected ₹0 is correct. No booking was marked paid to match a screenshot.

Validation:

- Actual Supabase rollback tests passed for expense create/update/delete, same-ID retry, cross-vendor read/write denial, immutable ownership/audit fields, public/vendor guide visibility, admin guide update and vendor update denial. Post-check found zero expense test records and both guide URLs unconfigured. No booking/payment/refund/financial transaction was modified.
- Browser fixtures: six desktop regression tests passed (expense failure/retry/edit/delete, dashboard net, audience guides, sticky admin tabs, existing report and admin integrity). Phone-width testing exposed an invisible expense dialog/overlay issue; a bounded keyboard-aware modal fixed it and all three phone-width scenarios then passed. These use isolated APIs/session fixtures, not real customer transactions.
- Credential-free smoke suite and focused amount/date/video/admin-metric tests passed. TypeScript passed. Lint: zero errors, 130 existing warnings. Final web/Android/iOS Expo exports passed. Physical-device keyboards, video playback and native interactions remain unverified.
- Security advisor findings were unchanged from the pre-existing baseline. Real Razorpay Test Mode transactions remain blocked by the previously documented credentials/environment configuration. Actual guide playback requires the two final video URLs.


### Remove percentage advance assumptions and add admin periods — 28 November 2026

Removed misleading 30%/70% booking text across dashboard preview, vendor bookings/payment history/ledger and admin payment/referral screens. The unused legacy direct-booking fallback now uses the existing commission-slab helper; transaction summaries use recorded amounts without inventing a 30% receipt. Offline entry remains custom received amount; its 30% quick-action was removed. Online fee collection requires the existing verified payment/reference predicate and is excluded from vendor cash inflow. Historical records and provider transactions were not modified.

Added the top Daily/Monthly/Yearly dashboard selector and calendar date. Bookings use entry date; user/vendor registrations and reviews use creation date; equity revenue uses existing receipt attribution. All bounds are IST and end-exclusive. Categories/current Pending Tasks remain live and are explicitly labelled. Changing the selection clears stale period statistics and ignores outdated responses.

Validation: focused tests passed for day/month/year rollover, leap February, exclusive boundaries, missing dates, recorded zero/custom offline receipts and platform fee exclusion from vendor cash inflow. Six isolated browser regression tests passed, including switching monthly→daily→yearly→monthly with changing booking counts and fee revenues, bounded database-query assertions, phone-width selector, existing expense CRUD/retry, sticky admin booking tabs and error states. TypeScript passed; lint has zero errors and 130 existing warnings; web/Android/iOS exports passed. Browser APIs are fixtures, not actual provider transactions; physical devices and real payments were not exercised. No database migration or Edge Function deployment was needed.
