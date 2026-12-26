"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import SelectionChip from "@/components/SelectionChip";
import MapPicker, { type MapPoint } from "@/components/MapPicker";
import { useAuth } from "@/lib/auth-context";
import { createClient } from "@/lib/supabase/client";
import { approximateCoordinates, friendlyError, gigInputError, rememberAuthDestination, setupDestination } from "@/lib/journey";
import { loadJourneyLocation, rememberAreaForAuth, reverseGeocodeGeneralArea } from "@/lib/location";
import { clearGuestDraft, readGuestDraft, saveGuestDraft, type GuestGigDraft } from "@/lib/gig-draft";
import { resolveAreaQuery } from "@/lib/area-lookup";
import { postcodeCandidates } from "@/lib/zip-location";
import type { AreaMatch } from "@/lib/area-search";
import { offeredCategories } from "@/lib/helper-offers";
import { SERVICE_TYPES, categoryIdFor, loadDisabledCategoryIds } from "@/lib/services";
import { categoryIcon } from "@/lib/service-selection";
import { CURRENCY } from "@/lib/money";
import { PRICE_CHOICES, requestUsername, requestableCategories } from "@/lib/helper-request";
import { loadTagCatalog, MAX_GIG_TAGS } from "@/lib/tags";
import { canRepost, repostDraft, repostParam } from "@/lib/repost";
import type { Gig, PriceType, Tag } from "@/lib/database.types";
import Icon from "@/components/Icon";
import PaymentMethodsField from "@/components/PaymentMethodsField";
import { NO_PAYMENT_METHOD, pickableMethods } from "@/lib/payment-methods";

interface CreationRequest {
  p_request_id: string; p_service_type: string; p_title: string; p_description: string;
  p_amount: number; p_price_type: string; p_scheduled_at: string | null;
  p_location_text: string; p_lat: number | null; p_lng: number | null;
  p_photo_url: string | null; p_publish: boolean; p_tag_ids: string[]; p_private_address?: string | null;
  // Set only for a private request to one helper (/post?helper=<username>); absent for a public gig.
  p_requested_helper_id?: string | null;
  // Find Help Profile Swiping v1.0: "Save & Find Helpers Nearby" saves the gig non-public instead
  // of publishing it; absent (or false) for every other submission.
  p_find_helpers?: boolean;
  // ESG-PAY-001: the offered payment methods; at least one unless this is only a draft.
  p_payment_methods?: string[];
}
// The helper a private request is addressed to, as the page knows them.
type RequestedHelper = { id: string; username: string; categories: string[] };
// Reposting a closed gig (/post?repost=<id>): its details prefill this same form.
type RepostLoad = { state: "none" } | { state: "loading" } | { state: "ready"; title: string } | { state: "error"; message: string };
type HelperLookup = { state: "none" } | { state: "loading" } | { state: "ready"; helper: RequestedHelper } | { state: "error"; message: string };
function readPending(key: string): CreationRequest | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return value && typeof value.p_request_id === "string" ? value : null;
  } catch { return null; }
}
function localDate(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function PostGigForm() {
  const supabase = createClient();
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const key = `esg:post:${user?.id ?? "guest"}`;
  const [retained, setRetained] = useState<CreationRequest | null>(() => readPending(key));
  // A retried request keeps its original helper, whatever the address bar says now.
  const helperParam = params.get("helper");
  const helperUsername = requestUsername(helperParam);
  const helperId = retained?.p_requested_helper_id ?? null;
  const [lookup, setLookup] = useState<HelperLookup>(() => helperId || helperUsername ? { state: "loading" }
    : helperParam !== null ? { state: "error", message: "That helper link isn't valid." } : { state: "none" });
  // A gig filled in before signing in comes back once the member is here (lib/gig-draft.ts). Not for a
  // retried request, a repost or a private request, which have their own source.
  const [saved] = useState<GuestGigDraft | null>(() => retained || helperParam !== null || params.get("repost") !== null ? null : readGuestDraft());
  // A request still awaiting confirmation always wins over a repost link.
  const repostRaw = params.get("repost");
  const repostId = retained ? null : repostParam(repostRaw);
  const [repost, setRepost] = useState<RepostLoad>(() => retained ? { state: "none" }
    : repostId ? { state: "loading" } : repostRaw !== null ? { state: "error", message: "That repost link isn't valid." } : { state: "none" });
  const [priceType, setPriceType] = useState<PriceType>((retained?.p_price_type ?? saved?.price_type) === "negotiable" ? "negotiable" : "fixed");
  const [initialLocation] = useState(loadJourneyLocation);
  const [serviceType, setServiceType] = useState<string>(retained?.p_service_type ?? (saved && SERVICE_TYPES.includes(saved.service_type) ? saved.service_type : SERVICE_TYPES[0]));
  const [tagCatalog, setTagCatalog] = useState<Record<string, Tag[]>>({});
  const [disabledCategories, setDisabledCategories] = useState<Set<string>>(new Set());
  const [tagIds, setTagIds] = useState<string[]>(retained?.p_tag_ids ?? saved?.tag_ids ?? []);
  const [title, setTitle] = useState(retained?.p_title ?? saved?.title ?? "");
  const [description, setDescription] = useState(retained?.p_description ?? saved?.description ?? "");
  const [amount, setAmount] = useState(retained ? String(retained.p_amount) : saved?.amount ?? "");
  const [scheduledAt, setScheduledAt] = useState(retained ? localDate(retained.p_scheduled_at) : saved?.scheduled_at ?? "");
  const [locationText, setLocationText] = useState(retained?.p_location_text ?? saved?.location_text ?? (initialLocation.text || params.get("loc") || ""));
  const [coordinates, setCoordinates] = useState({ lat: retained?.p_lat ?? saved?.lat ?? initialLocation.lat, lng: retained?.p_lng ?? saved?.lng ?? initialLocation.lng });
  const [privateAddress, setPrivateAddress] = useState(retained?.p_private_address ?? saved?.private_address ?? "");
  const [paymentMethods, setPaymentMethods] = useState<string[]>(() => pickableMethods(retained?.p_payment_methods ?? saved?.payment_methods));
  const [photo, setPhoto] = useState<File | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);

  // Postcode/area suggestions plus a draggable map pin, same lookup /location and
  // find-helper use, so the gig's location can be confirmed and fine-tuned instead
  // of typed blind. Free text without a match is still accepted: gigInputError only
  // requires non-empty text, so a neighborhood the lookup can't find still posts.
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [locationSearching, setLocationSearching] = useState(false);
  const [locationChoices, setLocationChoices] = useState<AreaMatch[]>([]);
  const locationRequest = useRef(0);
  const locationResolvedText = useRef<string | null>(null);

  // Collapsed to a one-line summary once a location is set, same as AreaPicker (/location,
  // find-helper, Browse), so the input, suggestions and map don't stay open permanently. A
  // repost or a retained request can fill locationText in asynchronously after mount; the
  // effect below still collapses the first time that happens without fighting a later
  // manual "Update location" click.
  const [locationExpanded, setLocationExpanded] = useState(!locationText);
  const syncedInitialLocation = useRef(Boolean(locationText));

  useEffect(() => {
    if (syncedInitialLocation.current || !locationText) return;
    syncedInitialLocation.current = true;
    setLocationExpanded(false);
  }, [locationText]);

  useEffect(() => {
    const text = locationText.trim();
    if (text.length < 3 || text === locationResolvedText.current) { setLocationChoices([]); return; }
    const postcode = postcodeCandidates(text).length > 0;
    const request = ++locationRequest.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLocationSearching(true);
      setLocationNotice(null);
      try {
        const result = await resolveAreaQuery(text, controller.signal);
        if (request !== locationRequest.current) return;
        if (result.kind === "single") {
          locationResolvedText.current = result.area.areaLabel;
          setLocationText(result.area.areaLabel);
          setCoordinates({ lat: result.area.lat, lng: result.area.lng });
          setLocationChoices([]);
          setLocationExpanded(false);
        } else if (result.kind === "choices") {
          setLocationChoices(result.choices);
        } else {
          setLocationChoices([]);
          if (postcode) setLocationNotice("Couldn't find that postcode. Check it, add the country, or enter it as typed.");
        }
      } catch {
        if (request === locationRequest.current) {
          setLocationChoices([]);
          setLocationNotice("Couldn't search for that place right now. You can still continue with what you typed.");
        }
      } finally {
        if (request === locationRequest.current) setLocationSearching(false);
      }
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [locationText]);

  function chooseLocationMatch(match: AreaMatch) {
    locationRequest.current++;
    locationResolvedText.current = match.areaLabel;
    setLocationText(match.areaLabel);
    setCoordinates({ lat: match.lat, lng: match.lng });
    setLocationChoices([]);
    setLocationNotice(null);
    setLocationExpanded(false);
  }

  async function pinMoved(point: MapPoint) {
    const request = ++locationRequest.current;
    setCoordinates(point);
    try {
      const label = await reverseGeocodeGeneralArea(point.lat, point.lng);
      if (label && request === locationRequest.current) { locationResolvedText.current = label; setLocationText(label); setLocationExpanded(false); }
    } catch { /* keep the existing label: the pin's coordinates are authoritative */ }
  }

  function useMyLocation() {
    if (locating) return;
    setLocationNotice(null);
    if (!navigator.geolocation) { setLocationNotice("Geolocation isn't available in this browser. Enter an area manually."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(async (position) => {
      const request = ++locationRequest.current;
      try {
        const approx = approximateCoordinates(position.coords.latitude, position.coords.longitude) as { lat: number; lng: number };
        setCoordinates(approx);
        const label = await reverseGeocodeGeneralArea(approx.lat, approx.lng);
        if (label && request === locationRequest.current) { locationResolvedText.current = label; setLocationText(label); setLocationExpanded(false); }
        else if (!label) setLocationNotice("Couldn't determine your area automatically. Enter it manually.");
      } catch {
        setLocationNotice("Couldn't determine your area automatically. Enter it manually.");
      } finally { setLocating(false); }
    }, () => { setLocationNotice("We couldn't access your location. Enter your area manually."); setLocating(false); },
    { timeout: 10000, maximumAge: 60000 });
  }
  const input = "w-full rounded-xl border border-neutral-300 px-3 py-2";

  useEffect(() => {
    if (!helperId && !helperUsername) return;
    let active = true;
    const base = supabase.from("public_profiles").select("id,username");
    (helperId ? base.eq("id", helperId) : base.eq("username", helperUsername!)).maybeSingle().then(async ({ data, error: lookupError }) => {
      if (!active) return;
      const row = data as { id: string; username: string } | null;
      if (lookupError) { setLookup({ state: "error", message: "Couldn't load that helper. Check your connection and try again." }); return; }
      if (!row) { setLookup({ state: "error", message: "That helper couldn't be found." }); return; }
      if (row.id === user?.id) { setLookup({ state: "error", message: "You can't send a request to yourself." }); return; }
      const categories = requestableCategories(await offeredCategories(supabase, row.id), SERVICE_TYPES);
      if (!active) return;
      if (categories.length === 0) { setLookup({ state: "error", message: `@${row.username} hasn't listed a service you can request yet.` }); return; }
      setLookup({ state: "ready", helper: { id: row.id, username: row.username, categories } });
      // The helper only does what they offer: start on the category that was searched for, if any.
      const wanted = params.get("category") ?? "";
      setServiceType((current) => retained ? current : categories.includes(wanted) ? wanted : categories.includes(current) ? current : categories[0]);
    }, () => { if (active) setLookup({ state: "error", message: "Couldn't load that helper. Check your connection and try again." }); });
    return () => { active = false; };
    // The helper is looked up once per link; the retained request only supplies the id at load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, helperId, helperUsername]);

  useEffect(() => {
    if (!repostId) return;
    let active = true;
    (async () => {
      try {
        const { data, error: loadError } = await supabase.from("gigs").select("*, gig_tags(tag_id)").eq("id", repostId).maybeSingle();
        if (!active) return;
        if (loadError) { setRepost({ state: "error", message: "Couldn't load that gig. Check your connection and try again." }); return; }
        const gig = data as (Gig & { gig_tags: { tag_id: string }[] | null }) | null;
        if (!gig) { setRepost({ state: "error", message: "That gig couldn't be found." }); return; }
        if (gig.poster_id !== user!.id) { setRepost({ state: "error", message: "You can only repost your own gigs." }); return; }
        if (!canRepost(gig, user!.id)) { setRepost({ state: "error", message: "Only a cancelled or completed gig can be reposted." }); return; }
        const { data: addressRow } = await supabase.from("gig_private_locations").select("address_text").eq("gig_id", repostId).maybeSingle();
        if (!active) return;
        const draft = repostDraft(gig, (addressRow as { address_text: string } | null)?.address_text);
        setTitle(draft.title);
        setDescription(draft.description);
        setAmount(draft.amount);
        if (draft.locationText) { setLocationText(draft.locationText); setCoordinates({ lat: draft.lat, lng: draft.lng }); }
        setPrivateAddress(draft.privateAddress);
        setUploadedPhoto(draft.photoUrl);
        // The new gig starts from the same offered methods; they can be changed here, before it is posted.
        setPaymentMethods(pickableMethods((gig as Gig).payment_methods));
        // A private request keeps the helper's own categories; otherwise copy the category and its tags.
        if (!helperUsername && SERVICE_TYPES.includes(draft.serviceType)) { setServiceType(draft.serviceType); setTagIds(draft.tagIds); }
        setRepost({ state: "ready", title: gig.title });
      } catch {
        if (active) setRepost({ state: "error", message: "Couldn't load that gig. Check your connection and try again." });
      }
    })();
    return () => { active = false; };
    // Loaded once per link; helperUsername only decides whether the category is copied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, repostId]);

  useEffect(() => {
    let active = true;
    loadTagCatalog(supabase).then((catalog) => { if (active) setTagCatalog(catalog); }).catch(() => {});
    loadDisabledCategoryIds(supabase).then((ids) => {
      if (!active) return;
      setDisabledCategories(ids);
      // A saved or default category that has since been turned off moves to the first one still open.
      const open = SERVICE_TYPES.filter((name) => !ids.has(categoryIdFor(name) ?? ""));
      setServiceType((current) => (ids.has(categoryIdFor(current) ?? "") && open.length > 0 ? open[0] : current));
    }).catch(() => {});
    return () => { active = false; };
  }, [supabase]);

  function toggleTag(id: string) {
    setTagIds((current) => current.includes(id) ? current.filter((item) => item !== id)
      : current.length >= MAX_GIG_TAGS ? current : [...current, id]);
  }

  async function submit(mode: "draft" | "publish" | "find_helpers") {
    if (pending.current) return;
    setError(null);
    if (lookup.state === "loading" || lookup.state === "error") return;
    // Save & Find Helpers Nearby validates like a full submission (same as Post Gig), not like a
    // draft -- only Draft is allowed to be incomplete.
    const requiresFullSubmission = mode !== "draft";
    if (!retained) {
      const invalid = gigInputError(title, description, amount, scheduledAt, locationText, requiresFullSubmission);
      if (invalid) { setError(invalid); return; }
      // A draft may have no payment method; anything that goes to helpers needs at least one.
      if (requiresFullSubmission && paymentMethods.length === 0) { setError(NO_PAYMENT_METHOD); return; }
    }
    if (!user) {
      // Posting needs an account, filling in the form does not: keep what was typed, then sign in.
      const coords = approximateCoordinates(coordinates.lat, coordinates.lng);
      const kept = saveGuestDraft({ request_id: crypto.randomUUID(), service_type: serviceType, title, description, amount,
        price_type: priceType, scheduled_at: scheduledAt, location_text: locationText, lat: coords.lat, lng: coords.lng,
        private_address: privateAddress, tag_ids: tagIds, payment_methods: paymentMethods, had_photo: photo !== null, helper_pick: null });
      if (!kept) { setError("Browser storage is unavailable. Enable site storage so your gig is kept while you sign in."); return; }
      rememberAreaForAuth();
      if (mode === "find_helpers") { router.push("/post/find-helpers?draft=1"); return; }
      rememberAuthDestination("/post");
      router.push(`/auth/sign-in?next=${encodeURIComponent("/post")}`);
      return;
    }
    pending.current = true; setSubmitting(true);
    try {
      let request = retained;
      if (!request) {
        let photoUrl = uploadedPhoto;
        if (photo && !photoUrl) {
          if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 5 * 1024 * 1024) {
            setError("Choose a JPG, PNG or WebP image smaller than 5 MB."); return;
          }
          const path = `${user!.id}/${crypto.randomUUID()}`;
          const { error } = await supabase.storage.from("gig-photos").upload(path, photo);
          if (error) { setError("Photo upload failed. Check your connection and try again."); return; }
          photoUrl = supabase.storage.from("gig-photos").getPublicUrl(path).data.publicUrl;
          setUploadedPhoto(photoUrl);
        }
        const coords = approximateCoordinates(coordinates.lat, coordinates.lng);
        request = { p_request_id: crypto.randomUUID(), p_service_type: serviceType,
          p_title: title.trim(), p_description: description.trim(), p_amount: Number(amount),
          p_price_type: priceType, p_scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          p_location_text: locationText.trim(), p_lat: coords.lat, p_lng: coords.lng,
          p_photo_url: photoUrl, p_publish: mode === "publish", p_tag_ids: tagIds,
          p_private_address: privateAddress.trim() || null, p_payment_methods: paymentMethods,
          ...(requestedHelper ? { p_requested_helper_id: requestedHelper.id } : {}),
          ...(mode === "find_helpers" ? { p_find_helpers: true } : {}) };
        // Preserve the request before sending. Ambiguous network failures reuse this ID/payload.
        try { sessionStorage.setItem(key, JSON.stringify(request)); } catch {
          setError("Browser storage is unavailable. Enable site storage before posting so retries stay safe."); return;
        }
        setRetained(request);
      }
      const { data, error } = await supabase.rpc("create_gig", request);
      if (error || !data) {
        // Known validation failures cannot have committed: let the user correct the form.
        if (error?.code === "22023") { sessionStorage.removeItem(key); setRetained(null); }
        throw error ?? new Error("Missing creation response");
      }
      sessionStorage.removeItem(key);
      clearGuestDraft();
      router.replace(
        data.status === "draft" ? `/my-gigs?created=${encodeURIComponent(data.id)}`
          : data.status === "saved_non_public" ? `/post/find-helpers?gig=${encodeURIComponent(data.id)}`
          : `/gigs/${encodeURIComponent(data.id)}`
      );
    } catch (error) {
      setError(friendlyError(error, requestedHelper
        ? "We couldn't confirm whether your request was saved. Retry this same request to safely check without creating another one."
        : "We couldn't confirm whether your gig was saved. Retry this same request to safely check without creating another gig."));
    } finally { pending.current = false; setSubmitting(false); }
  }
  const requestedHelper = lookup.state === "ready" ? lookup.helper : null;
  const categoryChoices = (requestedHelper ? requestedHelper.categories : SERVICE_TYPES).filter((name) => !disabledCategories.has(categoryIdFor(name) ?? ""));
  if (lookup.state === "error") {
    return <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-extrabold">Post a Gig</h1>
      <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{lookup.message}</p>
      <Link href="/find-helper" className="touch-link block text-sm font-medium text-brand-700">← Back to Find a Helper</Link>
      <Link href="/post" className="touch-link block text-sm font-medium text-brand-700">Post a public gig instead</Link>
    </div>;
  }
  if (lookup.state === "loading") return <p className="text-neutral-500">Loading the helper…</p>;
  if (repost.state === "error") {
    return <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-extrabold">Repost a gig</h1>
      <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{repost.message}</p>
      <Link href="/my-gigs" className="touch-link block text-sm font-medium text-brand-700">← Back to My Gigs</Link>
      <Link href="/post" className="touch-link block text-sm font-medium text-brand-700">Post a new gig from scratch</Link>
    </div>;
  }
  if (repost.state === "loading") return <p className="text-neutral-500">Loading the gig…</p>;
  return <div className="mx-auto max-w-lg space-y-4">
    <h1 className="text-2xl font-extrabold">{requestedHelper ? `Post a Gig for @${requestedHelper.username}` : "Post a Gig"}</h1>
    {requestedHelper && (
      <div role="note" className="space-y-1 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm text-brand-900">
        <p><strong>Private request.</strong> Only @{requestedHelper.username} will see it, and it isn&apos;t posted publicly or shown in Browse.</p>
        {!retained && <Link href="/post" className="touch-link font-medium underline">Post a public gig instead</Link>}
      </div>
    )}
    {repost.state === "ready" && (
      <div role="note" className="space-y-1 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 text-sm text-brand-900">
        <p><strong>Reposting &ldquo;{repost.title}&rdquo; as a new gig.</strong> The details are copied below. Choose a new date and check everything before you post. The original gig stays as it is.</p>
        {!requestedHelper && <p>The repost is a regular gig that every helper can see.</p>}
      </div>
    )}
    {saved && !retained && <p role="status" className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-900">
      Your gig is back as you left it.{saved.had_photo ? " Add your photo again: it can't be kept while you sign in." : ""}
    </p>}
    {retained && <p role="status">A previous request is awaiting confirmation. Retry it to check the saved gig safely.</p>}
    <fieldset disabled={submitting || !!retained} className="space-y-4">
      <div role="radiogroup" aria-labelledby="category-label">
        <p id="category-label" className="text-sm font-medium">Choose a category</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {categoryChoices.map((item, index) => <SelectionChip key={item} role="radio" icon={categoryIcon(categoryIdFor(item) ?? "")}
            selected={serviceType === item} tabIndex={serviceType === item ? 0 : -1}
            onClick={() => { setServiceType(item); setTagIds([]); }}
            onKeyDown={(event) => {
              const direction = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
              if (direction === undefined) return;
              event.preventDefault();
              const next = (index + direction + categoryChoices.length) % categoryChoices.length;
              setServiceType(categoryChoices[next]);
              setTagIds([]);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
            }}>{item}</SelectionChip>)}
        </div>
      </div>
      {(tagCatalog[serviceType]?.length ?? 0) > 0 && (
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium">Tags (optional, up to {MAX_GIG_TAGS})</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {tagCatalog[serviceType].map((tag) => (
              <SelectionChip key={tag.id} selected={tagIds.includes(tag.id)} onClick={() => toggleTag(tag.id)}>{tag.name}</SelectionChip>
            ))}
          </div>
        </fieldset>
      )}
      <label className="block">Gig Title<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={input} /></label>
      <label className="block">Brief Description<textarea required maxLength={100} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={input} /></label>
      <label className="block">Photo (optional)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { setPhoto(e.target.files?.[0] ?? null); setUploadedPhoto(null); }} /></label>
      {uploadedPhoto && !photo && repost.state === "ready" && <p className="text-sm text-neutral-500">The original photo will be reused. Choose a file to replace it.</p>}
      <label className="block">Budget ({CURRENCY})<input type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} className={input} /></label>
      {(
        <div role="radiogroup" aria-labelledby="pricing-label">
          <p id="pricing-label" className="text-sm font-medium">Pricing</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRICE_CHOICES.map((choice) => <SelectionChip key={choice.value} role="radio" selected={priceType === choice.value}
              tabIndex={priceType === choice.value ? 0 : -1} onClick={() => setPriceType(choice.value)}
              onKeyDown={(event) => {
                if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
                event.preventDefault();
                const other = PRICE_CHOICES.find((item) => item.value !== choice.value)!;
                setPriceType(other.value);
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[PRICE_CHOICES.indexOf(other)]?.focus();
              }}>{choice.label}</SelectionChip>)}
          </div>
          <p className="mt-1 text-sm text-neutral-500">{requestedHelper ? PRICE_CHOICES.find((choice) => choice.value === priceType)!.hint : PRICE_CHOICES.find((choice) => choice.value === priceType)!.publicHint}</p>
        </div>
      )}
      <PaymentMethodsField selected={paymentMethods} onChange={setPaymentMethods} />
      <label className="block">Expected Date/Time<input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className={input} /></label>
      {!locationExpanded ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-300 bg-white px-3 py-2.5">
          <p className="text-sm text-neutral-700"><Icon name="pin" className="inline h-4 w-4 align-text-bottom" /> {locationText}</p>
          <button type="button" onClick={() => setLocationExpanded(true)}
            className="shrink-0 text-sm font-medium text-brand-700 hover:underline">
            Update location
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="post-location" className="block text-sm">Approximate Location</label>
            {locationText && (
              <button type="button" onClick={() => setLocationExpanded(false)}
                className="text-sm font-medium text-neutral-500 hover:underline">
                Cancel
              </button>
            )}
          </div>
          <input id="post-location" maxLength={200} value={locationText}
            onChange={(e) => { locationResolvedText.current = null; setLocationText(e.target.value); setCoordinates({ lat: null, lng: null }); }}
            className={input} />
          {locationSearching && <p role="status" className="text-sm text-neutral-500">Searching…</p>}
          {locationChoices.length > 0 && (
            <ul aria-label="Matching areas" className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
              {locationChoices.map((match) => (
                <li key={`${match.label}|${match.lat}|${match.lng}`}>
                  <button type="button" onClick={() => chooseLocationMatch(match)} className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-neutral-50">{match.areaLabel}</button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={useMyLocation} className="text-sm font-medium text-brand-700">{locating ? "Locating…" : <><Icon name="pin" className="inline h-4 w-4 align-text-bottom" /> Use my current location</>}</button>
          {locationNotice && <p role="status" className="text-sm text-neutral-600">{locationNotice}</p>}
          {coordinates.lat != null && coordinates.lng != null && (
            <div className="space-y-2">
              <MapPicker lat={coordinates.lat} lng={coordinates.lng} onPick={(point) => { void pinMoved(point); }} />
              <p className="text-xs text-neutral-500">Drag the pin to fine-tune the approximate area.</p>
            </div>
          )}
        </>
      )}
      <p className="text-sm text-neutral-500">Use a neighborhood, ZIP or city here. This is what everyone can see. Coordinates, if collected, are rounded to a general area.</p>
      <label className="block">Exact address (optional, private)<input maxLength={300} autoComplete="street-address" value={privateAddress} onChange={(e) => setPrivateAddress(e.target.value)} className={input} /></label>
      <p className="text-sm text-neutral-500">Only you and the helper you accept can see this. It is never shown on the gig page to anyone else.</p>
    </fieldset>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    <div className="flex flex-wrap gap-3">
      {!retained && <button onClick={() => void submit("draft")} disabled={submitting} className="flex-1 rounded-xl border py-2.5 disabled:opacity-60">Save as Draft</button>}
      {/* Find Help Profile Swiping v1.0: only for an ordinary public gig -- a private request to
          one named helper (/post?helper=<username>) already has its own addressed flow. */}
      {!retained && !requestedHelper && (
        <button onClick={() => void submit("find_helpers")} disabled={submitting} className="flex-1 rounded-xl border border-brand-600 py-2.5 text-brand-700 disabled:opacity-60">
          {submitting ? "Saving…" : "Save & Find Helpers Nearby"}
        </button>
      )}
      <button onClick={() => void submit("publish")} disabled={submitting} className="flex-1 rounded-xl bg-brand-600 py-2.5 text-white disabled:opacity-60">{submitting ? (requestedHelper ? "Sending…" : "Posting…") : retained ? "Retry previous request" : requestedHelper ? "Send request" : "Post Gig"}</button>
    </div>
  </div>;
}

// Anyone can fill in the gig form; an account is asked for only when they post, save it or pick a
// helper. A private request to one helper, or a repost of one of your own gigs, needs the account first.
function PostGate() {
  const { user, loading, profile, profileLoading, profileError, refreshProfile } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const needsAccount = params.has("helper") || params.has("repost");
  const here = `/post${params.size ? `?${params.toString()}` : ""}`;
  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (!needsAccount) return;
      rememberAreaForAuth();
      router.replace(`/auth/sign-in?next=${encodeURIComponent(here)}`);
    } else if (!profileLoading && profile && !profile.onboarding_completed_at) router.replace(setupDestination(here));
  }, [loading, user, profileLoading, profile, needsAccount, here, router]);
  if (loading || (!user && needsAccount)) return <div className="p-8 text-center text-neutral-500">Loading…</div>;
  if (user) {
    if (profileError && !profile) return <div role="alert">{profileError} <button onClick={() => void refreshProfile().catch(() => {})}>Retry</button></div>;
    if (!profile || !profile.onboarding_completed_at) return <p>Loading your profile…</p>;
  }
  return <PostGigForm />;
}
export default function PostGig() { return <Suspense fallback={<p>Loading posting form…</p>}><PostGate /></Suspense>; }
