// New administrators (ESG-OPS-001 section 3.2): wording for the request, approval and security-setup screens.
export const REQUEST_LABEL: Record<string, string> = {
  pending: "Waiting for approvals", approved: "Approved, security setup needed", denied: "Declined", cancelled: "Cancelled", activated: "Admin access active",
};
export const requestLabel = (status: string) => REQUEST_LABEL[status] ?? status;
export const MIN_ACCESS_REASON = 5;
export const accessReasonProblem = (reason: string): string | null =>
  reason.trim().length < MIN_ACCESS_REASON ? "Say why you need admin access." : reason.trim().length > 500 ? "Keep it to 500 characters." : null;
// Six digits from the authenticator app.
export const totpProblem = (code: string): string | null => (/^\d{6}$/.test(code.trim()) ? null : "Enter the 6-digit code from your authenticator app.");
