import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Data handling",
  description:
    "A practical guide to data access, event records, location checks, and deletion in ICS Attendance.",
};

export default function DataHandlingPage() {
  return (
    <LegalPage
      title="Data handling"
      summary="A practical overview of where application data comes from, how it is used, and what the current controls do."
      sections={[
        {
          title: "Identity and access",
          paragraphs: [
            "OnePass is the identity provider. The app checks account information with OnePass and reads administrator claims from the live response. Event check-in operators are authorized through OnePass operator assignments; their access is checked for the relevant event rather than treated as a general member permission.",
          ],
        },
        {
          title: "Event and registration records",
          paragraphs: [
            "Event records can include titles, venues, schedules, enabled check-in methods, registration settings, capacity, and geofence configuration. A registration stores the member's OnePass identifier and, when returned, name, email, member number, student ID, registration phase, status, and timestamps. Members can cancel their own registration through the app; the registration record is marked cancelled rather than erased.",
            "Administrators can publish public event banners containing only the selected organization/event title, banner image, event date window, venue or general area, and audience hint. The public API returns this allowlisted metadata without attendance, registration, access-list, geofence, or profile fields. Banner status, scheduling, pinning, ordering, and edits are kept in a separate Firestore collection and audited.",
          ],
        },
        {
          title: "Attendance records",
          paragraphs: [
            "A successful check-in records a member identifier, time, method, and the operator or member identifier associated with the check-in. QR check-ins may also store a shortened name and OnePass verification reference. When location verification is enabled, the browser sends location data for evaluation; the stored attendance entry contains the result and derived values, not the raw coordinates.",
            "Administrators and active event operators can view attendance counts and recent verified participant names through protected, no-store routes. Administrators can produce reports and export event records as CSV. Deleting a non-open event removes its banner, registrations, attendance entries, and offer-redemption records.",
          ],
        },
        {
          title: "Operational and notification records",
          paragraphs: [
            "The app stores limited notification dispatch identifiers and delivery outcomes to prevent duplicate sends. It does not store notification message bodies in those dispatch records. OnePass webhook audit entries record event names, delivery identifiers, timestamps, and hashes of submitted account identifiers rather than the raw identifiers.",
          ],
        },
        {
          title: "Data location and service providers",
          paragraphs: [
            "Attendance and registration data is stored in Firebase Firestore and is accessible to this app through server-side Firebase Admin routes. OnePass receives data needed for identity, QR verification, operator access, and notification delivery. Vercel serves the web application. Neocities is used for public media and optional administrator-uploaded print headers.",
          ],
        },
        {
          title: "Deletion and retention limits",
          paragraphs: [
            "Members can cancel a registration, but cancellation keeps a record with a cancelled status. An administrator can delete a non-open event and its registration and attendance subcollections. OnePass deletion events currently trigger deletion of matching attendance documents only; they do not automatically remove every registration, event audit, or dispatch record.",
            "Retention periods declared to OnePass are one academic year for attendance/operator activity and 90 days for notification dispatch metadata. There is no scheduled expiry mechanism for those periods in the application code. For a record question or deletion request, contact the relevant event administrator or ICS administrator through official OnePass or college channels.",
          ],
        },
        {
          title: "Access and safeguards",
          bullets: [
            "Protected API routes require a live OnePass identity or administrator/operator authorization.",
            "The public banner endpoint returns only selected banner metadata and is the only endpoint configured with public caching. Event details require a verified OnePass session and enforce event visibility; participant names and attendance counts require admin or active operator access.",
            "Firestore security rules deny direct browser reads and writes; the server uses privileged credentials.",
            "Authentication tokens are held in HTTP-only cookies, and logout requests token revocation with OnePass before clearing app cookies.",
            "Administrators should use event access only for legitimate attendance operations and avoid exporting or sharing records beyond the operational need.",
          ],
        },
      ]}
    />
  );
}
