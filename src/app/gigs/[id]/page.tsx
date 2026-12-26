"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import { useAuth } from "@/lib/auth-context";
import { createClient } from "@/lib/supabase/client";
import { rpcActionError } from "@/lib/journey";
import { formatMoney, offerError } from "@/lib/money";
import { priceLabel, requestStage } from "@/lib/helper-request";
import { canReopenPublicly, canRepost, repostHref, repostPrivateHref } from "@/lib/repost";
import { START_MAX_WAITS, canResubmitStart, canWithdrawBeforeStart, delayAvailable, delaysLeft, finalDelay, helperRemoved, helperWithdrew, removeAvailable, silence, startView, timeUntil, waitAvailable } from "@/lib/start-flow";
import StatusBadge from "@/components/StatusBadge";
import GigProgress from "@/components/GigProgress";
import ChatPanel from "@/components/ChatPanel";
import ProofPhotos from "@/components/ProofPhotos";
import ReportButton from "@/components/ReportButton";
import AssistedDraftNotice from "@/components/AssistedDraftNotice";
import { canAddProofPhotos } from "@/lib/proof-photos";
import TagChip from "@/components/TagChip";
import { gigTagNames } from "@/lib/tags";
import DisputePanel from "@/components/DisputePanel";
import type { Claim, ClaimState, CompletionOutcome, DisputeSettlement, ExitReason, FeedbackType, GigWithTags, IncompleteChoice, PublicProfile } from "@/lib/database.types";
import Icon from "@/components/Icon";
import PaymentMethodsField from "@/components/PaymentMethodsField";
import PaymentMethodChoice from "@/components/PaymentMethodChoice";
import { NO_PAYMENT_METHOD, defaultPick, paymentMethodLabel, paymentMethodsLabel, paymentPickProblem } from "@/lib/payment-methods";

const EXIT_REASONS: { value: ExitReason; label: string }[] = [
  { value: "unable_to_locate_poster", label: "Unable to locate the poster" },
  { value: "safety_concern", label: "Safety concern" },
  { value: "other", label: "Other" },
];

type ClaimWithProfile = Claim & { profile?: PublicProfile };

function GigDetails({ id }: { id: string }) {
  const supabase = createClient();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [gig, setGig] = useState<GigWithTags | null | undefined>(undefined);
  const [claims, setClaims] = useState<ClaimWithProfile[]>([]);
  const [myClaim, setMyClaim] = useState<Claim | null>(null);
  const [settlement, setSettlement] = useState<DisputeSettlement | null>(null);
  // For a private request, how the requested helper has answered (the poster's view of it).
  const [requestClaim, setRequestClaim] = useState<ClaimState | null>(null);
  const [myCompletion, setMyCompletion] = useState<CompletionOutcome | null>(null);
  const [myIncompleteChoice, setMyIncompleteChoice] = useState<IncompleteChoice | null>(null);
  const [myFeedback, setMyFeedback] = useState<FeedbackType | null>(null);
  const [confirmingDelay, setConfirmingDelay] = useState(false);
  const [myFeedbackComment, setMyFeedbackComment] = useState<string | null>(null);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [paymentInput, setPaymentInput] = useState("");
  const [offerAmount, setOfferAmount] = useState<string | null>(null);
  const [offerMessage, setOfferMessage] = useState("");
  // ESG-PAY-001: the one offered method a claim (or the answer to a request) picks, and the methods
  // chosen for a draft that was saved without any.
  const [claimMethod, setClaimMethod] = useState<string | null>(null);
  const [draftMethods, setDraftMethods] = useState<string[]>([]);
  const [privateAddress, setPrivateAddress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // "I'll wait": the helper's answer to a delayed start is just to carry on waiting, so it needs no server call.
  const [willWait, setWillWait] = useState(false);
  // The clock behind "you can wait again in …"; it only needs to tick while a start request is unanswered.
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [people, setPeople] = useState<Record<string, string>>({});
  const scrolledToHash = useRef(false);
  // ESG-CAN-001/002: exiting In Progress needs a reason first; removing a selected provider needs one too.
  const [showExitForm, setShowExitForm] = useState(false);
  const [exitReason, setExitReason] = useState<ExitReason | "">("");
  const [exitComment, setExitComment] = useState("");
  const [showRemoveForm, setShowRemoveForm] = useState(false);
  const [removeReason, setRemoveReason] = useState("");

  const loadAll = useCallback(async () => {
    const { data: gigData } = await supabase.from("gigs").select("*, gig_tags(tag:tags(id,name))").eq("id", id).maybeSingle();
    setGig((gigData as GigWithTags) ?? null);
    if (!gigData) return;

    const personIds = [gigData.poster_id, gigData.selected_provider_id, gigData.requested_helper_id].filter((value): value is string => !!value);
    const { data: personRows } = await supabase.from("public_profiles").select("id,username").in("id", personIds);
    setPeople(Object.fromEntries(((personRows ?? []) as { id: string; username: string }[]).map((row) => [row.id, row.username])));

    // The exact address lives in an RLS-protected table: only the poster and the accepted helper get a row back.
    if (user && (gigData.poster_id === user.id || gigData.selected_provider_id === user.id)) {
      const { data: addressRow } = await supabase.from("gig_private_locations").select("address_text").eq("gig_id", id).maybeSingle();
      setPrivateAddress((addressRow as { address_text: string } | null)?.address_text ?? null);
    } else {
      setPrivateAddress(null);
    }

    if (user && gigData.poster_id === user.id && gigData.requested_helper_id) {
      const { data: answer } = await supabase.from("claims").select("state").eq("gig_id", id).eq("provider_id", gigData.requested_helper_id).maybeSingle();
      setRequestClaim((answer as { state: ClaimState } | null)?.state ?? null);
    } else {
      setRequestClaim(null);
    }

    if (user && gigData.poster_id === user.id) {
      const { data: claimRows } = await supabase
        .from("claims")
        .select("*")
        .eq("gig_id", id)
        .eq("state", "pending")
        .order("created_at", { ascending: true });
      const rows = (claimRows as Claim[]) ?? [];
      if (rows.length > 0) {
        const { data: profiles } = await supabase
          .from("public_profiles")
          .select("*")
          .in("id", rows.map((c) => c.provider_id));
        const byId = new Map((profiles as PublicProfile[] | null)?.map((p) => [p.id, p]));
        setClaims(rows.map((c) => ({ ...c, profile: byId.get(c.provider_id) })));
      } else {
        setClaims([]);
      }
    }

    if (user) {
      const { data: claimRow } = await supabase
        .from("claims")
        .select("*")
        .eq("gig_id", id)
        .eq("provider_id", user.id)
        .maybeSingle();
      setMyClaim((claimRow as Claim) ?? null);

      // ESG-FS-DISP-002: the settlement record (if any) for a disputed or already-closed dispute.
      if (gigData.status === "disputed" || gigData.status === "dispute_settled" || gigData.status === "dispute_admin_closed") {
        const { data: settlementRow } = await supabase.from("dispute_settlements").select("*").eq("gig_id", id).maybeSingle();
        setSettlement((settlementRow as DisputeSettlement | null) ?? null);
      } else {
        setSettlement(null);
      }

      const { data: completionRow } = await supabase
        .from("gig_completions")
        .select("outcome")
        .eq("gig_id", id)
        .eq("user_id", user.id)
        .maybeSingle();
      setMyCompletion((completionRow as { outcome: CompletionOutcome } | null)?.outcome ?? null);

      const { data: choiceRow } = await supabase
        .from("gig_incomplete_choices")
        .select("choice")
        .eq("gig_id", id)
        .eq("user_id", user.id)
        .maybeSingle();
      setMyIncompleteChoice((choiceRow as { choice: IncompleteChoice } | null)?.choice ?? null);

      const { data: feedbackRow } = await supabase
        .from("feedback")
        .select("type, comment")
        .eq("gig_id", id)
        .eq("from_id", user.id)
        .maybeSingle();
      const myFeedbackRow = feedbackRow as { type: FeedbackType; comment: string | null } | null;
      setMyFeedback(myFeedbackRow?.type ?? null);
      setMyFeedbackComment(myFeedbackRow?.comment ?? null);
    }
  }, [supabase, id, user]);

  useEffect(() => {
    if (authLoading) return;
    // Fetching from Supabase (an external system) on mount/dependency change, not deriving
    // state from props — the lint rule can't tell those apart, hence the disable.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll();
  }, [authLoading, loadAll]);

  useEffect(() => {
    const channel = supabase
      .channel(`gig-${id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "gigs", filter: `id=eq.${id}` }, () => {
        loadAll();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "claims", filter: `gig_id=eq.${id}` }, () => {
        loadAll();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, supabase, loadAll]);

  const unanswered = !!gig && gig.status === "active" && !!gig.start_requested_at && !gig.start_delayed_at;
  useEffect(() => {
    if (!unanswered) return;
    const timer = setTimeout(() => setNow(Date.now()), 30_000);
    return () => clearTimeout(timer);
  }, [unanswered, now]);

  // Links like /gigs/<id>#proposals or #messages land on that section once the gig has rendered.
  useEffect(() => {
    if (!gig || scrolledToHash.current || !window.location.hash) return;
    scrolledToHash.current = true;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [gig]);

  async function run(action: () => PromiseLike<{ error: { code?: string; message: string } | null }>) {
    setBusy(true);
    setError(null);
    const { error: actionError } = await action();
    setBusy(false);
    if (actionError) {
      setError(rpcActionError(actionError));
    } else {
      loadAll();
    }
  }

  // A saved draft can be sent to the helper swipe deck instead of being published.
  async function findHelpers() {
    setBusy(true);
    setError(null);
    if (gig && (gig.payment_methods ?? []).length === 0 && draftMethods.length === 0) { setBusy(false); setError(NO_PAYMENT_METHOD); return; }
    const { error: actionError } = await supabase.rpc("find_helpers_for_gig", { p_gig_id: id, p_payment_methods: (gig?.payment_methods ?? []).length === 0 ? draftMethods : null });
    setBusy(false);
    if (actionError) { setError(rpcActionError(actionError)); return; }
    router.push(`/post/find-helpers?gig=${encodeURIComponent(id)}`);
  }

  if (gig === undefined || authLoading) return <p className="text-neutral-500">Loading…</p>;
  if (gig === null) return <p className="text-neutral-500">Gig not found.</p>;

  const isPoster = user?.id === gig.poster_id;
  const isSelectedProvider = user?.id === gig.selected_provider_id;
  const isRequestedHelper = !!user && gig.requested_helper_id === user.id;
  const view = startView(gig, user?.id);
  const quiet = view === "helper-waiting" && waitAvailable(gig) ? silence(gig, now) : null;
  const helperName = gig.selected_provider_id ? people[gig.selected_provider_id] : undefined;
  const requested = !!gig.requested_helper_id;
  const negotiable = gig.price_type === "negotiable";
  const requestedName = gig.requested_helper_id ? people[gig.requested_helper_id] : undefined;
  const stage = requestStage(gig, isPoster ? requestClaim : isRequestedHelper ? myClaim?.state ?? null : null);
  // A private request takes offers only from the helper it was sent to, and only when it is negotiable.
  const canClaim = user && !isPoster && gig.status === "active" && !gig.selected_provider_id && !myClaim && (!requested || (isRequestedHelper && negotiable));
  const offerValue = offerAmount ?? String(gig.amount);
  const offerProblem = offerError(offerValue);
  const offeredMethods = gig.payment_methods ?? [];
  const methodPick = claimMethod ?? defaultPick(offeredMethods);
  const methodProblem = paymentPickProblem(offeredMethods, methodPick);
  const showAddress = (isPoster || isSelectedProvider) && !!gig.selected_provider_id && !!privateAddress;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {(isPoster || isSelectedProvider || myClaim) && (
        <Link href={isPoster ? "/my-gigs" : "/my-gigs?tab=helping"} className="touch-link text-sm font-medium text-brand-700">← My Gigs</Link>
      )}
      <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium uppercase tracking-wide text-brand-700">{gig.service_type}</span>
          <span className="flex items-center gap-2">
            {requested && <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-medium text-brand-800"><Icon name="lock" className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />Private request</span>}
            <StatusBadge status={gig.status} />
          </span>
        </div>
        <h1 className="mt-1 text-2xl font-extrabold">{gig.title}</h1>
        <GigProgress gig={gig} />
        <p className="mt-1 text-sm text-neutral-500">
          {isPoster ? "You posted this gig" : people[gig.poster_id] ? <>Posted by <Link href={`/profile/${people[gig.poster_id]}`} className="font-medium text-neutral-700 hover:underline">@{people[gig.poster_id]}</Link></> : "Posted by a customer"}
          {gig.selected_provider_id && (isSelectedProvider
            ? " · You are the helper"
            : people[gig.selected_provider_id] ? <> · Helper: <Link href={`/profile/${people[gig.selected_provider_id]}`} className="font-medium text-neutral-700 hover:underline">@{people[gig.selected_provider_id]}</Link></> : "")}
        </p>
        {isPoster && requested && <p className="mt-1 text-sm text-brand-800">Sent privately to {requestedName ? <Link href={`/profile/${requestedName}`} className="font-medium hover:underline">@{requestedName}</Link> : "one helper"}. No one else can see it.</p>}
        <p className="mt-2 text-neutral-600">{gig.description}</p>
        {gig.photo_url && <img src={gig.photo_url} alt="" className="mt-3 max-h-64 rounded-xl object-cover" />}
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-neutral-500">
          <span><Icon name="cash" className="inline h-4 w-4 align-text-bottom" /> {gig.agreed_amount != null && gig.selected_provider_id ? <>Agreed {formatMoney(gig.agreed_amount)}{gig.agreed_payment_method && <> · {paymentMethodLabel(gig.agreed_payment_method)}</>} <span className="text-neutral-400">(budget {formatMoney(gig.amount)})</span></> : <>Budget {formatMoney(gig.amount)}</>}{requested && <> · {priceLabel(gig.price_type)}</>}</span>
          {offeredMethods.length > 0 && !(gig.agreed_payment_method && gig.selected_provider_id) && <span>Pays by {paymentMethodsLabel(offeredMethods)}</span>}
          <span><Icon name="pin" className="inline h-4 w-4 align-text-bottom" /> {gig.location_text}</span>
          <span><Icon name="calendar" className="inline h-4 w-4 align-text-bottom" /> {gig.scheduled_at ? new Date(gig.scheduled_at).toLocaleString() : "Flexible"}</span>
        </div>
        {gigTagNames(gig).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {gigTagNames(gig).map((name) => <TagChip key={name}>{name}</TagChip>)}
          </div>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      {!user && gig.status === "active" && (
        <button
          onClick={() => router.push(`/auth/sign-in?next=/gigs/${id}`)}
          className="w-full rounded-xl bg-brand-600 py-2.5 font-medium text-white hover:bg-brand-700"
        >
          Sign in to make an offer
        </button>
      )}

      {canClaim && (
        <form
          aria-label={requested ? "Counteroffer" : "Make an offer"}
          className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (offerProblem) { setError(offerProblem); return; }
            if (methodProblem) { setError(methodProblem); return; }
            void run(() => supabase.rpc("create_claim", { p_gig_id: id, p_offer_amount: Number(offerValue), p_message: offerMessage.trim() || null, p_payment_method: methodPick }));
          }}
        >
          <h2 className="font-medium">{requested ? "Or send a counteroffer" : "Make an offer"}</h2>
          <label className="block text-sm">Your offer (CAD)
            <input type="number" inputMode="decimal" min="0.01" step="0.01" required value={offerValue} onChange={(e) => setOfferAmount(e.target.value)}
              className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
          </label>
          <p className="text-xs text-neutral-500">The poster&apos;s budget is {formatMoney(gig.amount)}. You can offer a different price.</p>
          <PaymentMethodChoice offered={offeredMethods} value={methodPick} onChange={setClaimMethod} />
          <label className="block text-sm">Message (optional)
            <textarea maxLength={500} rows={3} value={offerMessage} onChange={(e) => setOfferMessage(e.target.value)}
              className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
          </label>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-brand-600 py-2.5 font-medium text-white hover:bg-brand-700 disabled:opacity-60">
            {requested ? "Send counteroffer" : "Send offer"}
          </button>
        </form>
      )}

      {myClaim?.state === "pending" && !isPoster && (
        <div className="space-y-2 rounded-xl bg-yellow-50 p-3 text-sm text-yellow-800">
          <p>Offer sent: <strong>{formatMoney(myClaim.offer_amount)}</strong> — {gig.selected_provider_id
            ? "the poster chose another helper. Your offer stays open: if that helper leaves before the gig starts, the poster can choose you."
            : "waiting for the poster to choose a helper."}</p>
          {myClaim.message && <p className="text-yellow-900">&ldquo;{myClaim.message}&rdquo;</p>}
          <button
            disabled={busy}
            onClick={() => run(() => supabase.rpc("withdraw_claim", { p_gig_id: id }))}
            className="touch-link rounded-xl border border-yellow-300 bg-white px-3 py-1.5 font-medium text-yellow-900 disabled:opacity-60"
          >
            Withdraw offer
          </button>
        </div>
      )}

      {myClaim?.state === "withdrawn" && (
        <p className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-700">{gig.helper_withdrawn_at ? "You withdrew from this gig." : isRequestedHelper ? "You declined this request." : "You withdrew your offer."}</p>
      )}

      {isRequestedHelper && (stage === "waiting" || stage === "countered") && (
        <section id="request" aria-label="Request for you" className="scroll-mt-20 space-y-3 rounded-2xl border border-brand-200 bg-brand-50 p-4">
          <h2 className="font-medium text-brand-900">{people[gig.poster_id] ? `@${people[gig.poster_id]} sent you a request` : "You have a request"}</h2>
          <p className="text-sm text-brand-900">
            {priceLabel(gig.price_type)}: <strong>{formatMoney(gig.amount)}</strong>. Accepting agrees to this price and starts the gig; only you can see this request.
            {negotiable && " You can also send a counteroffer below."}
          </p>
          <PaymentMethodChoice offered={offeredMethods} value={methodPick} onChange={setClaimMethod} name="request-payment-method" />
          <div className="flex gap-3">
            <button disabled={busy} onClick={() => { if (methodProblem) { setError(methodProblem); return; } return run(() => supabase.rpc("accept_gig_request", { p_gig_id: id, p_payment_method: methodPick })); }}
              className="min-h-11 flex-1 rounded-xl bg-brand-600 py-2.5 font-medium text-white hover:bg-brand-700 disabled:opacity-60">Accept</button>
            <button disabled={busy} onClick={() => { if (window.confirm("Decline this request? The poster will be told.")) void run(() => supabase.rpc("decline_gig_request", { p_gig_id: id })); }}
              className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white py-2.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">Decline</button>
          </div>
        </section>
      )}

      {isRequestedHelper && stage === "closed" && !isSelectedProvider && (
        <p className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-700">{helperRemoved(gig) ? "The poster removed you from this request." : gig.status === "cancelled" ? "This request was cancelled." : "This request is no longer open."}</p>
      )}

      {myClaim?.state === "rejected" && !isSelectedProvider && !(helperRemoved(gig) && isRequestedHelper) && (
        <p className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-700">
          {helperRemoved(gig) ? "The poster removed you from this gig." : gig.status === "cancelled" ? "This gig was cancelled." : "Not selected — the poster chose another helper."}
        </p>
      )}

      {isSelectedProvider && gig.status === "active" && !gig.start_requested_at && (
        <div className="space-y-2">
          <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{isRequestedHelper ? "You accepted this request." : "Your offer was accepted."} Press START when you&apos;re ready to begin.</p>
          {canWithdrawBeforeStart(gig, now) && (
            <button type="button" disabled={busy}
              onClick={() => { if (window.confirm("Withdraw from this gig? It will close for you, and you cannot claim it again.")) void run(() => supabase.rpc("withdraw_before_start", { p_gig_id: id })); }}
              className="text-sm font-medium text-neutral-500 hover:text-neutral-700">Withdraw</button>
          )}
        </div>
      )}

      {isPoster && gig.status === "draft" && <AssistedDraftNotice gigId={gig.id} />}
      {isPoster && gig.status === "draft" && (
        <div className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">{requested ? "This request is a draft" : "This gig is a draft"}</h2>
          <p className="text-sm text-neutral-500">{requested
            ? `Send it so ${requestedName ? `@${requestedName}` : "the helper"} can accept, decline${negotiable ? " or counteroffer" : ""}. It stays private.`
            : "Choose how to go next: post it publicly so helpers can send offers, or find helpers nearby and send it to them yourself."}</p>
          {offeredMethods.length === 0 && <PaymentMethodsField selected={draftMethods} onChange={setDraftMethods} />}
          <button disabled={busy} onClick={() => { if (offeredMethods.length === 0 && draftMethods.length === 0) { setError(NO_PAYMENT_METHOD); return; } void run(() => supabase.rpc("publish_gig", { p_gig_id: id, p_payment_methods: offeredMethods.length === 0 ? draftMethods : null })); }}
            className="w-full rounded-xl bg-brand-600 py-2.5 font-medium text-white hover:bg-brand-700 disabled:opacity-60">{requested ? "Send request" : "Post publicly"}</button>
          {!requested && (
            <button disabled={busy} onClick={() => void findHelpers()}
              className="flex min-h-11 w-full items-center justify-center rounded-xl border border-brand-600 bg-white py-2.5 font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-60">Find helpers nearby</button>
          )}
        </div>
      )}

      {isPoster && gig.status === "active" && !gig.selected_provider_id && (
        <div id="proposals" className="scroll-mt-20 space-y-2">
          {requested && (
            <section aria-label="Private request" className="space-y-2 rounded-2xl border border-brand-200 bg-brand-50 p-4">
              <h2 className="font-medium text-brand-900">Private request{requestedName ? ` to @${requestedName}` : ""}</h2>
              <p className="text-sm text-brand-900">
                {stage === "declined"
                  ? `${requestedName ? `@${requestedName}` : "The helper"} declined. Your request is still private; you can post it publicly or cancel it.`
                  : stage === "countered"
                    ? "The helper sent a counteroffer below. Accept it to start, or wait for them to accept your price."
                    : `Waiting for ${requestedName ? `@${requestedName}` : "the helper"} to respond. ${negotiable ? "They may accept, decline or counteroffer." : "They can accept or decline your price."}`}
              </p>
              <button disabled={busy}
                onClick={() => { if (window.confirm("Post this gig publicly? Anyone nearby will be able to see it and send offers, and the helper will be told it is no longer addressed to them.")) void run(() => supabase.rpc("reassign_gig_request", { p_gig_id: id, p_new_helper_id: null })); }}
                className="min-h-11 w-full rounded-xl border border-brand-600 bg-white py-2.5 font-medium text-brand-800 hover:bg-brand-100 disabled:opacity-60">Post publicly instead</button>
            </section>
          )}
          <h2 className="font-medium">Your budget: {formatMoney(gig.amount)} · {claims.length} {claims.length === 1 ? "proposal" : "proposals"}</h2>
          {claims.length === 0 && <p className="text-sm text-neutral-500">{requested ? "No counteroffer yet." : "No offers yet. Helpers nearby can send one while this gig is open."}</p>}
          {claims.map((c) => (
            <div key={c.id} className="space-y-2 rounded-xl border border-neutral-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">@{c.profile?.username ?? "helper"} · {c.profile?.wom_count ?? 0} WOM</p>
                  <p className="text-xs text-neutral-500">Sent {new Date(c.created_at).toLocaleDateString()}</p>
                </div>
                <div className="text-right">
                  <p className="text-base font-semibold">{formatMoney(c.offer_amount)}</p>
                  {c.payment_method && <p className="text-xs text-neutral-500">{paymentMethodLabel(c.payment_method)}</p>}
                </div>
              </div>
              {c.message && <p className="rounded-xl bg-neutral-50 p-2 text-sm text-neutral-700">{c.message}</p>}
              <div className="flex gap-2">
                {c.profile?.username && (
                  <Link href={`/profile/${c.profile.username}`} className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-neutral-300 px-3 py-1.5 text-center text-sm font-medium text-neutral-700">
                    View profile
                  </Link>
                )}
                <button
                  disabled={busy}
                  onClick={() => run(() => supabase.rpc("select_provider", { p_gig_id: id, p_claim_id: c.id }))}
                  className="flex-1 rounded-xl bg-brand-600 py-1.5 text-sm font-medium text-white disabled:opacity-60"
                >
                  Accept offer
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {isPoster && gig.status === "active" && gig.selected_provider_id && claims.length > 0 && (
        <section aria-label="Other offers" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">{claims.length} other {claims.length === 1 ? "offer" : "offers"} kept</h2>
          <p className="text-sm text-neutral-500">They stay open. If your helper leaves before the gig starts, the gig reopens and you can choose one of them.</p>
          <ul className="space-y-1 text-sm text-neutral-700">
            {claims.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3">
                {c.profile?.username ? <Link href={`/profile/${c.profile.username}`} className="font-medium hover:underline">@{c.profile.username}</Link> : <span>A helper</span>}
                <span>{formatMoney(c.offer_amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showAddress && (
        <section aria-label="Private address" className="space-y-1 rounded-2xl border border-brand-200 bg-brand-50 p-4">
          <h2 className="font-medium text-brand-900">Exact address</h2>
          <p className="text-sm text-brand-900">{privateAddress}</p>
          <p className="text-xs text-brand-800">Shared only between you and {isPoster ? "your helper" : "the poster"}.</p>
        </section>
      )}

      {(isPoster || isSelectedProvider) && gig.selected_provider_id && (
        <>
          {/* ESG-SAFE-001/002: Block only. Disallowed while in progress / awaiting payment / disputed
              -- resolve or exit first (EXIT GIG already covers a safety concern mid-gig). */}
          {gig.status !== "in_progress" && gig.status !== "awaiting_payment" && gig.status !== "disputed" && (() => {
            const otherId = isPoster ? gig.selected_provider_id! : gig.poster_id;
            const otherLabel = people[otherId] ? `@${people[otherId]}` : isPoster ? "this helper" : "the poster";
            return (
              <button type="button" disabled={busy}
                onClick={() => { if (window.confirm(`Block ${otherLabel}? You will no longer see each other, any open claim or chat between you ends now, and you can't interact through ESG again.`)) void run(() => supabase.rpc("block_user", { p_blocked_id: otherId })); }}
                className="text-sm font-medium text-neutral-400 hover:text-red-600 disabled:opacity-60">
                Block {otherLabel}
              </button>
            );
          })()}
          {gig.status === "active" && !gig.start_requested_at && isSelectedProvider && (
            <button
              disabled={busy}
              onClick={() => run(() => supabase.rpc("request_start", { p_gig_id: id }))}
              className="w-full rounded-xl bg-brand-600 py-2.5 font-medium text-white disabled:opacity-60"
            >
              START
            </button>
          )}
          {(view === "poster-review" || view === "poster-delayed") && (
            <div className="space-y-2">
              {view === "poster-delayed" && (
                <p role="status" className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-800">
                  You delayed the start. {people[gig.selected_provider_id!] ? `@${people[gig.selected_provider_id!]}` : "Your helper"} can wait or withdraw. Accept the start whenever you are ready.
                  {finalDelay(gig, now).final && ` This was your last delay: accept the start within ${timeUntil(finalDelay(gig, now).deadline, now)}. If you remove your helper, or stay quiet until then and they withdraw, you will receive a lemon.`}
                </p>
              )}
              {view === "poster-review" && waitAvailable(gig) && gig.start_wait_count > 0 && (
                <p role="status" className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-800">
                  {helperName ? `@${helperName}` : "Your helper"} is still waiting for your answer. If you stay quiet they can withdraw, and you would get a lemon.
                </p>
              )}
              <button
                disabled={busy}
                onClick={() => run(() => supabase.rpc("approve_start", { p_gig_id: id }))}
                className="w-full rounded-xl bg-brand-600 py-2.5 font-medium text-white disabled:opacity-60"
              >
                ACCEPT START — LET&apos;S GO
              </button>
              {view === "poster-review" && delayAvailable(gig) && delaysLeft(gig) > 0 && (
                <>
                  {/* The warning is on the page itself (not a browser pop-up, which can be blocked or hidden). */}
                  <p role="note" className="text-sm text-neutral-600">
                    {delaysLeft(gig) === 1
                      ? "This is your last delay. After it you must accept the start: if you remove your helper, or don't answer within 24 hours and they withdraw, you will receive a lemon."
                      : "You can delay the start twice. Your helper is asked to wait and can choose to withdraw."}
                  </p>
                  {!confirmingDelay ? (
                    <button
                      disabled={busy}
                      onClick={() => setConfirmingDelay(true)}
                      className="flex min-h-11 w-full items-center justify-center rounded-xl border border-neutral-300 bg-white px-4 py-2.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
                    >
                      Delay start
                    </button>
                  ) : (
                    <div role="alertdialog" aria-label="Confirm delay" className="space-y-2 rounded-xl border border-yellow-300 bg-yellow-50 p-3">
                      <p className="text-sm font-medium text-yellow-900">
                        {delaysLeft(gig) === 1
                          ? "Delay the start for the last time? You will have to accept it afterwards, and if you remove your helper or stay quiet for 24 hours and they withdraw, you will receive a lemon."
                          : "Delay the start? Your helper will be asked to wait, and can choose to withdraw."}
                      </p>
                      <div className="flex gap-2">
                        <button
                          disabled={busy}
                          onClick={() => { setConfirmingDelay(false); void run(() => supabase.rpc("delay_start", { p_gig_id: id })); }}
                          className="min-h-11 flex-1 rounded-xl bg-yellow-600 px-4 py-2.5 font-medium text-white disabled:opacity-60"
                        >
                          Yes, delay the start
                        </button>
                        <button
                          onClick={() => setConfirmingDelay(false)}
                          className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white px-4 py-2.5 font-medium text-neutral-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {view === "helper-waiting" && (
            <section aria-label="Start request" className="space-y-3 rounded-2xl border border-yellow-300 bg-yellow-50 p-4">
              <p className="text-sm text-yellow-800">Waiting for the Poster to approve start.</p>
              {quiet?.phase === "answering" && (
                <>
                  <p className="text-sm text-yellow-900">
                    {quiet.waitsLeft > 0
                      ? `The poster has time to answer. If they stay quiet you can wait again in ${timeUntil(quiet.nextAt, now)}.`
                      : `You have waited ${START_MAX_WAITS} times. If the poster is still quiet you can withdraw in ${timeUntil(quiet.nextAt, now)}.`}
                  </p>
                  {canWithdrawBeforeStart(gig, now) && (
                    <button type="button" disabled={busy}
                      onClick={() => { if (window.confirm("Withdraw from this gig? It will close for you, and you cannot claim it again.")) void run(() => supabase.rpc("withdraw_before_start", { p_gig_id: id })); }}
                      className="text-sm font-medium text-yellow-900 underline hover:no-underline">Withdraw</button>
                  )}
                </>
              )}
              {quiet?.phase === "can-wait" && (
                <>
                  <p className="text-sm text-yellow-900">
                    The poster has not answered. You can wait {quiet.waitsLeft === 1 && quiet.waitsUsed > 0 ? "one last time" : "another 24 hours"}
                    {quiet.waitsUsed === 0 ? ` (you can wait up to ${START_MAX_WAITS} times)` : ""}.
                  </p>
                  <button type="button" disabled={busy} onClick={() => void run(() => supabase.rpc("wait_for_start", { p_gig_id: id }))}
                    className="min-h-11 w-full rounded-xl bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 disabled:opacity-60">Wait another 24 hours</button>
                </>
              )}
              {quiet?.phase === "can-withdraw" && (
                <>
                  <p className="text-sm text-yellow-900">The poster still has not answered after {START_MAX_WAITS} waits. You can withdraw, and the poster will get a lemon.</p>
                  <button type="button" disabled={busy}
                    onClick={() => { if (window.confirm("Withdraw from this gig? The poster gets a lemon, it closes for you, and you cannot claim it again.")) void run(() => supabase.rpc("withdraw_unanswered", { p_gig_id: id })); }}
                    className="min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-4 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">Withdraw (the poster gets a lemon)</button>
                </>
              )}
            </section>
          )}
          {isPoster && gig.status === "active" && gig.selected_provider_id && removeAvailable(gig) && (
            showRemoveForm ? (
              <div className="space-y-2 rounded-2xl border border-red-200 bg-white p-4">
                <label className="block text-sm">Reason for removing {helperName ? `@${helperName}` : "your helper"}
                  <textarea disabled={busy} maxLength={500} rows={2} value={removeReason} onChange={(e) => setRemoveReason(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm disabled:opacity-60" />
                </label>
                {finalDelay(gig, now).final && <p role="note" className="text-sm font-medium text-red-700">You delayed this start twice, so removing your helper will give you a lemon.</p>}
                <p className="text-xs text-neutral-500">{helperName ? `@${helperName}` : "Your helper"} will be told. {claims.length > 0 ? "The gig reopens so you can choose another offer." : "The gig will close and you can post it again for everyone."}</p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy || !removeReason.trim()}
                    onClick={() => void run(() => supabase.rpc("remove_helper", { p_gig_id: id, p_reason: removeReason.trim() }))}
                    className="flex-1 rounded-xl bg-red-600 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60">
                    Confirm removal
                  </button>
                  <button type="button" disabled={busy} onClick={() => { setShowRemoveForm(false); setRemoveReason(""); }}
                    className="flex-1 rounded-xl border border-neutral-300 bg-white py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowRemoveForm(true)}
                className="flex min-h-11 w-full items-center justify-center rounded-xl border border-red-300 bg-white px-4 py-2.5 font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
              >
                Remove helper
              </button>
            )
          )}
          {view === "helper-delayed" && (
            <section aria-label="Start delayed" className="space-y-3 rounded-2xl border border-yellow-300 bg-yellow-50 p-4">
              <h2 className="font-medium text-yellow-900">The poster asked you to wait</h2>
              {willWait && !finalDelay(gig, now).overdue ? (
                <p role="status" className="text-sm text-yellow-900">Okay. You will be notified as soon as the poster approves the start.</p>
              ) : (
                <>
                  <p className="text-sm text-yellow-900">{canResubmitStart(gig)
                    ? "The start was delayed. You can wait for the poster to approve it, ask to start again, or withdraw from this gig."
                    : "The poster delayed the start a second time, so you can't ask to start again. You can wait for them to approve it, or withdraw from this gig."}</p>
                  {canResubmitStart(gig) && (
                    <button type="button" disabled={busy} onClick={() => void run(() => supabase.rpc("resubmit_start", { p_gig_id: id }))}
                      className="min-h-11 w-full rounded-xl bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 disabled:opacity-60">Ask to start again</button>
                  )}
                  {finalDelay(gig, now).final && !finalDelay(gig, now).overdue && (
                    <p role="status" className="text-sm text-yellow-900">The poster has {timeUntil(finalDelay(gig, now).deadline, now)} left to answer. After that you can withdraw and they will receive a lemon.</p>
                  )}
                  {finalDelay(gig, now).overdue && (
                    <button type="button" disabled={busy}
                      onClick={() => { if (window.confirm("Withdraw because the poster didn't answer after the second delay? The poster will receive a lemon, and you cannot claim this gig again.")) void run(() => supabase.rpc("withdraw_after_second_delay", { p_gig_id: id })); }}
                      className="min-h-11 w-full rounded-xl border border-red-300 bg-white px-4 font-medium text-red-700 hover:bg-red-50 disabled:opacity-60">Withdraw: the poster didn&apos;t answer</button>
                  )}
                  <div className="flex gap-3">
                    <button type="button" disabled={busy} onClick={() => setWillWait(true)}
                      className="min-h-11 flex-1 rounded-xl bg-brand-600 px-4 font-medium text-white hover:bg-brand-700 disabled:opacity-60">I&apos;ll wait</button>
                    <button type="button" disabled={busy}
                      onClick={() => { if (window.confirm("Withdraw from this gig? It will close for you, and you cannot claim it again.")) void run(() => supabase.rpc("withdraw_from_gig", { p_gig_id: id })); }}
                      className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white px-4 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">Withdraw</button>
                  </div>
                </>
              )}
            </section>
          )}

          {gig.status === "in_progress" && !gig.incomplete_choice_phase && (
            <div className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Mark this gig</h2>
              {myCompletion ? (
                <p className="text-sm text-neutral-500">
                  You marked it <strong>{myCompletion}</strong>. Waiting for the other party.
                </p>
              ) : (
                <div className="flex gap-3">
                  <button
                    disabled={busy}
                    onClick={() => run(() => supabase.rpc("submit_completion", { p_gig_id: id, p_outcome: "complete" }))}
                    className="flex-1 rounded-xl bg-brand-600 py-2 font-medium text-white disabled:opacity-60"
                  >
                    COMPLETE
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => run(() => supabase.rpc("submit_completion", { p_gig_id: id, p_outcome: "incomplete" }))}
                    className="flex-1 rounded-xl bg-red-600 py-2 font-medium text-white disabled:opacity-60"
                  >
                    INCOMPLETE
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Proof photos: the helper adds them once they mark the gig complete; the poster sees them. */}
          {(gig.status === "in_progress" || gig.status === "awaiting_payment" || gig.status === "completed" || gig.status === "incomplete") && (
            <ProofPhotos gigId={id} userId={user!.id} canAdd={canAddProofPhotos(gig, user?.id, myCompletion)}
              helperName={isPoster && gig.selected_provider_id ? people[gig.selected_provider_id] : undefined} />
          )}

          {isSelectedProvider && gig.status === "in_progress" && !gig.incomplete_choice_phase && !myCompletion && (
            showExitForm ? (
              <div className="space-y-3 rounded-2xl border border-red-200 bg-white p-4">
                <h2 className="font-medium">Exit this gig</h2>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Reason</legend>
                  {EXIT_REASONS.map((reason) => (
                    <label key={reason.value} className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="radio" name="exit-reason" checked={exitReason === reason.value} onChange={() => setExitReason(reason.value)} />
                      {reason.label}
                    </label>
                  ))}
                </fieldset>
                {exitReason === "other" && (
                  <label className="block text-sm">Tell the poster why
                    <textarea disabled={busy} maxLength={500} rows={2} value={exitComment} onChange={(e) => setExitComment(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm disabled:opacity-60" />
                  </label>
                )}
                <p className="text-xs text-neutral-500">This ends your engagement without completing or marking the work incomplete. The poster is told, and the gig reopens to new offers.</p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy || !exitReason || (exitReason === "other" && !exitComment.trim())}
                    onClick={() => void run(() => supabase.rpc("exit_gig", { p_gig_id: id, p_reason: exitReason as ExitReason, p_comment: exitComment.trim() || null }))}
                    className="flex-1 rounded-xl bg-red-600 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60">
                    Confirm exit
                  </button>
                  <button type="button" disabled={busy} onClick={() => { setShowExitForm(false); setExitReason(""); setExitComment(""); }}
                    className="flex-1 rounded-xl border border-neutral-300 bg-white py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => setShowExitForm(true)}
                className="flex min-h-11 w-full items-center justify-center rounded-xl border border-red-300 bg-white px-4 py-2.5 font-medium text-red-700 hover:bg-red-50 disabled:opacity-60">
                EXIT GIG
              </button>
            )
          )}

          {gig.status === "in_progress" && gig.incomplete_choice_phase && (
            <div className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Both sides marked Incomplete — choose payment</h2>
              {myIncompleteChoice ? (
                <p className="text-sm text-neutral-500">
                  You chose <strong>{myIncompleteChoice.replace("_", " ")}</strong>. Waiting for the other party.
                </p>
              ) : (
                <div className="flex gap-3">
                  <button
                    disabled={busy}
                    onClick={() => run(() => supabase.rpc("submit_incomplete_choice", { p_gig_id: id, p_choice: "partial_pay" }))}
                    className="flex-1 rounded-xl bg-neutral-800 py-2 font-medium text-white disabled:opacity-60"
                  >
                    PARTIAL PAY
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => run(() => supabase.rpc("submit_incomplete_choice", { p_gig_id: id, p_choice: "no_pay" }))}
                    className="flex-1 rounded-xl bg-neutral-500 py-2 font-medium text-white disabled:opacity-60"
                  >
                    NO PAY
                  </button>
                </div>
              )}
            </div>
          )}

          {gig.status === "awaiting_payment" && (
            <div className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">{isPoster ? "Enter Amount Paid" : "Enter Amount Received"}</h2>
              {(isPoster && gig.amount_paid != null) || (isSelectedProvider && gig.amount_received != null) ? (
                <p className="text-sm text-neutral-500">Submitted. Waiting for the other party to confirm the amount.</p>
              ) : (
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={paymentInput}
                    onChange={(e) => setPaymentInput(e.target.value)}
                    className="flex-1 rounded-xl border border-neutral-300 px-3 py-2"
                  />
                  <button
                    disabled={busy || !paymentInput}
                    onClick={() =>
                      run(() => supabase.rpc("submit_payment_amount", { p_gig_id: id, p_amount: Number(paymentInput) }))
                    }
                    className="rounded-xl bg-brand-600 px-4 py-2 font-medium text-white disabled:opacity-60"
                  >
                    Submit
                  </button>
                </div>
              )}
            </div>
          )}

          {(gig.status === "in_progress" || gig.status === "active" || gig.status === "completed" || gig.status === "incomplete"
            || gig.status === "disputed" || gig.status === "dispute_settled" || gig.status === "dispute_admin_closed") && (
            <section id="messages" aria-label="Messages" className="scroll-mt-20 space-y-2">
              <h2 className="font-medium">Messages</h2>
              <ChatPanel gigId={id} currentUserId={user!.id} readOnly={gig.status !== "in_progress" && gig.status !== "active" && gig.status !== "disputed"}
                // The price can be negotiated in the chat until the helper asks to start (rules: migration 0021).
                // Only a negotiable gig has a price to haggle over: a fixed price is take it or leave it.
                negotiation={{ open: negotiable && gig.status === "active" && !!gig.selected_provider_id && !gig.start_requested_at, agreedAmount: Number(gig.agreed_amount ?? gig.amount), methods: offeredMethods, agreedMethod: gig.agreed_payment_method }}
                otherName={(() => { const other = isPoster ? gig.selected_provider_id : gig.poster_id; return other && people[other] ? `@${people[other]}` : undefined; })()}
                onPriceChanged={() => { void loadAll(); }} />
              <DisputePanel gig={gig} userId={user!.id} settlement={settlement} onChanged={() => { void loadAll(); }} />
            </section>
          )}

          {(gig.status === "completed" || gig.status === "incomplete") && (
            <div className="space-y-2 rounded-2xl border border-brand-100 bg-white p-5 shadow-sm">
              <h2 className="font-medium">Feedback</h2>
              {!myFeedback && <p className="text-sm text-neutral-500">How did it go? A Lemon stays private, and you can always skip.</p>}
              {myFeedback ? (
                <div className="space-y-1">
                  <p className="text-sm text-neutral-500">Thanks — you submitted feedback ({myFeedback}).</p>
                  {myFeedbackComment && <p className="rounded-xl bg-neutral-50 px-3 py-2 text-sm text-neutral-700">&ldquo;{myFeedbackComment}&rdquo;</p>}
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="block text-sm">Comment (optional)
                    <textarea
                      disabled={busy}
                      maxLength={500}
                      value={feedbackComment}
                      onChange={(e) => setFeedbackComment(e.target.value)}
                      placeholder="Anything you'd like to add?"
                      rows={2}
                      className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm disabled:opacity-60"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      disabled={busy}
                      onClick={() => run(() => supabase.rpc("submit_feedback", { p_gig_id: id, p_type: "wom", p_comment: feedbackComment.trim() || null }))}
                      className="flex-1 rounded-2xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60"
                    >
                      <Icon name="thumbsUp" className="mr-1 inline h-4 w-4 align-text-bottom" /> WOM (Recommend)
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => run(() => supabase.rpc("submit_feedback", { p_gig_id: id, p_type: "lemon", p_comment: feedbackComment.trim() || null }))}
                      className="flex-1 rounded-2xl border-2 border-accent-500 bg-accent-50 py-3 text-sm font-semibold text-accent-700 hover:bg-accent-100 disabled:opacity-60"
                    >
                      <Icon name="thumbsDown" className="mr-1 inline h-4 w-4 align-text-bottom" /> Lemon (Private)
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => run(() => supabase.rpc("submit_feedback", { p_gig_id: id, p_type: "skip", p_comment: feedbackComment.trim() || null }))}
                      className="flex-1 rounded-2xl border border-neutral-300 bg-white py-3 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
                    >
                      Skip
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {isPoster && gig.status === "active" && !gig.selected_provider_id && (
        <button
          disabled={busy}
          onClick={() => { if (window.confirm("Cancel this gig? Pending offers will be declined.")) void run(() => supabase.rpc("cancel_gig", { p_gig_id: id })); }}
          className="w-full rounded-xl border border-neutral-300 bg-white py-2.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
        >
          Cancel gig
        </button>
      )}

      {canRepost(gig, user?.id) && (
        <section aria-label="Repost this gig" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">{helperRemoved(gig) ? "You removed your helper" : helperWithdrew(gig) ? "Your helper withdrew" : "Need this done again?"}</h2>
          <p className="text-sm text-neutral-500">
            {helperWithdrew(gig) || helperRemoved(gig)
              ? "Post it again so every helper can see it. This one stays in your history as it is."
              : "Start a new gig with the same details. This one stays in your history as it is."}
          </p>
          {gig.requested_helper_id && <p className="text-sm text-neutral-500">This was a private request. Reposting it as a new gig makes it visible to every helper.</p>}
          {canReopenPublicly(gig, user?.id, now) ? (
            <>
              {/* The helper left and the date is still ahead: publish this same gig, no form in between. */}
              <button type="button" disabled={busy}
                onClick={() => { if (window.confirm("Post this gig publicly again? Anyone nearby will be able to see it and send offers. Your earlier conversation is cleared.")) void run(() => supabase.rpc("reopen_gig_publicly", { p_gig_id: id })); }}
                className="flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 text-center font-medium text-white hover:bg-brand-700 disabled:opacity-60">
                Post it publicly again
              </button>
              <Link href={repostHref(gig.id)} className="touch-link block text-center text-sm font-medium text-brand-700">Change the details first</Link>
            </>
          ) : (
            <Link href={repostHref(gig.id)} className="flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-600 px-4 py-2.5 text-center font-medium text-white hover:bg-brand-700">
              {helperWithdrew(gig) || helperRemoved(gig) ? "Post it publicly as a new gig" : "Repost as a new gig"}
            </Link>
          )}
          {gig.requested_helper_id && requestedName && !helperWithdrew(gig) && !helperRemoved(gig) && (
            <Link href={repostPrivateHref(gig.id, requestedName, gig.service_type)} className="flex min-h-11 w-full items-center justify-center rounded-xl border border-brand-600 px-4 py-2.5 text-center font-medium text-brand-700 hover:bg-brand-50">
              Send to @{requestedName} again
            </Link>
          )}
        </section>
      )}

      {user && !isPoster && gig.status !== "draft" && gig.status !== "saved_non_public" && (
        <div className="pt-2"><ReportButton targetType="gig" targetId={gig.id} label="Report this gig" /></div>
      )}
    </div>
  );
}

export default function GigDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AuthGuard><GigDetails id={id} /></AuthGuard>;
}
