// Safety reports (ESG-OPS-001 section 12): the wording and the small rules shared by the report form and the
// admin screens. The database enforces every rule too; these only give people an answer before a round trip.

export const REPORT_REASONS = [
  { value: "harassment", label: "Harassment or abuse" },
  { value: "unsafe_behavior", label: "Unsafe behaviour" },
  { value: "fraud_scam", label: "Fraud or scam" },
  { value: "inappropriate_content", label: "Inappropriate content" },
  { value: "no_show", label: "Didn't show up" },
  { value: "other", label: "Something else" },
] as const;
export const MAX_REPORT_DETAILS = 1000;

export const PRIORITIES = [
  { value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent" },
] as const;
export const REPORT_STATUSES = [
  { value: "open", label: "Open" }, { value: "in_review", label: "In review" }, { value: "closed", label: "Closed" },
] as const;
export const OUTCOMES = [
  { value: "no_action", label: "No action needed" },
  { value: "warning_noted", label: "Warning noted" },
  { value: "action_taken", label: "Action taken (recorded)" },
  { value: "unfounded", label: "Not substantiated" },
] as const;
export const TARGET_LABEL: Record<string, string> = { user: "Member", gig: "Gig", dispute: "Dispute" };

const labelOf = (list: readonly { value: string; label: string }[], value: string | null | undefined) =>
  list.find((item) => item.value === value)?.label ?? (value ?? "");
export const reasonLabel = (value: string | null | undefined) => labelOf(REPORT_REASONS, value);
export const priorityLabel = (value: string | null | undefined) => labelOf(PRIORITIES, value);
export const statusLabel = (value: string | null | undefined) => labelOf(REPORT_STATUSES, value);
export const outcomeLabel = (value: string | null | undefined) => labelOf(OUTCOMES, value);

// A reason is needed; "Something else" also needs a few words.
export function reportProblem(reason: string, details: string): string | null {
  if (!REPORT_REASONS.some((item) => item.value === reason)) return "Choose a reason.";
  const text = details.trim();
  if (text.length > MAX_REPORT_DETAILS) return `Keep the details to ${MAX_REPORT_DETAILS} characters.`;
  if (reason === "other" && text.length < 5) return "Tell us a little about what happened.";
  return null;
}

export const MIN_CLOSE_REASON = 5;
export const MIN_EVIDENCE_PURPOSE = 10;
export const closeProblem = (outcome: string, reason: string): string | null =>
  !OUTCOMES.some((item) => item.value === outcome) ? "Choose an outcome."
  : reason.trim().length < MIN_CLOSE_REASON ? "Write the reason for closing." : null;
