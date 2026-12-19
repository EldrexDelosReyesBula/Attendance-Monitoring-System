import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Terms of use",
  description:
    "Terms for using ICS Attendance to register for events and record attendance.",
};

export default function TermsOfUsePage() {
  return (
    <LegalPage
      title="Terms of use"
      summary="These terms describe appropriate use of ICS Attendance for Integrated Computer Society event operations."
      sections={[
        {
          title: "Purpose and acceptance",
          paragraphs: [
            "ICS Attendance supports event registration, attendance check-in, and related administrative workflows for Integrated Computer Society events at Navotas Polytechnic College. By accessing or using the app, you agree to use it for those purposes and to follow the applicable event instructions and college policies.",
          ],
        },
        {
          title: "Account and information",
          paragraphs: [
            "Sign-in is provided by OnePass. You are responsible for using an account you are authorized to use and for notifying OnePass or an ICS administrator if you believe your account is being misused. The app relies on information returned by OnePass and event data entered by administrators; keep relevant account and registration information accurate and report errors to the event administrator.",
          ],
        },
        {
          title: "Members and attendance",
          bullets: [
            "Register only for events you intend to attend and use the check-in method provided for that event.",
            "Do not share, copy, alter, or present another person's QR code or event check-in link.",
            "A check-in is subject to event status, enabled check-in methods, registration requirements, duplicate prevention, and any location verification configured by the event administrator.",
            "Contact an event administrator if a registration or attendance record appears incorrect. Administrators can review attendance and may delete a closed event and its associated attendance and registration records.",
          ],
        },
        {
          title: "Administrators and operators",
          paragraphs: [
            "Administrative actions and event-operator permissions are limited to accounts authorized through OnePass. Administrators and operators must use those permissions only for assigned ICS event duties, protect access to reports and exports, and handle member information consistently with the privacy policy and applicable college requirements.",
          ],
        },
        {
          title: "Prohibited use",
          bullets: [
            "Attempting to access an event, account, API, or record without authorization.",
            "Interfering with the service, bypassing QR verification or access controls, or submitting forged or misleading attendance information.",
            "Using, exporting, or disclosing personal data for a purpose unrelated to legitimate event operations.",
            "Uploading content that you do not have the right to use or that violates applicable law or college policy.",
          ],
        },
        {
          title: "Availability and records",
          paragraphs: [
            "The app depends on OnePass, the hosting platform, Firebase, network connectivity, and event configuration. Those dependencies may be unavailable or change, so the app does not promise uninterrupted operation. A digital record is intended to support event operations; if a record or check-in is disputed, contact the event administrator for review.",
          ],
        },
        {
          title: "Changes and contact",
          paragraphs: [
            "The application and these terms may change as event requirements and the underlying services change. For questions about these terms or an event record, contact an ICS or event administrator through official OnePass or college channels. These terms are an operational summary based on the current code and must be reviewed by authorized ICS and college representatives before being treated as a formal legal agreement.",
          ],
        },
      ]}
    />
  );
}
