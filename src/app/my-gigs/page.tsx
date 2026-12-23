"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import AuthGuard from "@/components/AuthGuard";
import { useAuth } from "@/lib/auth-context";
import { createClient } from "@/lib/supabase/client";
import StatusBadge from "@/components/StatusBadge";
import SwipeCard from "@/components/SwipeCard";
import TagChip from "@/components/TagChip";
import PaymentMethodChoice from "@/components/PaymentMethodChoice";
import { defaultPick, paymentMethodLabel, paymentPickProblem, pickableMethods } from "@/lib/payment-methods";
import { gigTagNames } from "@/lib/tags";
import {
  HELPER_SECTIONS, POSTER_SECTIONS, helperBadge, helperSection, posterSection, proposalCountLabel, shortDate,
} from "@/lib/my-gigs";
import { formatMoney } from "@/lib/money";
import { rpcActionError } from "@/lib/journey";
import type { ClaimState, DirectRequest, DirectRequestState, DisputeSettlement, Gig, GigWithTags } from "@/lib/database.types";
import Icon from "@/components/Icon";
import SettleDisputeButton from "@/components/SettleDisputeButton";
import { disputeView } from "@/lib/disputes";

type PosterRow = { gig: GigWithTags; proposals: number; helper: string | null; requestedTo: string | null };
type HelperRow = { gig: GigWithTags; claimState: ClaimState | null; offer: number | null; customer: string | null };
// A sent direct request, as the poster inspects it: who it went to and whether they can accept it yet.
type SentRequestRow = { request: DirectRequest; providerName: string | null };
// A received direct request, as the provider sees it: the gig it's attached to and who sent it.
type ReceivedRequestRow = { request: DirectRequest; gig: Gig; posterName: string | null };

const TONES = {
  pending: "bg-yellow-100 text-yellow-800",
  good: "bg-green-100 text-green-800",
  neutral: "bg-blue-100 text-blue-800",
  bad: "bg-red-100 text-red-800",
};

const unique = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => !!value))];
const gigMeta = (gig: GigWithTags) => [shortDate(gig.scheduled_at), gig.location_text, `Budget ${formatMoney(gig.amount)}`].filter(Boolean).join(" · ");

// Budget is what the poster asked for; once someone is accepted the agreed price (their offer) is what matters.
const agreedLine = (gig: GigWithTags) => gig.selected_provider_id && gig.agreed_amount != null ? `Agreed price: ${formatMoney(gig.agreed_amount)}${gig.agreed_payment_method ? ` · ${paymentMethodLabel(gig.agreed_payment_method)}` : ""}` : null;

async function usernames(supabase: ReturnType<typeof createClient>, ids: string[]) {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const { data, error } = await supabase.from("public_profiles").select("id,username").in("id", ids);
  if (error) throw error;
  for (const row of (data ?? []) as { id: string; username: string }[]) names.set(row.id, row.username);
  return names;
}

// Plain render helpers (called, not mounted as components) so the markup stays
// inline in the page tree.
function tagChips(gig: GigWithTags) {
  const names = gigTagNames(gig);
  return names.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{names.map((name) => <TagChip key={name}>{name}</TagChip>)}</div>;
}

const REQUEST_STATE_LABEL: Record<DirectRequestState, string> = {
  pending: "Pending", interested: "Interested", declined: "Declined", accepted: "Accepted", closed: "Closed",
};

type DisputeCtx = { settlements: Map<string, DisputeSettlement>; userId: string; onChanged: () => void };

function posterCard({ gig, proposals, helper, requestedTo }: PosterRow, savedNonPublic: {
  sentRequests: SentRequestRow[]; busy: string | null; onCancel: (gigId: string) => void; onAccept: (requestId: string) => void;
}, dispute: DisputeCtx) {
  const section = posterSection(gig);
  return (
    <div key={gig.id} className="rounded-2xl border border-neutral-200 bg-white shadow-sm">
      <Link href={`/gigs/${gig.id}`} className="block p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-medium">{gig.title}</div>
            <div className="mt-0.5 text-sm text-neutral-500">{gigMeta(gig)}</div>
          </div>
          <StatusBadge status={gig.status} />
        </div>
        {helper && section !== "open" && <p className="mt-2 text-sm text-neutral-600">Helper: @{helper}{agreedLine(gig) ? ` · ${agreedLine(gig)}` : ""}</p>}
        {gig.helper_withdrawn_at && <p className="mt-2 text-sm text-amber-700">Your helper withdrew. You can post it again for everyone.</p>}
        {gig.helper_removed_at && <p className="mt-2 text-sm text-amber-700">You removed your helper. You can post it again for everyone.</p>}
        {gig.requested_helper_id && !gig.selected_provider_id && !gig.helper_withdrawn_at && !gig.helper_removed_at && <p className="mt-2 text-sm text-brand-800"><Icon name="lock" className="inline h-4 w-4 align-text-bottom" /> Private request{requestedTo ? ` to @${requestedTo}` : ""}</p>}
        {tagChips(gig)}
      </Link>
      {section === "saved_non_public" && (
        <div className="space-y-2 border-t border-neutral-100 px-4 py-3">
          <p className="text-sm text-neutral-600"><Icon name="lock" className="inline h-4 w-4 align-text-bottom" /> Saved privately · not visible to the public</p>
          {savedNonPublic.sentRequests.length === 0 ? (
            <p className="text-sm text-neutral-500">No requests sent yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {savedNonPublic.sentRequests.map(({ request, providerName }) => (
                <li key={request.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>@{providerName ?? "a helper"} — {REQUEST_STATE_LABEL[request.state]}</span>
                  {request.state === "interested" && (
                    <button type="button" disabled={savedNonPublic.busy === request.id}
                      onClick={() => savedNonPublic.onAccept(request.id)}
                      className="shrink-0 rounded-xl bg-brand-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-60">Accept</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-3 pt-1">
            <Link href={`/post/find-helpers?gig=${gig.id}`} className="touch-link text-sm font-medium text-brand-700">Resume Finding Helpers</Link>
            <button type="button" disabled={savedNonPublic.busy === gig.id} onClick={() => savedNonPublic.onCancel(gig.id)}
              className="text-sm font-medium text-red-700 disabled:opacity-60">Cancel</button>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-neutral-100 px-4">
        {section === "open"
          ? proposals > 0
            ? <Link href={`/gigs/${gig.id}#proposals`} className="touch-link text-sm font-semibold text-brand-700">{proposalCountLabel(proposals)}</Link>
            : <span className="text-sm text-neutral-500">No proposals yet</span>
          : <span />}
        <Link href={`/gigs/${gig.id}`} className="touch-link text-sm font-medium text-brand-700">View gig</Link>
      </div>
      <SettleDisputeButton gigId={gig.id} view={disputeView(gig, dispute.settlements.get(gig.id), dispute.userId)} onChanged={dispute.onChanged} />
    </div>
  );
}

// picks: the payment method chosen so far for each request (ESG-PAY-001); a request must name one to be Interested in.
type MethodPicks = { picks: Record<string, string>; onPick: (requestId: string, method: string) => void };

function receivedRequestCard({ request, gig, posterName }: ReceivedRequestRow, busy: string | null, onRespond: (requestId: string, interested: boolean) => void, onLater?: (requestId: string) => void, methods?: MethodPicks) {
  const picked = methods?.picks[request.id] ?? defaultPick(gig.payment_methods);
  const methodProblem = paymentPickProblem(gig.payment_methods, picked);
  return (
    // Swipe right = Interested, left = Decline (only while it is pending and not mid-request). The
    // buttons below do the same thing, so swiping is a shortcut and never the only way.
    <SwipeCard key={request.id} enabled={request.state === "pending" && busy !== request.id}
      onSwipeRight={() => { if (!methodProblem) onRespond(request.id, true); }} onSwipeLeft={() => onRespond(request.id, false)}
      rightLabel="Interested" leftLabel="Decline" className="rounded-2xl border border-neutral-200 bg-white shadow-sm">
      <Link href={`/gigs/${gig.id}`} className="block p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-medium">{gig.title}</div>
            <div className="mt-0.5 text-sm text-neutral-500">{gigMeta(gig)}</div>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[request.state === "pending" ? "pending" : request.state === "declined" ? "bad" : "neutral"]}`}>
            {REQUEST_STATE_LABEL[request.state]}
          </span>
        </div>
        {posterName && <p className="mt-2 text-sm text-neutral-600">Sent by @{posterName}</p>}
        <p className="mt-1 text-sm text-neutral-600">Offered: {formatMoney(gig.amount)} · {gig.price_type === "negotiable" ? "Negotiable" : "Fixed price"}</p>
        {request.payment_method && request.state !== "pending" && <p className="mt-1 text-sm text-neutral-600">Payment: {paymentMethodLabel(request.payment_method)}</p>}
      </Link>
      {request.state === "pending" && pickableMethods(gig.payment_methods).length > 0 && (
        <div className="px-4 pb-2">
          <PaymentMethodChoice offered={gig.payment_methods} value={picked} onChange={(method) => methods?.onPick(request.id, method)} disabled={busy === request.id} name={`method-${request.id}`} />
        </div>
      )}
      {request.state === "pending" && (
        <div className="flex gap-2 px-4 pb-4">
          <button type="button" disabled={busy === request.id} onClick={() => onRespond(request.id, false)}
            className="flex-1 rounded-xl border border-neutral-300 bg-white py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60">Decline</button>
          {onLater && (
            <button type="button" disabled={busy === request.id} onClick={() => onLater(request.id)}
              className="flex-1 rounded-xl border border-neutral-300 bg-white py-2 text-sm font-medium text-neutral-500 hover:bg-neutral-50 disabled:opacity-60">Not now</button>
          )}
          <button type="button" disabled={busy === request.id || !!methodProblem} onClick={() => onRespond(request.id, true)}
            className="flex-1 rounded-xl bg-brand-600 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">Interested</button>
        </div>
      )}
    </SwipeCard>
  );
}

function helperCard({ gig, claimState, offer, customer }: HelperRow, userId: string, dispute: DisputeCtx) {
  const section = helperSection(gig, claimState, userId);
  const badge = helperBadge(section, gig, claimState);
  return (
    <div key={gig.id} className="rounded-2xl border border-neutral-200 bg-white shadow-sm">
      <Link href={`/gigs/${gig.id}`} className="block p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-medium">{gig.title}</div>
            <div className="mt-0.5 text-sm text-neutral-500">{gigMeta(gig)}</div>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[badge.tone]}`}>{badge.label}</span>
        </div>
        {customer && <p className="mt-2 text-sm text-neutral-600">{section === "requests" ? "Request from" : "Customer:"} @{customer}</p>}
        {section === "requests" && <p className="mt-1 text-sm text-neutral-600">Offered: {formatMoney(gig.amount)} · {gig.price_type === "negotiable" ? "Negotiable" : "Fixed price"}</p>}
        {offer != null && claimState === "pending" && <p className="mt-1 text-sm text-neutral-600">Your offer: {formatMoney(offer)}</p>}
        {gig.selected_provider_id === userId && agreedLine(gig) && <p className="mt-1 text-sm font-medium text-brand-700">{agreedLine(gig)}</p>}
        {tagChips(gig)}
      </Link>
      <div className="flex justify-end border-t border-neutral-100 px-4">
        <Link href={`/gigs/${gig.id}`} className="touch-link text-sm font-medium text-brand-700">View gig</Link>
      </div>
      <SettleDisputeButton gigId={gig.id} view={disputeView(gig, dispute.settlements.get(gig.id), userId)} onChanged={dispute.onChanged} />
    </div>
  );
}

function MyGigsInner() {
  const supabase = createClient();
  const { user } = useAuth();
  const params = useSearchParams();
  const [tab, setTab] = useState<"posted" | "helping">(params.get("tab") === "helping" ? "helping" : "posted");
  const [posted, setPosted] = useState<PosterRow[]>([]);
  const [helping, setHelping] = useState<HelperRow[]>([]);
  const [postedLoading, setPostedLoading] = useState(true);
  const [helpingLoading, setHelpingLoading] = useState(true);
  const [postedError, setPostedError] = useState<string | null>(null);
  const [helpingError, setHelpingError] = useState<string | null>(null);
  const created = params.get("created");
  const [postedReload, setPostedReload] = useState(0);
  const [helpingReload, setHelpingReload] = useState(0);
  // Find Help Profile Swiping v1.0: direct requests are a separate table from claims, so they
  // never show up in the posted/helping queries above -- fetched and rendered independently.
  const [sentRequests, setSentRequests] = useState<Map<string, SentRequestRow[]>>(new Map());
  const [receivedRequests, setReceivedRequests] = useState<ReceivedRequestRow[]>([]);
  const [requestBusy, setRequestBusy] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  // ESG-FS-DISP-002: settlement records for the disputed gigs on this screen (either tab).
  const [settlements, setSettlements] = useState<Map<string, DisputeSettlement>>(new Map());
  const [disputeReload, setDisputeReload] = useState(0);
  // "Not now" sends a waiting request to the back of the deck without answering it. Only remembered
  // while this page is open: it is a way to look at the next one, not a saved decision.
  const [setAside, setSetAside] = useState<string[]>([]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    async function loadPosted() {
      try {
        const { data, error } = await supabase.from("gigs").select("*, gig_tags(tag:tags(id,name))").eq("poster_id", user!.id).order("created_at", { ascending: false });
        if (error) throw error;
        const gigs = (data as GigWithTags[]) ?? [];
        const ids = gigs.map((gig) => gig.id);
        const [claimsResult, names] = await Promise.all([
          ids.length > 0 ? supabase.from("claims").select("gig_id").in("gig_id", ids).eq("state", "pending") : Promise.resolve({ data: [], error: null }),
          usernames(supabase, unique(gigs.flatMap((gig) => [gig.selected_provider_id, gig.requested_helper_id]))),
        ]);
        if (claimsResult.error) throw claimsResult.error;
        const counts = new Map<string, number>();
        for (const claim of (claimsResult.data ?? []) as { gig_id: string }[]) counts.set(claim.gig_id, (counts.get(claim.gig_id) ?? 0) + 1);
        if (alive) setPosted(gigs.map((gig) => ({ gig, proposals: counts.get(gig.id) ?? 0, helper: gig.selected_provider_id ? names.get(gig.selected_provider_id) ?? null : null,
          requestedTo: gig.requested_helper_id ? names.get(gig.requested_helper_id) ?? null : null })));

        const savedNonPublicIds = gigs.filter((gig) => gig.status === "saved_non_public").map((gig) => gig.id);
        if (savedNonPublicIds.length === 0) { if (alive) setSentRequests(new Map()); return; }
        const { data: requestRows, error: requestError } = await supabase
          .from("direct_requests").select("*").in("gig_id", savedNonPublicIds).order("created_at", { ascending: false });
        if (requestError) throw requestError;
        const requests = (requestRows ?? []) as DirectRequest[];
        const providerNames = await usernames(supabase, unique(requests.map((row) => row.provider_id)));
        const byGig = new Map<string, SentRequestRow[]>();
        for (const request of requests) {
          const list = byGig.get(request.gig_id) ?? [];
          list.push({ request, providerName: providerNames.get(request.provider_id) ?? null });
          byGig.set(request.gig_id, list);
        }
        if (alive) setSentRequests(byGig);
      } catch { if (alive) setPostedError("Couldn't load your gigs. Check your connection and retry."); }
      finally { if (alive) setPostedLoading(false); }
    }
    void loadPosted();
    return () => { alive = false; };
  }, [user, supabase, postedReload]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    async function loadHelping() {
      try {
        const { data: claimRows, error: claimError } = await supabase.from("claims").select("gig_id,state,offer_amount").eq("provider_id", user!.id);
        if (claimError) throw claimError;
        const claimList = (claimRows ?? []) as { gig_id: string; state: ClaimState; offer_amount?: number | null }[];
        const claims = new Map<string, ClaimState>(claimList.map((claim) => [claim.gig_id, claim.state]));
        const offers = new Map<string, number | null>(claimList.map((claim) => [claim.gig_id, claim.offer_amount ?? null]));

        // Requests addressed to this helper have no claim yet, so they are found by the address itself.
        const orParts = [`selected_provider_id.eq.${user!.id}`, `requested_helper_id.eq.${user!.id}`];
        if (claims.size > 0) orParts.push(`id.in.(${[...claims.keys()].join(",")})`);
        const { data, error } = await supabase
          .from("gigs")
          .select("*, gig_tags(tag:tags(id,name))")
          .or(orParts.join(","))
          .order("created_at", { ascending: false });
        if (error) throw error;
        const gigs = (data as GigWithTags[]) ?? [];
        const names = await usernames(supabase, unique(gigs.map((gig) => gig.poster_id)));
        if (alive) setHelping(gigs.map((gig) => ({ gig, claimState: claims.get(gig.id) ?? null, offer: offers.get(gig.id) ?? null, customer: names.get(gig.poster_id) ?? null })));
      } catch { if (alive) setHelpingError("Couldn't load the gigs you're helping with. Check your connection and retry."); }
      finally { if (alive) setHelpingLoading(false); }
    }
    void loadHelping();
    return () => { alive = false; };
  }, [user, supabase, helpingReload]);

  // Direct requests sent to this helper: a separate table from claims (see SentRequestRow/
  // ReceivedRequestRow above), so they never show up in the gigs query just above and are
  // fetched on their own.
  useEffect(() => {
    if (!user) return;
    let alive = true;
    supabase
      .from("direct_requests").select("*, gig:gigs(*)").eq("provider_id", user.id).order("created_at", { ascending: false })
      .then(async ({ data, error }) => {
        if (error || !alive) return;
        const rows = (data ?? []) as (DirectRequest & { gig: Gig | null })[];
        const withGig = rows.filter((row): row is DirectRequest & { gig: Gig } => row.gig != null);
        const names = await usernames(supabase, unique(withGig.map((row) => row.gig.poster_id)));
        if (alive) setReceivedRequests(withGig.map((row) => ({ request: row, gig: row.gig, posterName: names.get(row.gig.poster_id) ?? null })));
      });
    return () => { alive = false; };
  }, [user, supabase, helpingReload]);

  const disputedIds = [...posted, ...helping].filter((row) => row.gig.status === "disputed").map((row) => row.gig.id).join(",");
  useEffect(() => {
    if (!user || !disputedIds) return;
    let alive = true;
    supabase.from("dispute_settlements").select("*").in("gig_id", disputedIds.split(","))
      .then(({ data, error }) => {
        if (error || !alive) return;
        setSettlements(new Map(((data ?? []) as DisputeSettlement[]).map((row) => [row.gig_id, row])));
      });
    return () => { alive = false; };
  }, [user, supabase, disputedIds, disputeReload]);
  const dispute: DisputeCtx = { settlements, userId: user?.id ?? "", onChanged: () => setDisputeReload((value) => value + 1) };

  async function cancelSavedGig(gigId: string) {
    if (requestBusy) return;
    setRequestBusy(gigId);
    setRequestError(null);
    const { error } = await supabase.rpc("cancel_gig", { p_gig_id: gigId });
    setRequestBusy(null);
    if (error) { setRequestError(rpcActionError(error)); return; }
    setPostedReload((value) => value + 1);
  }

  async function acceptRequest(requestId: string) {
    if (requestBusy) return;
    setRequestBusy(requestId);
    setRequestError(null);
    const { error } = await supabase.rpc("accept_direct_request", { p_request_id: requestId });
    setRequestBusy(null);
    if (error) { setRequestError(rpcActionError(error)); return; }
    setPostedReload((value) => value + 1);
  }

  const [requestMethods, setRequestMethods] = useState<Record<string, string>>({});
  const methodPicks: MethodPicks = { picks: requestMethods, onPick: (requestId, method) => setRequestMethods((current) => ({ ...current, [requestId]: method })) };

  async function respondRequest(requestId: string, interested: boolean) {
    if (requestBusy) return;
    const row = receivedRequests.find((item) => item.request.id === requestId);
    const method = row ? (requestMethods[requestId] ?? defaultPick(row.gig.payment_methods)) : null;
    if (interested && row && paymentPickProblem(row.gig.payment_methods, method)) { setRequestError(paymentPickProblem(row.gig.payment_methods, method)); return; }
    setRequestBusy(requestId);
    setRequestError(null);
    const { error } = await supabase.rpc("respond_direct_request", { p_request_id: requestId, p_interested: interested, p_payment_method: interested ? method : null });
    setRequestBusy(null);
    if (error) { setRequestError(rpcActionError(error)); return; }
    setHelpingReload((value) => value + 1);
  }

  const loading = tab === "posted" ? postedLoading : helpingLoading;
  const error = tab === "posted" ? postedError : helpingError;
  function retry() {
    if (tab === "posted") { setPostedLoading(true); setPostedError(null); setPostedReload((value) => value + 1); }
    else { setHelpingLoading(true); setHelpingError(null); setHelpingReload((value) => value + 1); }
  }

  const tabClass = (active: boolean) => `min-h-11 flex-1 rounded-xl px-3 text-sm font-semibold transition-colors ${active ? "bg-white text-brand-700 shadow-sm" : "text-neutral-500 hover:text-neutral-900"}`;
  const createdGig = created ? posted.find((row) => row.gig.id === created) : undefined;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-2xl font-extrabold">My Gigs</h1>
      {createdGig && <p role="status" className="text-brand-700">Gig successfully {createdGig.gig.status === "draft" ? "saved as a draft" : "posted"}. It appears below under I Need Help.</p>}
      <div role="tablist" aria-label="My Gigs" className="flex gap-1 rounded-2xl bg-neutral-100 p-1">
        <button role="tab" aria-selected={tab === "posted"} onClick={() => setTab("posted")} className={tabClass(tab === "posted")}>I Need Help</button>
        <button role="tab" aria-selected={tab === "helping"} onClick={() => setTab("helping")} className={tabClass(tab === "helping")}>I&apos;m Helping</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error} <button onClick={retry} className="font-medium underline">Retry</button></p>}
      {requestError && <p role="alert" className="text-sm text-red-600">{requestError}</p>}
      <div role="tabpanel" className="space-y-6">
        {loading ? <p className="text-neutral-500">Loading gigs…</p> : error ? null : tab === "posted" ? (
          posted.length === 0
            ? <p className="text-neutral-500">You haven&apos;t posted a gig yet. <Link href="/post" className="touch-link font-medium text-brand-700">Post a gig</Link></p>
            : POSTER_SECTIONS.map(({ key, label }) => {
              const rows = posted.filter((row) => posterSection(row.gig) === key);
              if (rows.length === 0) return null;
              return <section key={key} aria-label={label} className="space-y-2">
                <h2 className="text-sm font-semibold text-neutral-500">{label} ({rows.length})</h2>
                {rows.map((row) => posterCard(row, { sentRequests: sentRequests.get(row.gig.id) ?? [], busy: requestBusy, onCancel: (gigId) => void cancelSavedGig(gigId), onAccept: (requestId) => void acceptRequest(requestId) }, dispute))}
              </section>;
            })
        ) : (
          helping.length === 0 && receivedRequests.length === 0
            ? <p className="text-neutral-500">You haven&apos;t sent any offers or received any requests yet. <Link href="/browse" className="touch-link font-medium text-brand-700">Explore gigs</Link></p>
            : <>
              {receivedRequests.length > 0 && (
                <section aria-label="Direct Requests" className="space-y-2">
                  <h2 className="text-sm font-semibold text-neutral-500">Direct Requests ({receivedRequests.length})</h2>
                  {/* A deck, like the helper-finding screen: one waiting request at a time, swipe or tap to answer, and
                      the next one slides up. Answered requests stay listed underneath as plain cards. */}
                  {(() => {
                    const answer = (requestId: string, interested: boolean) => void respondRequest(requestId, interested);
                    const pending = receivedRequests.filter((row) => row.request.state === "pending");
                    const waiting = [...pending.filter((row) => !setAside.includes(row.request.id)),
                      ...setAside.flatMap((id) => pending.filter((row) => row.request.id === id))];
                    const later = (requestId: string) => setSetAside((current) => [...current.filter((id) => id !== requestId), requestId]);
                    const answered = receivedRequests.filter((row) => row.request.state !== "pending");
                    return <>
                      {waiting.length > 0 && <>
                        <p className="text-center text-sm text-neutral-500">Request 1 of {waiting.length} waiting for your answer</p>
                        {receivedRequestCard(waiting[0], requestBusy, answer, waiting.length > 1 ? later : undefined, methodPicks)}
                      </>}
                      {answered.length > 0 && <>
                        {waiting.length > 0 && <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Answered</h3>}
                        {answered.map((row) => receivedRequestCard(row, requestBusy, answer))}
                      </>}
                    </>;
                  })()}
                </section>
              )}
              {HELPER_SECTIONS.map(({ key, label }) => {
                const rows = helping.filter((row) => helperSection(row.gig, row.claimState, user!.id) === key);
                if (rows.length === 0) return null;
                return <section key={key} aria-label={label} className="space-y-2">
                  <h2 className="text-sm font-semibold text-neutral-500">{label} ({rows.length})</h2>
                  {rows.map((row) => helperCard(row, user!.id, dispute))}
                </section>;
              })}
            </>
        )}
      </div>
    </div>
  );
}

export default function MyGigs() {
  return (
    <AuthGuard>
      <Suspense fallback={<p>Loading gigs…</p>}><MyGigsInner /></Suspense>
    </AuthGuard>
  );
}
