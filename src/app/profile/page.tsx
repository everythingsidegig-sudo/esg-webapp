"use client";

import Link from "next/link";
import AuthGuard from "@/components/AuthGuard";
import LogoutButton from "@/components/LogoutButton";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { createClient } from "@/lib/supabase/client";
import { approximateCoordinates, friendlyError } from "@/lib/journey";
import { LOCATION_KEY, reverseGeocodeGeneralArea } from "@/lib/location";
import { resolveAreaQuery } from "@/lib/area-lookup";
import { postcodeCandidates } from "@/lib/zip-location";
import type { AreaMatch } from "@/lib/area-search";
import { formatMoney } from "@/lib/money";
import type { Profile as ProfileRow } from "@/lib/database.types";
import Icon from "@/components/Icon";
import SavedServices from "@/components/SavedServices";

function ProfileInner() {
  const { profile } = useAuth();
  if (!profile) return <p>Loading your profile…</p>;
  return <ProfileEditor key={profile.id} profile={profile} />;
}

function ProfileEditor({ profile }: { profile: ProfileRow }) {
  const supabase = createClient();
  const { refreshProfile } = useAuth();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  // Opt-in, separate from the private onboarding address: null until a helper
  // explicitly sets it here, never derived or copied from the private fields.
  const [helperLocationText, setHelperLocationText] = useState(profile.public_location_text ?? "");
  const [helperCoords, setHelperCoords] = useState({ lat: profile.public_lat, lng: profile.public_lng });
  const [locatingHelper, setLocatingHelper] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  // Collapsed to a summary once a location is already saved, same as elsewhere (/location,
  // Find a Helper, Post a Gig); no hydration concern here since ProfileEditor only mounts
  // once `profile` is already loaded client-side.
  const [helperLocationExpanded, setHelperLocationExpanded] = useState(!profile.public_location_text);
  // "Save location" is only actionable once something actually differs from what's saved,
  // same rule as the profile form's own "Update profile" button above.
  const helperLocationDirty = helperLocationText.trim() !== (profile.public_location_text ?? "")
    || helperCoords.lat !== profile.public_lat || helperCoords.lng !== profile.public_lng;

  // Postcode/area suggestions as the helper types, same lookup /location and
  // find-helper use. Kept local to this field: it saves to the profile's own
  // public_location fields via set_helper_location, never to the shared
  // journey location in localStorage.
  const [helperSearching, setHelperSearching] = useState(false);
  const [helperChoices, setHelperChoices] = useState<AreaMatch[]>([]);
  const helperLocationRequest = useRef(0);
  const helperResolvedText = useRef<string | null>(null);

  useEffect(() => {
    const text = helperLocationText.trim();
    if (text.length < 3 || text === helperResolvedText.current) { setHelperChoices([]); return; }
    const postcode = postcodeCandidates(text).length > 0;
    const request = ++helperLocationRequest.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setHelperSearching(true);
      setLocationError(null);
      try {
        const result = await resolveAreaQuery(text, controller.signal);
        if (request !== helperLocationRequest.current) return;
        if (result.kind === "single") {
          helperResolvedText.current = result.area.areaLabel;
          setHelperLocationText(result.area.areaLabel);
          setHelperCoords({ lat: result.area.lat, lng: result.area.lng });
          setHelperChoices([]);
        } else if (result.kind === "choices") {
          setHelperChoices(result.choices);
        } else {
          setHelperChoices([]);
          if (postcode) setLocationError("Couldn't find that postcode. Check it, add the country, or use your current location.");
        }
      } catch {
        if (request === helperLocationRequest.current) {
          setHelperChoices([]);
          setLocationError(postcode
            ? "Couldn't look up that postcode right now. Try again, or use your current location."
            : "Couldn't search for that place right now. You can still continue with what you typed, or use your current location.");
        }
      } finally {
        if (request === helperLocationRequest.current) setHelperSearching(false);
      }
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [helperLocationText]);

  function chooseHelperMatch(match: AreaMatch) {
    helperLocationRequest.current++;
    helperResolvedText.current = match.areaLabel;
    setHelperLocationText(match.areaLabel);
    setHelperCoords({ lat: match.lat, lng: match.lng });
    setHelperChoices([]);
    setLocationError(null);
  }

  function useMyHelperLocation() {
    if (locatingHelper) return;
    setLocationError(null);
    if (!navigator.geolocation) { setLocationError("Geolocation isn't available in this browser. Enter an area manually."); return; }
    setLocatingHelper(true);
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const approx = approximateCoordinates(pos.coords.latitude, pos.coords.longitude) as { lat: number; lng: number };
      setHelperCoords(approx);
      try {
        const label = await reverseGeocodeGeneralArea(approx.lat, approx.lng);
        if (label) {
          helperLocationRequest.current++;
          helperResolvedText.current = label;
          setHelperLocationText((current) => current || label);
        }
        else setLocationError("Couldn't determine your area automatically. Enter it manually.");
      } catch {
        setLocationError("Couldn't determine your area automatically. Enter it manually.");
      } finally {
        setLocatingHelper(false);
      }
    }, () => { setLocationError("We couldn't access your location. Enter your area manually."); setLocatingHelper(false); },
    { timeout: 10000, maximumAge: 60000 });
  }

  // An empty area clears the helper location (the old separate "Opt out" button's effect,
  // now just a Save with nothing typed) rather than needing its own control.
  async function saveHelperLocation() {
    if (pending.current || !helperLocationDirty) return;
    const text = helperLocationText.trim();
    if (text.length > 200) { setLocationError("Enter a general area of up to 200 characters."); return; }
    pending.current = true; setSavingLocation(true); setLocationError(null); setLocationMessage(null);
    try {
      const { error } = await supabase.rpc("set_helper_location", {
        p_location_text: text || null, p_lat: text ? helperCoords.lat : null, p_lng: text ? helperCoords.lng : null,
      });
      if (error) throw error;
      setHelperLocationText(text);
      if (!text) setHelperCoords({ lat: null, lng: null });
      // The same area Browse/Find a Helper/`/location` read, so setting it here carries over to
      // them immediately instead of needing a separate pick on /location.
      try {
        if (text) localStorage.setItem(LOCATION_KEY, JSON.stringify({ text, lat: helperCoords.lat, lng: helperCoords.lng }));
      } catch { /* the account save already succeeded; this is just this browser's convenience copy */ }
      setLocationMessage(text
        ? "Location saved. You may now appear in nearby Find a Helper results, and it's used to find gigs near you."
        : "Location cleared. You won't appear in location-based Find a Helper results.");
      setHelperLocationExpanded(false);
      // profile.public_location_text/lat/lng feed helperLocationDirty above; without this
      // refresh, Save would look dirty again immediately after successfully saving.
      try { await refreshProfile(); } catch { /* the save itself already succeeded */ }
    } catch (error) { setLocationError(friendlyError(error, "Couldn't save your helper location. Please try again.")); }
    finally { pending.current = false; setSavingLocation(false); }
  }

  async function confirmSave(success: string) {
    setMessage(success);
    try { await refreshProfile(); }
    catch { setError("Your changes were saved, but the profile couldn't be refreshed. Retry the refresh above."); }
  }

  async function uploadPhoto(file: File) {
    if (pending.current) return;
    setError(null); setMessage(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPG, PNG or WebP image smaller than 5 MB."); return;
    }
    pending.current = true; setSaving(true);
    try {
      const path = `${profile.id}/${crypto.randomUUID()}`;
      const { error: uploadError } = await supabase.storage.from("profile-photos").upload(path, file);
      if (uploadError) throw uploadError;
      const url = supabase.storage.from("profile-photos").getPublicUrl(path).data.publicUrl;
      const { error: saveError } = await supabase.from("profiles").update({ photo_url: url }).eq("id", profile.id).select("id").single();
      if (saveError) throw saveError;
      await confirmSave("Photo updated.");
    } catch (error) { setError(friendlyError(error, "Couldn't update your photo. Please try again.")); }
    finally { pending.current = false; setSaving(false); }
  }

  const total = profile.wom_count + profile.lemon_count;
  return <div className="mx-auto max-w-lg space-y-6">
    <div className="flex items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        {profile.photo_url ? <img src={profile.photo_url} alt="Profile photo" className="h-16 w-16 rounded-full object-cover" />
          : <div className="flex h-16 w-16 items-center justify-center rounded-full bg-neutral-200"><Icon name="profile" className="h-1/2 w-1/2 text-neutral-500" /></div>}
        <div>
          <h1 className="text-2xl font-extrabold">@{profile.username}</h1>
          <label className="inline-flex min-h-11 cursor-pointer items-center text-sm text-brand-700">Change photo
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} className="hidden" onChange={(e) => { if (e.target.files?.[0]) void uploadPhoto(e.target.files[0]); }} />
          </label>
        </div>
      </div>
      {/* ESG-SET-002 entry point: Home (Signed In) -> Profile -> Account Settings. */}
      <Link href="/settings" aria-label="Account Settings" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900"><Icon name="settings" className="h-6 w-6" /></Link>
    </div>
    <div className="grid grid-cols-3 gap-3 text-center">
      <div className="rounded-xl border border-neutral-200 bg-white p-3"><div className="text-lg font-semibold">{total ? `${Math.round(profile.wom_count / total * 100)}%` : "—"}</div><div className="text-xs text-neutral-500">WOM%</div></div>
      <div className="rounded-xl border border-neutral-200 bg-white p-3"><div className="text-lg font-semibold">{profile.lemon_count}</div><div className="text-xs text-neutral-500">Lemons (private)</div></div>
      <div className="rounded-xl border border-neutral-200 bg-white p-3"><div className="text-lg font-semibold">{formatMoney(profile.money_made)}</div><div className="text-xs text-neutral-500">Money Made (private)</div></div>
    </div>
    <section aria-label="Your services" className="space-y-1 rounded-xl border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-medium">Your services</h2>
      <p className="text-sm text-neutral-500">Choose the services you offer to make money and the ones you might need help with. They are saved separately, and only what you offer appears on your public profile and in helper search.</p>
      <SavedServices userId={profile.id} />
      <Link href="/services" className="touch-link inline-block text-sm font-medium text-brand-700">Choose or edit your services</Link>
    </section>
    {message && <p role="status" className="text-sm text-brand-700">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

    <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="text-sm font-medium">Your area (optional)</h2>
        <p className="text-sm text-neutral-500">
          Set an approximate area to find gigs and helpers nearby, and so people can find you in Find a Helper. It&apos;s rounded before anyone sees it, and only ever used if you set it here. Leave it blank to stay out of location-based search.
        </p>
        {!helperLocationExpanded ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2.5">
            <p className="text-sm text-neutral-700">{helperLocationText ? <><Icon name="pin" className="inline h-4 w-4 align-text-bottom" /> {helperLocationText}</> : "No location set"}</p>
            <button type="button" onClick={() => setHelperLocationExpanded(true)}
              className="shrink-0 text-sm font-medium text-brand-700 hover:underline">
              {helperLocationText ? "Update location" : "Set location"}
            </button>
          </div>
        ) : (
          <fieldset disabled={savingLocation || locatingHelper} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="helper-location" className="block text-sm">Approximate area</label>
              {helperLocationText && (
                <button type="button" onClick={() => { setHelperLocationExpanded(false); setHelperLocationText(profile.public_location_text ?? ""); setHelperCoords({ lat: profile.public_lat, lng: profile.public_lng }); setLocationError(null); }}
                  className="text-sm font-medium text-neutral-500 hover:underline">
                  Cancel
                </button>
              )}
            </div>
            <input id="helper-location" maxLength={200} value={helperLocationText} onChange={(e) => { helperResolvedText.current = null; setHelperLocationText(e.target.value); setHelperCoords({ lat: null, lng: null }); }} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" placeholder="Neighborhood, ZIP or city" />
            {helperSearching && <p role="status" className="text-sm text-neutral-500">Searching…</p>}
            {helperChoices.length > 0 && (
              <ul aria-label="Matching areas" className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
                {helperChoices.map((match) => (
                  <li key={`${match.label}|${match.lat}|${match.lng}`}>
                    <button type="button" onClick={() => chooseHelperMatch(match)} className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-neutral-50">{match.areaLabel}</button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" onClick={useMyHelperLocation} className="text-sm text-brand-700">{locatingHelper ? "Locating…" : "Use my current location"}</button>
            <button type="button" onClick={() => void saveHelperLocation()} disabled={!helperLocationDirty}
              className={`rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${helperLocationDirty
                ? "bg-brand-600 text-white hover:bg-brand-700"
                : "bg-neutral-200 text-neutral-500"}`}>
              {savingLocation ? "Saving…" : "Save location"}
            </button>
            <p className="text-xs text-neutral-500">Clear the area and save to remove it and stop appearing in location-based search.</p>
          </fieldset>
        )}
        {locationMessage && <p role="status" className="text-sm text-brand-700">{locationMessage}</p>}
        {locationError && <p role="alert" className="text-sm text-red-600">{locationError}</p>}
      </div>

    <div className="sm:hidden">
      <LogoutButton className="flex w-full items-center justify-center rounded-xl border border-neutral-300 bg-white px-4 py-2.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60" />
    </div>


  </div>;
}
export default function Profile() { return <AuthGuard><ProfileInner /></AuthGuard>; }
