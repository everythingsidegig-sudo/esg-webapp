// Admin notices (ESG-OPS-001 section 11): the rules the page checks before asking the server. The database
// enforces them again.
export const NOTICE_MAX = 500;
export const AUDIENCES = [
  { value: "gig", label: "The people on a gig", idLabel: "Gig ID or ESG-GIG number", help: "Poster, chosen helper, requested helper and anyone who sent an offer." },
  { value: "user", label: "One member", idLabel: "Member ID or ESG-USR number", help: "A single member." },
] as const;
export const SOURCES = [{ value: "", label: "All" }, { value: "admin", label: "Notices from ESG" }, { value: "gig", label: "Gig updates" }] as const;
export const READ_STATES = [{ value: "", label: "Read or not" }, { value: "unread", label: "Not read yet" }, { value: "read", label: "Read" }] as const;

export const noticeProblem = (message: string): string | null =>
  !message.trim() ? "Write the notice." : message.trim().length > NOTICE_MAX ? `Keep the notice to ${NOTICE_MAX} characters.` : null;
export const noticePreview = (message: string) => `Notice from ESG: ${message.trim()}`;
export const sourceLabel = (type: string) => (type === "admin_announcement" || type === "safety_report_closed" ? "ESG notice" : "Gig update");
