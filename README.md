# ICS Attendance Monitoring

Temporary development workspace for the ICS Attendance Monitoring System. This is a
separate Next.js application and does not modify the OnePass Laravel repository.

## Development

```powershell
npm install
Copy-Item .env.local.example .env.local
npm run dev
```

The Firebase browser configuration is stored in `NEXT_PUBLIC_*` variables. These values
identify the Firebase web app and are not server credentials. Firebase Admin credentials,
OnePass OAuth credentials, and notification credentials must be added later as server-only
environment variables and must never be committed.

## Current status

- Next.js App Router and TypeScript scaffolded.
- Firebase client initialized for project `attendance-9c85e`.
- Attendance UI loads events from Firebase through authenticated server routes and includes a real phone-camera QR scanner.
- OnePass OAuth uses Authorization Code + PKCE and accepts the production callback at `/auth/callback`.

## Server integration boundaries

- `GET /api/health` reports whether server integrations are configured without exposing secrets.
- `GET/POST /api/admin/events` requires an administrator OnePass bearer token and Firebase Admin credentials.
- `POST /api/checkin` requires an event-scoped OnePass operator token, calls the configured OnePass QR verifier, and uses a Firestore transaction to reject duplicate check-ins.
- `PATCH /api/admin/events` persists event lifecycle changes through Firebase Admin.
- `POST /api/notifications` proxies the caller's approved OnePass bearer token to the Notification API; it does not bypass notification scope or recipient preferences.
- `GET /api/operator-access` checks event-scoped operator permissions against OnePass at request time.
- Automated event and check-in notifications use the server-only `ONEPASS_SERVICE_TOKEN` (`op_srv_...`) generated for the attendance application in the OnePass Developer Console. The dispatcher is idempotent in `notification_dispatches`, and failed sends are retried by the Vercel cron route every five minutes.
- Firestore browser access is denied by `firestore.rules`; privileged access is server-only.
- `src/lib/server/onepass-auth.ts` verifies OIDC tokens against the configured OnePass JWKS endpoint and fails closed when configuration is missing.
- `src/lib/server/firebase-admin.ts` is server-only and never imports Admin credentials into browser bundles.

Set the private variables in `.env.local` or the deployment provider from `.env.local.example` before enabling live writes. The public Firebase web values are not sufficient for privileged Firestore or Realtime Database operations.

## OnePass setup for the attendance group

Register the deployed callback URL exactly as `https://ics-attendance.vercel.app/auth/callback` in the OnePass Developer Console. Set these server-only variables in Vercel or `.env.local`:

```env
ONEPASS_OIDC_CLIENT_ID=op_live_client_...
ONEPASS_OIDC_CLIENT_SECRET=op_live_sec_...
ONEPASS_OIDC_ISSUER=https://onepass-gdbe.onrender.com
ONEPASS_OIDC_JWKS_URL=https://onepass-gdbe.onrender.com/.well-known/jwks.json
ONEPASS_OIDC_AUTHORIZE_URL=https://onepass-gdbe.onrender.com/oauth/authorize
ONEPASS_OIDC_TOKEN_URL=https://onepass-gdbe.onrender.com/oauth/token
ONEPASS_REDIRECT_URI=https://ics-attendance.vercel.app/auth/callback
ONEPASS_SERVICE_TOKEN=op_srv_...
ONEPASS_NOTIFICATION_SOURCE_APP=ICS Attendance
CRON_SECRET=<generate-a-long-random-value>
```

Never place `ONEPASS_OIDC_CLIENT_SECRET`, Firebase Admin credentials, or bearer tokens in `NEXT_PUBLIC_*` variables or browser code. Rotate any secret that has been shared outside the deployment secret store before testing.

`ONEPASS_SERVICE_TOKEN` is generated from the attendance application’s service-token action in the OnePass Developer Console. The application must be active or approved and include the `notification.send` allowed scope. `CRON_SECRET` is not a OnePass credential: it is a separate random secret used only to authenticate Vercel’s scheduled request to `/api/cron/notifications`.
