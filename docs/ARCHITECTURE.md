# RoyalLagn System Architecture

| Field | Value |
|---|---|
| Status | Current architecture reference |
| Version | 1.0 |
| Last verified | 2026-08-08 |
| Scope | Expo clients, domain layers, Supabase backend, external integrations |

This document describes the implemented architecture and its governing constraints. Product intent is defined in [PRD.md](PRD.md), testable behavior in [SRS.md](SRS.md), UI rules in [DESIGN.md](DESIGN.md), and contributor rules in [AGENTS.md](AGENTS.md).

## 1. Architecture goals

- Deliver public, vendor, and admin experiences from one cross-platform codebase.
- Keep role authorization separate even though all roles use one Supabase project.
- Centralize business access in services and domain packages instead of route components.
- Make Supabase Postgres and server-verified state authoritative.
- Keep secrets and privileged integrations outside the shipped client.
- Propagate vendor/content changes to every relevant surface with predictable refresh and realtime behavior.
- Support incremental feature delivery without replacing established routing, styling, or state patterns.

## 2. System context

```mermaid
flowchart LR
    Guest[Guest or customer] --> Client[RoyalLagn Expo app]
    Vendor[Vendor user] --> Client
    Admin[Admin or field user] --> Client
    Client --> Supabase[Supabase Auth, Postgres, Realtime and Edge Functions]
    Client --> ExpoPush[Expo notification service]
    Supabase --> Cloudinary[Cloudinary media storage and delivery]
    Supabase --> Razorpay[Razorpay payments]
    Supabase --> ExpoPush
    Client --> Vercel[Vercel-hosted web export]
```

The Expo application is an untrusted client. Supabase Auth establishes identity; Postgres RLS, grants, RPCs, and Edge Functions enforce authorization. Cloudinary and Razorpay secrets exist only in server-side environments.

## 3. Technology baseline

| Layer | Technology |
|---|---|
| UI runtime | Expo SDK 54, React Native 0.81, React 19 |
| Navigation | Expo Router 6 with typed file-based routes |
| Styling | NativeWind 4, Tailwind 3, shared design tokens/components |
| Client state | React Context and domain hooks |
| Backend | Supabase Auth, Postgres, Realtime, Edge Functions |
| Media | Expo Image Picker/Manipulator, Cloudinary, native view capture, web canvas |
| Video | Expo Video plus the self-contained `clips/` domain |
| Payments | Razorpay client SDK with server-created and verified transactions |
| Notifications | Expo Notifications plus Supabase inbox/delivery records |
| Web delivery | Expo static export and Vercel SPA rewrite |
| Native delivery | Expo/EAS and generated Android/iOS workspaces |

Versions in `package.json` and platform configuration in `app.json`/`eas.json` are authoritative.

## 4. Logical architecture

```mermaid
flowchart TB
    Routes[app: Expo Router screens] --> Components[components: reusable and surface UI]
    Routes --> Hooks[hooks and role contexts]
    Components --> Hooks
    Hooks --> Services[services and domain packages]
    Routes --> Services
    Services --> Client[Supabase client]
    Services --> Device[Expo and React Native platform APIs]
    Client --> Auth[Supabase Auth]
    Client --> DB[Postgres with RLS and RPCs]
    Client --> Realtime[Realtime channels]
    Client --> Functions[Edge Functions]
    Functions --> Cloudinary[Cloudinary]
    Functions --> Razorpay[Razorpay]
    Functions --> Push[Expo push]
```

### 4.1 Presentation and routing

`app/` is the route boundary. Each file maps to a screen/URL:

- `app/(tabs)/` contains the public mobile tab group.
- unprefixed routes such as `Search.tsx`, `VendorsListing.tsx`, and `vendors/[slug].tsx` serve the public experience.
- `Vendor*.tsx` and vendor dashboard routes serve vendor workflows.
- `Admin*.tsx`, admin dashboard routes, and `Crm*.tsx` serve operational and field workflows.

Route components orchestrate presentation and domain hooks. New database logic should not be embedded directly in a screen when an existing service can own it.

### 4.2 Reusable UI

`components/` is grouped by cross-cutting or feature purpose:

- public discovery: `home/`, `categories/`, `listing/`, `vendor-profile/`, `favorites/`, `reviews/`;
- vendor: `vendor/`, `packages/`, `vendor-marketing/`, `vendor-marketing-card/`;
- admin and CRM: `admin/` and its nested feature groups;
- shared behavior: `auth/`, `responsive/`, `animated/`, `loading/`, `locations/`, and notification registration.

Shared UI follows `DESIGN.md`, `constants/typography`, palette tokens, and responsive primitives. Platform-specific files use `.web.tsx` or `.native.tsx` only when platform APIs or interaction models genuinely differ.

### 4.3 Context and hooks

Contexts hold session-wide client state, not authoritative server rules. Existing contexts cover:

- public, vendor, and admin identity/session concerns;
- categories and locations;
- favorites and review ratings;
- public/vendor notifications;
- subscriptions;
- admin dashboard state; and
- responsive layout.

Hooks compose services for screens and components. A new global state library must not be introduced for a domain already served by these patterns.

### 4.4 Services and domain packages

`services/` owns Supabase queries, RPC invocation, external integration adapters, mapping, and business orchestration. Important service groups include public listings, vendor profile/public profile, applications, portfolio, packages, enquiries, reviews, admin operations, push notifications, marketing cards, and CRM.

Three larger domains are deliberately self-contained:

- `clips/`: feed, upload queue, compression, Cloudinary media, moderation, engagement, watch history, and types;
- `subscriptions/`: plans, entitlements, lifecycle, payment integration, caches, validation, and types;
- `locations/`: managed geography, selectors, validation, caching, and types.

Extend these packages rather than duplicating their rules in routes.

## 5. Role and authorization architecture

```mermaid
flowchart TD
    Session[Supabase session] --> PublicCheck[Public profile role check]
    Session --> VendorCheck[Vendor identity and workspace check]
    Session --> AdminCheck[Admin identity and active-status check]
    PublicCheck --> PublicUI[Public authenticated actions]
    VendorCheck --> VendorUI[Vendor workspace]
    AdminCheck --> AdminUI[Admin and CRM]
    PublicUI --> RLS[Postgres RLS and RPC authorization]
    VendorUI --> RLS
    AdminUI --> RLS
```

- `PublicAuthContext` loads a `public_user` profile and reacts to profile updates.
- Vendor authentication/identity services establish vendor access; `VendorSessionContext` contains preview/workspace refresh state and is not itself proof of authorization.
- `AdminAuthContext` verifies an active admin identity and preserves a last-known verified identity during transient refresh failures.
- Route guards are navigation aids. Database policies and server functions are the security boundary.
- Recovery sessions are isolated so password reset state cannot be mistaken for an ordinary role session.

## 6. Data architecture

### 6.1 Source of truth

Supabase Postgres stores marketplace, vendor, content, engagement, subscription, notification, and CRM records. Client contexts may cache or derive state but must reconcile with persisted records.

### 6.2 Access patterns

1. A route calls a domain hook or service.
2. The service validates/marshals client input and executes a query, RPC, or Edge Function.
3. Postgres applies RLS, constraints, triggers, and server-side validation.
4. The service maps the result into a domain type.
5. The hook/context updates local state and may subscribe for later changes.

Direct queries are acceptable inside established auth contexts where session/profile synchronization is the context’s responsibility. New feature queries belong in a service or domain package.

### 6.3 Realtime and invalidation

Realtime channels are used selectively for public/vendor profile propagation, listings, enquiries, notifications, and other live domains. Channel names should be instance-safe, filters should be as narrow as possible, and cleanup must remove subscriptions. App events and explicit refresh epochs cover mutations where a realtime event alone is insufficient or delayed.

### 6.4 Migrations

`supabase/migrations/` is append-only and timestamp ordered. Migrations own:

- schema, relationships, checks, and indexes;
- RLS policies and grants;
- RPCs and privileged workflow primitives;
- triggers and synchronization rules;
- realtime publication changes; and
- carefully bounded seed/configuration updates.

Once a migration may have been applied, fixes require a new migration. Edge Functions are versioned separately under `supabase/functions/`.

## 7. Key domain flows

### 7.1 Vendor application and publication

```mermaid
sequenceDiagram
    participant Applicant
    participant App as Expo client
    participant Fn as Application Edge Function
    participant DB as Supabase Postgres
    participant Admin
    Applicant->>App: Submit validated application
    App->>Fn: Application payload and session
    Fn->>DB: Atomic registration/application operation
    DB-->>App: Pending/status record
    Admin->>DB: Review and moderation action
    DB->>DB: Synchronize application, workspace, and listing state
    DB-->>App: Realtime or refreshed status
```

Ownership is established by server rules. The client never assigns itself an approved vendor role or privileged workspace fields.

### 7.2 Vendor profile propagation

Vendor edit screens call `services/vendorProfile.ts` and related services. Successful mutations update shared vendor/public-profile records or synchronization primitives. Public listings and profile screens refresh through app events, query refresh, or Realtime. The profile propagation smoke script protects all current vendor edit save paths.

### 7.3 Square profile-media pipeline

```mermaid
flowchart LR
    Pick[Image picker] --> Editor[Fixed 1:1 editor]
    Editor --> Transform[Fit, drag, zoom, rotate, reset]
    Transform --> Preview[Exact square preview]
    Preview --> Render[1024 x 1024 PNG render]
    Render --> Function[profile-image Edge Function]
    Function --> Cloudinary[Cloudinary asset]
    Function --> DB[Persisted profile reference]
    DB --> Cards[Vendor and public cards]
```

`components/vendor/SquareImageEditor.tsx` uses contain-first geometry so the full logo/image is initially visible. Web renders asynchronously to a canvas; native captures the rendered square. Both paths preserve proportions and intentional whitespace. Rotation uses Expo Image Manipulator. Upload and profile persistence use Cloudinary-backed media/profile services.

### 7.4 Portfolio and gallery

Vendor portfolio services coordinate albums, assets, public visibility, and Cloudinary paths. Remote deletion uses privileged signing/deletion functions. Database records must not point permanently to successfully deleted remote assets, and failed remote deletion must produce a recoverable state.

Cloudinary is the sole active media provider. Upload authorization, asset deletion,
and recovery jobs use the server-side Cloudinary credentials. Clip records,
deletion audit records, and the private deletion outbox identify assets with
`cloudinary_public_id`; the corresponding RPCs return that same field. Historical
migrations and recovery manifests remain an audit trail and are not runtime
provider configuration.

### 7.5 Clips

The Clips package separates public feed/engagement from vendor creation and administration. Upload orchestration coordinates selection, validation, compression, thumbnail generation, reservation, transfer, and commit. Atomic reservations protect quotas and retry behavior. Cache, draft, and queue services avoid placing this state in route components.

The admin Finance destination also exposes a Clips business-plan calculator. It reads the current subscription-plan media policy and pricing, performs scenario calculations client-side for immediate feedback, and persists admin-only planning scenarios through `adminClipFinanceService` and RLS-protected `admin_clip_finance_scenarios`. These scenarios are planning data only; they do not alter subscription plans, vendor entitlements, or recorded finance ledger totals.

### 7.6 Packages and enquiries

Vendor package services validate and persist vendor-owned packages. Public enquiry entry points preserve vendor/package context. Enquiry records protect private fields with RLS and support customer/vendor/admin views appropriate to their roles. Realtime updates refresh active enquiry workflows.

### 7.7 Subscriptions and payments

```mermaid
sequenceDiagram
    participant Vendor
    participant Client
    participant Order as create-razorpay-order
    participant Razorpay
    participant Verify as verify-razorpay-payment / webhook
    participant DB
    Vendor->>Client: Select eligible plan
    Client->>Order: Authenticated plan request
    Order->>DB: Resolve authoritative plan and amount
    Order->>Razorpay: Create order
    Razorpay-->>Client: Checkout result
    Client->>Verify: Payment identifiers/signature
    Razorpay->>Verify: Signed webhook events
    Verify->>DB: Idempotent payment and subscription transition
    DB-->>Client: Refreshed entitlements
```

Client UI is not proof of payment. Plan prices, verification, lifecycle processing, renewal windows, and feature entitlements are server-backed. Razorpay credentials default to live mode; an isolated test environment can explicitly select server-side `RAZORPAY_MODE=test` with a matching test key pair. The mode is never selected by a client request.

Booking checkout follows the existing connection-fee model rather than the legacy 30% advance model. `create-booking-order` resolves active vendor packages and add-on prices from Supabase, authenticates the customer, and calls `reserve_booking_checkout`. Vendor-scoped transaction locks serialize reservations; deterministic checkout keys and unique gateway references protect retries. Zero-fee bookings retain the authenticated customer ID. Pending paid orders hold dates for 15 minutes; admin-pending, vendor-pending and accepted bookings also reserve dates.

Checkout verification and signed booking webhooks both call service-only `finalize_verified_booking_payment`, which delegates normal captures to the existing connection-fee finalizer and preserves the admin review step. Captures received after cancellation or after another reservation wins an expired date are recorded and queued for refund. Order creation claims and receipt lookup recover a lost order-ID database write without opening a second checkout order. Customers can reconcile a pending booking against Razorpay from My Bookings without relying on a browser-stored signature.

Offline bookings use the vendor-owned `create_offline_booking` RPC. Success requires a database-returned record; browser caches cannot supply saved booking records. Received amount, due amount and payment status agree, including zero received. Vendor/customer/admin reads use Supabase and RLS. Anonymous callers cannot invoke booking mutation RPCs, and clients cannot write booking financial/status columns directly. Refund completion requires a transaction reference; signed full-refund events reconcile the booking and refund request atomically. Refund initiation remains an administrative operation in Razorpay; marking it complete in the app does not send money.


### 7.8 Notifications

The device registers an Expo token through `services/pushTokens.ts`. Admin composition uses `services/adminPushNotifications.ts` and a privileged Edge Function. Delivery records and notification inbox state are persisted separately from best-effort device delivery. Token cleanup failure must not block logout.

### 7.9 CRM

CRM services are grouped under `services/crm/` and types/hooks under their matching domain folders. Territory data flows from state to district, taluka, cluster, category, and vendor scope. Field and marketing workspace sessions narrow accessible data; tasks, follow-ups, notes, documents, activities, status transitions, and reports operate through dedicated services rather than general admin screen queries.

### 7.10 Geographic discovery

The legacy compatibility model (`supported_cities`, `supported_areas`, `supported_pincodes`, and `vendor_service_locations`) remains intact. Canonical discovery uses `geo_states` → `geo_districts` → `geo_talukas`, with `geo_pincodes` for trusted PIN resolution and `geo_taluka_neighbors` for generated proximity order. Vendors carry nullable `geo_*` references plus an explicit resolution/review status; a PIN change resolves or clears those references inside the same database transaction as the legacy location save.

`TalukaLocationSelector` loads active Districts for one State and active Talukas for one selected District. `get_public_vendor_taluka_page_cards` is a bounded server-side query that makes Taluka tier the primary ordering key, then applies search/filter/sort and stable pagination. It does not consult vendor service-area eligibility for nearby alternatives. The RPC explicitly checks active State, District, and Taluka records because SECURITY DEFINER functions do not inherit public RLS filtering.

Neighbor rows are rebuilt by an Admin-only function from recorded PostGIS geography points with deterministic distance/UUID ordering and cached for reads. Listing consumers depend on the cache shape rather than the centroid algorithm, allowing a later official polygon-adjacency implementation without rewriting public discovery. The PIN Edge Function prefers official government data, stores unofficial-only candidates as review-only, and never exposes service-role credentials to the client.

## 8. Media and external-service boundaries

### 8.1 Client-safe configuration

The client may receive `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. The anon key is constrained by RLS and is not an administrative credential.

### 8.2 Server-only configuration

Cloudinary API secrets, Razorpay secrets, Supabase service-role keys, push-provider credentials, and optional `DATA_GOV_IN_API_KEY`/`DATA_GOV_IN_PINCODE_RESOURCE_ID` values belong in Edge Function/project secrets. They must never use an `EXPO_PUBLIC_` prefix or be committed.

### 8.3 Edge Functions

Current functions cover profile/general/review/Clip media signing and deletion, vendor application submission, pincode lookup, Razorpay order/verification/webhook processing, subscription lifecycle processing, and admin push delivery. Shared subscription helpers live under `supabase/functions/_shared/`.

## 9. Cross-platform architecture

- `app.json` enables the React Native new architecture, typed routes, portrait orientation, tablet support on iOS, light system style, image-picker permissions, notifications, fonts, video, and secure storage.
- Web uses React Native Web, static Expo export, and Vercel fallback rewrites.
- Mobile navigation favors tab bars and safe-area-aware screens; web may use a navbar and denser responsive containers.
- Platform gaps are handled with narrow `.web`/`.native` files or existing shims, not a second application.
- Generated `android/` and `ios/` projects are build outputs unless a deliberate native customization is documented.

## 10. Design-system architecture

`DESIGN.md` is authoritative. Functional UI uses Inter; Playfair Display is restricted to editorial emphasis. Shared typography lives in `constants/typography`, color in palette/theme modules, and layout adapts through responsive context/utilities/components. Light-theme page roots remain white/neutral; brand tint belongs to contained surfaces. Visual changes must preserve navigation, business logic, and data flow.

## 11. Reliability and performance

- Remote sections define loading, empty, error, and success states.
- Error boundaries may isolate non-critical sections but cannot replace domain error handling.
- Expensive image/video work is asynchronous; web click handlers yield before decode/render operations.
- Feeds and growing data sets use bounded queries, cursoring, pagination, and/or virtualization.
- Upload orchestration owns retries and cleanup; operations with quota or payment impact use atomic/idempotent server primitives.
- Realtime listeners, AppState listeners, object URLs, timers, and media resources require cleanup.

## 12. Security model

1. Treat every client field as untrusted.
2. Authenticate with Supabase and verify the surface-specific role.
3. Authorize at RLS/RPC/Edge Function boundaries.
4. Minimize selected columns, especially private contact and operational data.
5. Keep privileged secrets server-side.
6. Validate file type, size, identity, ownership, status transitions, plan/amount, and destructive targets.
7. Avoid sensitive logs and return user-safe errors.
8. Preserve audit/activity records for privileged workflows where the domain provides them.

## 13. Build, deployment, and environments

### 13.1 Local development

```bash
npm install --legacy-peer-deps
npm run web
```

Node 22.6 or newer is required for the TypeScript-strip smoke scripts. The legacy peer-dependency flag is required by the current dependency graph.

### 13.2 Web

Expo exports the web application. Vercel serves the output and rewrites application routes to `index.html`. Sitemap generation is provided by `scripts/generate-sitemap.mjs`.

### 13.3 Native

EAS defines development, preview, simulator, and production profiles. Native projects may be generated with Expo prebuild; hand edits are avoided unless explicitly made source-controlled architecture.

### 13.4 Backend

Supabase migrations and Edge Functions deploy independently of client binaries. Secret configuration and remote schema state must be verified before production deployment.

## 14. Quality gates

The current baseline is:

```bash
npm run lint
npm run test:smoke
```

The smoke runner covers profile propagation, subscriptions, packages, contacts, locations, auth validation, marketing-card PDF behavior, and regression guards. Credentialed profile E2E testing is staging-only and requires explicit authorization.

## 15. Architectural constraints and decisions

| Decision | Rationale |
|---|---|
| One Expo codebase | Shared product behavior with targeted platform adaptation |
| Expo Router file routing | Established routing and web URL model |
| Separate role contexts/services | Avoid accidental cross-role authorization assumptions |
| React Context, not another global store | Existing domain ownership and lower migration risk |
| Service/domain layer for data | Keeps route components out of persistence details |
| Supabase RLS as security boundary | Client route guards are not sufficient |
| Append-only migrations | Reproducible and safe schema evolution |
| Edge Functions for secrets/privilege | Prevents credential exposure and client-trusted payment/media operations |
| NativeWind and shared tokens | Cross-platform consistency without a second styling system |
| Domain packages for complex features | Clips, subscriptions, and locations require cohesive types/services/tests |

## 16. Known risks and improvement path

- No automated CI or formal unit/component test runner currently protects pull requests.
- Some route files are large and combine orchestration with presentation; future decomposition should preserve behavior and add coverage first.
- RLS and RPC complexity grows with three surfaces and CRM workspaces; policy tests should become a dedicated automated suite.
- Observability is mostly local logging and operational records; production error/performance monitoring needs an approved solution.
- Formal service-level, backup/recovery, retention, and privacy-deletion policies remain product/operations decisions.

## 17. Change process

Architecture changes require updates to this file and any impacted SRS requirement IDs. New global state, styling systems, backend providers, auth models, payment paths, media paths, or native source-of-truth changes require explicit approval. Do not create a competing architecture document.

### Combined equity revenue reporting

The admin dashboard’s Equity Split & Revenue section reads subscription, online booking-fee and featured-listing receipts through `AdminRevenueService`. Its source tabs share IST reporting periods; source selection changes inspection/charts, while every holder’s allocation always uses the combined net of all three sources. Offline vendor receipts, package totals, pending attempts and unverified subscription payments are excluded.

Gross collections are actual paid amounts after checkout discounts. Net for equity subtracts recorded completed refunds, outstanding booking-refund reserves, referral allocation, and actual gateway fees. Razorpay’s fee already includes its GST, so the informational tax field is not deducted again. Unknown fees/refund amounts/date fallbacks mark the calculation provisional. These are receipt-date cohorts with latest recorded deductions, before operating expenses and company taxes; they do not replace the Finance ledger or initiate bank payouts. Negative combined net produces a zero allocation base.

The existing saved equity RPC and administrator RLS remain the authority for membership/percentages. An exact 100% split with up to four decimals is required; largest-remainder allocation conserves every paise across holders. Unsaved edits are labelled previews and cannot be exported. The Excel report includes all sources even when a source tab is selected. Realtime subscriptions cover each contributing table.

Migration `20261128045201_revenue_gateway_costs.sql` adds nullable gateway-fee/tax reporting columns to bookings and featured payments. Verified callbacks and signed webhook events store only provider-supplied costs; historical unknowns are not backfilled with estimates. Featured refund metadata records cumulative amounts by refund ID to preserve partial-refund accuracy and replay idempotency. No payment/refund API was invoked during reporting validation.

### Admin financial refresh and reporting boundaries

Admin overview, revenue, subscriptions and booking/refund queues use `services/adminRealtime.ts` to reconcile authoritative reads after database events, reconnect/resume/focus and a 60-second fallback. Migration `20261128051927_admin_revenue_realtime_links.sql` publishes the previously missing tables while preserving grants/RLS. Current subscription workload uses `admin_subscription_metrics`, not legacy subscription rows. Payment/booking lists paginate and fail visibly rather than producing partial/zero financial totals. Finance navigation defaults to the existing combined receipt/equity reporting; its retained hypothetical calculator is an explicitly separate estimates view. Manual refund recording requires an external completed transaction reference and does not call the gateway. Legacy Finance ledger modules automatically sync subscriptions only and must not be confused with the combined all-source receipt report.

### Vendor dashboard periods, reports and booking pricing

The Vendor dashboard and protected `/VendorReports` route share `useVendorBookingReport`, `loadVendorReportData` and `lib/vendorBookingReport.ts`. Monthly/yearly dashboard periods and daily/monthly/yearly reports attribute each booking once to its event start date (IST), including multi-day events spanning months. Existing vendor visibility restrictions remain: uncompleted/unforwarded admin-pending checkouts are not exposed through the vendor booking list. Active booking value is contracted service value, never labelled received earnings. Online platform collections require a recorded successful provider payment; offline collections use the recorded received amount. Pending customer balances use recorded booking dues; direct payments that were never recorded cannot be inferred. Cancellations remain in the tally and exported details but are excluded from active booking-value cards.

Report expenses combine database-recorded verified subscription/featured payments less recorded refunds (receipt date in IST) with owner-managed `vendor_expenses` entries (incurred date). Expenses support custom categories and persist before success is shown. The dashboard and reports show net booked revenue before tax as active contracted value minus included online platform fees minus recorded expenses; this includes outstanding customer balances and is not cash profit. Subscription/featured receipts are automatic and should not be entered again manually. Incomplete refund/date information is marked provisional. CSV export includes source totals, customer balances, cancellations, booking rows, expense rows and graph data, protects against spreadsheet formula injection, downloads on web and uses a temporary CSV/share sheet on Android/iOS. The report screen also displays the graph. A dedicated PDF report is not implemented.

Authoritative reads paginate, reject incomplete results, guard stale responses and reuse the existing database-event/reconnect/focus/resume/fallback refresh mechanism. Dashboard offline entry reuses `AddOfflineBookingModal` and the existing idempotent `create_offline_booking` RPC; success refreshes booking cards and workspace data. Calendar booking events refresh the booking list and effective availability; database booking locks remain the source of availability rather than local storage.

`supabase/functions/_shared/bookingPriceRules.ts` is the common duration rule imported by canonical booking calculations, the compatibility checkout calculator and `create-booking-order`. Explicit daily/day labels multiply every selected package by inclusive days; explicit fixed/per-event prices apply once; unspecified/hourly/starting prices retain the existing canonical per-day default. Add-ons apply once. Checkout header multipliers, item subtotals, aggregate totals and server snapshots follow the same rule. Calendar edits derive a new end date instead of retaining the initial end date. The backend continues to load authoritative vendor packages/add-ons, validate ownership and verify/capture payments through the existing workflow.

### Booking venue picker and link-only referral context

`BookingLocationPicker` opens an interactive Leaflet 1.9.4 map, with pin placement/dragging and an explicit device-location action. A selected point is validated, then converted to a canonical Google Maps search URL only when the customer confirms it. No default venue is saved. Cancel preserves the existing form URL and manual URL entry remains available if mapping/GPS fails. Web uses a trusted fixed HTML iframe with a real HTTP referrer (opaque sandboxing caused provider-blocked tiles during verification); Android/iOS use Expo-compatible `react-native-webview` 13.15.0. Leaflet JavaScript/CSS are bundled locally from the exact 1.9.4 dependency with its BSD license; `scripts/build-booking-map-assets.mjs` regenerates the committed bundle. No external JavaScript/CSS CDN is required. Map message sources/coordinates and native top-level navigation are restricted. OpenStreetMap attribution is visible, requests use HTTPS and normal browser caching; native requests identify RoyalLagn. Map access requires internet and uses the provider's best-effort public tiles. References: [Leaflet 1.9.4](https://leafletjs.com/reference-1.9.4.html), [tile policy](https://operations.osmfoundation.org/policies/tiles/), [Expo SDK 54 WebView](https://docs.expo.dev/versions/v54.0.0/sdk/webview/).

For new bookings, referral commission is tied to the current referral-link visit, not a permanently stored account/device inviter. The booking field is always read-only: a link code is filled/locked; a direct visit is empty. `ReferralAttributionTracker` publishes link context in memory for the current app journey, including the existing SPA login flow; a fresh external direct entry resets it and successful booking completion consumes it. Historical first-touch account analytics remain separate and are never used to fill the new checkout field. A browser reload without a referral query starts a direct visit; it does not recover a stale account referral.

The existing `create-booking-order` endpoint's authenticated, rate-limited `prepare-referral` action validates the inviter and issues a 30-minute HMAC context bound to code, authenticated customer and vendor. Order creation rejects bare manual codes, altered/expired proofs, mismatched owners/vendors and self-referrals; it snapshots only verified context into the existing atomic reservation RPC. This proves context integrity, not the provenance of a publicly available referral URL. Checkout refreshes expired proofs before creating an order; payment recovery uses the immutable booking snapshot rather than re-attributing it.

Migration `20261128092832_booking_link_referral_policy.sql` preserves existing bookings as policy v1 and defaults new rows to link-only policy v2, recording `referral_link_verified`. A database trigger prevents non-service callers from changing the code or policy context. New commissions use the booking's verified code only; direct bookings ignore account first-touch attribution. Existing recorded commissions are retained/idempotent. New-policy commission-ledger errors roll back finalization so existing callback/webhook recovery can retry. Historic policy-v1 handling and existing grants/RLS remain intact.


### Vendor expenses and audience video guides

`/VendorExpenses` provides protected monthly operating-expense CRUD through `services/vendorExpenses.ts`. Owner RLS, immutable audit fields and a stable draft UUID prevent cross-vendor access and duplicate retry inserts. Realtime refresh feeds the monthly/yearly dashboard and downloadable reports.

`/HowToUse` and `/VendorVideoGuide` load distinct `video_guides` configuration. Floating shortcuts select the appropriate audience; Admin Help manages titles and HTTPS video URLs. Unconfigured guides explicitly display an unpublished state. URLs are validated and normalized for YouTube, Vimeo or direct video sources; videos do not autoplay.

Admin Bookings uses a single SectionList with sticky status tabs. Its summary distinguishes quoted platform fees from verified collections, completed refunds and referral allocation. Vendor service value is excluded from admin revenue.


### Admin dashboard period and booking-fee terminology

The dashboard top selector shares an IST daily/monthly/calendar-year period between entry-date booking counts, registration/review statistics and payment-receipt-date equity revenue. It supports selecting a calendar date for any period. Categories and the explicitly current Pending Tasks queue remain live rather than historical snapshots. Period statistics use bounded database queries, ratings pagination retains the same bounds, and stale period requests cannot overwrite the current selection. The standalone equity component retains its existing advanced filters outside this dashboard.

Online bookings use the commission slab booking fee, never a fixed 30% advance. Legacy client fallback and transaction summary percentage assumptions were removed; recorded offline received amounts are preserved. The platform fee is not vendor cash inflow, and unpaid online fees are not labelled received. Existing historical database amounts are not rewritten.
