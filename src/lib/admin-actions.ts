// Names for the administrator write actions (ESG-OPS-001 5.2, 5.3, 6.2) as they appear in the history.
const LABELS: Record<string, string> = {
  restrict_posting: "Posting restricted", restore_posting: "Posting restored", suspend: "Account suspended",
  reactivate: "Account reactivated", hide_gig: "Gig hidden from browse", unhide_gig: "Gig shown in browse again", cancel_gig: "Gig cancelled",
};
export const actionLabel = (action: string) => LABELS[action] ?? action;
