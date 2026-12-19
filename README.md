# ICS Attendance Monitoring

Next.js application for ICS event attendance, integrated with OnePass for
identity, operator authorization, QR verification, and notifications.
Events and attendance are stored in Firestore; all privileged access runs
through server-only API routes (browser Firestore access is denied by
`firestore.rules`).

## Development

```powershell
npm install
Copy-Item .env.local.example .env.local
npm run dev
```

## Required configuration

Copy `.env.local.example` to `.env.local` (or set the same variables in
Vercel for production) and fill in:

1. **Firebase Admin credentials** (required — every data API returns 503
   without them): Firebase Console → project `attendance-9c85e` →
   Project settings → Service accounts → Generate new private key. Paste
   the downloaded JSON as `FIREBASE_SERVICE_ACCOUNT_JSON`, or split it
   into `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` +
   `FIREBASE_PRIVATE_KEY`. ADC (`GOOGLE_APPLICATION_CREDENTIALS`) also works.
2. **OnePass OAuth client** (`ONEPASS_OIDC_CLIENT_ID` /
   `ONEPASS_OIDC_CLIENT_SECRET`) from the OnePass Developer Console.
3. **Callback URL registration**: `ONEPASS_REDIRECT_URI` must match a
   redirect URI registered for this client in the OnePass Console,
   exactly. For local development register
   `http://localhost:3000/auth/callback`; for production register
   `https://ics-attendance.vercel.app/auth/callback`. An unregistered URI
   makes OnePass reject sign-in with `redirect_uri_mismatch`. Localhost
   requests derive their callback from the request origin automatically,
   and the sign-in start route pre-checks the registered list (via
   `GET /api/v1/apps`) and fails fast with the exact URI to register
   instead of bouncing to OnePass's error page. Note: on this
   production-mode client, adding the localhost URI is a staged sensitive
   config change that needs administrator approval — until it lands, use
   the production deployment for sign-in testing.
4. **`notification.send` scope** approved for the client (used by the
   automated notifications via client-credentials grant).
5. **`operator.access` + `offline_access` scopes** approved for the client
   if non-admin event operators will sign in and sessions should survive
   the 1-hour access-token lifetime. Sign-in scopes are intersected with
   the client's approved scopes at runtime (see below), so sign-in keeps
   working before approval and picks these up automatically afterwards;
   override with `ONEPASS_OIDC_SCOPES` only if you know the client has
   every listed scope approved.
6. **Admin System designation** (OnePass App Governance) if administrator
   notifications are used: without it OnePass rejects `admins`-audience
   sends with `403 admin_tool_required`, even when
   `admin.notification.send` is approved.
7. **Neocities media uploads** (optional): set server-only
   `NEOCITIES_API_KEY` and `NEOCITIES_SITE` to enable reusable print-header
   and event-cover uploads. `NEOCITIES_PATH_PREFIX` is optional and defaults
   to `attendance`; it controls the site-relative media folder. The upload
   key is never sent to the browser.

Never place `ONEPASS_OIDC_CLIENT_SECRET`, Firebase Admin credentials, or
bearer tokens in `NEXT_PUBLIC_*` variables or browser code.

## How authentication works

OnePass issues HS256 tokens and its published JWKS contains only an `oct`
key id with no key material, so local JWT verification is impossible.
Instead, every API request verifies the access token against the live
`GET /oauth/userinfo` endpoint (which also reflects revocation/account
status immediately). Administrator authorization reads the `role` /
`is_admin` claims returned by userinfo. Errors are explicit: `401` =
invalid/expired token, `403` = authenticated but not authorized, `503` =
server integration not configured, `502` = OnePass unreachable.

Sessions: the OAuth callback stores the access token (httpOnly cookie,
≤1h) plus the refresh token (30 days; requires the `offline_access`
scope). When an API call returns 401, the UI calls
`POST /api/auth/onepass/refresh` once (concurrent calls share one
refresh — refresh tokens rotate atomically) and retries. When the home
page finds only an expired access token, it redirects to
`GET /api/auth/onepass/refresh?next=/`, because a Server Component
cannot write the rotated cookies. `GET /api/auth/onepass/logout`
revokes the token at OnePass (best effort) and clears cookies.

Silent SSO: the signed-out landing page makes **one** automatic
`prompt=none` attempt per tab session (`SilentSsoInit`). With a live
OnePass session this signs in with no picker; without one, OnePass
answers `login_required`, the start route's silent-attempt cookie lets
the callback land cleanly on `?silent=failed` (no banner, no redirect
loop), and further attempts are blocked for that tab. Explicit sign-out
sets a 30-day `onepass_silent_blocked` cookie so silent SSO never
re-signs a user out-recently back in; the next successful sign-in
clears it. In the AdminShell iframe the default sign-in button instead
calls the bridge's `requestConsent()` (parent popup → frame reload →
silent attempt), keeping admins inside the shell.

Sign-in scopes: the start route requests the desired set (`openid
profile email student_id avatar notification.send operator.access
offline_access`) **intersected with the scopes OnePass has approved
for this client**, resolved live from `GET /api/v1/apps`. Requesting
an unapproved scope makes OnePass reject `/oauth/authorize` with
HTTP 403 for *everyone* (verified live), so the intersection is what
allows admin/member sign-in to work before `operator.access` /
`offline_access` are approved, and operator sign-in to light up
automatically once they are. Set `ONEPASS_OIDC_SCOPES` to bypass.

Roles: administrators are detected from the `role` / `is_admin` claims
returned by `/oauth/userinfo`; anyone else is a member. Members who
need check-in rights must additionally hold a OnePass Tool Operator
assignment (`scan` or `manage_checkins` permission, event-scoped or
tool-wide) — checked live on every check-in via
`GET /api/v1/operator-access`, never cached in this app's database.

## API summary

- `GET /api/health` — runtime configuration probes (no secrets exposed);
  `?probe=1` adds live OnePass lookups (approved scopes, sign-in scopes,
  declared data-collection categories, last notification dispatch).
- `POST /api/admin/onepass-sync` — administrator-only deep-integration
  sync: declares data-collection categories (HMAC, numeric app id),
  registers the CardShell card, pushes aggregate analytics + health.
- `POST /api/onepass/webhook` — HMAC-verified OnePass webhook receiver;
  data-deletion events delete this app's attendance records for the
  member and acknowledge + confirm completion with OnePass.
- `GET /api/notifications` — administrator-only recent dispatch outcomes.
- `GET/POST/PATCH /api/admin/events` — administrator-only event management.
  Create validates title/venue/enabledModes and stores `visibility` plus
  `allowedUserIds`; PATCH can update access policy and event offers. Visibility
  supports authenticated (`public`/`AUTHENTICATED`), member-scoped
  (`members`/`ORG_SCOPED`), allowlisted (`private`), and administrator-only
  (`admin`/`ADMIN_ONLY`) events. These policies are enforced server-side for
  details, registration, invite redemption, and check-in. `present` counts use
  Firestore aggregation.
- `GET /api/event-banners` — unauthenticated, public-only metadata projection
  for published banners. It returns no attendance, registration, allowlist,
  geofence, or member profile fields and is the only public endpoint with a
  short public cache (`max-age=60`).
- `GET/POST/PATCH /api/admin/event-banners` — administrator-only banner
  lifecycle controls stored in Firestore `event_banners` (one document per
  event), including publication windows, event dates, audience hints, image,
  pinning, and ordering. Publish/edit/unpublish/archive/schedule changes are
  recorded in `auditLogs`.
- `GET /api/events/[eventId]/details` — authenticated OnePass event detail
  endpoint with `private, no-store`; it enforces event visibility and returns
  attendance counts and recent participant names only to administrators or
  active event operators. `GET /events/[eventId]` redirects unsigned visitors
  through OnePass and returns to the validated event path.
- Event offers are pass entitlements: members select open offers when
  registering, and the selected IDs are stored on their registration. Each
  offer is limited to one redemption per member and can have an expiry. The
  operator redemption path checks the live event, allowlist, registration,
  selected entitlement, offer status/expiry, and duplicate redemption in one
  Firestore transaction, then writes an audit entry. Paid receipt/collection
  is not implemented yet; do not treat these offers as paid items.
- `GET /api/admin/events/report` — administrator-only A4 attendance report
  data; official reports require a closed event, while `preview=1` marks
  non-closed event output as a draft.
- `GET/POST/PATCH /api/admin/print-headers` — administrator-only reusable
  report headers and active-header selection.
- `POST /api/upload/neocities` — administrator-only, server-to-server media
  upload. Accepts bounded PNG/WebP/JPEG files; Neocities credentials stay
  server-side.
- `GET /api/operator/events` — any authenticated user; minimal list of OPEN
  events for non-admin operators.
- `POST /api/checkin` — event-scoped OnePass operator (or admin) token;
  verifies the event exists, is OPEN, and has QR check-in enabled, then
  calls the OnePass QR verifier (`ONEPASS_QR_VERIFIER_URL`, default
  `{issuer}/api/v1/verify/organizer`) and writes attendance in a Firestore
  transaction that rejects duplicates (409). The verifier returns the
  member's OnePass `sub` for allowlist and registration checks. With `offerId`, it performs
  the separate, atomic one-time redemption flow for an offer on the member's
  selected event pass.
- `GET /api/operator-access` — authenticated proxy to OnePass operator
  permission checks (`resource_type` + `resource_id` required).
- `POST /api/notifications` — administrator-only authorization; sends
  server-to-server with this app's client-credentials token in the
  declared `attendance` category.
- Automated event/check-in notifications use the client's
  client-credentials grant (`notification.send` scope), are claimed
  atomically in Firestore (`notification_dispatches`) so retries never
  double-send, and **never** fail the operation that triggered them.

## OnePass setup for the attendance group

Register the deployed callback URL exactly as
`https://ics-attendance.vercel.app/auth/callback` in the OnePass Developer
Console, and set these server-only variables in Vercel:

```env
ONEPASS_OIDC_CLIENT_ID=op_live_client_...
ONEPASS_OIDC_CLIENT_SECRET=op_live_sec_...
ONEPASS_OIDC_ISSUER=https://onepass-gdbe.onrender.com
ONEPASS_OIDC_JWKS_URL=https://onepass-gdbe.onrender.com/.well-known/jwks.json
ONEPASS_OIDC_AUTHORIZE_URL=https://onepass-gdbe.onrender.com/oauth/authorize
ONEPASS_OIDC_TOKEN_URL=https://onepass-gdbe.onrender.com/oauth/token
ONEPASS_REDIRECT_URI=https://ics-attendance.vercel.app/auth/callback
ONEPASS_NOTIFICATION_SOURCE_APP=ICS Attendance
FIREBASE_SERVICE_ACCOUNT_JSON={...service account key JSON...}
```

Rotate any secret that has been shared outside the deployment secret store.

> **Troubleshooting `invalid_client` / authorize 401:** if OnePass
> authorize returns 401 and `POST /oauth/token` returns
> `invalid_client` (and `GET /api/apps/{client_id}/verification` 404s),
> the OAuth client no longer exists or its secret was rotated in the
> OnePass Console. Recreate/rotate it there (settings in the checklist
> below), then update `ONEPASS_OIDC_CLIENT_ID` /
> `ONEPASS_OIDC_CLIENT_SECRET` in Vercel + `.env.local` and redeploy.
> No code change is needed — client ID is read from env everywhere.
> Our sign-in start route detects this state and shows a friendly
> “OnePass could not be reached” message instead of bouncing users to
> OnePass’s error page.

## OnePass Developer Console checklist (Attendance Monitoring System)

The code cannot change console-side governance. For sign-in, operators,
notifications, and data protection to fully work, an ICS admin must set
the following on the **Attendance Monitoring System** OAuth client
(`op_live_client_p4hw8vprap`, production, Full Identity). Sensitive
changes on an approved app stage as pending config versions and apply
only after administrator approval — submit them early.

1. **Redirect URIs** (already present): `https://ics-attendance.vercel.app/auth/callback`.
   Localhost (`http://localhost:3000/auth/callback`) is only allowed on a
   sandbox client/environment; production clients require HTTPS callbacks.
2. **Approved scopes**: keep `openid profile email student_id qr
   notification.send admin.notification.send`, and **add `operator.access`
   and `offline_access`** (sensitive; give justifications: tool-operator
   event check-in, and refresh-token sessions respectively). Without
   `offline_access` no refresh token is issued and sessions die after 1 h;
   without `operator.access` non-admin operators cannot be authorized.
   Adding `avatar` is optional (profile photos in the shell header).
3. **Admin System designation**: designate the app as an approved Admin
   System tool (App Governance). Without it, administrator-audience
   notifications fail with `403 admin_tool_required` despite the
   `admin.notification.send` scope being approved.
4. **Notification categories** (tool manifest) — exactly:
   ```json
   [{"key":"attendance","title":"Attendance","description":"Attendance event and check-in notices","default":true}]
   ```
   Empty categories silently block every automated notification.
5. **Tool Operator permissions** (tool manifest) — exactly:
   ```json
   ["scan","manage_checkins"]
   ```
   (If the editor requires objects, use
   `[{"key":"scan","title":"Scan check-ins","description":"Scan member QR codes at event gates"},{"key":"manage_checkins","title":"Manage check-ins","description":"Manage event check-in operations"}]`.)
   Only declared permissions can be assigned; removing one revokes it
   effectively immediately. Assign operators (event-scoped or tool-wide)
   in OnePass → Tool Operators; the account role does not change.
   Also declare the named role (Developer Console → Tool Operator roles
   JSON, or `tool_manifest.operator.roles`) so admins get a “Gate
   Scanner” dropdown instead of typing a role name:
   ```json
   {"operator_roles":[{"role_slug":"gate_scanner","role_name":"Gate Scanner","permissions":["scan","manage_checkins"]}]}
   ```
   Operator invitation minting is implemented: OnePass calls
   `POST /api/v1/webhooks/roles/assign` then
   `POST /api/v1/operator/mint-invitation` (HMAC `t=,v1=` signed) and we
   return `{invitation_url}` on the registered homepage host, minted
   from our invite system. Acceptance fires `operator.accepted` to the
   webhook receiver; effective access is always re-checked live via
   `GET /api/v1/operator-access` (role/expiry surfaced in the UI).
6. **Compliance declarations**: fill the **Privacy policy URL** and
   **Terms URL** (currently blank) and replace the placeholder DPO
   contact (`privacy@app.example`) with a real monitored address.
   `no_ads` / `no_tracking` / `no_data_resale` / `data_deletion_supported`
   are already Yes.
7. **Webhook URL**: `https://ics-attendance.vercel.app/api/onepass/webhook`
   with data-deletion (and operator/token) events enabled. Deliveries are
   HMAC-verified by `/api/onepass/webhook`, which deletes the member's
   attendance records here and acknowledges + confirms with OnePass.
8. **Data collection**: run **Settings → Sync with OnePass** in this app
   (declares `attendance_records`, `operator_activity`,
   `notification_dispatches` via HMAC). These declarations are
   transparency metadata; the deletion flow above enforces them.
9. **CardShell**: the sync registers the `attendance-overview` card as
   pending — approve/order it at OnePass Admin → CardShell. Registration
   sends `description`, `accent_color` (`#8c1d27`) and `visual_key`
   (`chart`) for the live preview/dashboard card. Metrics push
   (aggregates only) is separate and needs `admin.analytics.push` scope
   approval or Admin System status; the HMAC push path works today and
   now also fires automatically on event create/open with measured
   health latency. Member-facing notifications respect the third-party
   50/150-char title/body caps (truncated in code).

## Demo runbook (OnePass capabilities)

Prerequisites (console-side, one-time — see checklist above): production
redirect URI registered, `operator.access` + `offline_access` (+ `avatar`)
approved, Admin System designation, `attendance` notification category,
`operator_roles` mirrored, webhook URL set. Verify anytime with
`GET /api/health?probe=1` (production): `appResolved`, `approvedScopes`,
`operatorScopeApproved`, `offlineAccessApproved`,
`dataCollectionDeclared`, and `serviceTokenErrorCode` — `invalid_client`
means this deployment's `ONEPASS_OIDC_CLIENT_SECRET` was rotated in the
Console; rotate/copy it into the deployment env (and `.env.local`) and
redeploy. Demo against production for sign-in: the production client
rejects the localhost callback.

1. **Silent SSO** — sign in at OnePass once, then open the app directly:
   landing auto-attempts `prompt=none` and loads the shell with no
   picker. Sign out in the app and reload: you stay signed out (silent
   block), and the explicit button signs you back in.
2. **AdminShell embed** — OnePass Admin → Attendance canvas: bridge
   handshake (`ready`/`auth`/`resize`, operator/admin identity carried by
   the shell), single-scroll sizing, in-shell navigation. Signed-out in
   the frame, the sign-in button uses the parent consent popup
   (`requestConsent`); the reloaded frame then signs in silently.
3. **Deep sync** — Settings → **Sync with OnePass**: data-collection
   declared (3 categories), CardShell card registered (approve/order it
   in Admin → CardShell; aggregates appear on the dashboard), analytics +
   health pushed. Event create/open re-pushes automatically.
4. **Notifications** — Settings test send (admins audience) and an
   event-open broadcast (members): exactly-once dispatch IDs in
   Firestore `notification_dispatches`; failures show the upstream code
   (e.g. `admin_tool_required`) with the console fix in Settings.
5. **Tool operators** — OnePass → Tool Operators: assign a verified
   student the declared **Gate Scanner** role for one OPEN event
   (`scan` + `manage_checkins`; invitation minting is handled by
   `/api/v1/operator/mint-invitation`). The operator signs in (token now
   carries `operator.access`), opens Check-in, scans a member QR —
   OnePass verifies it live (`/api/v1/verify/organizer`), duplicates
   get 409. Revoke/expire the assignment and the next scan is denied.
6. **Member self check-in** — admin creates a self check-in link for an
   OPEN event; member opens it signed-out, signs in with OnePass, lands
   back on the check-in with identity bound to their account (strict
   geofence, when configured, is evaluated server-side; raw coordinates
   are never stored).
7. **Privacy/deletion** — delete a test member at OnePass: the HMAC
   webhook (`/api/onepass/webhook`) deletes their attendance records
   here, acknowledges, and confirms completion with OnePass.
8. **Revocation** — revoke the app/token at OnePass: the next API call
   fails closed (every request re-verifies against `/oauth/userinfo`).

`onepass.config.json` in this repo root is the declarative manifest
(modes, audiences admin/member/toolOperator, navigation, permissions,
`operator_roles` — the declared Gate Scanner role: `scan` +
`manage_checkins`, analytics, CardShell) matching the settings above.
Mirror `operator_roles` in the Developer Console tool manifest; without
that declaration OnePass shows “No declared roles” in Tool Operators and
admins must type a role name manually.

## Check-in enforcement

- `POST /api/checkin` is the operator QR path. It verifies the QR with OnePass before writing attendance.
- The same route accepts an optional `offerId` to redeem an included offer.
  This does not create an attendance row; it requires an active registration
  that selected the offer and records a unique redemption plus audit entry.
- Event-offer redemption is currently free/pass-included only. Paid receipts,
  payment status, and Treasurer settlement must be implemented before using
  offers for paid goods or services.
- `POST /api/admin/events/checkin-link` creates a signed, short-lived self-check-in token for an open event with `URL_SELF_CHECKIN` enabled. The HMAC secret is server-only.
- `POST /api/checkin/self` requires the signed-in member's OnePass token and enforces event status, registration, duplicate protection, and strict/advisory geofence policy. Raw coordinates are never stored.
- `POST /api/admin/checkin` records a manual admin check-in only when `MANUAL_ADMIN` is enabled and stores the reason in an event audit subcollection.
- `GET /api/admin/events/export?eventId=...&format=csv` downloads a protected CSV attendance export. It never exposes private member profile fields.
- Deleting a non-open event also removes its public banner, preventing a
  published banner from outliving its event.
