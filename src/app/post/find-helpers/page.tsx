"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import AuthGuard from "@/components/AuthGuard";
import ProviderCard, { type ProviderStats } from "@/components/ProviderCard";
import FullProviderView from "@/components/FullProviderView";
import RadiusSlider from "@/components/RadiusSlider";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { friendlyError, rememberAuthDestination, rpcActionError, setupDestination } from "@/lib/journey";
import { clearGuestDraft, draftToRequest, readGuestDraft, saveGuestDraft, type GuestGigDraft } from "@/lib/gig-draft";
import { formatMoney } from "@/lib/money";
import { priceLabel } from "@/lib/helper-request";
import { haversineKm, rememberAreaForAuth } from "@/lib/location";
import { withProfileTags } from "@/lib/tags";
import { helpersInCategory } from "@/lib/helper-offers";
import { categoryIdFor } from "@/lib/services";
import { loadSkippedProviderIds, markProviderSkipped } from "@/lib/swipe";
import type { Gig, PublicProfileWithTags } from "@/lib/database.types";

const DEFAULT_RADIUS_KM = 10;
const DRAFT_DECK = "/post/find-helpers?draft=1";

// The gig as the deck needs it (title, category, budget, pricing, place), taken from the details a
// visitor filled in before signing in. It has no id: nothing is saved until they pick a helper.
function draftAsGig(draft: GuestGigDraft): Gig {
  return { id: "draft", title: draft.title.trim(), service_type: draft.service_type, amount: Number(draft.amount),
    price_type: draft.price_type, lat: draft.lat, lng: draft.lng } as unknown as Gig;
}

// Find Help Profile Swiping v1.0: the poster's swipe deck for a gig just saved via "Save & Find
// Helpers Nearby" (/post?gig=<id> sets the status to saved_non_public; this page is reached
// only from there, or from My Gigs' "Resume Finding Helpers"). One provider shown at a time
// ("Profile 1 of N", matching the spec's own mockup), not a scrollable list like Browse's gig
// deck -- a deliberately different layout for a deliberately different feature.
function FindHelpersInner() {
  const supabase = createClient();
  const params = useSearchParams();
  const router = useRouter();
  const { user, profile } = useAuth();
  // ?draft=1: a gig filled in before signing in. Helpers can be browsed, but sending the gig to one
  // (or opening their profile) needs an account, so that is where sign-in is asked for.
  const draftMode = params.get("draft") === "1";
  const gigId = draftMode ? null : params.get("gig");
  const [draft] = useState<GuestGigDraft | null>(() => draftMode ? readGuestDraft() : null);
  const skipKey = gigId ?? "draft";

  const [gig, setGig] = useState<Gig | null>(() => draft ? draftAsGig(draft) : null);
  const [gigError, setGigError] = useState<string | null>(draftMode && !draft ? "Your gig details weren't kept on this device. Start again from Post a Gig." : null);
  const [loading, setLoading] = useState(!!gigId || (draftMode && !!draft));
  const [error, setError] = useState<string | null>(null);
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS_KM);
  const [providers, setProviders] = useState<(PublicProfileWithTags & { distanceKm?: number })[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [stats, setStats] = useState<Map<string, ProviderStats>>(new Map());
  const [skippedIds, setSkippedIds] = useState<string[]>(() => draftMode || gigId ? loadSkippedProviderIds(skipKey) : []);
  const [viewing, setViewing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sentTo = params.get("sent");
  const [toast, setToast] = useState<string | null>(() => sentTo && /^[A-Za-z0-9_]{1,40}$/.test(sentTo) ? `Gig sent to @${sentTo}.` : null);
  const [toastIsError, setToastIsError] = useState(false);
  const materializing = useRef(false);

  useEffect(() => {
    // No gig id at all is a render-time fact (the URL), not something fetched -- handled
    // directly in the JSX below instead of round-tripping through state.
    if (!gigId) return;
    let active = true;
    Promise.resolve(supabase.from("gigs").select("*").eq("id", gigId).maybeSingle())
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) { setGigError("Couldn't find that gig."); setLoading(false); return; }
        const row = data as Gig;
        if (row.status !== "saved_non_public") {
          setGigError("This gig is no longer open for finding helpers.");
          setLoading(false);
          return;
        }
        setGig(row);
      }).catch(() => { if (active) { setGigError("Couldn't find that gig."); setLoading(false); } });
    return () => { active = false; };
  }, [supabase, gigId]);

  useEffect(() => {
    if (!gig || (!user && !draftMode)) return;
    let active = true;
    // Fetching from Supabase (an external system) on gig/radius change, not deriving state
    // from props already available this render -- the lint rule can't tell those apart.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    Promise.all([
      helpersInCategory(supabase, gig.service_type, user?.id),
      draftMode ? Promise.resolve({ data: [], error: null })
        : supabase.from("direct_requests").select("provider_id").eq("gig_id", gig.id).in("state", ["pending", "interested"]),
    ]).then(async ([profiles, requestsRes]) => {
      if (requestsRes.error) throw requestsRes.error;
      // Avoid re-contacting a provider who already has an active request on this gig (spec
      // section 9) -- excluded here, server-side, so it holds even in a brand-new session,
      // not just via the client-only skip list below.
      const alreadyRequested = new Set((requestsRes.data as { provider_id: string }[] | null ?? []).map((row) => row.provider_id));
      const eligible = profiles.filter((profile) => !alreadyRequested.has(profile.id));
      return withProfileTags(supabase, eligible);
    }).then((rows) => {
      if (!active) return;
      const located = gig.lat != null && gig.lng != null;
      const withDistance = rows
        .map((profile) => ({
          ...profile,
          distanceKm: located && profile.public_lat != null && profile.public_lng != null
            ? haversineKm(gig.lat!, gig.lng!, profile.public_lat, profile.public_lng) : undefined,
        }))
        .filter((profile) => !located || profile.distanceKm == null || profile.distanceKm <= radiusKm)
        .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
      setProviders(withDistance);
      setTotalCount(withDistance.length);
      setLoading(false);
    }, () => {
      if (!active) return;
      setError("Couldn't load nearby helpers. Please refresh and try again.");
      setLoading(false);
    });
    return () => { active = false; };
  }, [supabase, gig, user, radiusKm, draftMode]);

  useEffect(() => {
    if (providers.length === 0) return;
    let active = true;
    Promise.all(providers.map((profile) => supabase.rpc("get_public_stats", { p_profile_id: profile.id })))
      .then((results) => {
        if (!active) return;
        const next = new Map<string, ProviderStats>();
        results.forEach((result, index) => {
          const row = (result.data as { gigs_worked_count: number; wom_percentage: number | null }[] | null)?.[0];
          next.set(providers[index].id, { gigsWorkedCount: row?.gigs_worked_count ?? 0, womPercentage: row?.wom_percentage ?? null });
        });
        setStats(next);
      }).catch(() => {});
    return () => { active = false; };
  }, [supabase, providers]);

  const remaining = useMemo(() => providers.filter((profile) => !skippedIds.includes(profile.id)), [providers, skippedIds]);
  const current = remaining[0] ?? null;

  // Back from signing in with the gig still only on this device: save it as a gig that is not public
  // yet (the same call as Save & Find Helpers Nearby), send it to the helper picked before the
  // sign-in, and carry on in the normal deck. The request id was made when the draft was saved.
  useEffect(() => {
    if (!draftMode || !draft || !user || !profile || materializing.current) return;
    if (!profile.onboarding_completed_at) { router.replace(setupDestination(DRAFT_DECK)); return; }
    materializing.current = true;
    void (async () => {
      const { data, error: createError } = await supabase.rpc("create_gig", draftToRequest(draft));
      if (createError || !data) {
        materializing.current = false;
        setGig(null);
        setGigError(friendlyError(createError, "We couldn't save your gig. Go back to Post a Gig and try again."));
        return;
      }
      clearGuestDraft();
      let sent = "";
      if (draft.helper_pick) {
        const { error: sendError } = await supabase.rpc("send_direct_request", { p_gig_id: data.id, p_provider_id: draft.helper_pick.id });
        if (!sendError) sent = `&sent=${draft.helper_pick.username}`;
      }
      router.replace(`/post/find-helpers?gig=${encodeURIComponent(data.id)}${sent}`);
    })();
  }, [draftMode, draft, user, profile, supabase, router]);

  function requireSignIn(provider: PublicProfileWithTags) {
    if (!draft) return;
    const kept = saveGuestDraft({ ...draft, helper_pick: { id: provider.id, username: provider.username } });
    if (!kept) { setToastIsError(true); setToast("Browser storage is unavailable. Enable site storage so your gig is kept while you sign in."); return; }
    rememberAreaForAuth();
    rememberAuthDestination(DRAFT_DECK);
    router.push(`/auth/sign-in?next=${encodeURIComponent(DRAFT_DECK)}`);
  }

  function skip(providerId: string) {
    if (!gigId && !draftMode) return;
    markProviderSkipped(skipKey, providerId);
    setSkippedIds((ids) => [...ids, providerId]);
    if (viewing === providerId) setViewing(null);
  }

  async function sendGig(providerId: string) {
    if (!gig || sending) return;
    setSending(true);
    const { error } = await supabase.rpc("send_direct_request", { p_gig_id: gig.id, p_provider_id: providerId });
    setSending(false);
    if (error) {
      setToastIsError(true);
      setToast(rpcActionError(error));
      return;
    }
    if (!gigId) return;
    markProviderSkipped(gigId, providerId);
    setSkippedIds((ids) => [...ids, providerId]);
    setViewing(null);
    setToastIsError(false);
    const name = providers.find((p) => p.id === providerId)?.username;
    setToast(name ? `Gig sent to @${name}.` : "Gig sent.");
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  if ((!gigId && !draftMode) || gigError) {
    return <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-extrabold">Find Helpers Nearby</h1>
      <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{gigError ?? "No gig was specified."}</p>
      {draftMode ? <Link href="/post" className="touch-link block text-sm font-medium text-brand-700">← Back to Post a Gig</Link>
        : <Link href="/my-gigs" className="touch-link block text-sm font-medium text-brand-700">← Back to My Gigs</Link>}
    </div>;
  }
  if (!gig) return <p className="text-neutral-500">Loading…</p>;
  if (draftMode && user) return <p className="text-neutral-500">Saving your gig…</p>;

  const viewingProfile = viewing ? remaining.find((p) => p.id === viewing) ?? null : null;

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div className="sticky top-0 z-10 -mx-4 space-y-1 border-b border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:px-4">
        <h1 className="text-2xl font-extrabold">{gig.title}</h1>
        <p className="text-sm text-neutral-600">{gig.service_type} · {formatMoney(gig.amount)} · {priceLabel(gig.price_type)} · {radiusKm} km radius</p>
      </div>

      <div className="max-w-xs"><RadiusSlider valueKm={radiusKm} onChange={setRadiusKm} id="find-helpers-radius" /></div>

      {loading && <p className="text-neutral-500">Loading nearby helpers…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && totalCount === 0 && (
        <p className="text-neutral-500">{categoryIdFor(gig.service_type)
          ? `No helpers found for ${gig.service_type} yet. Try widening the radius.`
          : `${gig.service_type} is an older category, so helpers can't be matched to it. Post this gig again under a current category.`}</p>
      )}
      {!loading && !error && totalCount > 0 && !current && (
        <p className="text-neutral-500">That&apos;s everyone nearby for now. Check My Gigs to see who you&apos;ve sent this to, or widen the radius above.</p>
      )}
      {current && (
        <>
          <p className="text-center text-sm text-neutral-500">Profile {totalCount - remaining.length + 1} of {totalCount}</p>
          <ProviderCard
            key={current.id}
            profile={current}
            category={gig.service_type}
            distanceKm={current.distanceKm}
            stats={stats.get(current.id) ?? null}
            onView={() => draftMode ? requireSignIn(current) : setViewing(current.id)}
            onSendGig={() => draftMode ? requireSignIn(current) : void sendGig(current.id)}
            onSkip={() => skip(current.id)}
          />
        </>
      )}

      {viewingProfile && (
        <FullProviderView
          profile={viewingProfile}
          category={gig.service_type}
          distanceKm={viewingProfile.distanceKm}
          stats={stats.get(viewingProfile.id) ?? null}
          disabled={sending}
          onClose={() => setViewing(null)}
          onSendGig={() => void sendGig(viewingProfile.id)}
          onSkip={() => skip(viewingProfile.id)}
        />
      )}

      {toast && (
        <div role="status" className={`fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-xl px-4 py-3 text-center text-sm font-medium text-white shadow-lg ${toastIsError ? "bg-red-600" : "bg-neutral-900"}`}>
          {toast}
        </div>
      )}

      {draftMode
        ? <Link href="/post" className="touch-link block text-center text-sm font-medium text-brand-700">← Back to the gig form</Link>
        : <Link href="/my-gigs" className="touch-link block text-center text-sm font-medium text-brand-700">Done for now — go to My Gigs</Link>}
    </div>
  );
}

function FindHelpersEntry() {
  const params = useSearchParams();
  const { loading } = useAuth();
  if (params.get("draft") === "1") return loading ? <p>Loading…</p> : <FindHelpersInner />;
  return <AuthGuard><FindHelpersInner /></AuthGuard>;
}

export default function FindHelpersForGig() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <FindHelpersEntry />
    </Suspense>
  );
}
