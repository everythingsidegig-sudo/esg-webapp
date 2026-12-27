// ESG-OPS-001 11.2: what the page and the sender say about email. "sent" means the provider accepted the message;
// it never means the member received or read it.
export const MAX_AUTO_ATTEMPTS = 3;
export const MAX_TOTAL_ATTEMPTS = 6;

export const EMAIL_STATES: Record<string, string> = {
  queued: "Email waiting to be sent",
  sending: "Email being sent",
  sent: "Email accepted by the email provider (not proof it arrived)",
  failed: "Email failed",
  skipped: "Email not sent",
};
export const EMAIL_ERRORS: Record<string, string> = {
  timeout: "the provider did not answer in time",
  provider_rejected: "the provider rejected it",
  provider_error: "the provider had a problem",
  send_error: "it could not be sent",
  no_email_address: "the member has no email address",
};
export const emailStateLabel = (status: string | null | undefined) => (status ? EMAIL_STATES[status] ?? status : "No email for this notice");
export const emailErrorLabel = (code: string | null | undefined) => (code ? EMAIL_ERRORS[code] ?? "it could not be sent" : "");

const SUBJECTS: Record<string, string> = {
  assisted_draft_ready: "ESG prepared a gig for you to review",
  assisted_draft_reminder: "Reminder: a gig is waiting for your review",
  assisted_draft_expired: "The gig prepared for you has expired",
  posting_restricted: "A change to posting on your ESG account",
  posting_restored: "Posting is restored on your ESG account",
  account_suspended: "A change to your ESG account",
  account_reactivated: "Your ESG account is active again",
  gig_hidden: "A change to your gig",
  gig_unhidden: "Your gig is visible again",
  gig_cancelled_by_admin: "A gig was cancelled by ESG",
  dispute_closed: "A dispute on your gig was closed",
};
export const emailSubject = (type: string) => SUBJECTS[type] ?? "A notice from ESG";

// The same wording the member already has in the app, with a link back. No chat content and no other member's details.
export const emailText = (message: string, link: string) =>
  [message, "", `Open ESG: ${link}`, "", "You are getting this because it is about your own ESG account or gig. It is not marketing."].join("\n");

// A short code for the audit trail. The provider's own words and the member's address are never stored.
export const failureCode = (status: number | null, timedOut: boolean) =>
  timedOut ? "timeout" : status === null ? "send_error" : status >= 500 ? "provider_error" : "provider_rejected";
