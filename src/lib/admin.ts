// Shared by the Admin Portal pages (ESG-OPS-001). Pure helpers: the database functions are the authority, so
// nothing here decides who may see what.
import type { GigStatus } from "./database.types.ts";
import { noteRefusal } from "./admin-refusals.ts";

export type AdminUserRow = {
  id: string; user_reference?: string | null; username: string; email: string | null; created_at: string; onboarding_completed_at: string | null;
  gigs_posted: number; gigs_helped: number; total_count: number;
};
export type AdminGigRow = {
  id: string; gig_reference?: string | null; title: string; service_type: string; status: GigStatus; amount: number; agreed_amount: number | null; created_at: string;
  poster_id: string; poster_username: string | null; helper_id: string | null; helper_username: string | null; total_count: number;
};
export type GigRole = "poster" | "helper" | "claimant" | "requested_helper";
export type UserGigRow = {
  id: string; title: string; service_type: string; status: GigStatus; amount: number; created_at: string;
  roles: { user_id: string; username: string; role: GigRole }[]; claim_ids: string[]; dispute_id: string | null; total_count: number;
};

export const PAGE_SIZE = 25;

// Why a gig matched a search: what each searched user did on it (spec 7.3).
export const ROLE_LABEL: Record<GigRole, string> = {
  poster: "posted it",
  helper: "is the selected helper",
  claimant: "sent an offer",
  requested_helper: "was sent the request",
};

export function roleLines(roles: UserGigRow["roles"]): string[] {
  return roles.map((entry) => `@${entry.username} ${ROLE_LABEL[entry.role] ?? entry.role}`);
}

export const ADMIN_GIG_STATUSES: readonly GigStatus[] = [
  "draft", "saved_non_public", "active", "in_progress", "awaiting_payment", "completed", "incomplete", "disputed",
  "dispute_settled", "dispute_admin_closed", "cancelled",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value.trim());

// Errors are told apart (spec 2.4): no access, not found, bad input, anything else -- never shown as an empty result.
export function adminError(error: unknown): string {
  const value = error as { code?: string; message?: string } | null;
  noteRefusal(error, typeof window === "undefined" ? "/" : window.location.pathname);
  if (value?.code === "42501") return "You don't have access to the admin area.";
  if (value?.code === "P0002") return "That record wasn't found.";
  if ((value?.code === "22023" || value?.code === "P0001") && typeof value.message === "string" && value.message) return value.message;
  return "Couldn't load that. Check your connection and try again.";
}

export function showingRange(offset: number, shown: number, total: number): string {
  if (total === 0 || shown === 0) return "No results";
  return `Showing ${offset + 1}–${offset + shown} of ${total}`;
}
