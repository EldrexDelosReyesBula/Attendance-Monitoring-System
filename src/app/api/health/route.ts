import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    service: "ics-attendance",
    status: "ok",
    integrations: {
      firebaseAdmin: Boolean(process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
      onePassOAuth: Boolean(process.env.ONEPASS_OIDC_CLIENT_ID && process.env.ONEPASS_OIDC_JWKS_URL),
      adminShell: Boolean(process.env.ADMINSHELL_ORIGIN && process.env.ONEPASS_SHELL_SESSION_SECRET),
      qrVerifier: Boolean(process.env.ONEPASS_QR_VERIFIER_URL),
      notificationDispatcher: Boolean(
        (process.env.ONEPASS_SERVICE_TOKEN || process.env.ONEPASS_NOTIFICATION_TOKEN)
        && process.env.ONEPASS_OIDC_ISSUER,
      ),
      notificationCron: Boolean(process.env.CRON_SECRET),
    },
  });
}
