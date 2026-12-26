// Admin-assisted posting (ESG-OPS-001 section 9): wording and the checks a screen can make before asking the server.
// The database repeats every rule and is the one that decides.
export const STATE_LABEL: Record<string, string> = {
  pending: "Waiting for the member", authorized: "Approved, ready to post", rejected: "Sent back for changes", expired: "Expired", published: "Posted",
};
export const stateLabel = (state: string) => STATE_LABEL[state] ?? state;
export const STATES = [{ value: "", label: "All" }, ...Object.entries(STATE_LABEL).map(([value, label]) => ({ value, label }))];

export const AUTH_METHODS = [
  { value: "phone", label: "Phone call" }, { value: "email", label: "Email" },
  { value: "support_ticket", label: "Support ticket" }, { value: "in_person", label: "In person" },
] as const;
export const methodLabel = (value: string | null | undefined) =>
  value === "poster_in_app" ? "Approved by the member in the app" : AUTH_METHODS.find((item) => item.value === value)?.label ?? "";

export const EVENT_LABEL: Record<string, string> = {
  created: "Draft prepared", revised: "Draft revised (new version)", authorization_recorded: "Approval recorded by support",
  authorized_by_poster: "Member approved", rejected_by_poster: "Member sent it back", reminder_sent: "7-day reminder sent",
  expired: "Expired after 30 days", published_by_admin: "Posted by an administrator", published_by_poster: "Posted by the member",
};
export const eventLabel = (event: string) => EVENT_LABEL[event] ?? event;

export type DraftValues = {
  serviceType: string; title: string; description: string; amount: string; priceType: string;
  scheduledAt: string; location: string; methods: string[];
};
export const EMPTY_DRAFT: DraftValues = { serviceType: "", title: "", description: "", amount: "", priceType: "fixed", scheduledAt: "", location: "", methods: [] };

export function draftProblem(values: DraftValues): string | null {
  if (!values.serviceType) return "Choose a service.";
  if (!values.title.trim() || values.title.trim().length > 120) return "Enter a title of 1-120 characters.";
  if (!values.description.trim() || values.description.trim().length > 100) return "Enter a description of 1-100 characters.";
  const amount = Number(values.amount);
  if (!values.amount.trim() || !(amount > 0) || Math.round(amount * 100) !== amount * 100 && Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) return "Enter a positive amount with at most two decimal places.";
  if (!values.location.trim() || values.location.trim().length > 200) return "Enter a general area of 1-200 characters.";
  if (values.scheduledAt && new Date(values.scheduledAt).getTime() <= Date.now()) return "Pick a future date and time.";
  return null;
}

// <input type="datetime-local"> text <-> the instant the database stores.
export const localToIso = (value: string): string | null => (value ? new Date(value).toISOString() : null);
export function isoToLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
