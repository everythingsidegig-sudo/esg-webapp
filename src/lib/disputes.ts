import type { DisputeSettlement, GigStatus } from "./database.types";

// ESG-FS-DISP-002: what a participant sees beside a gig, from the gig's status and its settlement record.
// The button only exists while the gig is Disputed; a closed dispute shows nothing (spec section 6).
export type DisputeView =
  | { kind: "none" }
  | { kind: "settle" }                // Settle Dispute & Close
  | { kind: "requested_by_me" }       // Settlement Requested: waiting for the other person
  | { kind: "requested_by_other" }    // the other person asked: open the chat to agree
  | { kind: "reported" };             // sent to ESG for review

export function disputeView(
  gig: { status: GigStatus; poster_id: string; selected_provider_id: string | null },
  settlement: Pick<DisputeSettlement, "status" | "requested_by"> | null | undefined,
  userId: string,
): DisputeView {
  if (gig.status !== "disputed") return { kind: "none" };
  if (gig.poster_id !== userId && gig.selected_provider_id !== userId) return { kind: "none" };
  if (settlement?.status === "reported") return { kind: "reported" };
  if (settlement?.requested_by) return settlement.requested_by === userId ? { kind: "requested_by_me" } : { kind: "requested_by_other" };
  return { kind: "settle" };
}

export const CLOSURE_OUTCOMES = [
  { value: "resolved", label: "Resolved" },
  { value: "no_action", label: "No action needed" },
  { value: "other", label: "Other" },
] as const;

export const MAX_DISPUTE_TEXT = 1000;

// Ask the server to email ESG about a settlement request or a report. Best effort: the request or report is
// already saved, so a failed email never blocks or undoes it (spec section 9: handle failed email delivery).
export async function notifyAdmin(gigId: string, event: "requested" | "reported"): Promise<void> {
  try {
    await fetch("/api/disputes/notify-admin", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gigId, event }),
    });
  } catch { /* the saved request still stands */ }
}
