import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Privacy policy",
  description:
    "How ICS Attendance handles account, registration, event attendance, and operational data.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      summary="This policy explains what information ICS Attendance uses to support OnePass sign-in, event registration, and attendance operations."
      sections={[
        {
          title: "Who operates the service",
          paragraphs: [
            "ICS Attendance supports Integrated Computer Society (ICS) event operations at Navotas Polytechnic College. OnePass provides sign-in, account identity, QR verification, operator permissions, and notifications. The app stores event and attendance records in Firebase Firestore, processes requests through its web host, and can send administrator-selected report-header images to Neocities.",
            "This application does not configure advertising trackers or a custom analytics script. OnePass integration endpoints can receive aggregate system metrics and operational health information from administrators.",
          ],
        },
        {
          title: "Information the app uses",
          bullets: [
            "Account details returned by OnePass, such as a stable account identifier, name, email, member number, student ID, and profile image where available. Which claims are available depends on OnePass scopes and the account.",
            "For event registrations: account identifier, name, email, member number, student ID, registration status and phase, and registration timestamps.",
            "For attendance: member identifier, check-in method and time, OnePass verification reference, responsible operator identifier, and, for QR scans, an optional shortened display name returned by OnePass.",
            "For public event banners: only metadata an administrator selects for publication, such as organization and event titles, a banner image URL, date window, venue or general area, and an ICS or campus-wide audience hint. The public feed does not return attendance, registration, allowlist, geofence, or member profile data.",
            "For self check-in where an event uses location verification: the browser may provide coordinates and accuracy for the check. The app stores the evaluation result and may store derived distance and accuracy; it does not store raw latitude and longitude in the attendance record.",
            "Event details, administrator actions (including banner publishing and scheduling changes), invite and operator workflow records, and limited notification-delivery metadata needed to operate the service. Notification dispatch records do not store message bodies.",
          ],
        },
        {
          title: "How information is used",
          paragraphs: [
            "Information is used to authenticate accounts; determine administrator or event-operator access; create and manage events and registrations; verify QR or self check-ins; prevent duplicate attendance; prepare attendance reports and exports; and send event or check-in notifications. Administrators may access records needed for those duties.",
            "Published banners are intentionally public and may be cached for up to 60 seconds. Selecting a banner opens a protected event detail route that requires OnePass sign-in and checks event visibility. Attendance counts and recent participant names are returned only to administrators or active event operators.",
            "QR content is sent to OnePass for live verification. The app records the verification result and reference needed for the event workflow; it does not copy student ID or contact details from a QR scan into the attendance record.",
          ],
        },
        {
          title: "Cookies and browser storage",
          paragraphs: [
            "The sign-in flow uses essential, HTTP-only cookies for OnePass access and refresh tokens and short-lived OAuth state. Access-token cookies are limited to the token lifetime (up to one hour); a refresh-token cookie can last up to 30 days when OnePass issues a refresh token. Sign-out requests revocation and clears the app's sign-in cookies.",
            "The browser also uses session storage to prevent repeated silent sign-in attempts in the same tab. This is functional state, not an advertising identifier. The app does not currently provide a non-essential-cookie consent banner because it does not configure non-essential tracking cookies.",
          ],
        },
        {
          title: "Service providers and sharing",
          paragraphs: [
            "Data is sent to OnePass when required for identity, authorization, QR verification, and notifications; stored in Firebase Firestore; and handled by the hosting provider to serve the app. Administrator-uploaded report-header images are sent to Neocities when that optional upload feature is configured. The app also loads its logo, public banner images, and some public media from Neocities or the administrator-selected HTTPS image host, so a browser may connect to those hosts when displaying the assets.",
            "The app does not sell personal information. Information is shared with these providers to deliver the requested service, and with authorized ICS administrators and event operators for attendance operations. Providers may process service or connection logs under their own terms and privacy practices.",
          ],
        },
        {
          title: "Retention and deletion",
          paragraphs: [
            "An administrator can delete a non-open event; the application deletes that event's attendance, registration, offer-redemption records, and public banner with it. A OnePass account-deletion webhook is implemented to delete attendance records that match the identifiers supplied by OnePass. This webhook does not currently delete every related record, such as registrations, audit records, or notification-dispatch metadata, so a webhook acknowledgement is not a guarantee that every identifier has been erased from every system.",
            "The app declares one academic year for attendance/operator activity and 90 days for notification-dispatch metadata to OnePass. The application code does not implement scheduled expiry for those periods; they must not be interpreted as automatic deletion guarantees. Provider backups and logs may also have separate retention schedules.",
          ],
        },
        {
          title: "Your choices and questions",
          paragraphs: [
            "Use OnePass account controls for OnePass profile and sign-in matters. For an ICS event registration or attendance record, contact the event administrator or an ICS administrator through the official OnePass or college channels and identify the event and record in question. Requests will be reviewed against operational needs and applicable requirements; the app does not expose a self-service data-export or deletion request form.",
          ],
        },
        {
          title: "Security",
          paragraphs: [
            "Firestore browser access is denied by the database rules; privileged database work runs through server-side routes. The app uses OnePass authorization checks for protected actions and stores sign-in tokens in HTTP-only cookies. No online service can promise perfect security, and access should be limited to the roles needed for each event.",
          ],
        },
      ]}
    />
  );
}
