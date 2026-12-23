// Hand-written types matching the additive Supabase migrations.
// Kept intentionally minimal (only what the app queries) rather than full generated types.

export type GigStatus =
  | "draft"
  // Saved via "Save & Find Helpers Nearby" (Find Help Profile Swiping v1.0): validated like a
  // full submission, but not publicly listed -- only reachable by direct request.
  | "saved_non_public"
  | "active"
  | "in_progress"
  | "awaiting_payment"
  | "completed"
  | "incomplete"
  | "disputed"
  | "dispute_settled"
  | "dispute_admin_closed"
  | "cancelled";

export type PriceType = "fixed" | "negotiable";
export type ClaimState = "pending" | "selected" | "rejected" | "withdrawn";
export type DirectRequestState = "pending" | "interested" | "declined" | "accepted" | "closed";
export type CompletionOutcome = "complete" | "incomplete";
export type IncompleteChoice = "partial_pay" | "no_pay";
export type FeedbackType = "wom" | "lemon" | "skip";
export type ExitReason = "unable_to_locate_poster" | "safety_concern" | "other";

export interface Profile {
  id: string;
  username: string;
  photo_url: string | null;
  skills: string[];
  services: string[];
  wom_count: number;
  lemon_count: number;
  money_made: number;
  created_at: string;
  private_location_text: string | null;
  private_lat: number | null;
  private_lng: number | null;
  public_location_text: string | null;
  public_lat: number | null;
  public_lng: number | null;
  onboarding_completed_at: string | null;
  phone: string | null;
  terms_accepted_at: string | null;
  skills_other_text: string | null;
  services_other_text: string | null;
}

export interface PublicProfile {
  id: string;
  username: string;
  photo_url: string | null;
  skills: string[];
  wom_count: number;
  public_location_text: string | null;
  public_lat: number | null;
  public_lng: number | null;
}

export interface ProfileTag {
  profile_id: string;
  tag_id: string;
}

// Shape produced by withProfileTags() in lib/tags.ts (profile_tags cannot be embedded from public_profiles).
export type PublicProfileWithTags = PublicProfile & { profile_tags?: { tag: { id: string; name: string; service_type: string } }[] };

export interface Gig {
  id: string;
  creation_request_id: string | null;
  poster_id: string;
  service_type: string;
  title: string;
  description: string;
  photo_url: string | null;
  amount: number;
  // Set server-side from the accepted offer when a helper is selected; `amount` stays the posted budget.
  agreed_amount: number | null;
  // ESG-PAY-001: the methods the poster offers (fixed once published; empty on gigs from before this and
  // on drafts saved without one) and the method agreed together with agreed_amount.
  payment_methods: string[];
  agreed_payment_method: string | null;
  price_type: PriceType;
  // Set when the gig is a private request to one helper (migration 0019); null for every public gig.
  requested_helper_id: string | null;
  scheduled_at: string | null;
  location_text: string | null;
  lat: number | null;
  lng: number | null;
  status: GigStatus;
  selected_provider_id: string | null;
  start_requested_at: string | null;
  start_approved_at: string | null;
  // Migration 0022: the poster delayed a start request / the helper withdrew while it was delayed.
  start_delayed_at: string | null;
  // Migration 0039: how many times the poster has delayed this start (at most two) for the current helper.
  start_delay_count?: number;
  helper_withdrawn_at: string | null;
  // Migration 0023: waits the helper took on an unanswered start request, when the latest one ends, and when the poster removed the helper.
  start_wait_count: number;
  start_wait_until: string | null;
  helper_removed_at: string | null;
  resolution_path: "complete" | "partial_pay" | null;
  incomplete_choice_phase: boolean;
  amount_paid: number | null;
  amount_received: number | null;
  created_at: string;
}

export interface Tag {
  id: string;
  service_type: string;
  name: string;
  created_at: string;
}

export interface GigTag {
  gig_id: string;
  tag_id: string;
}

// PostgREST embed shape: gigs.select("*, gig_tags(tag:tags(id,name))").
export type GigWithTags = Gig & { gig_tags?: { tag: { id: string; name: string } }[] };

export interface Claim {
  id: string;
  gig_id: string;
  provider_id: string;
  state: ClaimState;
  offer_amount: number;
  message: string | null;
  // The one offered method the helper chose with this claim (null on claims from before ESG-PAY-001).
  payment_method: string | null;
  created_at: string;
}

// A gig sent via "Save & Find Helpers Nearby"'s swipe deck. One row per (gig, provider); a
// provider can be re-sent after declining, so this is not a permanent one-row-ever pairing
// like claims -- only pending/interested rows are kept unique per (gig_id, provider_id).
export interface DirectRequest {
  id: string;
  gig_id: string;
  poster_id: string;
  provider_id: string;
  state: DirectRequestState;
  payment_method: string | null;
  created_at: string;
}

// Readable only by the poster and the accepted helper (enforced by RLS).
export interface GigPrivateLocation {
  gig_id: string;
  address_text: string;
  created_at: string;
}

// A helper's proof / supporting photo for a finished gig (private bucket "proof-photos").
export interface GigProofPhoto {
  id: string;
  gig_id: string;
  uploader_id: string;
  storage_path: string;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  gig_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
}

export type PriceProposalState = "pending" | "accepted" | "declined" | "withdrawn";

// A price proposed from the gig chat (migration 0021). amount is the proposal, from_amount the
// agreed price it started from; round counts proposals on the gig (at most three).
export interface PriceProposal {
  id: string;
  gig_id: string;
  proposer_id: string;
  round: number;
  from_amount: number;
  amount: number;
  // The agreed method it started from, and the method proposed (the same when only the price changes).
  from_payment_method: string | null;
  payment_method: string | null;
  state: PriceProposalState;
  created_at: string;
  responded_at: string | null;
}

// Only the blocker can read their own rows (RLS); the blocked party is never told who blocked them.
export interface Block {
  id: string;
  blocker_id: string;
  blocked_id: string;
  created_at: string;
}

// ESG-FS-DISP-002: one settlement record per disputed gig.
export type DisputeSettlementStatus = "requested" | "reported" | "settled" | "admin_closed";
export interface DisputeSettlement {
  gig_id: string;
  status: DisputeSettlementStatus;
  requested_by: string | null;
  requested_at: string | null;
  agreed_by: string | null;
  agreed_at: string | null;
  reported_by: string | null;
  reported_at: string | null;
  report_reason: string | null;
  closed_by: string | null;
  closed_at: string | null;
  closure_outcome: "resolved" | "no_action" | "other" | null;
  closure_reason: string | null;
}

export interface Notification {
  id: string;
  recipient_id: string;
  gig_id: string | null;
  type: string;
  message: string;
  read: boolean;
  created_at: string;
}

export interface Database {
  public: {
    Tables: {
      profiles: { Row: Profile; Insert: Partial<Profile>; Update: Partial<Profile> };
      public_profiles: { Row: PublicProfile; Insert: Partial<PublicProfile>; Update: Partial<PublicProfile> };
      gigs: { Row: Gig; Insert: Partial<Gig>; Update: Partial<Gig> };
      tags: { Row: Tag; Insert: Partial<Tag>; Update: Partial<Tag> };
      gig_tags: { Row: GigTag; Insert: Partial<GigTag>; Update: Partial<GigTag> };
      profile_tags: { Row: ProfileTag; Insert: Partial<ProfileTag>; Update: Partial<ProfileTag> };
      claims: { Row: Claim; Insert: Partial<Claim>; Update: Partial<Claim> };
      gig_private_locations: { Row: GigPrivateLocation; Insert: Partial<GigPrivateLocation>; Update: Partial<GigPrivateLocation> };
      chat_messages: { Row: ChatMessage; Insert: Partial<ChatMessage>; Update: Partial<ChatMessage> };
      dispute_settlements: { Row: DisputeSettlement; Insert: Partial<DisputeSettlement>; Update: Partial<DisputeSettlement> };
      notifications: { Row: Notification; Insert: Partial<Notification>; Update: Partial<Notification> };
      price_proposals: { Row: PriceProposal; Insert: Partial<PriceProposal>; Update: Partial<PriceProposal> };
      blocks: { Row: Block; Insert: Partial<Block>; Update: Partial<Block> };
      direct_requests: { Row: DirectRequest; Insert: Partial<DirectRequest>; Update: Partial<DirectRequest> };
      gig_proof_photos: { Row: GigProofPhoto; Insert: Partial<GigProofPhoto>; Update: Partial<GigProofPhoto> };
    };
    Functions: {
      sync_my_service_selections: { Args: Record<string, never>; Returns: Record<string, number> };
      admin_service_exceptions: { Args: Record<string, never>; Returns: { id: number; username: string | null; selection_type: string; source_ref: string; reason: string; detail: string | null; created_at: string }[] };
      admin_resolve_service_exception: { Args: { p_id: number; p_status: string; p_note: string }; Returns: void };
      request_dispute_settlement: { Args: { p_gig_id: string }; Returns: void };
      agree_dispute_settlement: { Args: { p_gig_id: string }; Returns: void };
      report_dispute: { Args: { p_gig_id: string; p_reason: string }; Returns: void };
      admin_close_dispute: { Args: { p_gig_id: string; p_outcome: string; p_reason: string }; Returns: void };
      admin_dispute_queue: { Args: Record<string, never>; Returns: { gig_id: string; title: string; poster_username: string | null; helper_username: string | null; reporter_username: string | null; report_reason: string | null; reported_at: string; requested_at: string | null }[] };
      admin_dispute_messages: { Args: { p_gig_id: string }; Returns: { id: string; sender_username: string | null; body: string; created_at: string }[] };
      is_esg_admin: { Args: Record<string, never>; Returns: boolean };
      ensure_profile: { Args: Record<string, never>; Returns: Profile };
      save_onboarding: { Args: { p_username: string; p_photo_url: string | null; p_location_text: string; p_lat: number | null; p_lng: number | null; p_skills: string[]; p_services: string[] }; Returns: Profile };
      create_gig: { Args: { p_request_id: string; p_service_type: string; p_title: string; p_description: string; p_amount: number; p_price_type: string; p_scheduled_at: string | null; p_location_text: string; p_lat: number | null; p_lng: number | null; p_photo_url?: string | null; p_publish?: boolean; p_tag_ids?: string[]; p_private_address?: string | null; p_requested_helper_id?: string | null; p_find_helpers?: boolean; p_payment_methods?: string[] }; Returns: Gig };
      send_direct_request: { Args: { p_gig_id: string; p_provider_id: string }; Returns: DirectRequest };
      respond_direct_request: { Args: { p_request_id: string; p_interested: boolean; p_payment_method?: string | null }; Returns: void };
      accept_direct_request: { Args: { p_request_id: string }; Returns: void };
      create_claim: { Args: { p_gig_id: string; p_offer_amount?: number | null; p_message?: string | null; p_payment_method?: string | null }; Returns: Claim };
      withdraw_claim: { Args: { p_gig_id: string }; Returns: void };
      delay_start: { Args: { p_gig_id: string }; Returns: void };
      withdraw_from_gig: { Args: { p_gig_id: string }; Returns: void };
      wait_for_start: { Args: { p_gig_id: string }; Returns: void };
      withdraw_unanswered: { Args: { p_gig_id: string }; Returns: void };
      withdraw_before_start: { Args: { p_gig_id: string }; Returns: void };
      exit_gig: { Args: { p_gig_id: string; p_reason: ExitReason; p_comment?: string | null }; Returns: void };
      remove_helper: { Args: { p_gig_id: string; p_reason: string }; Returns: void };
      block_user: { Args: { p_blocked_id: string }; Returns: void };
      propose_price: { Args: { p_gig_id: string; p_amount: number; p_payment_method?: string | null }; Returns: PriceProposal };
      respond_price_proposal: { Args: { p_proposal_id: string; p_accept: boolean }; Returns: void };
      withdraw_price_proposal: { Args: { p_proposal_id: string }; Returns: void };
      accept_gig_request: { Args: { p_gig_id: string; p_payment_method?: string | null }; Returns: void };
      decline_gig_request: { Args: { p_gig_id: string }; Returns: void };
      reassign_gig_request: { Args: { p_gig_id: string; p_new_helper_id?: string | null }; Returns: void };
      select_provider: { Args: { p_gig_id: string; p_claim_id: string }; Returns: void };
      request_start: { Args: { p_gig_id: string }; Returns: void };
      approve_start: { Args: { p_gig_id: string }; Returns: void };
      submit_completion: { Args: { p_gig_id: string; p_outcome: CompletionOutcome }; Returns: void };
      submit_incomplete_choice: { Args: { p_gig_id: string; p_choice: IncompleteChoice }; Returns: void };
      submit_payment_amount: { Args: { p_gig_id: string; p_amount: number }; Returns: void };
      submit_feedback: { Args: { p_gig_id: string; p_type: FeedbackType; p_comment?: string | null }; Returns: void };
      publish_gig: { Args: { p_gig_id: string; p_payment_methods?: string[] | null }; Returns: void };
      cancel_gig: { Args: { p_gig_id: string }; Returns: void };
      get_public_stats: { Args: { p_profile_id: string }; Returns: { gigs_worked_count: number; wom_count: number; wom_percentage: number | null }[] };
      check_deletion_eligibility: { Args: Record<string, never>; Returns: { eligible: boolean; active_gigs_count: number; open_disputes_count: number }[] };
      email_registered: { Args: { p_email: string }; Returns: boolean };
      complete_registration: {
        Args: {
          p_username: string; p_photo_url: string | null; p_phone: string | null;
          p_skills: string[]; p_services: string[]; p_skills_other: string | null; p_services_other: string | null;
          p_terms_accepted: boolean;
        };
        Returns: Profile;
      };
      set_helper_tags: { Args: { p_service_type: string; p_tag_ids: string[] }; Returns: void };
      set_helper_location: { Args: { p_location_text: string | null; p_lat: number | null; p_lng: number | null }; Returns: Profile };
    };
  };
}
