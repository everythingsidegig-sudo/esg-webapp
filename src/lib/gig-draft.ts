import { cleanMethods } from "./payment-methods.ts";

// A gig someone filled in before signing in. Posting needs an account, but the form does not: the
// details are kept here (this device only, for a day) while the visitor signs in or registers, then
// restored into the form -- or turned into a saved gig -- once they are back. The photo cannot be kept.
export const GUEST_DRAFT_KEY = "esg:guest-gig-draft";
const GUEST_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface GuestGigDraft {
  request_id: string;
  service_type: string;
  title: string;
  description: string;
  amount: string;
  price_type: "fixed" | "negotiable";
  scheduled_at: string;
  location_text: string;
  lat: number | null;
  lng: number | null;
  private_address: string;
  tag_ids: string[];
  payment_methods: string[];
  had_photo: boolean;
  // The helper the visitor chose just before being asked to sign in (Find Helpers Nearby).
  helper_pick: { id: string; username: string } | null;
  expires: number;
}

export function saveGuestDraft(draft: Omit<GuestGigDraft, "expires">, storage?: KeyValueStorage, now = Date.now()): boolean {
  try {
    (storage ?? localStorage).setItem(GUEST_DRAFT_KEY, JSON.stringify({ ...draft, expires: now + GUEST_DRAFT_TTL_MS }));
    return true;
  } catch { return false; }
}

const text = (value: unknown) => typeof value === "string" ? value : "";
const coordinate = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;

// Re-validated on every read: whatever is in storage is not trusted.
export function readGuestDraft(storage?: KeyValueStorage, now = Date.now()): GuestGigDraft | null {
  try {
    const value = JSON.parse((storage ?? localStorage).getItem(GUEST_DRAFT_KEY) ?? "null");
    if (!value || typeof value.expires !== "number" || value.expires < now || !text(value.request_id) || !text(value.service_type)) return null;
    const pick = value.helper_pick;
    return {
      request_id: value.request_id,
      service_type: value.service_type,
      title: text(value.title).slice(0, 120),
      description: text(value.description).slice(0, 100),
      amount: text(value.amount).slice(0, 20),
      price_type: value.price_type === "negotiable" ? "negotiable" : "fixed",
      scheduled_at: text(value.scheduled_at).slice(0, 40),
      location_text: text(value.location_text).slice(0, 200),
      lat: coordinate(value.lat),
      lng: coordinate(value.lng),
      private_address: text(value.private_address).slice(0, 300),
      tag_ids: Array.isArray(value.tag_ids) ? value.tag_ids.filter((id: unknown) => typeof id === "string").slice(0, 8) : [],
      payment_methods: cleanMethods(value.payment_methods),
      had_photo: value.had_photo === true,
      helper_pick: pick && typeof pick.id === "string" && /^[A-Za-z0-9_]{1,40}$/.test(text(pick.username)) ? { id: pick.id, username: pick.username } : null,
      expires: value.expires,
    };
  } catch { return null; }
}

export function clearGuestDraft(storage?: KeyValueStorage) {
  try { (storage ?? localStorage).removeItem(GUEST_DRAFT_KEY); } catch { /* nothing to clear */ }
}

// The create_gig arguments for a saved draft that goes straight to Find Helpers Nearby. The request
// id was made when the draft was saved, so creating it twice can never produce two gigs.
export function draftToRequest(draft: GuestGigDraft) {
  return {
    p_request_id: draft.request_id, p_service_type: draft.service_type,
    p_title: draft.title.trim(), p_description: draft.description.trim(), p_amount: Number(draft.amount),
    p_price_type: draft.price_type, p_scheduled_at: draft.scheduled_at ? new Date(draft.scheduled_at).toISOString() : null,
    p_location_text: draft.location_text.trim(), p_lat: draft.lat, p_lng: draft.lng,
    p_photo_url: null, p_publish: false, p_tag_ids: draft.tag_ids, p_payment_methods: draft.payment_methods,
    p_private_address: draft.private_address.trim() || null, p_find_helpers: true,
  };
}
