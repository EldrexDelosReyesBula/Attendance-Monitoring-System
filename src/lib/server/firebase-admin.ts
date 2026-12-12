import "server-only";

import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type Credential,
} from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { configError } from "@/lib/server/http";

const APP_NAME = "ics-attendance-admin";

function normalizePrivateKey(raw: string): string {
  return raw
    .trim()
    .replace(/^"|"$/g, "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    // Repair PEM headers whose spaces were stripped (e.g. BEGINPRIVATEKEY).
    .replace(/-----BEGINPRIVATEKEY-----/g, "-----BEGIN PRIVATE KEY-----")
    .replace(/-----ENDPRIVATEKEY-----/g, "-----END PRIVATE KEY-----")
    .trim();
}

type ServiceAccountParts = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

function serviceAccountJson(): ServiceAccountParts | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw configError(
      "FIREBASE_SERVICE_ACCOUNT_JSON is set but is not valid JSON (paste the service account key file contents)",
    );
  }
  const projectId = String(parsed.project_id ?? "");
  const clientEmail = String(parsed.client_email ?? "");
  const privateKeyRaw = String(parsed.private_key ?? "");
  if (!projectId || !clientEmail || !privateKeyRaw) {
    throw configError(
      "FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email, or private_key",
    );
  }
  return { projectId, clientEmail, privateKey: normalizePrivateKey(privateKeyRaw) };
}

function splitVariables(): ServiceAccountParts | null {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    "";
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || "";
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY?.trim() || "";

  const keyLooksUsable =
    privateKeyRaw.length > 10 && privateKeyRaw !== '""' && privateKeyRaw !== "''";
  if (!clientEmail || !keyLooksUsable) return null;
  if (!projectId) {
    throw configError(
      "Firebase Admin is not configured (FIREBASE_PROJECT_ID or NEXT_PUBLIC_FIREBASE_PROJECT_ID is required)",
    );
  }
  return { projectId, clientEmail, privateKey: normalizePrivateKey(privateKeyRaw) };
}

function buildCredential(): { credential: Credential; projectId?: string } {
  const fromJson = serviceAccountJson();
  if (fromJson) return { credential: cert(fromJson), projectId: fromJson.projectId };

  const fromSplit = splitVariables();
  if (fromSplit) return { credential: cert(fromSplit), projectId: fromSplit.projectId };

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return {
      credential: applicationDefault(),
      projectId:
        process.env.FIREBASE_PROJECT_ID?.trim() ||
        process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
        undefined,
    };
  }

  throw configError(
    "Firebase Admin is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON, or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY (see README: Firebase Console > attendance-9c85e > Project settings > Service accounts)",
  );
}

/** Non-throwing configuration probe for the health endpoint. */
export function isFirebaseAdminConfigured(): boolean {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) return true;
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) return true;
  const key = process.env.FIREBASE_PRIVATE_KEY?.trim() || "";
  return Boolean(
    process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      key.length > 10 &&
      key !== '""' &&
      key !== "''",
  );
}

let cached: { app: App; firestore: Firestore } | undefined;

export function getFirebaseAdmin() {
  if (!cached) {
    const existing = getApps().find((app) => app.name === APP_NAME);
    if (existing) {
      cached = { app: existing, firestore: getFirestore(existing) };
    } else {
      const { credential, projectId } = buildCredential();
      const app = initializeApp({ credential, projectId }, APP_NAME);
      cached = { app, firestore: getFirestore(app) };
    }
  }
  return cached;
}
