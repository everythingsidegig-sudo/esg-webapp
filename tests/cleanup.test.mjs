import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as myGigsLib from "../src/lib/my-gigs.ts";
import * as moneyLib from "../src/lib/money.ts";
import * as journeyLib from "../src/lib/journey.ts";
import * as areaSearchLib from "../src/lib/area-search.ts";
import * as zipLocationLib from "../src/lib/zip-location.ts";
import * as helperRequestLib from "../src/lib/helper-request.ts";
import * as profileSaveLib from "../src/lib/profile-save.ts";
import * as negotiationLib from "../src/lib/negotiation.ts";
import * as repostLib from "../src/lib/repost.ts";
import * as proofPhotosLib from "../src/lib/proof-photos.ts";
import * as serviceCatalogLib from "../src/lib/service-catalog.ts";
import * as serviceSelectionLib from "../src/lib/service-selection.ts";
import * as disputeLib from "../src/lib/disputes.ts";
import * as serviceSyncLib from "../src/lib/service-sync.ts";
import * as startFlowLib from "../src/lib/start-flow.ts";
import * as swipeLib from "../src/lib/swipe.ts";
import * as gigDraftLib from "../src/lib/gig-draft.ts";
import * as paymentMethodsLib from "../src/lib/payment-methods.ts";
import * as adminLib from "../src/lib/admin.ts";
import * as authCodeLib from "../src/lib/auth-code.ts";
import * as resetPendingLib from "../src/lib/reset-pending.ts";
import * as analyticsLib from "../src/lib/admin-analytics.ts";
import * as safetyLib from "../src/lib/safety.ts";
import * as noticesLib from "../src/lib/notices.ts";
import * as assistedLib from "../src/lib/assisted.ts";
import * as adminAccessLib from "../src/lib/admin-access.ts";
import * as adminProfileLib from "../src/lib/admin-profile.ts";
import * as noticeTemplatesLib from "../src/lib/notice-templates.ts";
import * as csvLib from "../src/lib/csv.ts";
import * as refusalsLib from "../src/lib/admin-refusals.ts";
import * as emailLib from "../src/lib/email-delivery.ts";
import * as adminActionsLib from "../src/lib/admin-actions.ts";
import { safeNext } from "../src/lib/journey.ts";

// location.ts has extension-less relative imports (./journey, ./geocoding) that
// Node's native ESM+TS loader can't resolve directly, so its exact haversineKm
// formula is duplicated here rather than imported (same formula Browse already
// uses for gig distance, just in kilometers).
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Execute the actual client components with controlled hooks and Supabase responses.
// This is a small unit harness, not a browser or hosted-Auth verification.
const require = createRequire(import.meta.url);
const user = { id: "test-user" };
const profile = { id: user.id, username: "Tester123", skills: ["Cleaning"], services: ["Other"],
  photo_url: null, wom_count: 1, lemon_count: 0, money_made: 0, onboarding_completed_at: "2026-01-01" };
const params = new URLSearchParams();
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function component(path, name, overrides = {}) {
  const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const code = ts.transpileModule(`${source}\nexport { ${name} as TestedComponent };`, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const states = [], effects = [];
  let cursor = 0, queue = [];
  const hooks = {
    useMemo: (callback) => callback(),
    useCallback: (callback) => callback,
    Suspense: "suspense",
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
      return [states[index], (value) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
    },
    useRef(value) { const [ref] = hooks.useState(() => ({ current: value })); return ref; },
    useEffect(callback, deps) {
      const index = cursor++;
      const previous = effects[index];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        queue.push(() => { previous?.cleanup?.(); effects[index] = { deps, cleanup: callback() }; });
      }
    },
  };
  const auth = { user, profile, loading: false, profileLoading: false, profileError: null, refreshProfile: async () => {} };
  const mocks = {
    react: hooks,
    "next/link": { default: "a" },
    "next/navigation": { useSearchParams: () => params, usePathname: () => "/profile", useRouter: () => ({ replace() {}, push() {} }) },
    "@/lib/auth-context": { useAuth: () => auth },
    "@/lib/supabase/client": { createClient: () => overrides.client },
    "@/lib/services": { categoryIdFor: () => null, loadDisabledCategoryIds: async () => new Set(), SERVICE_TYPES: ["Cleaning", "Other"], SPECIALIZATION_PROMPTS: { Cleaning: "What kind of cleaning?", Handyman: "What kind of handyman work?", Other: "What kind of help?" } },
    // The whole real module: pages import new helpers from it as they are added.
    "@/lib/journey": journeyLib,
    "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm, clearGeneralAreaState: () => {}, rememberAreaForAuth: () => false, hasPromptedForLocation: () => true, markLocationPrompted: () => {} },
    // resolveSwipe is pure (no storage) so the real function is exercised; the session-list
    // functions touch sessionStorage directly (not routed through this harness's storage
    // mock), so they default to no-ops here -- a test that cares overrides them explicitly.
    "@/lib/swipe": { resolveSwipe: swipeLib.resolveSwipe, loadDecidedGigIds: () => [], markGigDecided: () => {}, unmarkGigDecided: () => {},
      loadSkippedProviderIds: () => [], markProviderSkipped: () => {} },
    "@/lib/tags": {
      loadTagCatalog: async () => ({}),
      gigTagNames: (gig) => (gig.gig_tags ?? []).map((link) => link.tag.name),
      withProfileTags: async (_supabase, rows) => rows,
      profileTagsForCategory: (profile, serviceType) => (profile.profile_tags ?? []).map((link) => link.tag).filter((tag) => tag.service_type === serviceType),
      MAX_GIG_TAGS: 8,
      MAX_PROFILE_TAGS: 8,
    },
    "@/components/AuthGuard": { default: "guard" },
    "@/components/SelectionChip": { default: "selection-chip" },
    "@/components/OptionSheet": { default: "option-sheet" },
    "@/components/CategoryList": { CategoryList: "category-list" },
    "@/lib/my-gigs": myGigsLib,
    "@/lib/money": moneyLib,
    // Pure helpers the location screens import (area search, ZIP lookup) -- the real modules, no network at import time.
    "@/lib/area-search": areaSearchLib,
    "@/lib/zip-location": zipLocationLib,
    "@/lib/helper-request": helperRequestLib,
    "@/lib/profile-save": profileSaveLib,
    "@/lib/negotiation": negotiationLib,
    "@/lib/repost": repostLib,
    "@/lib/start-flow": startFlowLib,
    "@/lib/area-lookup": { resolveAreaQuery: async () => ({ kind: "none" }) },
    "@/components/AreaPicker": { default: "area-picker" },
    "@/components/MapPicker": { default: "map-picker" },
    "@/components/RadiusSlider": { default: "radius-slider" },
    "@/components/HelperSignInPrompt": { default: "helper-signin-prompt" },
    "@/components/LogoutButton": { default: "logout-button" },
    "@/components/MessagesLink": { default: "messages-link" },
    "@/components/StatusBadge": { default: "badge" },
    "@/components/TagChip": { default: "tag-chip" },
    "@/components/ProfilePhoto": { default: "profile-photo" },
    "@/components/ReportButton": { default: "report-button" },
    "@/components/AdminUserControls": { default: "admin-user-controls" },
    "@/components/AdminProfileEdit": { default: "admin-profile-edit" },
    "@/components/NoticeTemplateCard": { default: "notice-template-card" },
    "@/components/AdminExportButton": { default: "export-button" },
    "@/components/AdminRefusedAttempts": { default: "refused-attempts" },
    "@/components/AdminNoticeResend": { default: "notice-resend" },
    "@/components/AssistedDraftNotice": { default: "assisted-draft-notice" },
    "@/components/AdminGigControls": { default: "admin-gig-controls" },
    "@/components/OfferedServices": { default: "offered-services" },
    "@/components/SavedServices": { default: "saved-services" },
    "@/components/SettleDisputeButton": { default: "settle-dispute-button" },
    "@/components/DisputePanel": { default: "dispute-panel" },
    "@/lib/disputes": disputeLib,
    "@/lib/service-sync": serviceSyncLib,
    "@/lib/payment-methods": paymentMethodsLib,
    "@/lib/admin": adminLib,
    "@/lib/auth-code": authCodeLib,
    "@/lib/reset-pending": resetPendingLib,
    "@/lib/admin-analytics": analyticsLib,
    "@/lib/safety": safetyLib,
    "@/lib/notices": noticesLib,
    "@/lib/assisted": assistedLib,
    "@/lib/admin-access": adminAccessLib,
    "@/lib/admin-profile": adminProfileLib,
    "@/lib/notice-templates": noticeTemplatesLib,
    "@/lib/csv": csvLib,
    "@/lib/admin-refusals": refusalsLib,
    "@/lib/email-delivery": emailLib,
    "@/components/AdminEmailRetry": { default: "email-retry" },
    "@/lib/admin-actions": adminActionsLib,
    "@/components/AdminPager": { default: "admin-pager" },
    "@/components/PaymentMethodsField": { default: "payment-methods-field" },
    "@/components/PaymentMethodChoice": { default: "payment-method-choice" },
    // The real draft rules, kept in the same fake storage the page under test is given.
    "@/lib/gig-draft": { ...gigDraftLib,
      saveGuestDraft: (draft) => gigDraftLib.saveGuestDraft(draft, overrides.storage),
      readGuestDraft: () => gigDraftLib.readGuestDraft(overrides.storage),
      clearGuestDraft: () => gigDraftLib.clearGuestDraft(overrides.storage) },
    // Screen tests only: eligibility is stood in by the fixtures' `skills`. The real matching, on selected
    // services, is lib/helper-offers.ts and has its own tests below.
    "@/lib/helper-offers": {
      offeredCategories: async (client, id) => (await client.from("public_profiles").select("id,username,skills").eq("id", id).maybeSingle()).data?.skills ?? [],
      withOfferedCategories: async (_client, rows) => rows,
      helpersInCategory: async (client, category, excludeId) => {
        let query = client.from("public_profiles").select("*").contains("skills", JSON.stringify([category]));
        if (excludeId) query = query.neq("id", excludeId);
        const { data, error } = await query;
        if (error) throw error;
        return data ?? [];
      },
    },
    "@/components/DeleteAccount": { default: "delete-account" },
    "@/components/HowItWorks": { default: "how-it-works" },
    "@/components/Icon": { default: "icon" },
    "@/components/SwipeCard": { default: "swipe-card" },
    "@/components/ProofPhotos": { default: "proof-photos" },
    "@/components/GigProgress": { default: "gig-progress" },
    "@/lib/proof-photos": proofPhotosLib,
    "@/lib/service-catalog": serviceCatalogLib,
    "@/lib/service-selection": serviceSelectionLib,
    "@/components/AcceptConfirm": { default: "accept-confirm" },
    "@/components/FullGigView": { default: "full-gig-view" },
    "@/components/GigTile": { default: "gig-tile" },
    "@/components/ProviderCard": { default: "provider-card" },
    "@/components/FullProviderView": { default: "full-provider-view" },
    ...overrides.mocks,
  };
  const loadedModule = { exports: {} };
  runInNewContext(`(function(require, module, exports) { ${code}\n})`, { URL, URLSearchParams, console, crypto,
    // The journey location moved from sessionStorage to localStorage so it survives a new
    // sign-in; a test's single `storage` mock backs both, same as a real page only ever
    // reading/writing whichever one it actually calls.
    sessionStorage: overrides.storage, localStorage: overrides.storage,
    // Timers are inert unless a test supplies its own: debounced lookups never fire on their own.
    AbortController, setTimeout: () => 0, clearTimeout() {},
    ...overrides.globals })( (id) => mocks[id] ?? require(id), loadedModule, loadedModule.exports );
  return { auth, render(props = {}) {
    cursor = 0; queue = [];
    const tree = loadedModule.exports.TestedComponent(props);
    queue.forEach((effect) => effect());
    return tree;
  } };
}

function nodes(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  const children = Array.isArray(tree.props?.children) ? tree.props.children.flat(Infinity) : [tree.props?.children];
  return [...(predicate(tree) ? [tree] : []), ...children.flatMap((child) => nodes(child, predicate))];
}
const textOf = (node) => [node?.props?.children].flat(Infinity)
  .map((child) => (typeof child === "string" || typeof child === "number" ? String(child) : child?.props ? textOf(child) : "")).join("");
const button = (tree, label) => nodes(tree, (node) => node.type === "button" && (node.props.children === label || textOf(node).trim() === label))[0];
// Profile skills/services: the real category checkboxes/ALL/OTHER live inside
// CategoryList, which is opaque to this harness (like SelectionChip/OptionSheet) --
// tests drive it via its props directly, computing the toggled array themselves
// the way the real checkbox's onChange would.
const categoryList = (tree, title) => nodes(tree, (node) => node.type === "category-list" && node.props.title === title)[0];
const skillsList = (tree) => categoryList(tree, "Skills I can use to make money");
const servicesList = (tree) => categoryList(tree, "Services I might need");
function toggleCategory(list, item) {
  const current = list.props.selected;
  list.props.setSelected(current.includes(item) ? current.filter((c) => c !== item) : [...current, item]);
}
// Profile specializations: removable chips in one place, added via a bottom sheet.
const editSpecializations = (tree) => nodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Add specializations")[0];
const removeSpecialization = (tree, name) => nodes(tree, (node) => node.type === "button" && node.props["aria-label"] === `Remove ${name}`)[0];
const specializationSheet = (tree) => nodes(tree, (node) => node.type === "option-sheet")[0];
const sheetRow = (tree, label) => nodes(specializationSheet(tree) ?? {}, (node) => node.type === "button" && node.props.role === "checkbox"
  && Array.isArray(node.props.children) && node.props.children[0]?.props?.children === label)[0];

test("Profile: 'Your area' location section shows and works even with no skills selected (was previously hidden behind having a skill), and saving also updates this browser's area for Browse/Find a Helper", async () => {
  const calls = [];
  const written = [];
  const client = {
    from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
    rpc: async (name, args) => { calls.push([name, args]); return { error: null }; },
  };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client,
    storage: { setItem: (key, value) => written.push([key, JSON.parse(value)]) },
    mocks: { "@/lib/location": { LOCATION_KEY: "esg:general-area", reverseGeocodeGeneralArea: async () => null } },
  });
  const profileFields = { ...profile, skills: [], public_location_text: null, public_lat: null, public_lng: null };
  app.render({ profile: profileFields }); await flush();
  let tree = app.render({ profile: profileFields });
  assert.ok(nodes(tree, (node) => node.props.children === "Your area (optional)").length === 1, "the location section renders with zero skills selected");
  const input = nodes(tree, (node) => node.props.id === "helper-location")[0];
  assert.ok(input, "already expanded: nothing saved yet, so there's no collapsed summary to click through first");
  input.props.onChange({ target: { value: "Lund, Sweden" } });
  tree = app.render({ profile: profileFields });
  button(tree, "Save location").props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["set_helper_location", { p_location_text: "Lund, Sweden", p_lat: null, p_lng: null }]]);
  assert.deepEqual(written, [["esg:general-area", { text: "Lund, Sweden", lat: null, lng: null }]], "also written through to the general area Browse/Find a Helper/`/location` read");
});

// ESG-SVC-001 v1.0 §5: OTHER's "please specify" text is mandatory exactly
// while OTHER is selected, for Skills and Services independently -- and this
// must be enforced before anything is sent, same as Registration.
function profileTagsOnlyClient(rpcCalls) {
  return {
    from: (table) => table === "profile_tags" ? { select: () => ({ eq: async () => ({ data: [], error: null }) }) } : { update: () => ({}) },
    rpc: async (name, payload) => { rpcCalls.push({ name, payload }); return { data: null, error: null }; },
  };
}

test("Profile helper location starts empty and expanded until a profile has ever opted in", async () => {
  const client = profileTagsOnlyClient([]);
  const withSkillNoLocation = { ...profile, skills: ["Cleaning"], public_location_text: null, public_lat: null, public_lng: null };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client, mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 } },
  });
  app.render({ profile: withSkillNoLocation }); await flush();
  const tree = app.render({ profile: withSkillNoLocation });
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  assert.equal(areaInput.props.value, "", "helper location is never silently pre-filled for an existing profile that hasn't opted in");
});

test("Profile helper location: saving calls set_helper_location with the entered area", async () => {
  const rpcCalls = [];
  const client = profileTagsOnlyClient(rpcCalls);
  const withSkill = { ...profile, skills: ["Cleaning"], public_location_text: null, public_lat: null, public_lng: null };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client, mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 } },
  });
  app.render({ profile: withSkill }); await flush();
  let tree = app.render({ profile: withSkill });
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  areaInput.props.onChange({ target: { value: "Downtown" } });
  tree = app.render({ profile: withSkill });
  button(tree, "Save location").props.onClick();
  await flush();
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "set_helper_location");
  assert.equal(rpcCalls[0].payload.p_location_text, "Downtown");
  assert.equal(rpcCalls[0].payload.p_lat, null, "manual text entry without geolocation carries no coordinates");
  assert.equal(rpcCalls[0].payload.p_lng, null);
});

test("Profile helper location: clearing the area and saving sends all nulls", async () => {
  const rpcCalls = [];
  const client = profileTagsOnlyClient(rpcCalls);
  const withLocation = { ...profile, skills: ["Cleaning"], public_location_text: "Downtown", public_lat: 12.34, public_lng: -56.78 };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client, mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 } },
  });
  app.render({ profile: withLocation }); await flush();
  let tree = app.render({ profile: withLocation });
  // An area is already set, so the picker opens collapsed; "Update location" reopens it.
  button(tree, "Update location").props.onClick();
  tree = app.render({ profile: withLocation });
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  areaInput.props.onChange({ target: { value: "" } });
  tree = app.render({ profile: withLocation });
  button(tree, "Save location").props.onClick();
  await flush();
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "set_helper_location");
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls[0].payload)), { p_location_text: null, p_lat: null, p_lng: null });
});

test("Profile helper location: current-location resolves to a locality, never the raw placeholder, and saves rounded coordinates", async () => {
  const rpcCalls = [];
  const lookups = [];
  const client = profileTagsOnlyClient(rpcCalls);
  const withSkill = { ...profile, skills: ["Cleaning"], public_location_text: null, public_lat: null, public_lng: null };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client,
    globals: { navigator: { geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) } } },
    mocks: {
      "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 },
      "@/lib/location": { reverseGeocodeGeneralArea: async (lat, lng) => { lookups.push({ lat, lng }); return "Kävlinge, Sweden"; } },
    },
  });
  app.render({ profile: withSkill }); await flush();
  let tree = app.render({ profile: withSkill });
  button(tree, "Use my current location").props.onClick();
  await flush();
  tree = app.render({ profile: withSkill });
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  assert.equal(areaInput.props.value, "Kävlinge, Sweden", "the resolved locality fills the field, not a literal placeholder");
  assert.deepEqual(lookups, [{ lat: 55.79, lng: 13.11 }], "coordinates are rounded client-side before reverse geocoding, matching the rest of the app");
  button(tree, "Save location").props.onClick();
  await flush();
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "set_helper_location");
  assert.notEqual(rpcCalls[0].payload.p_location_text, "Current location", "the literal placeholder is never persisted as the area");
  assert.equal(rpcCalls[0].payload.p_location_text, "Kävlinge, Sweden");
  assert.equal(rpcCalls[0].payload.p_lat, 55.79, "coordinates are still passed through to the existing RPC, which rounds them again server-side");
  assert.equal(rpcCalls[0].payload.p_lng, 13.11);
});

test("Profile helper location: geolocation denial shows the required message and manual entry still works", async () => {
  const client = profileTagsOnlyClient([]);
  const withSkill = { ...profile, skills: ["Cleaning"], public_location_text: null, public_lat: null, public_lng: null };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client,
    globals: { navigator: { geolocation: { getCurrentPosition: (_success, failure) => failure() } } },
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 } },
  });
  app.render({ profile: withSkill }); await flush();
  let tree = app.render({ profile: withSkill });
  button(tree, "Use my current location").props.onClick();
  tree = app.render({ profile: withSkill });
  assert.equal(nodes(tree, (node) => node.props.children === "We couldn't access your location. Enter your area manually.").length, 1);
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  areaInput.props.onChange({ target: { value: "Malmö" } });
  tree = app.render({ profile: withSkill });
  assert.equal(nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0].props.value, "Malmö");
});

test("Profile helper location: reverse-geocoding failure never falls back to the literal placeholder and permits manual entry", async () => {
  const rpcCalls = [];
  const client = profileTagsOnlyClient(rpcCalls);
  const withSkill = { ...profile, skills: ["Cleaning"], public_location_text: null, public_lat: null, public_lng: null };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", {
    client,
    globals: { navigator: { geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) } } },
    mocks: {
      "@/lib/tags": { loadTagCatalog: async () => ({}), MAX_PROFILE_TAGS: 8 },
      "@/lib/location": { reverseGeocodeGeneralArea: async () => { throw new Error("offline"); } },
    },
  });
  app.render({ profile: withSkill }); await flush();
  let tree = app.render({ profile: withSkill });
  button(tree, "Use my current location").props.onClick();
  await flush();
  tree = app.render({ profile: withSkill });
  const areaInput = nodes(tree, (node) => node.type === "input" && node.props.placeholder === "Neighborhood, ZIP or city")[0];
  assert.equal(areaInput.props.value, "", "coordinates alone never populate the literal 'Current location' placeholder");
  assert.equal(nodes(tree, (node) => node.props.children === "Couldn't determine your area automatically. Enter it manually.").length, 1);
  areaInput.props.onChange({ target: { value: "Kävlinge" } });
  tree = app.render({ profile: withSkill });
  button(tree, "Save location").props.onClick();
  await flush();
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].payload.p_location_text, "Kävlinge", "the field remains editable and the manual entry is what gets saved");
});

// ESG-AUTH-004 v1.0: Delete account -> eligibility pre-check -> Outstanding
// Gigs popup (blocked) or Warning screen (eligible) -> Final Confirmation
// with password re-authentication (not an arbitrary typed word) -> delete.
const eligibleClient = (overrides = {}) => ({
  from: (table) => table === "profile_tags" ? { select: () => ({ eq: async () => ({ data: [], error: null }) }) } : { update: () => ({}) },
  rpc: async () => ({ data: [{ eligible: true, active_gigs_count: 0, open_disputes_count: 0 }], error: null }),
  ...overrides,
});

async function openToConfirmStage(app) {
  app.render({ profile }); await flush();
  let tree = app.render({ profile });
  const trigger = nodes(tree, (node) => node.type === "button" && node.props.children === "Delete account")[0];
  trigger.props.onClick();
  await flush();
  tree = app.render({ profile });
  button(tree, "Continue to Delete").props.onClick();
  tree = app.render({ profile });
  return tree;
}

test("Delete account (Settings): a blocked account sees the Outstanding Gigs popup with counts, and View Gigs/Cancel never call delete", async () => {
  const calls = [];
  const client = eligibleClient({
    rpc: async () => ({ data: [{ eligible: false, active_gigs_count: 2, open_disputes_count: 1 }], error: null }),
  });
  const destinations = [];
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client, globals: { fetch: async () => { calls.push("fetch"); return { ok: true, json: async () => ({ ok: true }) }; } },
    mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url), push: (url) => destinations.push(url) }) } },
  });
  app.render({ profile }); await flush();
  let tree = app.render({ profile });
  nodes(tree, (node) => node.type === "button" && node.props.children === "Delete account")[0].props.onClick();
  await flush();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.children === "You have Gigs that need attention").length, 1);
  assert.ok(nodes(tree, (node) => node.type === "li" && textOf(node) === "Active or in-progress Gigs: 2").length, "shows the active-gigs count");
  assert.ok(nodes(tree, (node) => node.type === "li" && textOf(node) === "Open Disputes: 1").length, "shows the open-disputes count");
  assert.equal(nodes(tree, (node) => node.type === "button" && node.props.children === "Continue to Delete").length, 0, "no path to Warning/Confirm while blocked");
  button(tree, "View Gigs").props.onClick();
  assert.deepEqual(destinations, ["/my-gigs"]);
  assert.deepEqual(calls, [], "never calls the delete endpoint while blocked");
});

test("Delete account (Settings): an eligible account proceeds through the Warning screen to Final Confirmation", async () => {
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", { client: eligibleClient() });
  app.render({ profile }); await flush();
  let tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.role === "dialog").length, 0, "no dialog before Delete account is clicked");
  nodes(tree, (node) => node.type === "button" && node.props.children === "Delete account")[0].props.onClick();
  await flush();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.children === "Delete Account").length, 1, "Warning screen title");
  assert.match(String(nodes(tree, (node) => node.type === "p" && /permanently remove/.test(String(node.props.children)))[0]?.props.children), /permanently remove your access/);
  button(tree, "Continue to Delete").props.onClick();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.children === "Permanently Delete Account?").length, 1, "Final Confirmation title");
  const confirmButton = () => nodes(tree, (node) => node.type === "button" && node.props.children === "Delete My Account")[0];
  assert.equal(confirmButton().props.disabled, true, "disabled until a password is entered");
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  assert.equal(confirmButton().props.disabled, false, "enabled once a password is entered");
});

test("Delete account (Settings): Cancel/Keep My Account closes the dialog without deleting anything", async () => {
  const calls = [];
  const client = eligibleClient({ auth: { signInWithPassword: async () => { calls.push("reauth"); return { error: null }; } } });
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client,
    globals: { fetch: async () => { calls.push("fetch"); return { ok: true, json: async () => ({ ok: true }) }; } },
  });
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  button(tree, "Keep My Account").props.onClick();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.role === "dialog").length, 0, "dialog closes");
  assert.deepEqual(calls, [], "no request of any kind was made");
});

test("Delete account (Settings): successful deletion re-authenticates, signs out, clears ESG session state, and redirects home with the deleted-account flag", async () => {
  const client = eligibleClient({
    auth: {
      signInWithPassword: async (args) => ({ _args: args, error: null }),
      signOut: async () => ({ error: null }),
    },
  });
  const destinations = [];
  const cleared = [];
  let fetchCalls = 0;
  let requestedUrl, requestedMethod;
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client,
    globals: { fetch: async (url, init) => { fetchCalls++; requestedUrl = url; requestedMethod = init?.method; return { ok: true, json: async () => ({ ok: true }) }; } },
    mocks: {
      "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      "@/lib/location": { reverseGeocodeGeneralArea: async () => null, clearGeneralAreaState: () => cleared.push("cleared") },
    },
  });
  app.auth.user = { ...user, email: "person@example.com" };
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  button(tree, "Delete My Account").props.onClick();
  await flush();
  assert.equal(fetchCalls, 1);
  assert.equal(requestedUrl, "/api/account/delete");
  assert.equal(requestedMethod, "POST");
  assert.deepEqual(destinations, ["/?accountDeleted=1"], "redirects home with the confirmation flag after successful deletion");
  assert.deepEqual(cleared, ["cleared"], "ESG-specific session state (general area, geocode cache) is cleared");
});

test("Delete account (Settings): a failed re-authentication never calls the delete endpoint", async () => {
  const calls = [];
  const client = eligibleClient({ auth: { signInWithPassword: async () => ({ error: { code: "invalid_credentials" } }) } });
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client, globals: { fetch: async () => { calls.push("fetch"); return { ok: true, json: async () => ({ ok: true }) }; } },
  });
  app.auth.user = { ...user, email: "person@example.com" };
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "WrongPass1!" } });
  tree = app.render({ profile });
  button(tree, "Delete My Account").props.onClick();
  await flush();
  tree = app.render({ profile });
  assert.deepEqual(calls, [], "the delete endpoint is never reached");
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "We couldn't verify your account. Please check your details and try again.");
});

test("Delete account (Settings): backend failure shows the server's error, keeps the dialog open, and does not sign out or redirect", async () => {
  const client = eligibleClient({ auth: { signInWithPassword: async () => ({ error: null }), signOut: async () => { throw new Error("should not be called"); } } });
  const destinations = [];
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client,
    globals: { fetch: async () => ({ ok: false, json: async () => ({ error: "Couldn't finish deleting your account. Please try again." }) }) },
    mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
  });
  app.auth.user = { ...user, email: "person@example.com" };
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  button(tree, "Delete My Account").props.onClick();
  await flush();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.role === "dialog").length, 1, "dialog stays open after a failure");
  assert.equal(nodes(tree, (node) => node.props.role === "alert" && node.props.children === "Couldn't finish deleting your account. Please try again.").length, 1);
  assert.deepEqual(destinations, [], "no redirect on failure");
});

test("Delete account (Settings): a network failure shows a friendly message, not the browser's raw error", async () => {
  const client = eligibleClient({ auth: { signInWithPassword: async () => ({ error: null }), signOut: async () => ({ error: null }) } });
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client,
    globals: { fetch: async () => { throw new TypeError("Failed to fetch"); } },
    mocks: { "next/navigation": { useRouter: () => ({ replace() {} }) } },
  });
  app.auth.user = { ...user, email: "person@example.com" };
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  button(tree, "Delete My Account").props.onClick();
  await flush();
  tree = app.render({ profile });
  assert.equal(nodes(tree, (node) => node.props.role === "alert" && node.props.children === "Couldn't delete your account. Check your connection and try again.").length, 1);
});

test("Delete account (Settings): shows a 'Deleting…' loading state, disables Keep My Account while in flight, and a duplicate click issues only one request", async () => {
  const client = eligibleClient({ auth: { signInWithPassword: async () => ({ error: null }), signOut: async () => ({ error: null }) } });
  let fetchCalls = 0;
  const app = await component("src/components/DeleteAccount.tsx", "DeleteAccount", {
    client,
    globals: { fetch: async () => { fetchCalls++; return { ok: true, json: async () => ({ ok: true }) }; } },
    mocks: { "next/navigation": { useRouter: () => ({ replace() {} }) }, "@/lib/location": { clearGeneralAreaState: () => {} } },
  });
  app.auth.user = { ...user, email: "person@example.com" };
  let tree = await openToConfirmStage(app);
  nodes(tree, (node) => node.type === "input" && node.props.type === "password")[0].props.onChange({ target: { value: "CurrentPass1!" } });
  tree = app.render({ profile });
  const confirmButton = () => nodes(tree, (node) => node.type === "button" && node.props.children === "Delete My Account")[0];
  const first = confirmButton().props.onClick();
  confirmButton().props.onClick(); // duplicate click before the first request settles
  tree = app.render({ profile });
  assert.ok(nodes(tree, (node) => node.type === "button" && node.props.children === "Deleting…")[0], "shows a distinct loading label while deleting");
  assert.equal(button(tree, "Keep My Account").props.disabled, true, "Keep My Account is disabled while deleting");
  await first; await flush();
  assert.equal(fetchCalls, 1, "the pending guard drops the duplicate submission");
});

async function onboardingLocationStep(reverseGeocodeGeneralArea) {
  const lookups = [];
  const app = await component("src/components/ProfileSetup.tsx", "ProfileSetup", {
    client: {},
    globals: { navigator: { geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) } } },
    mocks: { "@/lib/location": { reverseGeocodeGeneralArea: async (lat, lng) => { lookups.push({ lat, lng }); return reverseGeocodeGeneralArea(); } } },
  });
  const props = { profile: { ...profile, private_location_text: null, private_lat: null, private_lng: null } };
  let tree = app.render(props);
  button(tree, "Continue").props.onClick();
  tree = app.render(props);
  return { app, props, lookups, tree };
}

test("Onboarding 'Use my current location' resolves to a locality, never the raw placeholder, and looks up only rounded coordinates", async () => {
  const { app, props, lookups, tree: initial } = await onboardingLocationStep(async () => "Kävlinge, Sweden");
  button(initial, "Use my current location").props.onClick();
  await flush();
  const tree = app.render(props);
  const area = nodes(tree, (node) => node.type === "input" && node.props.maxLength === 200)[0];
  assert.equal(area.props.value, "Kävlinge, Sweden");
  assert.deepEqual(lookups, [{ lat: 55.79, lng: 13.11 }], "the label lookup receives rounded coordinates, not the exact private ones");
});

test("Onboarding 'Use my current location': reverse-geocoding failure leaves the field empty for manual entry with a non-blocking message", async () => {
  const { app, props, tree: initial } = await onboardingLocationStep(async () => { throw new Error("offline"); });
  button(initial, "Use my current location").props.onClick();
  await flush();
  const tree = app.render(props);
  const area = nodes(tree, (node) => node.type === "input" && node.props.maxLength === 200)[0];
  assert.equal(area.props.value, "", "never falls back to the literal 'Current location'");
  assert.equal(nodes(tree, (node) => node.props.role === "status" && node.props.children === "Couldn't determine your area automatically. Enter it manually.").length, 1);
});

async function onboardingSkillsStep({ rpc, finished = [] }) {
  const catalog = {
    Cleaning: [{ id: "c1", name: "Deep Cleaning", service_type: "Cleaning" }, { id: "c2", name: "Kitchen", service_type: "Cleaning" }],
    Other: [{ id: "o1", name: "Errands", service_type: "Other" }],
  };
  const app = await component("src/components/ProfileSetup.tsx", "ProfileSetup", {
    client: { rpc },
    mocks: { "@/lib/tags": { loadTagCatalog: async () => catalog, MAX_PROFILE_TAGS: 8 } },
  });
  const props = { profile: { ...profile, skills: [], services: [], private_location_text: "Somewhere", private_lat: null, private_lng: null }, onFinish: () => finished.push("done") };
  app.render(props); await flush();
  let tree = app.render(props);
  button(tree, "Continue").props.onClick(); tree = app.render(props);
  button(tree, "Continue").props.onClick(); tree = app.render(props);
  return { app, props, tree };
}
const skillCheckbox = (tree, name) => nodes(tree, (node) => node.type === "label" && Array.isArray(node.props.children) && node.props.children[2] === name)[0].props.children[0];

test("Onboarding skills step: choosing a skill opens its specializations, picks show as chips, and are saved after the profile", async () => {
  const calls = [], finished = [];
  const rpc = async (name, payload) => { calls.push([name, JSON.parse(JSON.stringify(payload))]); return { data: { id: "p" }, error: null }; };
  const { app, props, tree: initial } = await onboardingSkillsStep({ rpc, finished });
  assert.equal(nodes(initial, (node) => node.props["aria-label"] === "Add specializations").length, 0, "no section until a skill with options is chosen");
  skillCheckbox(initial, "Cleaning").props.onChange();
  let tree = app.render(props);
  assert.equal(specializationSheet(tree).props.title, "What kind of cleaning?", "selecting a skill opens its options");
  sheetRow(tree, "Kitchen").props.onClick();
  tree = app.render(props);
  specializationSheet(tree).props.onClose();
  tree = app.render(props);
  assert.ok(removeSpecialization(tree, "Kitchen"), "the pick appears as a chip");
  skillCheckbox(tree, "Other").props.onChange(); // chosen but nothing picked
  tree = app.render(props);
  specializationSheet(tree).props.onClose();
  tree = app.render(props);

  button(tree, "Save profile & continue").props.onClick(); await flush();
  assert.deepEqual(calls.map(([name]) => name), ["save_onboarding", "set_helper_tags"], "profile first, then only skills that have picks");
  assert.deepEqual(calls[1][1], { p_service_type: "Cleaning", p_tag_ids: ["c2"] });
  assert.deepEqual(finished, ["done"]);
});

test("Onboarding: if specializations fail to save after the profile saved, the user stays and can retry", async () => {
  const calls = [], finished = [];
  let failTags = true;
  const rpc = async (name) => { calls.push(name); return name === "set_helper_tags" && failTags ? { data: null, error: { code: "XX000" } } : { data: { id: "p" }, error: null }; };
  const { app, props, tree: initial } = await onboardingSkillsStep({ rpc, finished });
  skillCheckbox(initial, "Cleaning").props.onChange();
  let tree = app.render(props);
  sheetRow(tree, "Deep Cleaning").props.onClick();
  tree = app.render(props);
  specializationSheet(tree).props.onClose();
  tree = app.render(props);
  button(tree, "Save profile & continue").props.onClick(); await flush();
  tree = app.render(props);
  assert.equal(nodes(tree, (node) => node.props.role === "alert" && /profile saved, but some specializations/.test(String(node.props.children))).length, 1);
  assert.deepEqual(finished, [], "does not leave onboarding with the picks silently lost");
  failTags = false;
  button(tree, "Save profile & continue").props.onClick(); await flush();
  assert.deepEqual(finished, ["done"]);
});

test("Settings: shows username read-only, lets email/phone be edited independently, and updates the password", async () => {
  const updates = []; const profileUpdates = [];
  const client = {
    from: () => ({ update: (payload) => { profileUpdates.push(payload); return { eq: () => ({ select: () => ({ single: async () => ({ error: null }) }) }) }; } }),
    auth: { updateUser: async (args) => { updates.push(args); return { error: null }; } },
  };
  const app = await component("src/app/settings/page.tsx", "SettingsInner", { client });
  app.auth.user = { ...user, email: "current@example.com" };
  app.auth.profile = { ...profile, phone: null };
  let tree = app.render();
  assert.match(textOf(nodes(tree, (node) => String(node.props.children).includes("cannot be changed"))[0]), /@Tester123/, "username is shown read-only");
  assert.ok(nodes(tree, (node) => node.props.children === "current@example.com").length, "current email is shown");

  // Edit email: invalid format never reaches Supabase.
  nodes(tree, (node) => node.type === "button" && node.props.children === "Edit")[0].props.onClick();
  tree = app.render();
  const emailInput = nodes(tree, (node) => node.type === "input" && node.props.type === "email")[0];
  emailInput.props.onChange({ target: { value: "not-an-email" } });
  tree = app.render();
  button(tree, "Save").props.onClick(); await flush();
  tree = app.render();
  assert.deepEqual(updates, [], "an invalid email never reaches Supabase");
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "Enter a valid email address.");

  emailInput.props.onChange({ target: { value: " new@example.com " } });
  tree = app.render();
  button(tree, "Save").props.onClick(); await flush();
  tree = app.render();
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [{ email: "new@example.com" }], "the email is trimmed before Supabase's own secure-email-change flow runs");
  assert.match(String(nodes(tree, (node) => node.props.role === "status")[0].props.children), /Check your new email/);

  // Edit phone: non-10-digit input is rejected; a formatted 10-digit number is stripped before saving.
  // Email's own "Edit" button is back (its section closed after saving), so take the last match (phone's).
  const editButtons = nodes(tree, (node) => node.type === "button" && node.props.children === "Edit");
  editButtons[editButtons.length - 1].props.onClick();
  tree = app.render();
  const phoneInput = nodes(tree, (node) => node.type === "input" && node.props.type === "tel")[0];
  phoneInput.props.onChange({ target: { value: "555-123" } });
  tree = app.render();
  button(tree, "Save").props.onClick(); await flush();
  tree = app.render();
  assert.deepEqual(profileUpdates, [], "an incomplete phone number never reaches Supabase");
  phoneInput.props.onChange({ target: { value: "(555) 123-4567" } });
  tree = app.render();
  button(tree, "Save").props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(profileUpdates)), [{ phone: "5551234567" }], "formatting characters are stripped before saving");

  // Change password: mismatch is caught client-side; a match calls updateUser.
  tree = app.render();
  const [newPw, confirmPw] = nodes(tree, (node) => node.type === "input" && node.props.type === "password");
  newPw.props.onChange({ target: { value: "NewPassword1!" } });
  confirmPw.props.onChange({ target: { value: "Different1!" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  tree = app.render();
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "Passwords don't match.");
  confirmPw.props.onChange({ target: { value: "NewPassword1!" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(updates[updates.length - 1])), { password: "NewPassword1!" });
});

test("Public profile shows the pre-computed WOM% (never the raw lemon_count, which stays private) and falls back to '—' when it's null", async () => {
  const withPercentage = { id: "helper-1", username: "HelperOne", photo_url: null, skills: [], wom_count: 4, profile_tags: [] };
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: withPercentage, error: null }) }) }) }),
    rpc: async () => ({ data: [{ gigs_worked_count: 2, wom_count: 4, wom_percentage: 80 }], error: null }),
  };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", { client });
  app.render({ username: "HelperOne" }); await flush();
  let tree = app.render({ username: "HelperOne" });
  assert.equal(nodes(tree, (node) => node.props.children === "80%").length, 1, "shows the server-computed percentage");
  assert.equal(nodes(tree, (node) => String(node.props.children).includes("lemon")).length, 0, "lemon_count is never requested or rendered here");

  const noSignal = { ...withPercentage, wom_count: 0 };
  const clientNull = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: noSignal, error: null }) }) }) }),
    rpc: async () => ({ data: [{ gigs_worked_count: 0, wom_count: 0, wom_percentage: null }], error: null }),
  };
  const app2 = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", { client: clientNull });
  app2.render({ username: "HelperOne" }); await flush();
  tree = app2.render({ username: "HelperOne" });
  assert.equal(nodes(tree, (node) => node.props.children === "—").length, 1, "no WOM/Lemon signal yet falls back to an em dash, not 0%/NaN");
});

test("Public profile shows comments left with a Lemon (text and date only), still never the lemon count", async () => {
  const withComments = { id: "helper-1", username: "HelperOne", photo_url: null, skills: [], wom_count: 4, profile_tags: [] };
  const calls = [];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: withComments, error: null }) }) }) }),
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === "get_public_lemon_comments") return { data: [{ comment: "Arrived two hours late", created_at: "2026-10-05T10:00:00Z" }, { comment: "Left a mess" , created_at: "2026-10-01T10:00:00Z" }], error: null };
      return { data: [{ gigs_worked_count: 2, wom_count: 4, wom_percentage: 80 }], error: null };
    },
  };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", { client });
  app.render({ username: "HelperOne" }); await flush();
  const tree = app.render({ username: "HelperOne" });
  const section = nodes(tree, (node) => node.props["aria-label"] === "Lemon comments")[0];
  assert.ok(section, "the comments are shown");
  assert.match(textOf(section), /Arrived two hours late/);
  assert.match(textOf(section), /Left a mess/);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "get_public_lemon_comments"))), [["get_public_lemon_comments", { p_profile_id: "helper-1" }]]);
  assert.equal(nodes(tree, (node) => String(node.props.children).includes("lemon_count")).length, 0, "the count itself is still never shown");
});

test("Public profile has no comments section when there are none, or when the lookup returns nothing usable", async () => {
  const profileRow = { id: "helper-1", username: "HelperOne", photo_url: null, skills: [], wom_count: 4, profile_tags: [] };
  for (const comments of [[], null, [{ gigs_worked_count: 2 }]]) {
    const client = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileRow, error: null }) }) }) }),
      rpc: async (name) => name === "get_public_lemon_comments" ? { data: comments, error: null } : { data: [{ gigs_worked_count: 2, wom_count: 4, wom_percentage: 80 }], error: null },
    };
    const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", { client });
    app.render({ username: "HelperOne" }); await flush();
    assert.equal(nodes(app.render({ username: "HelperOne" }), (node) => node.props["aria-label"] === "Lemon comments").length, 0);
  }
});

test("Browse chips select one existing category and All Services restores results", async () => {
  const gigs = ["Cleaning", "Other"].map((service_type) => ({ id: service_type, service_type, title: service_type, amount: 10 }));
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/GigTile": { default: "gig-tile" } } });
  app.render(); await flush();
  const chips = (tree) => nodes(tree, (node) => node.type === "selection-chip");
  const results = (tree) => nodes(tree, (node) => node.type === "gig-tile").map((node) => node.props.gig.id);
  let tree = app.render();
  assert.equal(results(tree).length, 2);
  chips(tree)[1].props.onClick(); tree = app.render();
  assert.deepEqual(results(tree), ["Cleaning"]);
  assert.equal(chips(tree).filter((node) => node.props.selected).length, 1);
  chips(tree)[0].props.onClick(); tree = app.render();
  assert.equal(results(tree).length, 2);
});

test("Browse: arriving directly with no area set and no prior prompt redirects once to /location; an already-prompted or already-located visitor is left alone", async () => {
  const gigs = [{ id: "g1", service_type: "Cleaning", title: "Clean", amount: 10 }];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const marked = [];
  const destinations = [];
  const fresh = await component("src/app/browse/page.tsx", "BrowseInner", {
    client,
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm: () => 0, hasPromptedForLocation: () => false, markLocationPrompted: () => marked.push("marked") },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: (url) => destinations.push(url) }) },
    },
  });
  fresh.render(); await flush();
  assert.deepEqual(destinations, ["/location?next=/browse"]);
  assert.deepEqual(marked, ["marked"]);

  const alreadyPrompted = [];
  const seen = await component("src/app/browse/page.tsx", "BrowseInner", {
    client,
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm: () => 0, hasPromptedForLocation: () => true, markLocationPrompted: () => {} },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: (url) => alreadyPrompted.push(url) }) },
    },
  });
  seen.render(); await flush();
  assert.deepEqual(alreadyPrompted, [], "already prompted once before, Browse just works unfiltered as always");
});

test("Browse tag filter appears after choosing a category and narrows results", async () => {
  const gigs = [
    { id: "g1", service_type: "Cleaning", title: "Deep clean", amount: 10, gig_tags: [{ tag: { id: "t-deep", name: "Deep Cleaning" } }] },
    { id: "g2", service_type: "Cleaning", title: "Kitchen only", amount: 12, gig_tags: [{ tag: { id: "t-kitchen", name: "Kitchen" } }] },
  ];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", {
    client,
    mocks: { "@/lib/tags": {
      loadTagCatalog: async () => ({ Cleaning: [{ id: "t-deep", name: "Deep Cleaning", service_type: "Cleaning" }, { id: "t-kitchen", name: "Kitchen", service_type: "Cleaning" }] }),
      gigTagNames: (g) => (g.gig_tags ?? []).map((l) => l.tag.name),
    }, "@/components/GigTile": { default: "gig-tile" } },
  });
  app.render(); await flush();
  let tree = app.render();
  const chip = (label) => nodes(tree, (node) => node.type === "selection-chip" && node.props.children === label)[0];
  const results = () => nodes(tree, (node) => node.type === "gig-tile").map((node) => node.props.gig.id);
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Deep Cleaning").length, 0, "no tag filter before a category is chosen");
  assert.equal(results().length, 2);
  chip("Cleaning").props.onClick();
  tree = app.render();
  assert.ok(chip("Deep Cleaning"), "tag filter appears once a category is selected");
  assert.equal(results().length, 2, "selecting a category alone does not yet narrow by tag");
  chip("Deep Cleaning").props.onClick();
  tree = app.render();
  assert.deepEqual(results(), ["g1"], "selecting a tag narrows to matching gigs");
});

// ---- Gig Swipe Discovery v1.0 ----
const swipeGig = (fields = {}) => ({ id: "gig-1", poster_id: "poster-1", service_type: "Cleaning", title: "Rake the yard",
  description: "Leaves everywhere", amount: 50, price_type: "fixed", scheduled_at: null, location_text: "Kävlinge", lat: null, lng: null, photo_url: null, gig_tags: [], ...fields });

// A drag is down at an origin, then move to an offset, then release -- each a separate real
// event with a re-render in between, same as the browser actually delivering them: the
// handler closure from one render still has the PRE-event state, so calling two events
// against the same unrendered node would read a stale `drag` and silently no-op the second.
function drag(render, dx, dy = 0) {
  render().props.onPointerDown({ clientX: 0, clientY: 0, pointerId: 1, target: {} });
  render().props.onPointerMove({ clientX: dx, clientY: dy });
  render().props.onPointerUp();
}

test("GigTile: shows the gig's summary, and View/Accept/Reject call their own callbacks without any drag", async () => {
  const calls = [];
  const app = await component("src/components/GigTile.tsx", "GigTile", {});
  let tree = app.render({ gig: swipeGig({ price_type: "negotiable" }), onView: () => calls.push("view"), onRequestAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  assert.match(textOf(tree), /Rake the yard/);
  assert.match(textOf(tree), /50 CAD/);
  assert.match(textOf(tree), /Negotiable/);
  button(tree, "View").props.onClick();
  button(tree, "Accept").props.onClick();
  button(tree, "Reject").props.onClick();
  assert.deepEqual(calls, ["view", "accept", "reject"]);
});

test("GigTile: buttons read Reject | View | Accept left-to-right, matching the left-swipe/right-swipe directions either side of View", async () => {
  const app = await component("src/components/GigTile.tsx", "GigTile", {});
  const tree = app.render({ gig: swipeGig(), onView: () => {}, onRequestAccept: () => {}, onReject: () => {} });
  const labels = nodes(tree, (node) => node.type === "button").map((node) => node.props.children);
  assert.deepEqual(labels, ["Reject", "View", "Accept"]);
});

test("GigTile: tapping the tile itself (not just the View button) opens the full view, and each button stops the tap from also doing that", async () => {
  const calls = [];
  const app = await component("src/components/GigTile.tsx", "GigTile", {});
  const tree = app.render({ gig: swipeGig(), onView: () => calls.push("view"), onRequestAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  tree.props.onClick();
  assert.deepEqual(calls, ["view"], "a plain tap on the tile opens View, the same as the View button");
  let stopped = false;
  button(tree, "Accept").props.onClick({ stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, true, "a button click stops the tap from bubbling up to the tile's own onClick");
  assert.deepEqual(calls, ["view", "accept"]);
});

test("GigTile: a right drag past the threshold calls onRequestAccept, left calls onReject, and a small drag or plain tap calls neither", async () => {
  const app = await component("src/components/GigTile.tsx", "GigTile", {});
  const calls = [];
  const render = () => app.render({ gig: swipeGig(), onView: () => {}, onRequestAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  drag(render, 0, 0);
  drag(render, 30, 0);
  assert.deepEqual(calls, [], "a tap and a small drag commit nothing");
  drag(render, 90, 0);
  assert.deepEqual(calls, ["accept"]);
  drag(render, -90, 0);
  assert.deepEqual(calls, ["accept", "reject"]);
});

test("GigTile: a committed swipe never also opens View, even though a real browser still fires a click after the pointer sequence", async () => {
  const calls = [];
  const app = await component("src/components/GigTile.tsx", "GigTile", {});
  const render = () => app.render({ gig: swipeGig(), onView: () => calls.push("view"), onRequestAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  drag(render, 90, 0);
  assert.deepEqual(calls, ["accept"]);
  render().props.onClick();
  assert.deepEqual(calls, ["accept"], "the click that follows the drag does not also open View");
});

test("AcceptConfirm: fixed price just confirms the listed amount; negotiable defaults to it but can be changed, with the same offer validation as the gig page", async () => {
  const app = await component("src/components/AcceptConfirm.tsx", "AcceptConfirm", {});
  const fixedCalls = [];
  let tree = app.render({ gig: swipeGig({ price_type: "fixed", amount: 75 }), busy: false, error: null, onConfirm: (amount, message) => fixedCalls.push([amount, message]), onCancel: () => {} });
  assert.match(textOf(tree), /75 CAD/);
  assert.equal(nodes(tree, (node) => node.type === "input").length, 0, "no offer field for a fixed-price gig");
  button(tree, "Confirm").props.onClick();
  assert.deepEqual(fixedCalls, [[75, null]]);

  const negCalls = [];
  const app2 = await component("src/components/AcceptConfirm.tsx", "AcceptConfirm", {});
  tree = app2.render({ gig: swipeGig({ price_type: "negotiable", amount: 50 }), busy: false, error: null, onConfirm: (amount, message) => negCalls.push([amount, message]), onCancel: () => {} });
  const input = nodes(tree, (node) => node.type === "input")[0];
  assert.equal(input.props.value, "50", "defaults to the listed amount");
  assert.equal(button(tree, "Confirm").props.disabled, false);
  input.props.onChange({ target: { value: "0" } });
  tree = app2.render({ gig: swipeGig({ price_type: "negotiable", amount: 50 }), busy: false, error: null, onConfirm: (amount, message) => negCalls.push([amount, message]), onCancel: () => {} });
  assert.equal(button(tree, "Confirm").props.disabled, true, "an invalid offer disables Confirm, same rule as the gig page's own offer form");
});

test("AcceptConfirm: Cancel calls onCancel, and a server error is shown without losing the form", async () => {
  const app = await component("src/components/AcceptConfirm.tsx", "AcceptConfirm", {});
  let cancelled = false;
  const tree = app.render({ gig: swipeGig(), busy: false, error: "Gig is not open for claims", onConfirm: () => {}, onCancel: () => { cancelled = true; } });
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Gig is not open for claims/);
  button(tree, "Cancel").props.onClick();
  assert.equal(cancelled, true);
});

test("FullGigView: loads and shows poster WOM/gigs-posted, falls back to Not available, and Accept/Reject/Back call the right callbacks", async () => {
  const client = {
    from: (table) => table === "gigs"
      ? { select: () => ({ eq: () => ({ then: (ok) => Promise.resolve({ count: 3, error: null }).then(ok) }) }) }
      : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "poster-1", username: "customer1", photo_url: null, skills: [], wom_count: 2 }, error: null }) }) }) },
    rpc: async () => ({ data: [{ wom_percentage: 80 }], error: null }),
  };
  const app = await component("src/components/FullGigView.tsx", "FullGigView", { client });
  const calls = [];
  app.render({ gig: swipeGig(), onClose: () => calls.push("close"), onAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  await flush();
  const tree = app.render({ gig: swipeGig(), onClose: () => calls.push("close"), onAccept: () => calls.push("accept"), onReject: () => calls.push("reject") });
  assert.match(textOf(tree), /@customer1/);
  assert.match(textOf(tree), /WOM 80%/);
  assert.match(textOf(tree), /Gigs Posted 3/);
  button(tree, "Accept").props.onClick();
  button(tree, "Reject").props.onClick();
  button(tree, "Back").props.onClick();
  assert.deepEqual(calls, ["accept", "reject", "close"]);

  const noPoster = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }), then: (ok) => Promise.resolve({ count: null, error: null }).then(ok) }) }) }), rpc: async () => ({ data: [], error: null }) };
  const app2 = await component("src/components/FullGigView.tsx", "FullGigView", { client: noPoster });
  app2.render({ gig: swipeGig(), onClose: () => {}, onAccept: () => {}, onReject: () => {} });
  await flush();
  const tree2 = app2.render({ gig: swipeGig(), onClose: () => {}, onAccept: () => {}, onReject: () => {} });
  assert.match(textOf(tree2), /Not available/);
});

test("Browse: Reject hides the gig and offers Undo; Undo brings it straight back", async () => {
  const gigs = [swipeGig({ id: "g1", title: "First" }), swipeGig({ id: "g2", title: "Second" })];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client });
  app.render(); await flush();
  let tree = app.render();
  const tiles = () => nodes(tree, (node) => node.type === "gig-tile");
  assert.equal(tiles().length, 2);
  tiles()[0].props.onReject();
  tree = app.render();
  assert.equal(tiles().length, 1, "the rejected gig disappears immediately");
  assert.equal(tiles()[0].props.gig.id, "g2");
  const undo = nodes(tree, (node) => node.type === "button" && node.props.children === "Undo")[0];
  assert.ok(undo, "an Undo control is offered");
  undo.props.onClick();
  tree = app.render();
  assert.equal(tiles().length, 2, "undo restores it to the list");
});

test("Browse: Accept while signed out goes to Sign In with this exact gig remembered as next=/browse?resume=<id>", async () => {
  const gigs = [swipeGig({ id: "g1" })];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const destinations = [];
  const app = await component("src/app/browse/page.tsx", "BrowseInner", {
    client, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: (url) => destinations.push(url), replace: () => {} }) } },
  });
  app.auth.user = null;
  app.render(); await flush();
  const tree = app.render();
  nodes(tree, (node) => node.type === "gig-tile")[0].props.onRequestAccept();
  assert.deepEqual(destinations, [`/auth/sign-in?next=${encodeURIComponent("/browse?resume=g1")}`]);
});

test("Browse: Accept on a negotiable gig while signed in opens the confirm step (an offer amount is genuine input); confirming submits the claim, shows a toast, and removes the gig", async () => {
  const gigs = [swipeGig({ id: "g1", title: "Rake the yard", price_type: "negotiable", amount: 50 })];
  const calls = [];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }),
    rpc: async (name, args) => { calls.push([name, args]); return { error: null }; },
  };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/AcceptConfirm": { default: "accept-confirm" } } });
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "gig-tile")[0].props.onRequestAccept();
  tree = app.render();
  const confirm = nodes(tree, (node) => node.type === "accept-confirm")[0];
  assert.ok(confirm, "a negotiable gig still opens the offer-entry step, rather than submitting instantly");
  assert.equal(confirm.props.gig.id, "g1");
  confirm.props.onConfirm(50, null, null);
  await flush();
  tree = app.render();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["create_claim", { p_gig_id: "g1", p_offer_amount: 50, p_message: null, p_payment_method: null }]]);
  assert.equal(nodes(tree, (node) => node.type === "accept-confirm").length, 0, "the confirm step closes on success");
  assert.equal(nodes(tree, (node) => node.type === "gig-tile").length, 0, "the gig is removed from the discovery feed");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status")[0]), /Claim sent.*Rake the yard/);
});

test("Browse: a claim failure on a negotiable gig keeps the confirm step open with the server's message, and the gig stays in the feed", async () => {
  const gigs = [swipeGig({ id: "g1", price_type: "negotiable" })];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }),
    rpc: async () => ({ error: { code: "P0001", message: "Gig is not open for claims" } }),
  };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/AcceptConfirm": { default: "accept-confirm" } } });
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "gig-tile")[0].props.onRequestAccept();
  tree = app.render();
  nodes(tree, (node) => node.type === "accept-confirm")[0].props.onConfirm(50, null);
  await flush();
  tree = app.render();
  const confirm = nodes(tree, (node) => node.type === "accept-confirm")[0];
  assert.equal(confirm.props.error, "Gig is not open for claims");
  assert.equal(nodes(tree, (node) => node.type === "gig-tile").length, 1, "an unsuccessful claim never removes the gig");
});

test("Browse: Accept on a fixed-price gig while signed in submits the claim immediately -- no confirm step, since there's nothing left to confirm or enter", async () => {
  const gigs = [swipeGig({ id: "g1", title: "Rake the yard", price_type: "fixed", amount: 50 })];
  const calls = [];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }),
    rpc: async (name, args) => { calls.push([name, args]); return { error: null }; },
  };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/AcceptConfirm": { default: "accept-confirm" } } });
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "gig-tile")[0].props.onRequestAccept();
  assert.equal(nodes(app.render(), (node) => node.type === "accept-confirm").length, 0, "no confirm step ever appears for a fixed-price accept");
  await flush();
  tree = app.render();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["create_claim", { p_gig_id: "g1", p_offer_amount: 50, p_message: null, p_payment_method: null }]]);
  assert.equal(nodes(tree, (node) => node.type === "gig-tile").length, 0, "the gig is removed from the discovery feed");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status")[0]), /Claim sent.*Rake the yard/);
});

test("Browse: a claim failure on an instant fixed-price accept surfaces as an error toast, and the gig stays in the feed", async () => {
  const gigs = [swipeGig({ id: "g1", price_type: "fixed" })];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }),
    rpc: async () => ({ error: { code: "P0001", message: "Gig is not open for claims" } }),
  };
  const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/AcceptConfirm": { default: "accept-confirm" } } });
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "gig-tile")[0].props.onRequestAccept();
  await flush();
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "accept-confirm").length, 0, "there was never a confirm form to show the error inline on");
  const status = nodes(tree, (node) => node.props.role === "status")[0];
  assert.match(textOf(status), /Gig is not open for claims/, "the server's message surfaces as a toast instead");
  assert.match(status.props.className, /bg-red-600/, "an instant-submit failure is styled as an error toast");
  assert.equal(nodes(tree, (node) => node.type === "gig-tile").length, 1, "an unsuccessful claim never removes the gig");
});

test("Browse: ?resume=<id> reopens that gig's confirm step once the list has loaded, then clears the url", async () => {
  const gigs = [swipeGig({ id: "g1" }), swipeGig({ id: "g2" })];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const destinations = [];
  const app = await component("src/app/browse/page.tsx", "BrowseInner", {
    client,
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams({ resume: "g2" }), useRouter: () => ({ replace: (url) => destinations.push(url), push: () => {} }) },
      "@/components/AcceptConfirm": { default: "accept-confirm" },
    },
  });
  app.render(); await flush();
  // Two more renders: one to pick up the now-loaded gigs (which is what lets the resume
  // effect's own dependencies change and queue it), one more to see what that effect set.
  app.render();
  const tree = app.render();
  const confirm = nodes(tree, (node) => node.type === "accept-confirm")[0];
  assert.ok(confirm, "the resumed gig's confirm step opens automatically");
  assert.equal(confirm.props.gig.id, "g2");
  assert.ok(destinations.includes("/browse"), "the resume param is cleared from the url");
});

// public_profiles.skills is JSONB. Mirrors how postgrest-js serializes .contains() and how
// PostgREST then treats it, so a wrong argument shape fails here as it does against the
// real project: an array becomes the PostgreSQL-array literal cs.{Yard Work}, which a jsonb
// column rejects with 22P02 (HTTP 400); a JSON string becomes cs.["Yard Work"], which works.
function skillsContains(profiles, filters, column, value) {
  const serialized = typeof value === "string" ? `cs.${value}` : Array.isArray(value) ? `cs.{${value.join(",")}}` : `cs.${JSON.stringify(value)}`;
  filters.push(`${column}=${serialized}`);
  const body = serialized.slice(3);
  if (column !== "skills" || !body.startsWith("[")) return { data: null, error: { code: "22P02", message: "invalid input syntax for type json" } };
  const wanted = JSON.parse(body);
  return { data: profiles.filter((p) => wanted.every((skill) => p.skills.includes(skill))), error: null };
}
function helperClient(profiles, filters = []) {
  return { from: () => ({ select: () => ({ contains: (column, value) => {
    // Tracked separately from `filters` (the skills=cs.[...] log some tests assert on
    // exactly): excluding the signed-in visitor's own profile is a second, independent
    // filter, not part of that containment-shape assertion.
    let excludeId = null;
    const node = {
      neq: (neqColumn, neqValue) => { if (neqColumn === "id") excludeId = neqValue; return node; },
      then: (resolve, reject) => Promise.resolve(skillsContains(profiles, filters, column, value)).then((result) => {
        if (excludeId != null && !result.error) return { ...result, data: result.data.filter((p) => p.id !== excludeId) };
        return result;
      }).then(resolve, reject),
    };
    return node;
  } }) }) };
}
const helperTagsMock = { withProfileTags: async (_supabase, rows) => rows, profileTagsForCategory: (profile, category) => (profile.profile_tags ?? []).map((link) => link.tag).filter((tag) => tag.service_type === category) };
// Specializations are chosen in the same bottom sheet as on the profile page: "+ Add", then tick a row.
const addSpecializations = (tree) => nodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Add specializations")[0];
const specializationRow = (tree, name) => nodes(tree, (node) => node.type === "option-sheet")
  .flatMap((sheet) => nodes(sheet, (node) => node.type === "button" && node.props.role === "checkbox" && textOf(node.props.children[0]) === name))[0];
function pickSpecialization(app, name) {
  addSpecializations(app.render()).props.onClick();
  specializationRow(app.render(), name).props.onClick();
  return app.render();
}
// HelperCard is a locally-defined component used via JSX (<HelperCard .../>);
// this harness never auto-invokes custom function components (only host
// elements and pre-mocked string types), so — same workaround already used
// for my-gigs' GigRow/Bucketed — assert on the un-invoked element's own
// props rather than descending into its rendered output.
const helperUsernames = (tree) => nodes(tree, (node) => node.props?.profile?.username).map((node) => node.props.profile.username);

test("Find a Helper requires a category before showing tags or results", async () => {
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([]),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({ Cleaning: [{ id: "t1", name: "Deep Cleaning", service_type: "Cleaning" }] }), ...helperTagsMock } },
  });
  app.render(); await flush();
  const tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Deep Cleaning").length, 0, "no tag filter before a category is chosen");
  assert.equal(helperUsernames(tree).length, 0, "no results before a category is chosen");
  assert.equal(nodes(tree, (node) => node.props.children === "Choose a category to see nearby helpers.").length, 1);
});

test("Find a Helper never shows the signed-in visitor their own profile, even when it matches the category", async () => {
  const profiles = [
    { id: user.id, username: "Tester123", photo_url: null, skills: ["Cleaning"], wom_count: 0, profile_tags: [] },
    { id: "a", username: "HelperA", photo_url: null, skills: ["Cleaning"], wom_count: 3, profile_tags: [] },
  ];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock } },
  });
  let tree = app.render();
  nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Cleaning")[0].props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  assert.deepEqual(helperUsernames(tree), ["HelperA"], "the signed-in visitor's own profile never appears in their own search");
});

test("Find a Helper (signed out) still shows every matching profile -- there is no own-profile exclusion without an account", async () => {
  const profiles = [{ id: "a", username: "HelperA", photo_url: null, skills: ["Cleaning"], wom_count: 3, profile_tags: [] }];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock } },
  });
  app.auth.user = null;
  let tree = app.render();
  nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Cleaning")[0].props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  assert.deepEqual(helperUsernames(tree), ["HelperA"]);
});

test("Find a Helper matches on category alone when no tag filter is selected, including legacy helpers with no tags", async () => {
  const profiles = [
    { id: "a", username: "HelperA", photo_url: null, skills: ["Cleaning"], wom_count: 3, profile_tags: [{ tag: { id: "t1", name: "Deep Cleaning", service_type: "Cleaning" } }] },
    { id: "c", username: "HelperC", photo_url: null, skills: ["Cleaning"], wom_count: 5, profile_tags: [] },
  ];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({ Cleaning: [{ id: "t1", name: "Deep Cleaning", service_type: "Cleaning" }] }), ...helperTagsMock } },
  });
  app.render(); await flush();
  let tree = app.render();
  const chip = (label) => nodes(tree, (node) => node.type === "selection-chip" && node.props.children === label)[0];
  chip("Cleaning").props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  assert.deepEqual(helperUsernames(tree).sort(), ["HelperA", "HelperC"], "every category-matching helper shown, including one with no specialization tags");
  assert.equal(nodes(tree, (node) => node.props.children === "Matching specializations").length, 0, "no partition heading when no tag filter is active");
});

const originLocationMock = { loadJourneyLocation: () => ({ text: "Origin", lat: 0, lng: 0 }), haversineKm };

// The distance control is now "Any distance" (checkbox) plus a RadiusSlider (mocked as a
// "radius-slider" node) shown only while that checkbox is unchecked. Passing km === null
// checks "Any distance"; any other km unchecks it (uncovering the slider) and sets its value.
function setDistance(app, tree, km) {
  const checkbox = nodes(tree, (node) => node.type === "input" && node.props.type === "checkbox")[0];
  if (km === null) {
    if (checkbox.props.checked) return app.render();
    checkbox.props.onChange({ target: { checked: true } });
    return app.render();
  }
  if (checkbox.props.checked) { checkbox.props.onChange({ target: { checked: false } }); tree = app.render(); }
  nodes(tree, (node) => node.type === "radius-slider")[0].props.onChange(km);
  return app.render();
}

test("Find a Helper: Any distance includes helpers with and without a public location", async () => {
  const profiles = [
    { id: "a", username: "NearHelper", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: 0.01, public_lng: 0, profile_tags: [] },
    { id: "b", username: "NoLocationHelper", photo_url: null, skills: ["Cleaning"], wom_count: 2, public_lat: null, public_lng: null, profile_tags: [] },
  ];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock },
  });
  app.render(); await flush();
  let tree = app.render();
  const chip = (label) => nodes(tree, (node) => node.type === "selection-chip" && node.props.children === label)[0];
  chip("Cleaning").props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  // A radius is active by default (same as Browse's slider); explicitly choose Any distance.
  tree = setDistance(app, tree, null);
  assert.deepEqual(helperUsernames(tree).sort(), ["NearHelper", "NoLocationHelper"], "Any distance shows every category match regardless of location");
});

test("Find a Helper distance filter narrows by 5/10/25 km boundaries, excludes helpers without a public location, and sorts nearest-first", async () => {
  const kmPerDegLat = haversineKm(0, 0, 1, 0);
  const at = (km) => km / kmPerDegLat;
  const profiles = [
    { id: "near", username: "Near4km", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: at(4), public_lng: 0, profile_tags: [] },
    { id: "mid", username: "Mid9km", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: at(9), public_lng: 0, profile_tags: [] },
    { id: "far", username: "Far24km", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: at(24), public_lng: 0, profile_tags: [] },
    { id: "beyond", username: "Beyond26km", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: at(26), public_lng: 0, profile_tags: [] },
    { id: "none", username: "NoLocation", photo_url: null, skills: ["Cleaning"], wom_count: 1, public_lat: null, public_lng: null, profile_tags: [] },
  ];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock },
  });
  app.render(); await flush();
  let tree = app.render();
  const chip = (label) => nodes(tree, (node) => node.type === "selection-chip" && node.props.children === label)[0];
  chip("Cleaning").props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  tree = setDistance(app, tree, null);
  assert.deepEqual(helperUsernames(tree).sort(), ["Beyond26km", "Far24km", "Mid9km", "Near4km", "NoLocation"], "Any distance still includes everyone");

  tree = setDistance(app, tree, 5);
  assert.deepEqual(helperUsernames(tree), ["Near4km"], "5 km radius includes only the 4 km helper; excludes the one with no location entirely (not just from the radius)");

  tree = setDistance(app, tree, 10);
  assert.deepEqual(helperUsernames(tree), ["Near4km", "Mid9km"], "10 km radius adds the 9 km helper, nearest-first order");

  tree = setDistance(app, tree, 25);
  assert.deepEqual(helperUsernames(tree), ["Near4km", "Mid9km", "Far24km"], "25 km radius adds the 24 km helper but excludes the 26 km one");
});

// ---------------------------------------------------------------------------
// Navigation, My Gigs, Messages, notifications and the gig hub
// ---------------------------------------------------------------------------
const sectionLabels = (tree) => nodes(tree, (node) => node.type === "section").map((node) => node.props["aria-label"]);
const sectionNamed = (tree, label) => nodes(tree, (node) => node.type === "section" && node.props["aria-label"] === label)[0];

// Minimal chainable Supabase fake: `resolve(query, single)` decides each result.
function fakeDb(resolve) {
  return {
    from(table) {
      const query = { table, eq: {}, in: {}, or: null };
      const api = {
        select() { return api; }, order() { return api; }, limit() { return api; }, not() { return api; }, is() { return api; }, neq() { return api; },
        eq(field, value) { query.eq[field] = value; return api; },
        in(field, value) { query.in[field] = value; return api; },
        or(value) { query.or = value; return api; },
        maybeSingle() { return Promise.resolve(resolve(query, true)); },
        then(ok, bad) { return Promise.resolve(resolve(query, false)).then(ok, bad); },
      };
      return api;
    },
    rpc: async () => ({ error: null }),
    channel() { const channel = { on() { return channel; }, subscribe() { return channel; } }; return channel; },
    removeChannel() {},
  };
}

const myGig = (id, fields = {}) => ({ id, title: id, poster_id: user.id, selected_provider_id: null, status: "active", amount: 50, location_text: "Kävlinge", scheduled_at: "2026-10-30T12:00:00Z", gig_tags: [], ...fields });
function myGigsDb({ fail, calls = [], empty = false, sentRequests = [], receivedRequests = [] } = {}) {
  const data = empty ? { posted: [], helping: [], myClaims: [], pending: [], profiles: [], sentRequests: [], receivedRequests: [] } : {
    posted: [myGig("g-open"), myGig("g-acc", { selected_provider_id: "h1", agreed_amount: 45 }), myGig("g-prog", { status: "in_progress", selected_provider_id: "h1" }),
      myGig("g-done", { status: "completed", selected_provider_id: "h1" }), myGig("g-draft", { status: "draft" }), myGig("g-cancel", { status: "cancelled" })],
    helping: [myGig("h-pending", { poster_id: "c1" }), myGig("h-acc", { poster_id: "c1", selected_provider_id: user.id, agreed_amount: 40 }),
      myGig("h-prog", { poster_id: "c1", status: "in_progress", selected_provider_id: user.id }), myGig("h-done", { poster_id: "c1", status: "completed", selected_provider_id: user.id }),
      myGig("h-lost", { poster_id: "c1", selected_provider_id: "someone" }), myGig("h-cancelled", { poster_id: "c1", status: "cancelled" })],
    myClaims: [{ gig_id: "h-pending", state: "pending", offer_amount: 40 }, { gig_id: "h-acc", state: "selected", offer_amount: 40 }, { gig_id: "h-lost", state: "rejected" }, { gig_id: "h-cancelled", state: "rejected" }],
    pending: [{ gig_id: "g-open" }, { gig_id: "g-open" }],
    profiles: [{ id: "h1", username: "helper1" }, { id: "c1", username: "customer1" }],
    sentRequests, receivedRequests,
  };
  return fakeDb((query) => {
    let label, rows;
    if (query.table === "gigs" && query.eq.poster_id) { label = "gigs-posted"; rows = data.posted; }
    else if (query.table === "gigs" && query.or) { label = "gigs-helping"; rows = data.helping; }
    else if (query.table === "claims" && query.eq.provider_id) { label = "claims-helping"; rows = data.myClaims; }
    else if (query.table === "claims") { label = "claims-pending"; rows = data.pending; }
    else if (query.table === "public_profiles") { label = "profiles"; rows = data.profiles.filter((profile) => query.in.id.includes(profile.id)); }
    else if (query.table === "direct_requests" && query.in.gig_id) { label = "direct-requests-sent"; rows = data.sentRequests.filter((row) => query.in.gig_id.includes(row.gig_id)); }
    else if (query.table === "direct_requests") { label = "direct-requests-received"; rows = data.receivedRequests; }
    calls.push(label);
    if (label === fail) return { data: null, error: new Error("failed") };
    // Every branch above sets `rows`; an unmatched query (a table/shape this fake doesn't
    // model) is a test-setup bug, not a "no rows" result -- fail loudly instead of the
    // `undefined === undefined` coincidence silently looking like success.
    if (rows === undefined) throw new Error(`myGigsDb: unhandled query for table "${query.table}"`);
    return { data: rows, error: null };
  });
}
async function openMyGigs(options = {}, mocks = {}) {
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client: myGigsDb(options), mocks });
  app.render(); await flush();
  return { app, tree: app.render() };
}

test("bottom navigation is exactly Home | Explore | My Gigs | Profile; header has Messages and Gig Updates, no username", async () => {
  const app = await component("src/components/Nav.tsx", "Nav", { mocks: { "@/components/GigUpdatesBell": { default: "notifications-bell" } } });
  const tree = app.render();
  const header = nodes(tree, (node) => node.type === "header")[0];
  assert.equal(nodes(header, (node) => node.type === "messages-link").length, 1, "Messages icon in the header");
  assert.equal(nodes(header, (node) => node.type === "notifications-bell").length, 1, "Gig Updates icon in the header");
  assert.equal(nodes(header, (node) => node.type === "a" && node.props.href === "/profile").length, 0, "no username link: Profile is already in the bottom bar");
  const nav = nodes(tree, (node) => node.type === "nav")[0];
  const links = nodes(nav, (node) => node.type === "a");
  assert.deepEqual(links.map((link) => textOf(link.props.children[1])), ["Home", "Explore", "My Gigs", "Profile"]);
  assert.deepEqual(links.map((link) => link.props.href), ["/", "/browse", "/my-gigs", "/profile"]);
  assert.equal(nodes(nav, (node) => node.props.href === "/messages").length, 0, "Messages is not a bottom tab");
});

test("My Gigs tabs are 'I Need Help' and 'I'm Helping'", async () => {
  const { tree } = await openMyGigs();
  const tabs = nodes(tree, (node) => node.props.role === "tab");
  assert.deepEqual(tabs.map(textOf), ["I Need Help", "I'm Helping"]);
  assert.deepEqual(tabs.map((tab) => tab.props["aria-selected"]), [true, false]);
});

test("My Gigs / I Need Help groups posted gigs by the existing statuses, with proposal counts and the selected helper", async () => {
  const { tree } = await openMyGigs();
  assert.deepEqual(sectionLabels(tree), ["Open", "Accepted", "In progress", "Completed", "Drafts", "Cancelled"]);
  const open = sectionNamed(tree, "Open");
  const openLinks = nodes(open, (node) => node.type === "a");
  assert.ok(openLinks.some((link) => link.props.href === "/gigs/g-open#proposals" && textOf(link) === "2 proposals"), "proposal count leads to that gig's proposals");
  assert.ok(openLinks.some((link) => link.props.href === "/gigs/g-open" && textOf(link) === "View gig"));
  assert.match(textOf(open), /Oct 30 · Kävlinge · Budget 50 CAD/);
  assert.doesNotMatch(textOf(open), /Helper:/, "no helper before one is selected");
  assert.match(textOf(sectionNamed(tree, "Accepted")), /Helper: @helper1 · Agreed price: 45 CAD/, "budget stays visible, agreed price is shown once someone is accepted");
  assert.match(textOf(sectionNamed(tree, "In progress")), /Helper: @helper1/);
  assert.deepEqual(nodes(sectionNamed(tree, "Accepted"), (node) => node.type === "badge").map((node) => node.props.status), ["active"], "the real gig status is shown");
  assert.deepEqual(nodes(sectionNamed(tree, "In progress"), (node) => node.type === "badge").map((node) => node.props.status), ["in_progress"]);
});

test("My Gigs / I'm Helping maps the existing claim and gig lifecycle to sections and badges", async () => {
  const { app, tree: first } = await openMyGigs();
  nodes(first, (node) => node.props.role === "tab")[1].props.onClick();
  const tree = app.render();
  assert.deepEqual(sectionLabels(tree), ["Proposals", "Accepted", "In progress", "Completed", "Not selected or closed"]);
  assert.match(textOf(sectionNamed(tree, "Proposals")), /Proposal pending/);
  assert.match(textOf(sectionNamed(tree, "Proposals")), /Customer: @customer1/);
  assert.match(textOf(sectionNamed(tree, "Proposals")), /Your offer: 40 CAD/);
  assert.match(textOf(sectionNamed(tree, "Accepted")), /Accepted/);
  assert.match(textOf(sectionNamed(tree, "Accepted")), /Agreed price: 40 CAD/);
  assert.match(textOf(sectionNamed(tree, "In progress")), /In progress/);
  assert.match(textOf(sectionNamed(tree, "Completed")), /Completed/);
  const closed = textOf(sectionNamed(tree, "Not selected or closed"));
  assert.match(closed, /Not selected/);
  assert.match(closed, /Gig cancelled/);
  assert.ok(nodes(sectionNamed(tree, "Proposals"), (node) => node.type === "a" && node.props.href === "/gigs/h-pending").length >= 1);
});

test("My Gigs opens on I'm Helping when linked with ?tab=helping", async () => {
  const { tree } = await openMyGigs({}, { "next/navigation": { useSearchParams: () => new URLSearchParams("tab=helping") } });
  assert.deepEqual(nodes(tree, (node) => node.props.role === "tab").map((tab) => tab.props["aria-selected"]), [false, true]);
  assert.equal(sectionLabels(tree)[0], "Proposals");
});

test("My Gigs empty states point to Post a gig and Explore", async () => {
  const { app, tree: first } = await openMyGigs({ empty: true });
  assert.ok(nodes(first, (node) => node.type === "a" && node.props.href === "/post"));
  nodes(first, (node) => node.props.role === "tab")[1].props.onClick();
  assert.ok(nodes(app.render(), (node) => node.type === "a" && node.props.href === "/browse"));
});

for (const [fail, failingTab] of [["gigs-posted", 0], ["claims-pending", 0], ["claims-helping", 1], ["gigs-helping", 1]]) {
  test(`My Gigs isolates a ${fail} failure to its tab and retries only that tab`, async () => {
    const calls = [];
    const { app, tree: first } = await openMyGigs({ fail, calls });
    const select = (index) => { nodes(app.render(), (node) => node.props.role === "tab")[index].props.onClick(); return app.render(); };
    let tree = select(failingTab ? 0 : 1);
    assert.equal(nodes(tree, (node) => node.props.role === "alert").length, 0, "the other tab is unaffected");
    assert.ok(sectionLabels(tree).length > 0);
    tree = select(failingTab);
    assert.equal(nodes(tree, (node) => node.props.role === "alert").length, 1);
    calls.length = 0;
    button(tree, "Retry").props.onClick(); app.render(); await flush();
    const other = failingTab ? ["gigs-posted", "claims-pending"] : ["claims-helping", "gigs-helping"];
    assert.ok(calls.length > 0);
    assert.ok(calls.every((label) => !other.includes(label)), "retry only reloads the failed tab's data");
    void first;
  });
}

test("Messages inbox lists gig conversations newest first with the other person, preview and unread count", async () => {
  const now = Date.now();
  const message = (id, gig_id, sender_id, body, ageSeconds, read_at = null) => ({ id, gig_id, sender_id, body, created_at: new Date(now - ageSeconds * 1000).toISOString(), read_at });
  const client = fakeDb((query) => {
    if (query.table === "gigs") return { data: [
      { id: "g1", title: "Yard Cleaning", poster_id: user.id, selected_provider_id: "h1" },
      { id: "g2", title: "Dog Walking", poster_id: "c2", selected_provider_id: user.id },
      { id: "g3", title: "No messages yet", poster_id: user.id, selected_provider_id: "h3" },
    ], error: null };
    if (query.table === "chat_messages") return { data: [
      message("m1", "g2", "c2", "Are you free tomorrow?", 30), message("m2", "g2", "c2", "Hello", 300),
      message("m3", "g1", user.id, "Yes, Thursday at 2 works.", 120),
    ], error: null };
    return { data: [{ id: "h1", username: "helper1" }, { id: "c2", username: "customer2" }], error: null };
  });
  const app = await component("src/app/messages/page.tsx", "MessagesInner", { client, mocks: { "@/lib/my-gigs": myGigsLib } });
  app.render(); await flush();
  const tree = app.render();
  const rows = nodes(tree, (node) => node.type === "li");
  assert.equal(rows.length, 2, "only gigs that actually have messages");
  const [newest, older] = rows.map((row) => nodes(row, (node) => node.type === "a")[0]);
  assert.equal(newest.props.href, "/gigs/g2#messages");
  assert.equal(older.props.href, "/gigs/g1#messages");
  assert.match(textOf(newest), /Dog Walking/); assert.match(textOf(newest), /@customer2/); assert.match(textOf(newest), /Are you free tomorrow\?/);
  assert.equal(nodes(newest, (node) => node.props.role === "img")[0].props["aria-label"], "2 unread", "unread has an accessible name");
  assert.match(textOf(older), /You: Yes, Thursday at 2 works\./);
  assert.match(textOf(older), /@helper1/);
  assert.equal(nodes(older, (node) => node.props.role === "img").length, 0);
});

test("Messages inbox explains when there are no conversations", async () => {
  const app = await component("src/app/messages/page.tsx", "MessagesInner", { client: fakeDb(() => ({ data: [], error: null })), mocks: { "@/lib/my-gigs": myGigsLib } });
  app.render(); await flush();
  assert.equal(nodes(app.render(), (node) => /No conversations yet/.test(textOf(node)) && node.type === "p").length, 1);
});

test("Messages header link carries an accessible unread count and opens the inbox", async () => {
  for (const [count, label] of [[3, "Messages, 3 unread"], [0, "Messages"]]) {
    const listeners = [];
    const client = { ...fakeDb(() => ({ count, error: null })), };
    const app = await component("src/components/MessagesLink.tsx", "MessagesLink", {
      client, globals: { window: { addEventListener: (name) => listeners.push(name), removeEventListener() {} } },
      mocks: { "next/navigation": { usePathname: () => "/browse" } },
    });
    app.render(); await flush();
    const link = nodes(app.render(), (node) => node.type === "a")[0];
    assert.equal(link.props.href, "/messages");
    assert.equal(link.props["aria-label"], label);
    assert.deepEqual(listeners, ["esg:messages-read"], "badge refreshes when a conversation is opened");
  }
});

test("Gig Updates: accessible unread count, and each one opens its gig (new proposals land on the proposals list)", async () => {
  const items = [
    { id: "n1", gig_id: "g1", type: "claim_received", message: "New proposal", read: false },
    { id: "n2", gig_id: "g2", type: "selected", message: "You were selected", read: false },
    { id: "n3", gig_id: "g3", type: "resolved", message: "Resolved", read: true },
  ];
  const pushed = [], updates = [];
  const query = { select() { return query; }, eq() { return query; }, order() { return query; }, limit() { return Promise.resolve({ data: items }); },
    update(payload) { updates.push(payload); return { eq: async () => ({ error: null }) }; } };
  const client = { from: () => query, channel() { const c = { on() { return c; }, subscribe() { return c; } }; return c; }, removeChannel() {} };
  const app = await component("src/components/GigUpdatesBell.tsx", "GigUpdatesBell", { client, mocks: { "next/navigation": { useRouter: () => ({ push: (url) => pushed.push(url) }) } } });
  app.render(); await flush();
  let tree = app.render();
  const bell = () => nodes(tree, (node) => node.type === "button" && /^Gig Updates/.test(node.props["aria-label"] ?? ""))[0];
  assert.equal(bell().props["aria-label"], "Gig Updates, 2 unread");
  bell().props.onClick(); tree = app.render();
  const open = (label) => nodes(tree, (node) => node.type === "button" && node.props.children === label)[0];
  await open("New proposal").props.onClick();
  await open("You were selected").props.onClick();
  assert.deepEqual(pushed, ["/gigs/g1#proposals", "/gigs/g2"]);
  assert.equal(updates.length, 2, "unread notifications are marked read when opened");
});

test("Chat opening marks the other party's messages read and tells the header badge to refresh", async () => {
  const updates = [], events = [];
  const rows = [{ id: "m1", gig_id: "g1", sender_id: "other", body: "Hi", created_at: "2026-10-01T10:00:00Z", read_at: null }];
  const query = { select() { return query; }, eq() { return query; }, order() { return { then: (ok) => Promise.resolve({ data: rows }).then(ok) }; },
    update(payload) { updates.push(payload); const chain = { eq() { return chain; }, neq() { return chain; }, is() { return Promise.resolve({ error: null }); } }; return chain; } };
  const noProposals = { select() { return noProposals; }, eq() { return noProposals; }, order() { return { then: (ok) => Promise.resolve({ data: [] }).then(ok) }; } };
  const client = { from: (table) => (table === "price_proposals" ? noProposals : query), channel() { const c = { on() { return c; }, subscribe() { return c; } }; return c; }, removeChannel() {} };
  const app = await component("src/components/ChatPanel.tsx", "ChatPanel", {
    client, globals: { Event: class { constructor(type) { this.type = type; } }, window: { dispatchEvent: (event) => events.push(event.type) } },
  });
  app.render({ gigId: "g1", currentUserId: user.id, readOnly: false }); await flush();
  assert.equal(updates.length, 1);
  assert.ok(typeof updates[0].read_at === "string");
  assert.deepEqual(events, ["esg:messages-read"]);
});

// Gig hub ------------------------------------------------------------------
function gigHubDb({ gig, claims = [], myClaim = null, myCompletion = null, address = null, addressQueries = [] }) {
  return fakeDb((query, single) => {
    if (query.table === "gigs") return { data: gig, error: null };
    if (query.table === "gig_completions") return { data: myCompletion ? { outcome: myCompletion } : null, error: null };
    if (query.table === "gig_private_locations") { addressQueries.push(query.eq.gig_id); return { data: address ? { address_text: address } : null, error: null }; }
    if (query.table === "public_profiles") return { data: [{ id: "poster-1", username: "customer1" }, { id: "helper-1", username: "helper1" }].filter((row) => query.in.id.includes(row.id)), error: null };
    if (query.table === "claims" && query.eq.provider_id) return { data: myClaim, error: null };
    if (query.table === "claims") return { data: claims, error: null };
    return { data: single ? null : [], error: null };
  });
}
async function openGig(fields, db = {}, asUser = user.id) {
  const gig = { id: "gig-1", poster_id: "poster-1", selected_provider_id: null, status: "active", title: "Yard Cleaning", description: "Rake leaves", service_type: "Yard Work",
    photo_url: null, amount: 50, location_text: "Kävlinge", scheduled_at: null, start_requested_at: null, incomplete_choice_phase: false, amount_paid: null, amount_received: null, gig_tags: [], ...fields };
  const rpcs = [];
  const client = gigHubDb({ gig, ...db });
  client.rpc = async (name, args) => { rpcs.push([name, args]); return { error: null }; };
  const app = await component("src/app/gigs/[id]/page.tsx", "GigDetails", {
    client, globals: { window: { confirm: () => true, location: { hash: "" } }, document: { getElementById: () => null } },
    mocks: { "@/components/ChatPanel": { default: "chat-panel" } },
  });
  app.auth.user = { id: asUser };
  app.render({ id: "gig-1" }); await flush();
  return { app, rpcs, tree: app.render({ id: "gig-1" }), props: { id: "gig-1" } };
}

test("Gig hub (owner, open): proposals live on the gig, with Accept offer, Cancel and a back link to My Gigs", async () => {
  const claims = [{ id: "c1", gig_id: "gig-1", provider_id: "helper-1", state: "pending", profile: undefined }];
  const { app, rpcs, tree, props } = await openGig({ poster_id: user.id }, { claims });
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/my-gigs" && /My Gigs/.test(textOf(node))));
  const proposals = nodes(tree, (node) => node.props.id === "proposals")[0];
  assert.ok(proposals, "proposals anchor exists for notification/My Gigs deep links");
  assert.match(textOf(proposals), /Your budget: 50 CAD · 1 proposal/);
  await nodes(proposals, (node) => node.type === "button" && textOf(node) === "Accept offer")[0].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["select_provider", { p_gig_id: "gig-1", p_claim_id: "c1" }], "uses the existing lifecycle RPC");
  await nodes(tree, (node) => node.type === "button" && textOf(node) === "Cancel gig")[0].props.onClick();
  assert.equal(rpcs[1][0], "cancel_gig");
  void app; void props;
});

test("Gig hub (owner, draft): offers both ways forward, Post publicly and Find helpers nearby", async () => {
  const { rpcs, tree } = await openGig({ poster_id: user.id, status: "draft", payment_methods: ["cash"] });
  const labels = nodes(tree, (node) => node.type === "button").map(textOf);
  assert.ok(labels.includes("Post publicly") && labels.includes("Find helpers nearby"), "both options are shown, neither is the default");
  await nodes(tree, (node) => node.type === "button" && textOf(node) === "Post publicly")[0].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["publish_gig", { p_gig_id: "gig-1", p_payment_methods: null }]);
});

test("Gig hub (owner, draft): Find helpers nearby moves the draft to the helper search", async () => {
  const { rpcs, tree } = await openGig({ poster_id: user.id, status: "draft", payment_methods: ["cash"] });
  await nodes(tree, (node) => node.type === "button" && textOf(node) === "Find helpers nearby")[0].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["find_helpers_for_gig", { p_gig_id: "gig-1", p_payment_methods: null }]);
});

test("Gig hub: price negotiation in the chat is only open for a negotiable gig, never a fixed-price one", async () => {
  const chatProps = async (fields, asUser) => nodes((await openGig({ poster_id: "poster-1", selected_provider_id: "helper-1", ...fields }, {}, asUser)).tree, (node) => node.type === "chat-panel")[0].props;
  for (const asUser of ["poster-1", "helper-1"]) {
    assert.equal((await chatProps({ price_type: "fixed" }, asUser)).negotiation.open, false, `fixed price, as ${asUser}`);
    assert.equal((await chatProps({ price_type: "negotiable" }, asUser)).negotiation.open, true, `negotiable, as ${asUser}`);
  }
  assert.equal((await chatProps({ price_type: "negotiable", start_requested_at: "2026-10-01T10:00:00Z" }, "poster-1")).negotiation.open, false, "still closes once the helper asks to start");
});

test("Gig hub: the helper can add proof photos only after marking the gig complete; the poster only sees them", async () => {
  const photos = async (fields, db, asUser) => nodes((await openGig({ status: "in_progress", selected_provider_id: "helper-1", ...fields }, db, asUser)).tree, (node) => node.type === "proof-photos")[0];
  assert.equal((await photos({}, { myCompletion: "complete" }, "helper-1")).props.canAdd, true, "helper, marked complete");
  assert.equal((await photos({}, {}, "helper-1")).props.canAdd, false, "helper, not marked yet");
  assert.equal((await photos({}, { myCompletion: "incomplete" }, "helper-1")).props.canAdd, false, "helper marked it incomplete");
  const poster = await photos({ poster_id: "poster-1" }, { myCompletion: "complete" }, "poster-1");
  assert.equal(poster.props.canAdd, false, "the poster never uploads");
  assert.equal(poster.props.helperName, "helper1");
  assert.equal(await photos({ status: "active", start_requested_at: null }, { myCompletion: "complete" }, "helper-1"), undefined, "nothing before the gig starts");
});

test("Gig hub (owner, helper selected): shows the helper and the gig's messages section", async () => {
  const { tree } = await openGig({ poster_id: user.id, selected_provider_id: "helper-1" });
  assert.match(textOf(nodes(tree, (node) => node.type === "p" && /You posted this gig/.test(textOf(node)))[0]), /Helper: @helper1/);
  const messages = nodes(tree, (node) => node.props.id === "messages")[0];
  assert.ok(messages && nodes(messages, (node) => node.type === "chat-panel").length === 1, "existing gig-scoped chat is the Messages section");
});

test("Gig hub: either party can Block the other, except while in progress/awaiting payment/disputed (ESG-SAFE-001/002 v1.0, Block only)", async () => {
  const poster = await openGig({ poster_id: user.id, selected_provider_id: "helper-1" });
  const posterBlock = buttonText(poster.tree, "Block @helper1");
  assert.ok(posterBlock, "the poster can block the helper");
  await posterBlock.props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(poster.rpcs)), [["block_user", { p_blocked_id: "helper-1" }]]);

  const helperView = await openGig({ poster_id: "poster-1", selected_provider_id: user.id });
  const helperBlock = buttonText(helperView.tree, "Block @customer1");
  assert.ok(helperBlock, "the helper can block the poster");
  await helperBlock.props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(helperView.rpcs)), [["block_user", { p_blocked_id: "poster-1" }]]);

  for (const status of ["in_progress", "awaiting_payment", "disputed"]) {
    const { tree } = await openGig({ poster_id: user.id, selected_provider_id: "helper-1", status });
    assert.equal(nodes(tree, (node) => node.type === "button" && /^Block /.test(textOf(node))).length, 0, `no Block button while ${status}`);
  }
});

test("Gig hub (helper): back link goes to I'm Helping and proposal state is explained", async () => {
  const pending = await openGig({}, { myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "pending" } });
  assert.ok(nodes(pending.tree, (node) => node.type === "a" && node.props.href === "/my-gigs?tab=helping"));
  assert.ok(nodes(pending.tree, (node) => /Offer sent/.test(textOf(node))).length > 0);

  const accepted = await openGig({ selected_provider_id: user.id }, { myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "selected" } });
  assert.ok(nodes(accepted.tree, (node) => /Your offer was accepted/.test(textOf(node))).length > 0);
  assert.ok(nodes(accepted.tree, (node) => node.type === "button" && textOf(node) === "START").length === 1, "existing lifecycle action");
  assert.ok(nodes(accepted.tree, (node) => node.props.id === "messages").length === 1);

  const rejected = await openGig({ selected_provider_id: "other-helper" }, { myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "rejected" } });
  assert.ok(nodes(rejected.tree, (node) => /Not selected/.test(textOf(node))).length > 0);
});

test("Gig hub (helper, no offer yet): the offer form defaults to the budget and sends amount and message through create_claim", async () => {
  const { app, rpcs, tree, props } = await openGig({ amount: 50 });
  const form = nodes(tree, (node) => node.type === "form" && node.props["aria-label"] === "Make an offer")[0];
  assert.ok(form, "Make an offer form");
  const amountInput = nodes(form, (node) => node.type === "input")[0];
  assert.equal(amountInput.props.value, "50", "defaults to the posted budget");
  assert.match(textOf(form), /budget is 50 CAD/);
  await form.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["create_claim", { p_gig_id: "gig-1", p_offer_amount: 50, p_message: null, p_payment_method: null }]);

  nodes(form, (node) => node.type === "input")[0].props.onChange({ target: { value: "42.5" } });
  nodes(form, (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  I can come Saturday  " } });
  const edited = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Make an offer")[0];
  await edited.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[1])), ["create_claim", { p_gig_id: "gig-1", p_offer_amount: 42.5, p_message: "I can come Saturday", p_payment_method: null }]);
});

test("Gig hub (helper): an invalid offer amount is rejected in the UI without calling the server", async () => {
  const { app, rpcs, tree, props } = await openGig({ amount: 50 });
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "-5" } });
  const form = nodes(app.render(props), (node) => node.type === "form")[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(rpcs.length, 0);
  assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), /positive offer/);
});

test("Gig hub (helper, pending offer): shows the offer, can withdraw it, and cannot send a second one", async () => {
  const { rpcs, tree } = await openGig({}, { myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "pending", offer_amount: 42, message: "Saturday works" } });
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0, "no second offer form");
  assert.match(textOf(nodes(tree, (node) => /Offer sent/.test(textOf(node)))[0]), /42 CAD/);
  await nodes(tree, (node) => node.type === "button" && textOf(node) === "Withdraw offer")[0].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["withdraw_claim", { p_gig_id: "gig-1" }]);
});

test("Gig hub (helper, withdrawn offer): offers stay closed because the server never reopens a withdrawn offer", async () => {
  const { tree } = await openGig({}, { myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "withdrawn", offer_amount: 42 } });
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
  assert.ok(nodes(tree, (node) => /You withdrew your offer/.test(textOf(node))).length > 0);
});

test("Gig hub (owner, open): each proposal shows username, reputation, offer, message, View profile and Accept offer", async () => {
  const profile = { id: "helper-1", username: "helper1", wom_count: 3 };
  const claims = [{ id: "c1", gig_id: "gig-1", provider_id: "helper-1", state: "pending", offer_amount: 40, message: "Bringing my own rake", created_at: "2026-10-01T10:00:00Z" }];
  const client = gigHubDb({ gig: { id: "gig-1", poster_id: user.id, selected_provider_id: null, status: "active", title: "t", description: "d", service_type: "Yard Work", photo_url: null, amount: 50, location_text: "Kävlinge", scheduled_at: null, gig_tags: [] }, claims });
  const baseFrom = client.from;
  client.from = (table) => { const api = baseFrom(table); if (table === "public_profiles") { const then = api.then; api.then = (ok, bad) => then.call(api, (r) => ok({ ...r, data: [profile] }), bad); } return api; };
  client.rpc = async () => ({ error: null });
  const app = await component("src/app/gigs/[id]/page.tsx", "GigDetails", { client, globals: { window: { confirm: () => true, location: { hash: "" } }, document: { getElementById: () => null } }, mocks: { "@/components/ChatPanel": { default: "chat-panel" } } });
  app.render({ id: "gig-1" }); await flush();
  const text = textOf(nodes(app.render({ id: "gig-1" }), (node) => node.props.id === "proposals")[0]);
  assert.match(text, /@helper1 · 3 WOM/);
  assert.match(text, /40 CAD/);
  assert.match(text, /Bringing my own rake/);
  assert.match(text, /View profile/);
  assert.match(text, /Accept offer/);
});

test("Gig hub (accepted): poster and accepted helper both see agreed price, private address, and the chat is already on the page", async () => {
  for (const [asUser, fields] of [[user.id, { poster_id: user.id, selected_provider_id: "helper-1" }], [user.id, { selected_provider_id: user.id }]]) {
    const addressQueries = [];
    const { tree } = await openGig({ amount: 50, agreed_amount: 40, ...fields }, { address: "Storgatan 1, 2tr", addressQueries }, asUser);
    assert.match(textOf(nodes(tree, (node) => node.props["aria-label"] === "Private address")[0]), /Storgatan 1, 2tr/);
    assert.match(textOf(tree), /Agreed 40 CAD/);
    assert.match(textOf(tree), /budget 50 CAD/);
    assert.equal(nodes(tree, (node) => node.type === "a" && node.props.href === "#messages").length, 0, "no Message button: the chat is on the same screen");
    assert.deepEqual(addressQueries, ["gig-1"]);
  }
});

test("Gig hub: the private address is never requested or rendered for helpers who are not the accepted one", async () => {
  const addressQueries = [];
  const open = await openGig({ amount: 50 }, { address: "Secret 9", addressQueries });
  const rejected = await openGig({ selected_provider_id: "other-helper" }, { address: "Secret 9", addressQueries, myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "rejected", offer_amount: 40 } });
  const pending = await openGig({}, { address: "Secret 9", addressQueries, myClaim: { id: "mine", gig_id: "gig-1", provider_id: user.id, state: "pending", offer_amount: 40 } });
  assert.deepEqual(addressQueries, [], "no query against gig_private_locations for non-participants");
  for (const { tree } of [open, rejected, pending]) {
    assert.equal(nodes(tree, (node) => node.props["aria-label"] === "Private address").length, 0);
    assert.doesNotMatch(JSON.stringify(tree), /Secret 9/);
  }
});

test("Gig hub: a visitor who neither posted nor proposed gets no back link, and a gig is capped to a readable width", async () => {
  const { tree } = await openGig({});
  assert.equal(nodes(tree, (node) => node.type === "a" && /My Gigs/.test(textOf(node))).length, 0);
  assert.match(tree.props.className, /max-w-2xl/);
});


test("AuthGuard retains the same loaded child slot on background refresh failure", async () => {
  const app = await component("src/components/AuthGuard.tsx", "AuthGuardInner");
  const child = { type: "editor", props: { dirty: true } };
  const before = app.render({ children: child });
  app.auth.profileError = "Refresh failed";
  const after = app.render({ children: child });
  assert.equal(before.type, after.type);
  assert.equal(before.props.children[1], child);
  assert.equal(after.props.children[1], child);
  assert.equal(nodes(after, (node) => node.props.role === "alert").length, 1);
  app.auth.profile = null;
  assert.equal(nodes(app.render({ children: child }), (node) => node === child).length, 0);
});

test("Post category chips select Cleaning, submit its unchanged value, and restore pending selection", async () => {
  const calls = [], values = new Map();
  const options = {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: "active" }, error: null }; } },
    storage: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    mocks: { "@/lib/location": { loadJourneyLocation: () => ({ text: "Test city", lat: null, lng: null }) } },
  };
  const app = await component("src/app/post/page.tsx", "PostGigForm", options);
  const chips = (tree) => nodes(tree, (node) => node.type === "selection-chip" && !["Fixed", "Negotiable"].includes(node.props.children)); // the category chips, not the pricing choice
  let tree = app.render();
  chips(tree)[1].props.onClick(); tree = app.render();
  assert.equal(chips(tree).filter((node) => node.props.selected).length, 1);
  chips(tree)[0].props.onClick(); tree = app.render();
  assert.equal(chips(tree).find((node) => node.props.selected).props.children, "Cleaning");
  assert.equal(nodes(tree, (node) => node.type === "select").length, 0);
  for (const [predicate, value] of [
    [(node) => node.type === "input" && node.props.maxLength === 120, "Test gig"],
    [(node) => node.type === "textarea", "Test description"],
    [(node) => node.props.type === "number", "10"],
    [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
  ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  tree = app.render(); button(tree, "Post Gig").props.onClick(); await flush();
  assert.equal(calls[0].name, "create_gig");
  assert.equal(calls[0].payload.p_service_type, "Cleaning");
  values.set(`esg:post:${user.id}`, JSON.stringify(calls[0].payload));
  const restored = await component("src/app/post/page.tsx", "PostGigForm", options);
  tree = restored.render();
  assert.equal(chips(tree).find((node) => node.props.selected).props.children, "Cleaning");
  assert.equal(nodes(tree, (node) => node.type === "fieldset")[0].props.disabled, true);
});

test("Post Gig tag chips load for the category, toggle, clear on category change, and submit selected ids", async () => {
  const calls = [];
  const tagsByCategory = {
    Cleaning: [{ id: "t-deep", name: "Deep Cleaning", service_type: "Cleaning" }, { id: "t-kitchen", name: "Kitchen", service_type: "Cleaning" }],
    Other: [{ id: "t-errand", name: "Errand", service_type: "Other" }],
  };
  const values = new Map();
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: "active" }, error: null }; } },
    storage: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Test city", lat: null, lng: null }) },
      "@/lib/tags": { loadTagCatalog: async () => tagsByCategory, gigTagNames: () => [], MAX_GIG_TAGS: 8 },
    },
  });
  app.render(); await flush();
  let tree = app.render();
  const chip = (label) => nodes(tree, (node) => node.type === "selection-chip" && node.props.children === label)[0];
  assert.ok(chip("Deep Cleaning"), "tag chips render for the default (first) category");
  chip("Deep Cleaning").props.onClick();
  tree = app.render();
  assert.equal(chip("Deep Cleaning").props.selected, true);

  chip("Other").props.onClick();
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Deep Cleaning").length, 0, "changing category clears incompatible tags from view");
  assert.ok(chip("Errand"), "tag set swaps to the new category");
  chip("Errand").props.onClick();
  tree = app.render();
  assert.equal(chip("Errand").props.selected, true);

  for (const [predicate, value] of [
    [(node) => node.type === "input" && node.props.maxLength === 120, "Test gig"],
    [(node) => node.type === "textarea", "Test description"],
    [(node) => node.props.type === "number", "10"],
    [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
  ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  tree = app.render(); button(tree, "Post Gig").props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].payload.p_tag_ids)), ["t-errand"], "only the tag selected under the final category is submitted");
});

async function postGigLocation({ geolocation, reverse, initialText = "" }) {
  const calls = [], lookups = [];
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: "active" }, error: null }; } },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    globals: { navigator: { geolocation } },
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: initialText, lat: null, lng: null }), reverseGeocodeGeneralArea: async (lat, lng) => { lookups.push({ lat, lng }); return reverse(); } },
      "@/lib/tags": { loadTagCatalog: async () => ({}), gigTagNames: () => [], MAX_GIG_TAGS: 8 },
    },
  });
  app.render(); await flush();
  return { app, calls, lookups, tree: app.render() };
}
const locationInput = (tree) => nodes(tree, (node) => node.type === "input" && node.props.maxLength === 200)[0];
const locateButton = (tree) => nodes(tree, (node) => node.type === "button" && /Use my current location/.test(textOf(node)))[0];

test("Post Gig offers 'Use my current location', filling a locality and submitting only rounded coordinates", async () => {
  const { app, calls, lookups, tree: first } = await postGigLocation({
    geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) },
    reverse: async () => "Kävlinge, Sweden",
  });
  assert.ok(locateButton(first), "the option exists on the Post a Gig form");
  locateButton(first).props.onClick(); await flush();
  let tree = app.render();
  // A successful lookup collapses the picker to a summary; reopen it to check the filled value.
  button(tree, "Update location").props.onClick();
  tree = app.render();
  assert.equal(locationInput(tree).props.value, "Kävlinge, Sweden");
  assert.deepEqual(lookups, [{ lat: 55.79, lng: 13.11 }], "only rounded coordinates leave the browser");
  for (const [predicate, value] of [
    [(node) => node.type === "input" && node.props.maxLength === 120, "Test gig"],
    [(node) => node.type === "textarea", "Test description"],
    [(node) => node.props.type === "number", "10"],
    [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
  ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  tree = app.render(); button(tree, "Post Gig").props.onClick(); await flush();
  const payload = JSON.parse(JSON.stringify(calls[0].payload));
  assert.equal(payload.p_location_text, "Kävlinge, Sweden");
  assert.deepEqual([payload.p_lat, payload.p_lng], [55.79, 13.11]);
});

test("Post Gig 'Use my current location': denial and lookup failure never write the literal placeholder", async () => {
  const denied = await postGigLocation({ geolocation: { getCurrentPosition: (_ok, fail) => fail() }, reverse: async () => null });
  locateButton(denied.tree).props.onClick();
  let tree = denied.app.render();
  assert.equal(nodes(tree, (node) => node.props.role === "status" && node.props.children === "We couldn't access your location. Enter your area manually.").length, 1);
  assert.equal(locationInput(tree).props.value, "");

  const offline = await postGigLocation({
    geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) },
    reverse: async () => { throw new Error("offline"); }, initialText: "Existing area",
  });
  // Existing text means the picker opens collapsed; reopen it to reach "Use my current location".
  button(offline.tree, "Update location").props.onClick();
  const offlineExpanded = offline.app.render();
  locateButton(offlineExpanded).props.onClick(); await flush();
  tree = offline.app.render();
  assert.equal(nodes(tree, (node) => node.props.role === "status" && node.props.children === "Couldn't determine your area automatically. Enter it manually.").length, 1);
  assert.equal(locationInput(tree).props.value, "Existing area", "a failed lookup leaves what was there, never 'Current location'");
});

test("Post Gig tag selection is capped at MAX_GIG_TAGS", async () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, name: `Tag ${i}`, service_type: "Cleaning" }));
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "@/lib/tags": { loadTagCatalog: async () => ({ Cleaning: many }), gigTagNames: () => [], MAX_GIG_TAGS: 8 },
    },
  });
  app.render(); await flush();
  let tree = app.render();
  const tagChips = () => nodes(tree, (node) => node.type === "selection-chip" && typeof node.props.children === "string" && node.props.children.startsWith("Tag "));
  for (let i = 0; i < many.length; i++) {
    tagChips()[i].props.onClick();
    tree = app.render();
  }
  assert.equal(tagChips().filter((c) => c.props.selected).length, 8);
});

test("Post category arrow keys move selection and focus with wrapping", async () => {
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    mocks: { "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) } },
  });
  const chips = () => nodes(app.render(), (node) => node.type === "selection-chip" && !["Fixed", "Negotiable"].includes(node.props.children)); // the category chips, not the pricing choice
  let focused, prevented = false;
  chips()[0].props.onKeyDown({ key: "ArrowLeft", preventDefault() { prevented = true; },
    currentTarget: { parentElement: { querySelectorAll: () => [0, 1].map((index) => ({ focus() { focused = index; } })) } } });
  assert.equal(prevented, true);
  assert.equal(focused, 1);
  assert.deepEqual(chips().map((node) => [node.props.selected, node.props.tabIndex]), [[false, -1], [true, 0]]);
});

for (const status of ["active", "draft"]) {
  test(`creation retry retains identity and opens ${status === "draft" ? "My Gigs" : "Gig Detail"}`, async () => {
    const destinations = [], calls = [];
    const request = { p_request_id: "retry-identity", p_title: "Gig", p_amount: 10, p_publish: status !== "draft" };
    const storage = new Map([[`esg:post:${user.id}`, JSON.stringify(request)]]);
    const app = await component("src/app/post/page.tsx", "PostGigForm", {
      client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created-id", status }, error: null }; } },
      storage: { getItem: (key) => storage.get(key), removeItem: (key) => storage.delete(key) },
      mocks: {
        "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
        "next/navigation": { useSearchParams: () => params, useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      },
    });
    const tree = app.render();
    button(tree, "Retry previous request").props.onClick();
    button(tree, "Retry previous request").props.onClick();
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "create_gig");
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].payload)), request);
    assert.deepEqual(destinations, [status === "draft" ? "/my-gigs?created=created-id" : "/gigs/created-id"]);
    assert.equal(storage.size, 0);
  });
}

test("Location is confirmed before either journey choice appears", async () => {
  const destinations = [], locations = [];
  const app = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: (_key, value) => locations.push(JSON.parse(value)) },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useRouter: () => ({ push: (url) => destinations.push(url) }) },
    },
  });
  let tree = app.render();
  assert.equal(nodes(tree, (node) => node.props.href === "/need-help").length, 0);
  assert.equal(nodes(tree, (node) => node.props["aria-label"] === "Help & Earn Money").length, 0);
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "Test city" } });
  tree = app.render(); button(tree, "Continue").props.onClick();
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.props.href === "/need-help").length, 1);
  assert.equal(nodes(tree, (node) => node.props["aria-label"] === "Help & Earn Money").length, 1);
  assert.deepEqual(destinations, []);
  assert.equal(locations[0].text, "Test city");
});

test("I Need Help offers Post a Gig as a real link (Find a Helper was removed), reachable with no session at all", async () => {
  const app = await component("src/app/need-help/page.tsx", "NeedHelp");
  app.auth.user = null; app.auth.profile = null;
  const tree = app.render();
  const links = nodes(tree, (node) => node.type === "a");
  assert.deepEqual(links.map((link) => link.props.href), ["/post"]);
  assert.equal(nodes(tree, (node) => node.props.children === "Find a Helper").length, 0);
  assert.equal(nodes(tree, (node) => node.props.children === "Coming soon").length, 0);
  assert.equal(nodes(tree, (node) => node.props["aria-disabled"] === "true").length, 0);
});

test("Post a Gig, reached from I Need Help, requires authentication: unauthenticated visitors are sent to Sign In preserving next=/post", async () => {
  const destinations = [];
  const app = await component("src/components/AuthGuard.tsx", "AuthGuardInner", {
    mocks: { "next/navigation": {
      usePathname: () => "/post",
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.auth.user = null; app.auth.profile = null;
  app.render({ children: { type: "post-gig-form" } });
  assert.deepEqual(destinations, ["/auth/sign-in?next=%2Fpost"]);
});

test("Post a Gig: an authenticated but not-yet-onboarded visitor is routed through onboarding, preserving next=/post", async () => {
  const destinations = [];
  const app = await component("src/components/AuthGuard.tsx", "AuthGuardInner", {
    mocks: { "next/navigation": {
      usePathname: () => "/post",
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.auth.profile = { ...profile, onboarding_completed_at: null };
  app.render({ children: { type: "post-gig-form" } });
  assert.deepEqual(destinations, ["/onboarding?next=%2Fpost"], "onboarding preserves /post as the destination to return to, not a generic profile/home page");
});

test("Sign In with next=/post sends an already-authenticated user straight to Post a Gig, completing the round trip", async () => {
  const destinations = [];
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", {
    client: { auth: {} },
    mocks: { "next/navigation": {
      useSearchParams: () => new URLSearchParams({ next: "/post" }),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.render();
  assert.deepEqual(destinations, ["/post"]);
});

test("Help & Earn Money passes rounded current coordinates to Browse", async () => {
  const destinations = [], locations = [], lookups = [];
  const app = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: (_key, value) => locations.push(JSON.parse(value)) },
    globals: { navigator: { geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 12.345, longitude: -45.678 } }) } } },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), reverseGeocodeGeneralArea: async (lat, lng) => { lookups.push({ lat, lng }); return "Kävlinge, Sweden"; } },
      "next/navigation": { useSearchParams: () => new URLSearchParams({ journey: "earn_money" }), useRouter: () => ({ push: (url) => destinations.push(url) }) },
    },
  });
  let tree = app.render();
  button(tree, "Use My Location").props.onClick();
  tree = app.render();
  assert.equal(button(tree, "Finding your location…").props.disabled, true);
  await flush();
  tree = app.render(); button(tree, "Continue").props.onClick();
  tree = app.render(); nodes(tree, (node) => node.props["aria-label"] === "Help & Earn Money")[0].props.onClick();
  // Browse now reads the saved area itself (sessionStorage/localStorage), the same way Find a
  // Helper does, instead of needing it repeated in the URL.
  assert.deepEqual(destinations, ["/browse"]);
  assert.deepEqual(lookups, [{ lat: 12.35, lng: -45.68 }]);
  assert.deepEqual(locations, [{ text: "Kävlinge, Sweden", lat: 12.35, lng: -45.68 }]);
});

test("reverse-geocoding failure keeps coordinates and the Current location fallback", async () => {
  const locations = [];
  const app = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: (_key, value) => locations.push(JSON.parse(value)) },
    globals: { navigator: { geolocation: { getCurrentPosition: (success) => success({ coords: { latitude: 55.789, longitude: 13.114 } }) } } },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), reverseGeocodeGeneralArea: async () => { throw new Error("offline"); } },
      "next/navigation": { useRouter: () => ({ push() {} }) },
    },
  });
  let tree = app.render();
  button(tree, "Use My Location").props.onClick();
  await flush();
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "input")[0].props.value, "Current location");
  button(tree, "Continue").props.onClick();
  assert.deepEqual(locations, [{ text: "Current location", lat: 55.79, lng: 13.11 }]);
});

test("geolocation denial preserves manual location entry", async () => {
  const locations = [];
  const app = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: (_key, value) => locations.push(JSON.parse(value)) },
    globals: { navigator: { geolocation: { getCurrentPosition: (_success, failure) => failure() } } },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), reverseGeocodeGeneralArea: async () => null },
      "next/navigation": { useRouter: () => ({ push() {} }) },
    },
  });
  let tree = app.render();
  button(tree, "Use My Location").props.onClick();
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.props.children === "Location permission denied. Enter a location manually below.").length, 1);
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "Lund, Sweden" } });
  tree = app.render(); button(tree, "Continue").props.onClick();
  assert.deepEqual(locations, [{ text: "Lund, Sweden" }]);
});

test("landing page: I Need Help and Help & Make Money are public links for every visitor, with no sign-in or onboarding detour", async () => {
  for (const state of [
    { user: null, profile: null },
    { user, profile: { ...profile, onboarding_completed_at: "2026-01-01" } },
    { user, profile: { ...profile, onboarding_completed_at: null } },
  ]) {
    const app = await component("src/app/page.tsx", "HomeInner");
    app.auth.user = state.user; app.auth.profile = state.profile;
    const tree = app.render();
    assert.equal(nodes(tree, (node) => node.props.children === "I Need Help").length, 1);
    assert.equal(nodes(tree, (node) => node.props.children === "Help & Make Money" || (Array.isArray(node.props.children) && node.props.children.join("") === "Help & Make Money")).length, 1);
    const links = nodes(tree, (node) => node.type === "a").map((node) => node.props.href);
    assert.deepEqual(links.sort(), ["/browse", "/need-help"]);
    assert.equal(nodes(tree, (node) => node.props.children === "Sign In" || node.props.children === "Register" || node.props.children === "Create Account").length, 0);
  }
});

test("Home: with no area set yet, either link routes through /location once first, then goes straight through from then on", async () => {
  const marked = [];
  const destinations = [];
  let prompted = false;
  const app = await component("src/app/page.tsx", "HomeInner", {
    mocks: {
      "@/lib/location": {
        loadJourneyLocation: () => ({ text: "", lat: null, lng: null }),
        hasPromptedForLocation: () => prompted,
        markLocationPrompted: () => { prompted = true; marked.push("marked"); },
      },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: (url) => destinations.push(url) }) },
    },
  });
  let tree = app.render();
  let prevented = false;
  const needHelpLink = nodes(tree, (node) => node.type === "a" && node.props.href === "/need-help")[0];
  needHelpLink.props.onClick({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true, "the normal link navigation is stopped");
  assert.deepEqual(destinations, ["/location?next=%2Fneed-help"]);
  assert.deepEqual(marked, ["marked"]);

  // Second click, same session: already prompted once, so it goes straight through.
  tree = app.render();
  const browseLink = nodes(tree, (node) => node.type === "a" && node.props.href === "/browse")[0];
  let prevented2 = false;
  browseLink.props.onClick({ preventDefault: () => { prevented2 = true; } });
  assert.equal(prevented2, false, "no longer intercepted once the one-time nudge has already fired");
  assert.deepEqual(destinations, ["/location?next=%2Fneed-help"], "no second detour through /location");
});

test("Home: with an area already set, neither link is intercepted at all", async () => {
  const destinations = [];
  const app = await component("src/app/page.tsx", "HomeInner", {
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Lund, Sweden", lat: null, lng: null }), hasPromptedForLocation: () => false, markLocationPrompted: () => {} },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: (url) => destinations.push(url) }) },
    },
  });
  const tree = app.render();
  let prevented = false;
  nodes(tree, (node) => node.type === "a" && node.props.href === "/browse")[0].props.onClick({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
  assert.deepEqual(destinations, []);
});

test("Browse is public but opening a gig requires authentication, preserving the gig as next", async () => {
  const browseSource = await readFile(new URL("../src/app/browse/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(browseSource, /AuthGuard/, "the whole page is never gated behind a session");
  // Browse does use useAuth now (Gig Swipe Discovery v1.0: Accept checks sign-in state inline,
  // the page itself stays public) -- confirmed behaviorally instead of by source text below.
  const gigs = [{ id: "g1", service_type: "Cleaning", title: "Clean", amount: 10, price_type: "fixed" }];
  const client = { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }) };
  const anon = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/GigTile": { default: "gig-tile" } } });
  anon.auth.user = null; anon.auth.profile = null;
  anon.render(); await flush();
  const anonTree = anon.render();
  assert.equal(nodes(anonTree, (node) => node.type === "gig-tile").length, 1, "a signed-out visitor sees the gig list, no redirect and no sign-in wall");

  const gigSource = await readFile(new URL("../src/app/gigs/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(gigSource, /<AuthGuard><GigDetails id=\{id\} \/><\/AuthGuard>/, "gig details are wrapped in AuthGuard");

  const gigPath = "/gigs/12345678-1234-1234-1234-123456789012";
  const destinations = [];
  const app = await component("src/components/AuthGuard.tsx", "AuthGuardInner", {
    mocks: { "next/navigation": {
      usePathname: () => gigPath,
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.auth.user = null; app.auth.profile = null;
  app.render({ children: { type: "gig-details" } });
  assert.deepEqual(destinations, [`/auth/sign-in?next=${encodeURIComponent(gigPath)}`]);
  assert.equal(safeNext(gigPath), gigPath, "the gig destination survives sign-in/registration via the existing next whitelist");
});

test("header shows a single Sign In action for unauthenticated users", async () => {
  const app = await component("src/components/Nav.tsx", "Nav", {
    client: { auth: { signOut: async () => ({ error: null }) } },
    mocks: {
      "@/components/GigUpdatesBell": { default: "notifications-bell" },
      "next/navigation": { usePathname: () => "/", useRouter: () => ({ replace() {} }) },
    },
  });
  app.auth.user = null; app.auth.profile = null;
  const tree = app.render();
  assert.deepEqual(nodes(tree, (node) => node.props.href === "/auth/sign-in").map((node) => node.props.children), ["Sign In"]);
  assert.equal(nodes(tree, (node) => node.props.children === "Log out").length, 0, "no authenticated-only actions leak into the logged-out header");
});

test("Sign In exposes the password-recovery route", async () => {
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", { client: { auth: {} } });
  app.auth.user = null;
  const tree = app.render();
  assert.equal(nodes(tree, (node) => node.props.href === "/auth/forgot-password").length, 1);
});

test("Sign In password field toggles between masked and visible via the Show/Hide control", async () => {
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", { client: { auth: {} } });
  app.auth.user = null;
  let tree = app.render();
  const passwordInput = () => nodes(tree, (node) => node.props.id === "signin-password")[0];
  assert.equal(passwordInput().props.type, "password", "password is masked by default");
  const toggle = () => nodes(tree, (node) => node.type === "button" && (node.props["aria-label"] === "Show password" || node.props["aria-label"] === "Hide password"))[0];
  assert.equal(toggle().props["aria-label"], "Show password");
  toggle().props.onClick();
  tree = app.render();
  assert.equal(passwordInput().props.type, "text", "clicking Show reveals the password");
  assert.equal(toggle().props["aria-label"], "Hide password");
  toggle().props.onClick();
  tree = app.render();
  assert.equal(passwordInput().props.type, "password", "clicking Hide masks it again");
});

test("Sign In shows 'New user? Register' and Register opens the existing signup flow, preserving next", async () => {
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", {
    client: { auth: {} },
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ next: "/need-help" }), useRouter: () => ({ replace() {} }) } },
  });
  app.auth.user = null;
  const tree = app.render();
  assert.equal(nodes(tree, (node) => Array.isArray(node.props.children) && node.props.children.includes("New user?")).length, 1);
  const register = nodes(tree, (node) => node.props.children === "Register")[0];
  assert.ok(register, "Register link is present");
  assert.equal(register.props.href, "/auth/sign-up?next=%2Fneed-help", "Register reuses the existing signup flow and carries the selected journey through");
});

test("logged-out protected journey redirects to Sign In with a safe next, remembering the chosen area first", async () => {
  const destinations = [], kept = [];
  const app = await component("src/components/AuthGuard.tsx", "AuthGuardInner", {
    mocks: { "next/navigation": {
      usePathname: () => "/my-gigs",
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    }, "@/lib/location": { rememberAreaForAuth: () => { kept.push("kept"); return true; } } },
  });
  app.auth.user = null; app.auth.profile = null;
  app.render({ children: { type: "my-gigs" } });
  assert.deepEqual(destinations, ["/auth/sign-in?next=%2Fmy-gigs"]);
  assert.deepEqual(kept, ["kept"], "any auth-gated redirect preserves the visitor's chosen area, not just the one helper-profile-view path");
});

test("/location no longer requires sign-in: a signed-out visitor reaches the real page directly, with no bounce to Sign In first", async () => {
  const destinations = [];
  const app = await component("src/app/location/page.tsx", "LocationGate", {
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), usePathname: () => "/location", useRouter: () => ({ replace: (url) => destinations.push(url) }) },
    },
  });
  app.auth.user = null; app.auth.profile = null;
  const tree = app.render();
  assert.deepEqual(destinations, [], "no redirect to Sign In for a signed-out visitor");
  assert.equal(tree.type.name, "LocationEntryInner", "the real area-picker page is reached, not a loading or redirect state");
});

test("/location still routes a signed-in, not-yet-onboarded account through onboarding first, preserving next", async () => {
  const destinations = [];
  const app = await component("src/app/location/page.tsx", "LocationGate", {
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useSearchParams: () => new URLSearchParams(), usePathname: () => "/location", useRouter: () => ({ replace: (url) => destinations.push(url) }) },
    },
  });
  app.auth.profile = { ...profile, onboarding_completed_at: null };
  app.render();
  assert.deepEqual(destinations, ["/onboarding?next=%2Flocation"]);
});

test("/location with ?next=... skips 'What would you like to do?' and goes straight there, for an area already known or one just chosen", async () => {
  const alreadyKnown = [];
  const known = await component("src/app/location/page.tsx", "LocationEntryInner", {
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "Lund, Sweden", lat: 55.7, lng: 13.19 }) },
      "next/navigation": { useRouter: () => ({ replace: (url) => alreadyKnown.push(url) }) },
    },
  });
  known.render({ next: "/browse" });
  await flush();
  assert.deepEqual(alreadyKnown, ["/browse"], "already knowing the area, with somewhere specific to go, skips the chooser screen entirely");

  const destinations = [];
  const fresh = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: () => {} },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) },
    },
  });
  let tree = fresh.render({ next: "/need-help" });
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "Malmö, Sweden" } });
  tree = fresh.render({ next: "/need-help" });
  button(tree, "Continue").props.onClick();
  assert.deepEqual(destinations, ["/need-help"], "picking an area with ?next= set also skips straight to that destination");
});

test("/location saves a signed-in visitor's chosen area to their account too, the same RPC Profile's own location section uses; signed-out, nothing is sent", async () => {
  const calls = [];
  const signedIn = await component("src/app/location/page.tsx", "LocationEntryInner", {
    client: { rpc: async (name, args) => { calls.push([name, args]); return { error: null }; } },
    storage: { setItem: () => {} },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useRouter: () => ({ push() {} }) },
    },
  });
  let tree = signedIn.render();
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "Lund, Sweden" } });
  tree = signedIn.render();
  button(tree, "Continue").props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["set_helper_location", { p_location_text: "Lund, Sweden", p_lat: null, p_lng: null }]]);

  const signedOutCalls = [];
  const signedOut = await component("src/app/location/page.tsx", "LocationEntryInner", {
    client: { rpc: async (name, args) => { signedOutCalls.push([name, args]); return { error: null }; } },
    storage: { setItem: () => {} },
    mocks: {
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
      "next/navigation": { useRouter: () => ({ push() {} }) },
    },
  });
  signedOut.auth.user = null;
  let outTree = signedOut.render();
  nodes(outTree, (node) => node.type === "input")[0].props.onChange({ target: { value: "Lund, Sweden" } });
  outTree = signedOut.render();
  button(outTree, "Continue").props.onClick();
  await flush();
  assert.deepEqual(signedOutCalls, [], "signed out, there is no account to save the area to");
});

test("authenticated Sign In uses validated next and never renders the form", async () => {
  const destinations = [];
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", {
    client: { auth: {} },
    mocks: { "next/navigation": {
      useSearchParams: () => new URLSearchParams({ next: "/location" }),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  const tree = app.render();
  assert.deepEqual(destinations, ["/location"]);
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
});

// ESG-AUTH-002 v0.5 §4: email-link registration, BR-REG-002 checked via
// email_registered() before anything is sent -- no password is collected here
// at all anymore (that moved to /auth/register, after email verification).
async function signUpApp(emailRegistered, { signInWithOtp = async () => ({ error: null }) } = {}) {
  const app = await component("src/app/auth/sign-up/page.tsx", "SignUpInner", {
    client: { rpc: async () => ({ data: emailRegistered, error: null }), auth: { signInWithOtp } },
    globals: { window: { location: { origin: "http://localhost:3001" } } },
  });
  app.auth.user = null; app.auth.profile = null;
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "signup-email")[0].props.onChange({ target: { value: "person@example.com" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  return app.render();
}
const existsAlert = (tree) => nodes(tree, (node) => node.props.role === "alert" && node.props.children === "This email is already registered.");

test("Sign Up tells the user when the email is already registered, offering Sign In / Use Another Email, and never sends a link", async () => {
  const sent = [];
  const tree = await signUpApp(true, { signInWithOtp: async (args) => { sent.push(args); return { error: null }; } });
  assert.equal(existsAlert(tree).length, 1);
  assert.equal(nodes(tree, (node) => node.props.children === "Check Your Email").length, 0, "does not claim a link was sent");
  assert.deepEqual(sent, [], "never calls signInWithOtp for an already-registered email");
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/auth/sign-in").length, "offers Sign In");
  assert.ok(nodes(tree, (node) => node.type === "button" && node.props.children === "Use Another Email").length);
});

test("Sign Up for a genuinely new email sends a verification link (no password collected) and shows Check Your Email", async () => {
  const sent = [];
  const tree = await signUpApp(false, { signInWithOtp: async (args) => { sent.push(args); return { error: null }; } });
  assert.equal(existsAlert(tree).length, 0);
  assert.equal(nodes(tree, (node) => node.props.children === "Check Your Email").length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{
    email: "person@example.com",
    options: { emailRedirectTo: "http://localhost:3001/auth/callback?flow=register", shouldCreateUser: true },
  }]);
  assert.equal(nodes(tree, (node) => node.type === "input" && node.props.type === "password").length, 0, "no password field exists on this screen");
});

test("authenticated Sign Up resumes registration (incomplete profile) or goes Home (already finished)", async () => {
  for (const [onboarding_completed_at, expected] of [[null, "/auth/register"], ["2026-01-01", "/"]]) {
    const destinations = [];
    const app = await component("src/app/auth/sign-up/page.tsx", "SignUpInner", {
      client: {},
      mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
    });
    app.auth.profile = { ...profile, onboarding_completed_at };
    const tree = app.render();
    assert.deepEqual(destinations, [expected]);
    assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
  }
});

test("auth-entry pages wait for session restoration before deciding", async () => {
  const destinations = [];
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", {
    client: { auth: {} },
    mocks: { "next/navigation": {
      useSearchParams: () => new URLSearchParams({ next: "/location" }),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.auth.loading = true; app.auth.user = null;
  let tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
  assert.deepEqual(destinations, []);
  app.auth.loading = false; app.auth.user = user;
  tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
  assert.deepEqual(destinations, ["/location"]);
});

// ESG-AUTH-003 v1.0: email -> code (no reset link, no PKCE) -> new password.
// This Supabase project sends an 8-digit code (its OTP length isn't exposed
// as a dashboard setting); see forgot-password/page.tsx's top comment.
async function forgotPasswordPage({ client, destinations = [] }) {
  return component("src/app/auth/forgot-password/page.tsx", "ForgotPassword", {
    client,
    mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
  });
}

test("forgot-password validates email format client-side before sending anything", async () => {
  const sent = [];
  const app = await forgotPasswordPage({ client: { auth: { resetPasswordForEmail: async (email) => { sent.push(email); return { error: null }; } } } });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-email")[0].props.onChange({ target: { value: "not-an-email" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  tree = app.render();
  assert.deepEqual(sent, [], "an invalid email never reaches Supabase");
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "Enter a valid email address.");
});

test("forgot-password sends a recovery code without exposing account existence, disabling submit while pending, then shows the code step", async () => {
  const requests = [];
  let resolveRequest;
  const app = await forgotPasswordPage({
    client: { auth: { resetPasswordForEmail: async (email) => {
      requests.push(email);
      return new Promise((resolve) => { resolveRequest = () => resolve({ error: null }); });
    } } },
  });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-email")[0].props.onChange({ target: { value: "person@example.com" } });
  tree = app.render();
  const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  const submission = nodes(tree, (node) => node.type === "form")[0].props.onSubmit(event);
  assert.equal(button(app.render(), "Sending…").props.disabled, true, "submit is disabled while the request is pending");
  resolveRequest();
  await submission;
  tree = app.render();
  assert.deepEqual(requests, ["person@example.com"]);
  assert.equal(nodes(tree, (node) => String(node.props.children).includes("If an ESG account exists for this email")).length, 1);
  assert.ok(nodes(tree, (node) => node.props.id === "recovery-code").length, "moves to the code-entry step");
  assert.equal(event.defaultPrevented, true);
});

async function codeStep(client, destinations = []) {
  const app = await forgotPasswordPage({ client, destinations });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-email")[0].props.onChange({ target: { value: "person@example.com" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  return { app, destinations };
}

test("forgot-password code step requires exactly 8 digits before calling Supabase", async () => {
  const verifies = [];
  const { app } = await codeStep({ auth: {
    resetPasswordForEmail: async () => ({ error: null }),
    verifyOtp: async (args) => { verifies.push(args); return { error: null }; },
  } });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "123" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  tree = app.render();
  assert.deepEqual(verifies, []);
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "Enter the 8-digit verification code.");
});

test("forgot-password verifies the code via email+token (no token_hash, no PKCE) and redirects to reset-password", async () => {
  const verifies = [];
  const { app, destinations } = await codeStep({ auth: {
    resetPasswordForEmail: async () => ({ error: null }),
    verifyOtp: async (args) => { verifies.push(args); return { error: null }; },
  } });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "12345678" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(verifies)), [{ email: "person@example.com", token: "12345678", type: "recovery" }]);
  assert.deepEqual(destinations, ["/auth/reset-password"]);
});

test("forgot-password: an invalid or expired code shows an error and stays on the code step", async () => {
  const { app, destinations } = await codeStep({ auth: {
    resetPasswordForEmail: async () => ({ error: null }),
    verifyOtp: async () => ({ error: { code: "otp_expired", message: "Token has expired or is invalid" } }),
  } });
  let tree = app.render();
  nodes(tree, (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "00000000" } });
  tree = app.render();
  await nodes(tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  tree = app.render();
  assert.deepEqual(destinations, [], "a failed verification does not navigate away");
  assert.equal(String(nodes(tree, (node) => node.props.role === "alert")[0].props.children), "Verification code expired.");
  assert.ok(nodes(tree, (node) => node.props.id === "recovery-code").length, "still on the code step for another attempt");
});

test("forgot-password: resend code re-sends and updates the notice", async () => {
  const requests = [];
  const { app } = await codeStep({ auth: { resetPasswordForEmail: async (email) => { requests.push(email); return { error: null }; } } });
  let tree = app.render();
  nodes(tree, (node) => node.type === "button" && node.props.children === "Resend code")[0].props.onClick();
  await flush();
  tree = app.render();
  assert.deepEqual(requests, ["person@example.com", "person@example.com"]);
  assert.equal(nodes(tree, (node) => String(node.props.children).includes("we've sent a new verification code")).length, 1);
});

async function recoveryPage({ client, destinations = [] }) {
  return component("src/app/auth/reset-password/page.tsx", "ResetPassword", {
    client,
    mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
  });
}
const recoveryForm = (tree) => nodes(tree, (node) => node.type === "form")[0];
const recoveryAlert = (tree) => nodes(tree, (node) => node.props.role === "alert")[0];

test("reset-password shows the password form once an existing recovery session is confirmed", async () => {
  const app = await recoveryPage({ client: { auth: { getSession: async () => ({ data: { session: { user: { id: "u" } } }, error: null }) } } });
  let tree = app.render();
  assert.equal(recoveryForm(tree), undefined, "no form before the session check resolves");
  await flush();
  tree = app.render();
  assert.ok(recoveryForm(tree), "form appears once a recovery session is confirmed");
});

test("reset-password: no session asks to request another code, never showing the form", async () => {
  const app = await recoveryPage({ client: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } } });
  app.render(); await flush();
  const tree = app.render();
  assert.equal(recoveryForm(tree), undefined);
  assert.match(String(recoveryAlert(tree).props.children), /Verify your email code again/);
});

async function submitNewPassword(updateUser, { password = "Replacement1!", confirm = password } = {}) {
  const updates = []; const signOuts = [];
  const app = await recoveryPage({
    client: { auth: {
      getSession: async () => ({ data: { session: { user: { id: "u" } } }, error: null }),
      updateUser: async (args) => { updates.push(args.password); return updateUser(); },
      signOut: async () => { signOuts.push(true); },
    } },
  });
  app.render(); await flush();
  let tree = app.render();
  const inputs = nodes(tree, (node) => node.type === "input");
  inputs[0].props.onChange({ target: { value: password } });
  inputs[1].props.onChange({ target: { value: confirm } });
  tree = app.render();
  await recoveryForm(tree).props.onSubmit({ preventDefault() {} });
  tree = app.render();
  return { tree, updates, signOuts, alert: recoveryAlert(tree) ? String(recoveryAlert(tree).props.children) : null };
}

test("reset-password: a same-as-current password shows a specific message, not the generic one", async () => {
  for (const error of [
    { code: "same_password", status: 422, message: "New password should be different from the old password." },
    { status: 422, message: "New password should be different from the old password." },
  ]) {
    const { alert, updates } = await submitNewPassword(async () => ({ error }));
    assert.equal(alert, "Your new password must be different from your current password.");
    assert.equal(updates.length, 1);
  }
});

test("reset-password: other known password errors map to concise messages", async () => {
  const cases = [
    [{ code: "weak_password" }, /stronger password/],
    [{ code: "over_request_rate_limit" }, /Too many requests/],
    [{ code: "session_expired" }, /reset session has expired/],
  ];
  for (const [error, expected] of cases) {
    const { alert } = await submitNewPassword(async () => ({ error }));
    assert.match(alert, expected);
  }
});

test("reset-password: unknown errors use the generic fallback and never echo raw provider details", async () => {
  const { alert } = await submitNewPassword(async () => ({ error: { code: "unexpected_failure", status: 500, message: "internal detail user_id=abc123 token=SECRET stack at db.js:1" } }));
  assert.equal(alert, "Couldn't update your password. Please try again.");
  const thrown = await submitNewPassword(async () => { throw new Error("network exploded SECRET"); });
  assert.equal(thrown.alert, "Couldn't update your password. Please try again.");
});

test("reset-password: a password mismatch is still caught client-side, without calling Supabase", async () => {
  const { alert, updates } = await submitNewPassword(async () => ({ error: null }), { password: "Replacement1!", confirm: "Different1!" });
  assert.equal(alert, "Passwords don't match.");
  assert.deepEqual(updates, []);
  const weak = await submitNewPassword(async () => ({ error: null }), { password: "short" });
  assert.match(weak.alert, /at least 10 characters/);
  assert.deepEqual(weak.updates, []);
});

test("reset-password: a successful update signs out (BR-AUTH3-008: no auto sign-in) and shows the Sign In link, no error", async () => {
  const { tree, signOuts } = await submitNewPassword(async () => ({ error: null }));
  assert.equal(signOuts.length, 1, "the recovery session is signed out after a successful reset");
  assert.ok(nodes(tree, (node) => node.props.children === "Your password was successfully reset.").length, 1);
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/auth/sign-in").length, 1);
  assert.equal(recoveryAlert(tree), undefined);
});
test("signup callback exchanges a fresh code then redirects to onboarding with the requested destination", async () => {
  const calls = [], destinations = [];
  const app = await component("src/app/auth/callback/page.tsx", "CallbackInner", {
    client: { auth: {
      exchangeCodeForSession: async () => { calls.push("exchange"); return { error: null }; },
      getSession: async () => { calls.push("session"); return { data: { session: { user } }, error: null }; },
    } },
    globals: { window: {
      location: { href: "http://localhost:3001/auth/callback?next=%2Fprofile&code=fresh-test-code" },
      history: { replaceState: (_state, _title, url) => calls.push(url) },
    } },
    mocks: { "next/navigation": {
      useSearchParams: () => new URLSearchParams("next=%2Fprofile"),
      useRouter: () => ({ replace: (url) => destinations.push(url) }),
    } },
  });
  app.render(); await flush();
  assert.deepEqual(calls, ["exchange", "session", "/auth/callback?next=%2Fprofile"]);
  assert.deepEqual(destinations, ["/onboarding?next=%2Fprofile"]);
});

for (const flow of [
  { path: "callback", component: "CallbackInner", label: "signup" },
]) {
  test(`${flow.label} provider errors are reported before URL cleanup and never attempt a PKCE exchange`, async () => {
    const app = await component(`src/app/auth/${flow.path}/page.tsx`, flow.component, {
      client: { auth: {
        exchangeCodeForSession: async () => { throw new Error("Exchange must not run"); },
        getSession: async () => { throw new Error("Session lookup must not run"); },
      } },
      globals: { window: {
        location: { href: `http://localhost:3001/auth/${flow.path}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired` },
        history: { replaceState() {} },
      } },
    });
    app.render(); await flush();
    // If the code had wrongly attempted an exchange, the "must not run" mocks
    // above would surface as a *different* alert message than this one.
    assert.equal(nodes(app.render(), (node) => node.props.role === "alert" && /invalid or expired/i.test(String(node.props.children))).length, 1);
  });

  test(`${flow.label} PKCE exchange errors stop session lookup and navigation`, async () => {
    const destinations = [];
    const app = await component(`src/app/auth/${flow.path}/page.tsx`, flow.component, {
      client: { auth: {
        exchangeCodeForSession: async () => ({ error: { code: "bad_code_verifier", status: 400 } }),
        getSession: async () => { throw new Error("Session lookup must not run"); },
      } },
      globals: { window: {
        location: { href: `http://localhost:3001/auth/${flow.path}?code=fresh-failing-test-code` },
        history: { replaceState() {} },
      } },
      mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
    });
    app.render(); await flush();
    assert.deepEqual(destinations, [], "no navigation happens after an exchange failure");
    // If session lookup had wrongly run, the "must not run" mock above would
    // surface as a *different* alert message than this one.
    assert.equal(nodes(app.render(), (node) => node.props.role === "alert" && /expired/i.test(String(node.props.children))).length, 1);
  });

  test(`${flow.label} recognizes a hash error_code even without a plain error key, and never attempts a PKCE exchange`, async () => {
    const calls = [];
    const app = await component(`src/app/auth/${flow.path}/page.tsx`, flow.component, {
      client: { auth: {
        exchangeCodeForSession: async () => { throw new Error("Exchange must not run"); },
        getSession: async () => { throw new Error("Session lookup must not run"); },
      } },
      globals: { window: {
        location: { href: `http://localhost:3001/auth/${flow.path}#error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired` },
        history: { replaceState: () => calls.push("clean") },
      } },
    });
    app.render(); await flush();
    assert.deepEqual(calls, ["clean"]);
    assert.equal(nodes(app.render(), (node) => node.props.role === "alert").length, 1);
  });
}

test("Post Gig sends the optional private address separately from the public location, and null when blank", async () => {
  for (const [typed, expected] of [["  Storgatan 1, 2tr  ", "Storgatan 1, 2tr"], ["   ", null]]) {
    const calls = [], values = new Map();
    const app = await component("src/app/post/page.tsx", "PostGigForm", {
      client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: "active" }, error: null }; } },
      storage: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
      mocks: { "@/lib/location": { loadJourneyLocation: () => ({ text: "Kävlinge", lat: null, lng: null }) } },
    });
    let tree = app.render();
    for (const [predicate, value] of [
      [(node) => node.type === "input" && node.props.maxLength === 120, "Test gig"],
      [(node) => node.type === "textarea", "Test description"],
      [(node) => node.props.type === "number", "10"],
      [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
      [(node) => node.type === "input" && node.props.maxLength === 300, typed],
    ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
    tree = app.render(); button(tree, "Post Gig").props.onClick(); await flush();
    assert.equal(calls[0].payload.p_private_address, expected);
    assert.equal(calls[0].payload.p_location_text, "Kävlinge", "public location text is independent of the private address");
    assert.doesNotMatch(textOf(tree), /undefined/);
  }
});

test("money: amounts are shown in the single app currency and offers are validated like the server", () => {
  assert.equal(moneyLib.formatMoney(50), "50 CAD");
  assert.equal(moneyLib.formatMoney("1234.5"), "1,234.5 CAD");
  assert.equal(moneyLib.formatMoney(null), "");
  for (const bad of ["", "0", "-1", "1.234", "abc", "NaN", "Infinity", "1e3", "99999999999"]) assert.notEqual(moneyLib.offerError(bad), null, `rejects ${bad}`);
  for (const good of ["0.01", "50", "42.5", "9999999999.99"]) assert.equal(moneyLib.offerError(good), null, `accepts ${good}`);
});

test("withProfileTags attaches tags per profile in the embed shape, in batches, and surfaces query errors", async () => {
  const source = await readFile(new URL("../src/lib/tags.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  runInNewContext(`(function(require, module, exports) { ${code}
})`, {})((id) => ({}), loaded, loaded.exports);
  const { withProfileTags } = loaded.exports;
  const queries = [];
  const links = [{ profile_id: "p1", tag: { id: "t1", name: "Deep Cleaning", service_type: "Cleaning" } }, { profile_id: "p1", tag: { id: "t2", name: "Kitchen", service_type: "Cleaning" } }];
  const client = (error) => ({ from: (table) => ({ select: (columns) => ({ in: async (column, ids) => {
    queries.push({ table, columns, column, count: ids.length });
    return error ? { data: null, error } : { data: links.filter((link) => ids.includes(link.profile_id)), error: null };
  } }) }) });
  const profiles = [{ id: "p1", username: "A" }, { id: "p2", username: "B" }];
  const result = JSON.parse(JSON.stringify(await withProfileTags(client(null), profiles)));
  assert.deepEqual(result.map((row) => [row.username, row.profile_tags.map((link) => link.tag.name)]), [["A", ["Deep Cleaning", "Kitchen"]], ["B", []]]);
  assert.deepEqual(queries[0], { table: "profile_tags", columns: "profile_id, tag:tags(id,name,service_type)", column: "profile_id", count: 2 }, "queries profile_tags directly, never an embed on public_profiles");
  queries.length = 0;
  await withProfileTags(client(null), Array.from({ length: 250 }, (_, i) => ({ id: `x${i}` })));
  assert.deepEqual(queries.map((query) => query.count), [100, 100, 50]);
  assert.deepEqual(await withProfileTags(client(null), []), []);
  await assert.rejects(() => withProfileTags(client(new Error("boom")), profiles), /boom/);
});

test("Find a Helper and public profiles never embed profile_tags in a public_profiles query (no such relationship exists)", async () => {
  for (const path of ["../src/app/find-helper/page.tsx", "../src/app/profile/[username]/page.tsx"]) {
    assert.doesNotMatch(await readFile(new URL(path, import.meta.url), "utf8"), /select\("\*, profile_tags/, path);
  }
});

// Regression: hosted public_profiles has no relationship to profile_tags, so helpers
// are loaded in two requests. These tests run the real withProfileTags() against a
// client that answers each table the way PostgREST does -- public_profiles rows carry
// no profile_tags field, and a helper with no tags simply has no profile_tags rows.
async function yardWorkHelperPage(profiles, tagLinks = [], filters = []) {
  const source = await readFile(new URL("../src/lib/tags.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  runInNewContext(`(function(require, module, exports) { ${code}\n})`, {})(() => ({}), loaded, loaded.exports);
  const queries = [];
  const client = { from: (table) => ({ select: (columns) => {
    queries.push({ table, columns });
    if (table === "public_profiles") return { contains: (column, value) => {
      let excludeId = null;
      const node = {
        neq: (neqColumn, neqValue) => { if (neqColumn === "id") excludeId = neqValue; return node; },
        then: (resolve, reject) => Promise.resolve(skillsContains(profiles, filters, column, value)).then((result) => {
          if (excludeId != null && !result.error) return { ...result, data: result.data.filter((p) => p.id !== excludeId) };
          return result;
        }).then(resolve, reject),
      };
      return node;
    } };
    return { in: async (_column, ids) => ({ data: tagLinks.filter((link) => ids.includes(link.profile_id)), error: null }) };
  } }) };
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client,
    mocks: {
      "@/lib/services": { SERVICE_TYPES: ["Yard Work", "Cleaning"], SPECIALIZATION_PROMPTS: { "Yard Work": "What kind of yard work?" } },
      "@/lib/tags": { ...loaded.exports, loadTagCatalog: async () => ({}) },
      "@/lib/location": originLocationMock,
    },
  });
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Yard Work")[0].props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  // A radius is active by default; most callers care about category/query shape, not
  // distance, so this restores the old "Any distance" starting point for all of them.
  tree = setDistance(app, tree, null);
  return { app, queries, tree };
}
const noTagsNoLocationHelper = { id: "b", username: "AccountB", photo_url: null, skills: ["Yard Work"], wom_count: 0, public_location_text: null, public_lat: null, public_lng: null };

test("Find a Helper: a Yard Work helper with no profile_tags and no public location appears for the category with Any distance", async () => {
  const other = { id: "c", username: "CleaningOnly", photo_url: null, skills: ["Cleaning"], wom_count: 0, public_lat: null, public_lng: null };
  const { tree, queries } = await yardWorkHelperPage([noTagsNoLocationHelper, other]);
  assert.equal(nodes(tree, (node) => node.props.role === "alert").length, 0, "no load error");
  assert.equal(nodes(tree, (node) => /Couldn't load helpers/.test(textOf(node))).length, 0);
  assert.deepEqual(helperUsernames(tree), ["AccountB"], "found by category skill alone; other categories excluded");
  assert.equal(nodes(tree, (node) => node.props.children === "Matching specializations").length, 0, "no specialization filter is applied unless one is selected");
  assert.deepEqual(queries.map((query) => query.table), ["public_profiles", "profile_tags"]);
  assert.equal(queries[0].columns, "*", "public_profiles is queried without embedding profile_tags");
});

test("Find a Helper: a helper without public coordinates shows for Any distance and is excluded for 5, 10 and 25 km", async () => {
  const located = { id: "a", username: "NearHelper", photo_url: null, skills: ["Yard Work"], wom_count: 1, public_lat: 0.01, public_lng: 0 };
  const { app, tree: first } = await yardWorkHelperPage([noTagsNoLocationHelper, located]);
  assert.deepEqual(helperUsernames(first).sort(), ["AccountB", "NearHelper"], "Any distance (default) includes the helper with no coordinates");
  let tree = first;
  for (const radius of [5, 10, 25]) {
    tree = setDistance(app, tree, radius);
    assert.deepEqual(helperUsernames(tree), ["NearHelper"], `${radius} km excludes the helper with no public coordinates`);
  }
  tree = setDistance(app, tree, null);
  assert.deepEqual(helperUsernames(tree).sort(), ["AccountB", "NearHelper"], "back to Any distance, the helper returns");
});

// ---------------------------------------------------------------------------
// Signed-out "I Need Help -> Find a Helper": search is public, a helper's profile is not.
// ---------------------------------------------------------------------------
const helperSkillsProfile = (id, username, extra = {}) => ({ id, username, photo_url: null, skills: ["Cleaning", "Other"], wom_count: 2, profile_tags: [], ...extra });

async function openFindHelper({ profiles = [helperSkillsProfile("a", "HelperOne")], user: signedInUser = null, authLoading = false, globals = {}, mocks = {} } = {}) {
  const filters = [];
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient(profiles, filters),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock, ...mocks },
    globals,
  });
  app.auth.user = signedInUser;
  app.auth.loading = authLoading;
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Cleaning")[0].props.onClick();
  tree = app.render(); await flush();
  tree = app.render();
  // A radius is active by default; these tests care about auth/gating, not distance, and
  // most fixture profiles have no public location, which a default radius would exclude.
  tree = setDistance(app, tree, null);
  return { app, filters, tree };
}
const helperCards = (tree) => nodes(tree, (node) => node.props?.profile?.username);
// HelperCard is a local component the harness never invokes: call it to get its rendered link.
const renderCard = (card) => card.type(card.props);

test("Find a Helper and its search stay public: no AuthGuard anywhere; only the profile route is gated, on the server", async () => {
  const findHelperSource = await readFile(new URL("../src/app/find-helper/page.tsx", import.meta.url), "utf8");
  const profileSource = await readFile(new URL("../src/app/profile/[username]/page.tsx", import.meta.url), "utf8");
  const proxySource = await readFile(new URL("../src/proxy.ts", import.meta.url), "utf8");
  assert.doesNotMatch(findHelperSource, /AuthGuard/, "searching must never require an account");
  assert.doesNotMatch(profileSource, /AuthGuard/, "the profile route is protected by src/proxy.ts, not by the page-level redirect guard");
  assert.match(proxySource, /matcher: \["\/profile\/:username"\]/, "the server-side guard covers exactly the helper-profile route (not the visitor's own /profile)");
  assert.match(proxySource, /supabase\.auth\.getUser\(\)/, "the session is verified with Supabase Auth, not just read from a cookie");
});

test("Find a Helper (signed out): the list is visible and clicking a helper opens the sign-in prompt instead of the profile", async () => {
  const { app, tree } = await openFindHelper({ user: null });
  const cards = helperCards(tree);
  assert.deepEqual(cards.map((card) => card.props.profile.username), ["HelperOne"], "the signed-out visitor sees the matching helper");
  assert.equal(cards[0].props.gated, true);
  const link = renderCard(cards[0]);
  assert.equal(link.props.href, "/profile/HelperOne?from=find-helper&category=Cleaning", "the link still targets the protected route and carries the search context");
  let prevented = false;
  link.props.onClick({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true, "the click does not navigate to the profile");
  const after = app.render();
  const sheet = nodes(after, (node) => node.type === "option-sheet")[0];
  assert.ok(sheet, "a sign-in prompt sheet opens");
  assert.match(sheet.props.title, /Sign in to view @HelperOne/);
  const prompt = nodes(sheet, (node) => node.type === "helper-signin-prompt")[0];
  assert.equal(prompt.props.username, "HelperOne");
  assert.equal(prompt.props.destination, "/profile/HelperOne?from=find-helper&category=Cleaning");
  prompt.props.onContinueBrowsing();
  const closed = app.render();
  assert.equal(nodes(closed, (node) => node.type === "option-sheet").length, 0, "Continue browsing closes the prompt");
  assert.deepEqual(helperCards(closed).map((card) => card.props.profile.username), ["HelperOne"], "and the list is still there");
});

test("Find a Helper (signed in, or auth still loading): cards are ordinary links; the server decides while loading", async () => {
  for (const options of [{ user: { id: "u1" } }, { user: null, authLoading: true }]) {
    const { app, tree } = await openFindHelper(options);
    const card = helperCards(tree)[0];
    assert.equal(card.props.gated, false);
    let prevented = false;
    renderCard(card).props.onClick({ preventDefault() { prevented = true; } });
    assert.equal(prevented, false, "the click is not intercepted");
    assert.equal(nodes(app.render(), (node) => node.type === "option-sheet").length, 0);
  }
});

test("Find a Helper shows the distance whenever both positions are known, only a radius filters, and every skill is listed", async () => {
  const kmPerDegLat = haversineKm(0, 0, 1, 0);
  const profiles = [
    helperSkillsProfile("n", "NearHelper", { public_lat: 4 / kmPerDegLat, public_lng: 0, skills: ["Cleaning", "Handyman", "Pet Care"] }),
    helperSkillsProfile("x", "NoLocation"),
  ];
  const { app, tree } = await openFindHelper({ profiles });
  const byName = Object.fromEntries(helperCards(tree).map((card) => [card.props.profile.username, card.props.distanceKm]));
  assert.ok(Math.abs(byName.NearHelper - 4) < 0.05, "distance is shown with Any distance");
  assert.equal(byName.NoLocation, undefined, "a helper without a public position has no distance but is still listed");
  assert.match(textOf(renderCard(helperCards(tree)[0])), /Offers:\s*Cleaning · Handyman · Pet Care/, "the requested service and every other one");
  const crowded = helperCards(tree)[0];
  const crowdedText = textOf(crowded.type({ ...crowded.props, profile: { ...crowded.props.profile, skills: ["A", "B", "Cleaning", "C", "D", "E", "F", "B"] } }));
  assert.match(crowdedText, /Offers:\s*Cleaning · A · B · C · D · E · F\b/, "all of them, the searched one first, none dropped or repeated");
  assert.doesNotMatch(crowdedText, /more/, "no skill is hidden behind a +N more");
  const afterRadius = setDistance(app, tree, 5);
  assert.deepEqual(helperCards(afterRadius).map((card) => card.props.profile.username), ["NearHelper"], "a radius filters");
  // No position at all: a radius cannot apply, and the visitor is told how to add one.
  const noPosition = await openFindHelper({ profiles, mocks: { "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm, hasPromptedForLocation: () => true } } });
  const hinted = setDistance(noPosition.app, noPosition.tree, 5);
  assert.match(textOf(nodes(hinted, (node) => node.props.role === "status")[0]), /Add a ZIP code or use your location/);
  assert.equal(helperCards(hinted).length, 2, "nothing is hidden by a radius that cannot be measured");
});

test("Find a Helper reads the saved area only after hydration, so the server HTML and the first client render agree", async () => {
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([], []),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 }), haversineKm } },
  });
  app.auth.user = null;
  const picker = (tree) => nodes(tree, (node) => node.type === "area-picker")[0];
  assert.equal(picker(app.render()).props.area.text, "", "first render: nothing from browser storage (the server cannot see it)");
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(picker(app.render()).props.area)), { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 }, "then the saved area appears");
});

test("Find a Helper: arriving directly with no area set and no prior prompt redirects once to /location (keeping ?category=), an already-prompted visitor is left alone", async () => {
  const marked = [];
  const destinations = [];
  const fresh = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([], []),
    globals: { window: { location: { search: "?category=Cleaning" } } },
    mocks: {
      "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm, hasPromptedForLocation: () => false, markLocationPrompted: () => marked.push("marked") },
      "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) },
    },
  });
  fresh.auth.user = null;
  fresh.render(); await flush();
  assert.deepEqual(destinations, [`/location?next=${encodeURIComponent("/find-helper?category=Cleaning")}`]);
  assert.deepEqual(marked, ["marked"]);

  const alreadyPrompted = [];
  const seen = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([], []),
    globals: { window: { location: { search: "" } } },
    mocks: {
      "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), haversineKm, hasPromptedForLocation: () => true, markLocationPrompted: () => {} },
      "next/navigation": { useRouter: () => ({ replace: (url) => alreadyPrompted.push(url) }) },
    },
  });
  seen.auth.user = null;
  seen.render(); await flush();
  assert.deepEqual(alreadyPrompted, [], "already prompted once before, Find a Helper just works unfiltered as always");
});

test("Find a Helper restores a search from ?category=, ignores unknown values, and keeps the category in the address", async () => {
  const history = [];
  const withQuery = (search) => ({ window: { location: { search }, history: { replaceState: (...args) => history.push(args[2]) } } });
  const restored = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([helperSkillsProfile("a", "HelperOne")]), globals: withQuery("?category=Cleaning"),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock },
  });
  restored.auth.user = null;
  restored.render(); await flush(); restored.render(); await flush();
  let tree = restored.render();
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.children === "Cleaning")[0].props.selected, true);
  // A radius is active by default; HelperOne has no public location, which it would exclude.
  tree = setDistance(restored, tree, null);
  assert.deepEqual(helperCards(tree).map((card) => card.props.profile.username), ["HelperOne"]);
  assert.deepEqual(history, ["/find-helper?category=Cleaning"]);

  const ignored = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client: helperClient([]), globals: withQuery("?category=%3Cscript%3E"),
    mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock },
  });
  ignored.render(); await flush();
  assert.ok(nodes(ignored.render(), (node) => node.props.children === "Choose a category to see nearby helpers."), "an unknown category is ignored");
});

test("Find a Helper has a search area control that needs no account", async () => {
  const { tree } = await openFindHelper({ user: null });
  const picker = nodes(tree, (node) => node.type === "area-picker")[0];
  assert.ok(picker, "ZIP / current-location search is on the page itself");
  assert.deepEqual(JSON.parse(JSON.stringify(picker.props.area)), { text: "Origin", lat: 0, lng: 0 });
});

// ---- AreaPicker (ZIP/postal code, neighborhood search, current location, map pin) ----
async function openAreaPicker({ geolocation, lookup, reverse, storage = new Map(), area = { text: "", lat: null, lng: null } } = {}) {
  const chosen = [];
  const store = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const app = await component("src/components/AreaPicker.tsx", "AreaPicker", {
    storage: store,
    globals: { setTimeout: (fn) => { Promise.resolve().then(fn); return 1; }, clearTimeout() {}, AbortController, navigator: { geolocation } },
    mocks: {
      "@/lib/area-lookup": { resolveAreaQuery: lookup ?? (async () => { throw new Error("no lookup expected"); }) },
      "@/lib/location": { LOCATION_KEY: "esg:general-area", reverseGeocodeGeneralArea: reverse ?? (async () => null) },
    },
  });
  const props = { area, onChange: (next) => chosen.push(JSON.parse(JSON.stringify(next))) };
  app.render(props); await flush();
  const type = async (value) => { nodes(app.render(props), (node) => node.type === "input")[0].props.onChange({ target: { value } }); app.render(props); await flush(); await flush(); };
  return { app, props, chosen, storage, type };
}

test("AreaPicker: a ZIP code sets the area, stores only the rounded journey location, and shows no account requirement", async () => {
  const { chosen, storage, type } = await openAreaPicker({ lookup: async () => ({ kind: "single", area: { label: "Minneapolis, MN 55401", areaLabel: "Minneapolis, MN 55401", lat: 44.98, lng: -93.27 } }) });
  await type("55401");
  assert.deepEqual(chosen, [{ text: "Minneapolis, MN 55401", lat: 44.98, lng: -93.27 }]);
  assert.deepEqual(JSON.parse(storage.get("esg:general-area")), { text: "Minneapolis, MN 55401", lat: 44.98, lng: -93.27 }, "same record /location writes, nothing else");
});

test("AreaPicker: a postcode that cannot be found says so and keeps manual entry and current location available", async () => {
  const { app, props, chosen, type } = await openAreaPicker({ lookup: async () => ({ kind: "none" }) });
  await type("00000");
  const tree = app.render(props);
  assert.equal(chosen.length, 0);
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /No place found for that postcode/);
  assert.ok(nodes(tree, (node) => node.type === "button" && /Use my location/.test(textOf(node))).length === 1);
});

test("AreaPicker: a geocoding failure is reported as a failure, not as 'nothing found', and nothing is saved", async () => {
  const { app, props, chosen, storage, type } = await openAreaPicker({ lookup: async () => { throw new Error("offline"); } });
  await type("Södermalm");
  const tree = app.render(props);
  assert.equal(chosen.length, 0);
  assert.equal(storage.size, 0);
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Couldn't search for that place right now/);
  assert.equal(nodes(tree, (node) => node.type === "input").length, 1, "manual entry is still there");
});

test("AreaPicker: a neighborhood, city or ambiguous postcode lists areas (never street addresses) and picking one sets the area", async () => {
  const matches = [
    { label: "Kävlinge Torg 1, Kävlinge, Skåne, Sweden", areaLabel: "Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 },
    { label: "Kävlinge, Texas", areaLabel: "Kävlinge, TX 24431", lat: 30.1, lng: -97.2 },
  ];
  const { app, props, chosen, type } = await openAreaPicker({ lookup: async () => ({ kind: "choices", choices: matches }) });
  await type("244 31");
  const list = nodes(app.render(props), (node) => node.type === "ul")[0];
  const options = nodes(list, (node) => node.type === "button");
  assert.equal(textOf(options[0]), "Kävlinge, Skåne, Sweden", "the area label is shown, not the street address");
  assert.equal(chosen.length, 0, "several matches: nothing is chosen for the visitor");
  options[0].props.onClick();
  assert.deepEqual(chosen, [{ text: "Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 }]);
});

test("AreaPicker: the map follows the chosen area, and moving the pin re-labels the area with the pinned (rounded) point", async () => {
  const area = { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 };
  const { app, props, chosen, storage } = await openAreaPicker({ area, reverse: async (lat, lng) => { assert.deepEqual([lat, lng], [59.31, 18.06]); return "Södermalm, Stockholm, Sweden"; } });
  // An area is already set, so the picker opens collapsed to a summary; "Update location" reopens it.
  let tree = app.render(props);
  button(tree, "Update location").props.onClick();
  tree = app.render(props);
  const map = nodes(tree, (node) => node.type === "map-picker")[0];
  assert.deepEqual([map.props.lat, map.props.lng], [59.33, 18.07], "the pin sits where the entered area is");
  map.props.onPick({ lat: 59.31, lng: 18.06 });
  assert.deepEqual(chosen[0], { text: "Pinned location", lat: 59.31, lng: 18.06 }, "text never describes the old place while the pin has moved");
  await flush(); await flush();
  assert.deepEqual(chosen.at(-1), { text: "Södermalm, Stockholm, Sweden", lat: 59.31, lng: 18.06 }, "entered location and pin coordinates agree");
  assert.deepEqual(JSON.parse(storage.get("esg:general-area")), chosen.at(-1));
  // No coordinates (a place without a position): no map to show, even expanded.
  const bare = await openAreaPicker({ area: { text: "Somewhere", lat: null, lng: null } });
  const bareTree = bare.app.render(bare.props);
  button(bareTree, "Update location").props.onClick();
  assert.equal(nodes(bare.app.render(bare.props), (node) => node.type === "map-picker").length, 0);
});

test("AreaPicker: the moved pin is saved at once, even while its place name is still being looked up", async () => {
  const area = { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 };
  const { app, props, storage } = await openAreaPicker({ area, reverse: () => new Promise(() => {}) });
  let tree = app.render(props);
  button(tree, "Update location").props.onClick();
  tree = app.render(props);
  nodes(tree, (node) => node.type === "map-picker")[0].props.onPick({ lat: 59.4, lng: 18.1 });
  assert.deepEqual(JSON.parse(storage.get("esg:general-area")), { text: "Pinned location", lat: 59.4, lng: 18.1 }, "leaving the page now keeps the pin, not the old place");
});

test("AreaPicker: if the pin's place name cannot be looked up, the pin stays and the text says 'Pinned location'", async () => {
  const area = { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 };
  const { app, props, chosen } = await openAreaPicker({ area, reverse: async () => { throw new Error("offline"); } });
  let tree = app.render(props);
  button(tree, "Update location").props.onClick();
  tree = app.render(props);
  nodes(tree, (node) => node.type === "map-picker")[0].props.onPick({ lat: 59.4, lng: 18.1 });
  await flush(); await flush();
  assert.deepEqual(chosen.at(-1), { text: "Pinned location", lat: 59.4, lng: 18.1 });
});

test("AreaPicker: current location rounds coordinates, labels the area, stores only text and rounded lat/lng; denial falls back to manual entry", async () => {
  const granted = await openAreaPicker({
    geolocation: { getCurrentPosition: (ok) => ok({ coords: { latitude: 59.329323, longitude: 18.068581 } }) },
    reverse: async (lat, lng) => { assert.deepEqual([lat, lng], [59.33, 18.07]); return "Stockholm, Sweden"; },
  });
  nodes(granted.app.render(granted.props), (node) => node.type === "button" && /Use my location/.test(textOf(node)))[0].props.onClick();
  await flush(); await flush();
  assert.deepEqual(granted.chosen, [{ text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 }]);
  assert.deepEqual(JSON.parse(granted.storage.get("esg:general-area")), { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 });

  const denied = await openAreaPicker({ geolocation: { getCurrentPosition: (_ok, fail) => fail(new Error("denied")) } });
  nodes(denied.app.render(denied.props), (node) => node.type === "button" && /Use my location/.test(textOf(node)))[0].props.onClick();
  await flush();
  assert.equal(denied.chosen.length, 0);
  assert.match(textOf(nodes(denied.app.render(denied.props), (node) => node.props.role === "alert")[0]), /couldn't access your location/);
  assert.ok(nodes(denied.app.render(denied.props), (node) => node.type === "input").length === 1, "manual entry is still there");

  const unsupported = await openAreaPicker({ geolocation: undefined });
  nodes(unsupported.app.render(unsupported.props), (node) => node.type === "button" && /Use my location/.test(textOf(node)))[0].props.onClick();
  assert.match(textOf(nodes(unsupported.app.render(unsupported.props), (node) => node.props.role === "alert")[0]), /isn't available in this browser/);
});

// ---- postcode and area resolution (the real modules, network faked) ----
async function loadLib(path, mocks = {}, globals = {}) {
  const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  runInNewContext(`(function(require, module, exports) { ${code}\n})`, { URL, URLSearchParams, console, AbortSignal, ...globals })((id) => mocks[id] ?? require(id), loaded, loaded.exports);
  return loaded.exports;
}

test("Postcode parsing: US ZIPs and Swedish postcodes (spaced, unspaced, SE- prefixed) are recognised; five digits are ambiguous; junk is not a postcode", () => {
  const { swedishPostcode, postcodeCandidates, parsePostcodeLocation } = zipLocationLib;
  assert.equal(swedishPostcode("244 31"), "24431");
  assert.equal(swedishPostcode("SE-244 31"), "24431");
  assert.equal(swedishPostcode("24431"), "24431");
  assert.equal(swedishPostcode("2443"), null);
  assert.equal(swedishPostcode("244 311"), null);
  assert.deepEqual(postcodeCandidates("94086"), [{ country: "us", code: "94086" }, { country: "se", code: "94086" }]);
  assert.deepEqual(postcodeCandidates("111 22"), [{ country: "se", code: "11122" }]);
  assert.deepEqual(postcodeCandidates("Södermalm"), []);
  assert.deepEqual(postcodeCandidates("12345; DROP TABLE"), []);
  const place = { "place name": "Kävlinge", state: "Skåne", latitude: "55.7922", longitude: "13.1166" };
  assert.deepEqual(parsePostcodeLocation({ places: [place] }, "24431", "se"), { lat: 55.79, lng: 13.12, label: "244 31 Kävlinge, Skåne, Sweden" }, "rounded to a general area");
  assert.throws(() => parsePostcodeLocation({ places: [{ ...place, latitude: "" }] }, "24431", "se"), /Invalid/);
  assert.throws(() => parsePostcodeLocation({ places: [{ ...place, latitude: "123" }] }, "24431", "se"), /Invalid/);
  assert.throws(() => parsePostcodeLocation({ places: [] }, "24431", "se"), /Invalid/);
});

test("resolveAreaQuery: one postcode match selects itself, an ambiguous five-digit code offers both, anything else is an area search, failures propagate", async () => {
  const swedish = { label: "244 31 Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 };
  const american = { label: "Kävlinge, TX 24431", lat: 30.1, lng: -97.2 };
  const calls = [];
  const searches = [];
  const make = async (lookups, search) => loadLib("src/lib/area-lookup.ts", {
    "@/lib/zip-location": { postcodeCandidates: zipLocationLib.postcodeCandidates, isPostcodeNotFound: zipLocationLib.isPostcodeNotFound, lookupPostcode: async (country, code) => { calls.push(`${country}:${code}`); return lookups[country](); } },
    "@/lib/area-search": { searchAreas: async (query) => { searches.push(query); return search(); } },
  });
  const signal = new AbortController().signal;
  const unique = await make({ se: async () => swedish }, async () => []);
  const single = await unique.resolveAreaQuery("244 31", signal);
  assert.equal(single.kind, "single");
  assert.deepEqual([single.area.lat, single.area.lng], [55.79, 13.12]);
  assert.deepEqual(calls, ["se:24431"]);
  assert.equal(searches.length, 0, "a postcode that resolved is not searched again");

  calls.length = 0;
  const both = await make({ us: async () => american, se: async () => swedish }, async () => []);
  const ambiguous = await both.resolveAreaQuery("24431", signal);
  assert.equal(ambiguous.kind, "choices");
  assert.deepEqual([...ambiguous.choices.map((c) => c.areaLabel)], [american.label, swedish.label]);
  assert.deepEqual(calls.sort(), ["se:24431", "us:24431"]);

  const onlyOne = await make({ us: async () => { throw new Error("404"); }, se: async () => swedish }, async () => []);
  assert.equal((await onlyOne.resolveAreaQuery("24431", signal)).kind, "single", "the code that does not exist is ignored");

  const neighborhood = await make({}, async () => [{ label: "x", areaLabel: "Södermalm, Stockholm", lat: 59.31, lng: 18.07 }]);
  assert.equal((await neighborhood.resolveAreaQuery("Södermalm", signal)).kind, "choices");
  assert.deepEqual(searches.at(-1), "Södermalm");

  const missing = () => Object.assign(new Error("Postcode not found"), { name: "PostcodeNotFoundError" });
  searches.length = 0;
  const nothing = await make({ us: async () => { throw missing(); }, se: async () => { throw missing(); } }, async () => [{ label: "Pedro do Rio", areaLabel: "Pedro do Rio, Brazil", lat: -22.4, lng: -43.1 }]);
  assert.equal((await nothing.resolveAreaQuery("00000", signal)).kind, "none", "a bare five-digit code that is neither a ZIP nor a postcode is not a place");
  assert.equal(searches.length, 0, "and is not fuzzy-matched against unrelated towns");
  assert.equal((await nothing.resolveAreaQuery("111 22", signal)).kind, "choices", "a spaced code the postcode service lacks still falls back to the area search");
  assert.deepEqual([...searches], ["111 22"]);
  const offline = await make({ us: async () => { throw new TypeError("fetch failed"); }, se: async () => { throw missing(); } }, async () => []);
  await assert.rejects(() => offline.resolveAreaQuery("24431", signal), /fetch failed/, "an unreachable postcode service is a failure, not 'not found'");

  const down = await make({}, async () => { throw new Error("network"); });
  await assert.rejects(() => down.resolveAreaQuery("Södermalm", signal), /network/, "a service failure is not reported as 'no such place'");
});

test("Postcode lookup uses the right endpoint per country and rejects a code that does not belong to that country", async () => {
  const urls = [];
  const lib = await loadLib("src/lib/zip-location.ts", {}, { AbortSignal, fetch: async (url) => { urls.push(url); return { ok: true, json: async () => ({ places: [{ "place name": "Kävlinge", state: "Skåne", latitude: "55.79", longitude: "13.12" }] }) }; } });
  const place = await lib.lookupPostcode("se", "24431", new AbortController().signal);
  assert.deepEqual(urls, ["https://api.zippopotam.us/se/24431"]);
  assert.equal(place.label, "244 31 Kävlinge, Skåne, Sweden");
  await assert.rejects(() => lib.lookupPostcode("se", "../../etc", new AbortController().signal), /Invalid postcode/);
  await assert.rejects(() => lib.lookupPostcode("us", "244 31", new AbortController().signal), /Invalid postcode/, "a Swedish code is not looked up as a US ZIP");
  assert.equal(urls.length, 1, "invalid input never reaches the network");
  const status = async (code) => (await loadLib("src/lib/zip-location.ts", {}, { AbortSignal, fetch: async () => ({ ok: code < 400, status: code, json: async () => ({}) }) }))
    .lookupPostcode("se", "24431", new AbortController().signal).then(() => null, (error) => error);
  assert.equal((await status(404)).name, "PostcodeNotFoundError", "404: the service answered, the code does not exist");
  assert.equal(lib.isPostcodeNotFound(await status(404)), true);
  const broken = await status(503);
  assert.equal(broken.message, "Postcode lookup failed", "5xx: the lookup failed, which is not the same as not found");
  assert.equal(lib.isPostcodeNotFound(broken), false);
});

test("The searched area survives the trip through sign-in or registration (short-lived, validated, rounded, one-shot)", async () => {
  const lib = await loadLib("src/lib/location.ts", { "./journey": journeyLib, "./geocoding": { generalAreaLabel: () => null } });
  const mapStore = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  const local = mapStore();
  const session = mapStore();
  session.m.set("esg:general-area", JSON.stringify({ text: "Stockholm, Sweden", lat: 59.329323, lng: 18.068581, address: "Storgatan 1" }));
  assert.equal(lib.rememberAreaForAuth(local, session, 1000), true);
  const saved = JSON.parse(local.m.get("esg:post-auth-area"));
  assert.deepEqual(saved, { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07, expires: 1000 + 30 * 60 * 1000 }, "rounded; nothing else is carried");

  const fresh = mapStore();                  // the verification link opens a new tab: empty sessionStorage
  assert.deepEqual(JSON.parse(JSON.stringify(lib.restoreAreaAfterAuth(local, fresh, 2000))), { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 });
  assert.deepEqual(JSON.parse(fresh.m.get("esg:general-area")), { text: "Stockholm, Sweden", lat: 59.33, lng: 18.07 }, "restored for the rest of the visit");
  assert.equal(local.m.size, 0, "one-shot");

  local.m.set("esg:post-auth-area", JSON.stringify({ ...saved }));
  assert.deepEqual(JSON.parse(JSON.stringify(lib.restoreAreaAfterAuth(local, mapStore(), saved.expires + 1))), { text: "", lat: null, lng: null }, "expired");
  local.m.set("esg:post-auth-area", JSON.stringify({ text: "x".repeat(201), lat: 1, lng: 1, expires: 9e15 }));
  assert.deepEqual(JSON.parse(JSON.stringify(lib.restoreAreaAfterAuth(local, mapStore(), 0))), { text: "", lat: null, lng: null }, "oversized");
  local.m.set("esg:post-auth-area", "{not json");
  assert.deepEqual(JSON.parse(JSON.stringify(lib.restoreAreaAfterAuth(local, mapStore(), 0))), { text: "", lat: null, lng: null }, "corrupt");
  assert.equal(lib.rememberAreaForAuth(mapStore(), mapStore(), 0), false, "nothing to remember");
});


// ---- the prompt itself ----
test("The helper sign-in prompt offers Log in, Create account and Continue browsing with the right destinations", async () => {
  const storage = new Map();
  const local = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const destination = "/profile/HelperOne?from=find-helper&category=Yard%20Work";
  let areasKept = 0;
  const app = await component("src/components/HelperSignInPrompt.tsx", "HelperSignInPrompt", {
    mocks: {
      "@/lib/journey": { ...journeyLib, rememberAuthDestination: (value) => journeyLib.rememberAuthDestination(value, local) },
      "@/lib/location": { rememberAreaForAuth: () => { areasKept++; return true; } },
    },
  });
  const tree = app.render({ username: "HelperOne", destination });
  const links = nodes(tree, (node) => node.type === "a");
  const login = links.find((node) => textOf(node) === "Log in");
  const create = links.find((node) => textOf(node) === "Create account");
  const browse = links.find((node) => textOf(node) === "Continue browsing");
  assert.equal(login.props.href, `/auth/sign-in?next=${encodeURIComponent(destination)}`);
  assert.equal(safeNext(decodeURIComponent(login.props.href.split("next=")[1])), destination, "the destination survives encoding and passes the same validation sign-in applies");
  assert.equal(create.props.href, "/auth/sign-up");
  assert.equal(browse.props.href, "/find-helper");
  assert.equal(storage.size, 0, "nothing is remembered until the visitor picks Create account");
  assert.equal(areasKept, 0);
  create.props.onClick();
  assert.equal(JSON.parse(storage.get("esg:post-auth-destination")).path, destination);
  assert.equal(areasKept, 1, "the searched area is kept for the return from registration");
  login.props.onClick();
  assert.equal(areasKept, 2, "and for the return from Log in");
  // Inside the list, Continue browsing is a button that closes the sheet.
  let closed = 0;
  const inList = nodes(app.render({ username: "HelperOne", destination, onContinueBrowsing: () => { closed++; } }), (node) => node.type === "button" && textOf(node) === "Continue browsing")[0];
  inList.props.onClick();
  assert.equal(closed, 1);
});

// ---- the profile route itself ----
test("A helper profile page shows the sign-in prompt, and fetches nothing, when no one is signed in", async () => {
  const touched = [];
  const client = { from: (table) => { touched.push(table); throw new Error("must not query"); }, rpc: async () => { touched.push("rpc"); throw new Error("must not call"); } };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", {
    client, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams("from=find-helper&category=Yard%20Work"), useRouter: () => ({ push() {} }) } },
  });
  app.auth.user = null;
  app.render({ username: "HelperOne" }); await flush();
  const tree = app.render({ username: "HelperOne" });
  const prompt = nodes(tree, (node) => node.type === "helper-signin-prompt")[0];
  assert.ok(prompt, "the prompt replaces the profile");
  assert.equal(prompt.props.destination, "/profile/HelperOne?from=find-helper&category=Yard%20Work");
  assert.equal(prompt.props.browseHref, "/find-helper", "an unknown category (this test's service list) falls back to the plain list");
  assert.deepEqual(touched, [], "no profile, tag or stats data is requested for a signed-out visitor");
  assert.equal(nodes(tree, (node) => node.type === "tag-chip").length, 0);
});

test("A signed-in visitor still gets the helper profile, with a way back to the same search", async () => {
  const profile = { id: "helper-1", username: "HelperOne", photo_url: null, skills: ["Cleaning"], wom_count: 3, profile_tags: [] };
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }) }) }),
    rpc: async () => ({ data: [{ gigs_worked_count: 1, wom_count: 3 }], error: null }),
  };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", {
    client, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams("from=find-helper&category=Cleaning"), useRouter: () => ({ push() {} }) } },
  });
  app.render({ username: "HelperOne" }); await flush();
  const tree = app.render({ username: "HelperOne" });
  assert.equal(nodes(tree, (node) => node.type === "helper-signin-prompt").length, 0);
  assert.ok(nodes(tree, (node) => node.type === "div" && textOf(node) === "@HelperOne").length > 0, "the profile itself is shown");
  const back = nodes(tree, (node) => node.type === "a" && /Back to Find a Helper/.test(textOf(node)))[0];
  assert.equal(back.props.href, "/find-helper?category=Cleaning", "Back returns to the same category");
});

// ---- sign in / register carry the destination ----
async function openSignIn(next) {
  const storage = new Map();
  const local = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const app = await component("src/app/auth/sign-in/page.tsx", "SignInInner", {
    client: { auth: {} },
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams({ next }), useRouter: () => ({ replace() {} }) },
      "@/lib/journey": { ...journeyLib, rememberAuthDestination: (value) => journeyLib.rememberAuthDestination(value, local) },
    },
  });
  app.auth.user = null;
  return { tree: app.render(), storage };
}

test("Sign In reached from a helper profile says so, offers Continue browsing, and Register remembers only that profile", async () => {
  const destination = "/profile/HelperOne?from=find-helper&category=Yard%20Work";
  const { tree, storage } = await openSignIn(destination);
  const notice = nodes(tree, (node) => node.props.role === "status")[0];
  assert.match(textOf(notice), /Sign in to view @HelperOne's profile/);
  assert.equal(nodes(notice, (node) => node.type === "a" && textOf(node) === "Continue browsing")[0].props.href, "/find-helper?category=Yard%20Work");
  const register = nodes(tree, (node) => node.type === "a" && node.props.children === "Register")[0];
  assert.equal(register.props.href, `/auth/sign-up?next=${encodeURIComponent(destination)}`);
  register.props.onClick();
  assert.equal(JSON.parse(storage.get("esg:post-auth-destination")).path, destination);
});

test("Sign In never treats other or external destinations as a helper journey", async () => {
  for (const next of ["/post/find-helpers", "/post/other", "/need-help", "https://evil.invalid/profile/HelperOne", "//evil.invalid/profile/HelperOne", "/profile/Helper/One", "/profile"]) {
    const { tree, storage } = await openSignIn(next);
    assert.equal(nodes(tree, (node) => node.props.role === "status").length, 0, `no helper notice for ${next}`);
    nodes(tree, (node) => node.type === "a" && node.props.children === "Register")[0].props.onClick();
    assert.equal(storage.size, 0, `nothing remembered for ${next}`);
  }
});

async function registrationEnds({ remembered }) {
  const storage = new Map();
  if (remembered !== undefined) storage.set("esg:post-auth-destination", typeof remembered === "string" ? remembered : JSON.stringify(remembered));
  const local = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const destinations = [];
  const app = await component("src/app/auth/register/page.tsx", "RegisterInner", {
    client: {},
    mocks: {
      // A new router object on every render makes the effect run again, as it can in the browser.
      "next/navigation": { useRouter: () => ({ replace: (to) => destinations.push(to) }) },
      "@/components/CategoryList": { CategoryList: "category-list" },
      "@/lib/journey": { ...journeyLib, takeAuthDestination: () => journeyLib.takeAuthDestination(local) },
    },
  });
  app.auth.profile = { ...profile, onboarding_completed_at: "2026-01-01" };
  app.render(); app.render(); await flush();   // the effect may run more than once
  return { destinations, storage };
}

test("Registration ends at Home, unless the visitor chose Create account from a helper profile: then it lands there, once", async () => {
  const destination = "/profile/HelperOne?from=find-helper&category=Cleaning";
  const now = Date.now();
  const remembered = { path: destination, expires: now + 60_000 };
  const kept = await registrationEnds({ remembered });
  assert.ok(kept.destinations.length >= 2, "the redirect effect did run more than once");
  assert.deepEqual([...new Set(kept.destinations)], [destination], "always the helper profile, even when the effect runs again");
  assert.equal(kept.storage.has("esg:post-auth-destination"), false, "forgotten once used");
  for (const [label, value] of [
    ["nothing remembered", undefined],
    ["expired", { path: destination, expires: now - 1 }],
    ["external destination", { path: "https://evil.invalid/profile/x", expires: now + 60_000 }],
    ["a protected non-helper page", { path: "/my-gigs", expires: now + 60_000 }],
    ["corrupted value", "not json"],
  ]) {
    assert.deepEqual([...new Set((await registrationEnds({ remembered: value })).destinations)], ["/"], `Home when ${label}`);
  }
});

// ---- the server-side route guard (src/proxy.ts) ----
async function runProxy({ pathAndQuery = "/profile/HelperOne?from=find-helper&category=Yard%20Work", user = null, error = null, throws = false } = {}) {
  const source = await readFile(new URL("../src/proxy.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  class NextResponse {
    constructor(body, init) { this.kind = "body"; this.body = body; this.status = init?.status; this.headers = new Map(Object.entries(init?.headers ?? {})); }
    static next() { const r = new NextResponse(); r.kind = "next"; r.cookies = { set() {} }; return r; }
    static redirect(url) { const r = new NextResponse(); r.kind = "redirect"; r.url = String(url); r.cookies = { set() {} }; return r; }
  }
  const loaded = { exports: {} };
  const mocks = {
    "next/server": { NextResponse },
    "@supabase/ssr": { createServerClient: () => ({ auth: { getUser: async () => { if (throws) throw new Error("network"); return { data: { user }, error }; } } }) },
  };
  runInNewContext(`(function(require, module, exports, process) { ${code}\n})`, { URL })((id) => mocks[id], loaded, loaded.exports, { env: { NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon" } });
  const url = new URL(`http://localhost:3001${pathAndQuery}`);
  const request = { url: url.href, nextUrl: url, cookies: { getAll: () => [], set() {} } };
  return { response: await loaded.exports.proxy(request), config: loaded.exports.config };
}

test("Direct navigation to a helper profile while signed out is redirected on the server to Sign In, keeping the profile as the destination", async () => {
  const { response, config } = await runProxy({ error: { name: "AuthSessionMissingError", status: 400 } });
  assert.equal(response.kind, "redirect");
  const target = new URL(response.url);
  assert.equal(target.pathname, "/auth/sign-in");
  assert.equal(target.searchParams.get("reason"), "helper-profile");
  const next = target.searchParams.get("next");
  assert.equal(next, "/profile/HelperOne?from=find-helper&category=Yard%20Work");
  assert.equal(safeNext(next), next, "the destination passes the validation the sign-in page applies");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(JSON.parse(JSON.stringify(config)), { matcher: ["/profile/:username"] });
  for (const status of [401, 403]) {
    assert.equal((await runProxy({ error: { name: "AuthApiError", status } })).response.kind, "redirect", `an invalid or expired session (${status}) is signed out`);
  }
});

test("The route guard lets a verified session through and fails closed (503, no redirect loop) if auth cannot be checked", async () => {
  assert.equal((await runProxy({ user: { id: "u1" } })).response.kind, "next", "a signed-in visitor gets the profile");
  for (const options of [{ error: { name: "AuthRetryableFetchError", status: 0 } }, { error: { name: "AuthApiError", status: 500 } }, { throws: true }]) {
    const { response } = await runProxy(options);
    assert.equal(response.status, 503);
    assert.notEqual(response.kind, "redirect");
    assert.notEqual(response.kind, "next", "never serves the page when the session could not be verified");
  }
});

test("Hostile profile paths cannot turn the sign-in redirect into an open redirect", async () => {
  for (const pathAndQuery of ["/profile/evil.com", "/profile/%2F%2Fevil.com", "/profile/a%5Cb"]) {
    const { response } = await runProxy({ pathAndQuery, error: { name: "AuthSessionMissingError", status: 400 } });
    const next = new URL(response.url).searchParams.get("next");
    assert.equal(safeNext(next), "/", `sign-in discards ${pathAndQuery}: it falls back to Home`);
    assert.equal(new URL(response.url).origin, "http://localhost:3001", "the redirect itself always stays on this site");
  }
});

// ===========================================================================
// Helper requests: Post a Gig on a helper's profile -> private request -> accept / decline
// ===========================================================================
test("helper-request helpers: only plain usernames are accepted, the link is built safely, and the stage follows the gig and the helper's claim", () => {
  const { requestUsername, postRequestHref, requestableCategories, requestStage, priceLabel } = helperRequestLib;
  assert.equal(requestUsername("HelperOne"), "HelperOne");
  for (const bad of [null, undefined, "", "a b", "../x", "<script>", "a".repeat(41), "x?y=1", "a/b"]) assert.equal(requestUsername(bad), null, String(bad));
  assert.equal(postRequestHref("HelperOne"), "/post?helper=HelperOne");
  assert.equal(postRequestHref("HelperOne", "Yard Work"), "/post?helper=HelperOne&category=Yard+Work");
  assert.equal(postRequestHref("../evil"), "/post", "an unusable username never builds a helper link");
  assert.deepEqual(requestableCategories(["Handyman", "Cleaning", "Made Up"], ["Cleaning", "Handyman", "Other"]), ["Cleaning", "Handyman"], "only what the helper offers, in the app's order; nothing invented");
  assert.deepEqual(requestableCategories(null, ["Cleaning"]), []);
  assert.equal(priceLabel("fixed"), "Fixed price");
  assert.equal(priceLabel("negotiable"), "Negotiable");
  const gig = (fields) => ({ status: "active", selected_provider_id: null, requested_helper_id: "h", ...fields });
  assert.equal(requestStage({ ...gig(), requested_helper_id: null }, null), null, "a public gig is not a request");
  assert.equal(requestStage(gig({ status: "draft" }), null), "draft");
  assert.equal(requestStage(gig(), null), "waiting");
  assert.equal(requestStage(gig(), "pending"), "countered");
  assert.equal(requestStage(gig(), "withdrawn"), "declined");
  assert.equal(requestStage(gig({ selected_provider_id: "h", status: "in_progress" }), "selected"), "accepted");
  assert.equal(requestStage(gig({ status: "cancelled" }), null), "closed");
  assert.equal(requestStage(gig({ status: "completed" }), null), "closed");
});

// ---- the profile's Post a Gig button ----
async function openProfile({ viewer = user, profileFields = {}, search = "from=find-helper&category=Cleaning" } = {}) {
  const profile = { id: "helper-1", username: "HelperOne", photo_url: null, skills: ["Cleaning", "Handyman", "Pet Care"], wom_count: 3, profile_tags: [], ...profileFields };
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }) }) }),
    rpc: async () => ({ data: [{ gigs_worked_count: 1, wom_percentage: 100 }], error: null }),
  };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", {
    client, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push() {} }) } },
  });
  app.auth.user = viewer;
  app.render({ username: "HelperOne" }); await flush();
  return app.render({ username: "HelperOne" });
}

test("Another member's profile has a clearly visible Post a Gig action, targeting that helper and the searched service", async () => {
  const tree = await openProfile();
  const post = nodes(tree, (node) => node.type === "a" && textOf(node) === "Post a Gig");
  assert.equal(post.length, 1);
  assert.equal(post[0].props.href, "/post?helper=HelperOne&category=Cleaning", "names the helper (private request) and the service searched for");
  assert.equal(post[0].props["aria-label"], "Post a Gig for @HelperOne");
  assert.match(post[0].props.className, /bg-brand-600/, "a primary, filled action");
  assert.match(post[0].props.className, /min-h-11/, "a touch-sized target");
  // Top-right: the same row as the name, after it.
  const row = nodes(tree, (node) => node.type === "div" && Array.isArray(node.props.children) && node.props.children.includes?.(post[0]))[0];
  assert.ok(row, "the action sits in the profile's header row");
  assert.equal(row.props.children.at(-1), post[0], "last in the row, so it sits at the right");
});

test("Post a Gig is not shown on your own profile, and a category the helper does not offer is not carried into the link", async () => {
  const own = await openProfile({ viewer: { id: "helper-1" } });
  assert.equal(nodes(own, (node) => /Post a Gig/.test(textOf(node))).length, 0);
  const other = await openProfile({ search: "from=find-helper&category=Gardening" });
  assert.equal(nodes(other, (node) => node.type === "a" && textOf(node) === "Post a Gig")[0].props.href, "/post?helper=HelperOne");
});

test("Profile: Block is offered on another member's profile (not your own), confirms, calls block_user and leaves the page; a refusal stays put and shows why (ESG-SAFE-001/002 v1.0, Block only)", async () => {
  const profile = { id: "helper-1", username: "HelperOne", photo_url: null, skills: [], wom_count: 0, profile_tags: [] };
  async function open(profileData, blockResult) {
    const rpcs = [], pushed = [];
    const client = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileData, error: null }) }) }) }),
      rpc: async (name, args) => { rpcs.push([name, args]); return name === "block_user" ? blockResult : { data: [{ gigs_worked_count: 0, wom_percentage: null }], error: null }; },
    };
    const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", {
      client, globals: { window: { confirm: () => true } },
      mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: (url) => pushed.push(url) }) } },
    });
    app.render({ username: "HelperOne" }); await flush();
    return { app, tree: app.render({ username: "HelperOne" }), rpcs, pushed };
  }

  const own = await open({ ...profile, id: user.id }, { data: null, error: null });
  assert.equal(nodes(own.tree, (node) => /Block /.test(textOf(node))).length, 0, "never offered on your own profile");

  const ok = await open(profile, { data: null, error: null });
  const block = buttonText(ok.tree, "Block @HelperOne");
  assert.ok(block, "offered on another member's profile");
  block.props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(ok.rpcs.at(-1))), ["block_user", { p_blocked_id: "helper-1" }]);
  assert.deepEqual(ok.pushed, ["/"], "a successful block leaves the (now inaccessible) profile");

  const refused = await open(profile, { data: null, error: { code: "P0001", message: "You can't block while a gig between you is in progress. Resolve or exit it first." } });
  buttonText(refused.tree, "Block @HelperOne").props.onClick(); await flush();
  const tree = refused.app.render({ username: "HelperOne" });
  assert.deepEqual(refused.pushed, [], "a refused block does not navigate away");
  assert.match(textOf(tree), /You can't block while a gig between you is in progress\. Resolve or exit it first\./);
  assert.ok(buttonText(tree, "Block @HelperOne"), "Block is still offered, so the visitor can try again later");
});

// ---- the existing form, addressed to one helper ----
async function openRequestForm({ search = "helper=HelperOne&category=Cleaning", helper = { id: "helper-1", username: "HelperOne", skills: ["Cleaning", "Handyman", "Other"] }, lookupError = null,
    rpc, stored = new Map(), asUser = user } = {}) {
  const calls = [], destinations = [];
  const client = {
    from: (table) => {
      const api = { select: () => api, eq: () => api, maybeSingle: async () => ({ data: table === "public_profiles" ? helper : null, error: lookupError }) };
      return api;
    },
    rpc: rpc ?? (async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: payload.p_publish ? "active" : "draft" }, error: null }; }),
  };
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client,
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) },
    globals: { crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" } },
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Kävlinge", lat: 55.79, lng: 13.12 }), reverseGeocodeGeneralArea: async () => null },
    },
  });
  app.auth.user = asUser;
  app.render(); await flush();
  const fill = (tree, price) => {
    for (const [predicate, value] of [
      [(node) => node.type === "input" && node.props.maxLength === 120, "Rake the yard"],
      [(node) => node.type === "textarea", "Leaves and twigs"],
      [(node) => node.props.type === "number", price ?? "40"],
      [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
    ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  };
  return { app, calls, destinations, stored, fill };
}
const radios = (tree) => nodes(tree, (node) => node.type === "selection-chip" && node.props.role === "radio");

test("Post a Gig for a helper: the existing form, addressed to that helper, private, with only what they offer", async () => {
  const { app } = await openRequestForm();
  const tree = app.render();
  assert.match(textOf(nodes(tree, (node) => node.type === "h1")[0]), /Post a Gig for @HelperOne/);
  const note = nodes(tree, (node) => node.props.role === "note")[0];
  assert.match(textOf(note), /Private request.*Only @HelperOne will see it.*isn't posted publicly/);
  assert.ok(nodes(note, (node) => node.type === "a" && node.props.href === "/post"), "a way to post a public gig instead");
  assert.deepEqual(radios(tree).map(textOf).slice(0, 2), ["Cleaning", "Other"], "the helper's services that exist here (Handyman is not a category in this build)");
  assert.equal(radios(tree).find((node) => node.props.selected).props.children, "Cleaning", "starts on the searched service");
  assert.ok(nodes(tree, (node) => node.type === "input" && node.props.maxLength === 120).length === 1, "the same title / description / budget / date / area form");
  assert.ok(button(tree, "Send request"), "Send request is at the bottom of the form");
  assert.ok(button(tree, "Save as Draft"));
  assert.equal(button(tree, "Post Gig"), undefined, "not worded as a public posting");
});

test("Post a Gig for a helper: Fixed or Negotiable pricing is selectable, validated, and submitted with the helper id", async () => {
  const { app, calls, destinations, stored, fill } = await openRequestForm();
  let tree = app.render();
  const pricing = radios(tree).filter((node) => ["Fixed", "Negotiable"].includes(textOf(node)));
  assert.deepEqual(pricing.map(textOf), ["Fixed", "Negotiable"]);
  assert.equal(pricing[0].props.selected, true, "Fixed by default");
  pricing[1].props.onClick(); tree = app.render();
  assert.equal(radios(tree).find((node) => textOf(node) === "Negotiable").props.selected, true);
  assert.match(textOf(tree), /may accept, decline, or counteroffer/);

  // Validation reuses the public form's rules, before anything is sent.
  fill(tree, "-5");
  tree = app.render(); button(tree, "Send request").props.onClick(); await flush();
  assert.equal(calls.length, 0);
  assert.match(textOf(nodes(app.render(), (node) => node.props.role === "alert")[0]), /positive amount/);

  fill(app.render(), "40");
  button(app.render(), "Send request").props.onClick(); await flush();
  assert.equal(calls.length, 1);
  const { name, payload } = calls[0];
  assert.equal(name, "create_gig");
  assert.equal(payload.p_requested_helper_id, "helper-1", "the helper id reaches the database call");
  assert.equal(payload.p_price_type, "negotiable");
  assert.equal(payload.p_publish, true);
  assert.equal(payload.p_amount, 40);
  assert.equal(payload.p_service_type, "Cleaning");
  assert.deepEqual(destinations, ["/gigs/created"], "lands on the request itself");
  assert.equal(stored.size, 0, "the retry record is cleared once the request is saved");
});

test("Post a Gig for a helper: Fixed pricing is sent as fixed, and Save as Draft keeps the helper but does not publish", async () => {
  const sent = await openRequestForm();
  sent.fill(sent.app.render());
  button(sent.app.render(), "Send request").props.onClick(); await flush();
  assert.equal(sent.calls[0].payload.p_price_type, "fixed");
  const draft = await openRequestForm();
  draft.fill(draft.app.render());
  button(draft.app.render(), "Save as Draft").props.onClick(); await flush();
  assert.equal(draft.calls[0].payload.p_requested_helper_id, "helper-1");
  assert.equal(draft.calls[0].payload.p_publish, false);
  assert.deepEqual(draft.destinations, ["/my-gigs?created=created"]);
});

test("Post a Gig for a helper: a double click sends one request, shows Sending…, and an ambiguous failure retries the same request", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const { app, fill, stored } = await openRequestForm({ rpc: async (name, payload) => { calls.push(payload); await gate; return { data: null, error: { code: "08006", message: "network" } }; } });
  fill(app.render());
  const send = button(app.render(), "Send request");
  send.props.onClick(); send.props.onClick();
  await flush();
  assert.equal(calls.length, 1, "the second click is ignored");
  assert.ok(button(app.render(), "Sending…").props.disabled, "loading state, button disabled");
  release(); await flush(); await flush();
  const tree = app.render();
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /couldn't confirm whether your request was saved/);
  assert.ok(button(tree, "Retry previous request"), "retry reuses the saved request");
  assert.equal(JSON.parse(stored.get(`esg:post:${user.id}`)).p_requested_helper_id, "helper-1");
  assert.equal(JSON.parse(stored.get(`esg:post:${user.id}`)).p_request_id, "11111111-1111-4111-8111-111111111111");
});

test("Post a Gig for a helper: a retried request stays addressed to its original helper, even if the link changes", async () => {
  const stored = new Map([[`esg:post:${user.id}`, JSON.stringify({ p_request_id: "r1", p_service_type: "Cleaning", p_title: "t", p_description: "d", p_amount: 40, p_price_type: "negotiable",
    p_scheduled_at: null, p_location_text: "x", p_lat: null, p_lng: null, p_photo_url: null, p_publish: true, p_tag_ids: [], p_requested_helper_id: "helper-1" })]]);
  const { app, calls } = await openRequestForm({ search: "", stored });
  const tree = app.render();
  assert.match(textOf(nodes(tree, (node) => node.type === "h1")[0]), /for @HelperOne/, "the helper is looked up from the saved request");
  assert.equal(radios(tree).find((node) => textOf(node) === "Negotiable").props.selected, true);
  button(tree, "Retry previous request").props.onClick(); await flush();
  assert.equal(calls[0].payload.p_request_id, "r1");
  assert.equal(calls[0].payload.p_requested_helper_id, "helper-1");
});

test("Post a Gig for a helper: database refusals (not offered, unavailable) are shown as-is and nothing is left pending", async () => {
  const { app, fill, stored } = await openRequestForm({ rpc: async () => ({ data: null, error: { code: "22023", message: "That helper doesn't offer this category." } }) });
  fill(app.render());
  button(app.render(), "Send request").props.onClick(); await flush();
  assert.match(textOf(nodes(app.render(), (node) => node.props.role === "alert")[0]), /That helper doesn't offer this category/);
  assert.equal(stored.size, 0, "a validation refusal cannot have committed, so the form is editable again");
  assert.ok(button(app.render(), "Send request"));
});

test("Post a Gig for a helper: bad links and ineligible helpers stop with a clear message and no form", async () => {
  const cases = [
    [{ search: "helper=../evil" }, /That helper link isn't valid/],
    [{ helper: null }, /couldn't be found/],
    [{ lookupError: new Error("offline") }, /Couldn't load that helper/],
    [{ helper: { id: user.id, username: "Tester123", skills: ["Cleaning"] }, search: "helper=Tester123" }, /can't send a request to yourself/],
    [{ helper: { id: "helper-1", username: "HelperOne", skills: ["Skydiving"] } }, /hasn't listed a service you can request/],
  ];
  for (const [options, message] of cases) {
    const { app } = await openRequestForm(options);
    const tree = app.render();
    assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), message);
    assert.equal(nodes(tree, (node) => node.type === "input").length, 0, "no form to submit");
    assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/post"), "public gig posting is still one click away");
  }
});

test("Post a Gig without a helper: public, fixed price unless the poster picks Negotiable, no helper id, Post Gig", async () => {
  const { app, calls, fill } = await openRequestForm({ search: "" });
  let tree = app.render();
  assert.match(textOf(nodes(tree, (node) => node.type === "h1")[0]), /^Post a Gig$/);
  assert.equal(nodes(tree, (node) => node.props.role === "note").length, 0);
  assert.deepEqual(radios(tree).map(textOf).filter((label) => ["Fixed", "Negotiable"].includes(label)), ["Fixed", "Negotiable"], "a public gig can be fixed or negotiable");
  assert.equal(radios(tree).find((node) => textOf(node) === "Fixed").props.selected, true, "fixed is still the default");
  assert.match(textOf(tree), /Helpers take your price as it is/, "worded for helpers, not one helper");
  fill(tree);
  button(app.render(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls[0].payload.p_price_type, "fixed");
  assert.equal("p_requested_helper_id" in calls[0].payload, false, "never sent for a public gig");
});

test("Post a Gig without a helper: choosing Negotiable posts a negotiable public gig", async () => {
  const { app, calls, fill } = await openRequestForm({ search: "" });
  radios(app.render()).find((node) => textOf(node) === "Negotiable").props.onClick();
  const tree = app.render();
  assert.match(textOf(tree), /Helpers can accept your price or offer their own/);
  fill(tree);
  button(app.render(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls[0].payload.p_price_type, "negotiable");
  assert.equal("p_requested_helper_id" in calls[0].payload, false, "still a public gig");
});

// ---- the requested helper's and the poster's gig page ----
async function openRequest({ asUser = "helper-1", gig = {}, claims = {}, pending = [], rpcError = null, confirm = true } = {}) {
  const fields = { id: "gig-1", poster_id: "poster-1", requested_helper_id: "helper-1", selected_provider_id: null, status: "active", price_type: "fixed", title: "Rake the yard",
    description: "Leaves", service_type: "Cleaning", photo_url: null, amount: 40, agreed_amount: null, location_text: "Kävlinge", scheduled_at: null, start_requested_at: null,
    incomplete_choice_phase: false, amount_paid: null, amount_received: null, gig_tags: [], ...gig };
  const people = [{ id: "poster-1", username: "customer1" }, { id: "helper-1", username: "helper1" }];
  const client = fakeDb((query, single) => {
    if (query.table === "gigs") return { data: fields, error: null };
    if (query.table === "public_profiles") return { data: people.filter((row) => (query.in.id ?? []).includes(row.id)), error: null };
    if (query.table === "claims" && query.eq.provider_id) return { data: claims[query.eq.provider_id] ?? null, error: null };
    if (query.table === "claims") return { data: pending, error: null };
    return { data: single ? null : [], error: null };
  });
  const rpcs = [];
  client.rpc = async (name, args) => { rpcs.push([name, JSON.parse(JSON.stringify(args))]); return { error: rpcError }; };
  const confirms = [];
  const app = await component("src/app/gigs/[id]/page.tsx", "GigDetails", {
    client, globals: { window: { confirm: (message) => { confirms.push(message); return confirm; }, location: { hash: "" } }, document: { getElementById: () => null } },
    mocks: { "@/components/ChatPanel": { default: "chat-panel" } },
  });
  app.auth.user = { id: asUser };
  app.render({ id: "gig-1" }); await flush();
  return { app, rpcs, confirms, tree: app.render({ id: "gig-1" }), again: () => app.render({ id: "gig-1" }) };
}
const buttonText = (tree, label) => nodes(tree, (node) => node.type === "button" && textOf(node) === label)[0];
// A radio <input> rendered as <label>...the input...{text}</label>: find the label by its visible
// text, then its first child is the actual radio input to act on.
const radioLabel = (tree, label) => nodes(tree, (node) => node.type === "label" && textOf(node).trim() === label)[0]?.props.children[0];

test("The requested helper sees the request with Accept and Decline (fixed price: no counteroffer), and Accept uses accept_gig_request", async () => {
  const { tree, rpcs, confirms } = await openRequest();
  const panel = nodes(tree, (node) => node.props["aria-label"] === "Request for you")[0];
  assert.ok(panel, "the panel the notification links to (#request)");
  assert.equal(panel.props.id, "request");
  assert.match(textOf(panel), /@customer1 sent you a request/);
  assert.match(textOf(panel), /Fixed price: 40 CAD/);
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0, "a fixed-price request has no counteroffer");
  assert.match(textOf(tree), /Private request/);
  await buttonText(panel, "Accept").props.onClick();
  assert.deepEqual(rpcs, [["accept_gig_request", { p_gig_id: "gig-1", p_payment_method: null }]]);
  assert.deepEqual(confirms, [], "accepting needs no extra dialog");
});

test("Decline asks first, then uses decline_gig_request; cancelling the dialog sends nothing", async () => {
  const declined = await openRequest();
  await buttonText(declined.tree, "Decline").props.onClick();
  assert.deepEqual(declined.rpcs, [["decline_gig_request", { p_gig_id: "gig-1" }]]);
  assert.equal(declined.confirms.length, 1);
  const kept = await openRequest({ confirm: false });
  await buttonText(kept.tree, "Decline").props.onClick();
  assert.deepEqual(kept.rpcs, []);
});

test("A negotiable request also offers a counteroffer through the existing offer RPC", async () => {
  const { tree, rpcs, app } = await openRequest({ gig: { price_type: "negotiable" } });
  const form = nodes(tree, (node) => node.type === "form" && node.props["aria-label"] === "Counteroffer")[0];
  assert.ok(form, "counteroffer form");
  assert.match(textOf(nodes(tree, (node) => node.props["aria-label"] === "Request for you")[0]), /Negotiable: 40 CAD.*counteroffer/);
  nodes(form, (node) => node.type === "input")[0].props.onChange({ target: { value: "55" } });
  await nodes(app.render({ id: "gig-1" }), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(rpcs, [["create_claim", { p_gig_id: "gig-1", p_offer_amount: 55, p_message: null, p_payment_method: null }]]);
  assert.match(textOf(form), /Send counteroffer/);
});

test("After a counteroffer the helper can still accept the posted price or decline; after declining the request is closed to them", async () => {
  const countered = await openRequest({ gig: { price_type: "negotiable" }, claims: { "helper-1": { id: "c", state: "pending", offer_amount: 55, provider_id: "helper-1" } } });
  assert.ok(nodes(countered.tree, (node) => node.props["aria-label"] === "Request for you").length === 1);
  assert.ok(buttonText(countered.tree, "Accept") && buttonText(countered.tree, "Decline"));
  assert.equal(nodes(countered.tree, (node) => node.type === "form").length, 0, "one counteroffer at a time");
  const declined = await openRequest({ claims: { "helper-1": { id: "c", state: "withdrawn", provider_id: "helper-1" } } });
  assert.equal(nodes(declined.tree, (node) => node.props["aria-label"] === "Request for you").length, 0);
  assert.ok(nodes(declined.tree, (node) => /You declined this request/.test(textOf(node))).length > 0);
  assert.equal(nodes(declined.tree, (node) => node.type === "form").length, 0);
});

test("Requests that are no longer open say so (cancelled, closed) and a refused action shows the server's reason", async () => {
  const cancelled = await openRequest({ gig: { status: "cancelled" } });
  assert.match(textOf(cancelled.tree), /This request was cancelled/);
  assert.equal(nodes(cancelled.tree, (node) => node.props["aria-label"] === "Request for you").length, 0);
  const disputed = await openRequest({ gig: { status: "disputed" } });
  assert.match(textOf(disputed.tree), /This request is no longer open/);
  assert.equal(buttonText(disputed.tree, "Accept"), undefined);
  const stale = await openRequest({ rpcError: { code: "P0001", message: "This request is no longer open." } });
  await buttonText(stale.tree, "Accept").props.onClick();
  assert.match(textOf(nodes(stale.again(), (node) => node.props.role === "alert")[0]), /This request is no longer open/);
});

test("Nobody but the requested helper gets Accept / Decline or an offer on a private request", async () => {
  for (const asUser of ["stranger", "poster-1"]) {
    const { tree } = await openRequest({ asUser });
    assert.equal(nodes(tree, (node) => node.props["aria-label"] === "Request for you").length, 0, asUser);
    assert.equal(buttonText(tree, "Accept"), undefined);
    assert.equal(buttonText(tree, "Decline"), undefined);
    assert.equal(nodes(tree, (node) => node.type === "form").length, 0, "no offer form");
  }
  const publicGig = await openRequest({ asUser: "stranger", gig: { requested_helper_id: null } });
  assert.equal(nodes(publicGig.tree, (node) => node.type === "form" && node.props["aria-label"] === "Make an offer").length, 1, "public gigs still take offers");
  assert.doesNotMatch(textOf(publicGig.tree), /Private request/);
});

test("The poster sees who the request went to, that it is private, and can post it publicly (one confirmed RPC)", async () => {
  const { tree, rpcs, confirms } = await openRequest({ asUser: "poster-1" });
  const panel = nodes(tree, (node) => node.props["aria-label"] === "Private request")[0];
  assert.match(textOf(panel), /Private request to @helper1/);
  assert.match(textOf(panel), /Waiting for @helper1 to respond.*accept or decline your price/);
  assert.match(textOf(tree), /Sent privately to @helper1. No one else can see it/);
  await buttonText(panel, "Post publicly instead").props.onClick();
  assert.deepEqual(rpcs, [["reassign_gig_request", { p_gig_id: "gig-1", p_new_helper_id: null }]]);
  assert.match(confirms[0], /Anyone nearby will be able to see it/, "the public step is never silent");
  const declined = await openRequest({ asUser: "poster-1", claims: { "helper-1": { state: "withdrawn" } } });
  assert.match(textOf(nodes(declined.tree, (node) => node.props["aria-label"] === "Private request")[0]), /@helper1 declined. Your request is still private/);
  const negotiable = await openRequest({ asUser: "poster-1", gig: { price_type: "negotiable" } });
  assert.match(textOf(negotiable.tree), /accept, decline or counteroffer/);
  assert.match(textOf(negotiable.tree), /Negotiable/);
  assert.match(textOf(negotiable.tree), /No counteroffer yet/);
});

test("A counteroffer reaches the poster as an ordinary proposal they can accept with the existing RPC", async () => {
  const pending = [{ id: "c1", gig_id: "gig-1", provider_id: "helper-1", state: "pending", offer_amount: 55, message: null, created_at: "2026-10-01T10:00:00Z" }];
  const { tree, rpcs } = await openRequest({ asUser: "poster-1", gig: { price_type: "negotiable" }, claims: { "helper-1": { state: "pending" } }, pending });
  assert.match(textOf(nodes(tree, (node) => node.props["aria-label"] === "Private request")[0]), /counteroffer below/);
  await buttonText(nodes(tree, (node) => node.props.id === "proposals")[0], "Accept offer").props.onClick();
  assert.deepEqual(rpcs, [["select_provider", { p_gig_id: "gig-1", p_claim_id: "c1" }]]);
});

test("A draft request is sent from the gig page with the existing publish RPC", async () => {
  const { tree, rpcs } = await openRequest({ asUser: "poster-1", gig: { status: "draft", payment_methods: ["cash"] } });
  assert.match(textOf(tree), /This request is a draft/);
  assert.equal(buttonText(tree, "Post publicly"), undefined, "worded as sending, not publishing");
  assert.equal(buttonText(tree, "Find helpers nearby"), undefined, "a private request is not searched for");
  await buttonText(tree, "Send request").props.onClick();
  assert.deepEqual(rpcs, [["publish_gig", { p_gig_id: "gig-1", p_payment_methods: null }]]);
});

test("After the helper accepts, the ordinary gig lifecycle continues: START, chat, address, completion and payment all use the existing sections", async () => {
  const accepted = { poster_id: "poster-1", requested_helper_id: "helper-1", selected_provider_id: "helper-1", agreed_amount: 40 };
  const asHelper = await openRequest({ gig: accepted, claims: { "helper-1": { state: "selected" } } });
  assert.match(textOf(asHelper.tree), /You accepted this request. Press START/);
  assert.ok(buttonText(asHelper.tree, "START"));
  assert.ok(nodes(asHelper.tree, (node) => node.type === "chat-panel").length === 1, "the existing gig chat");
  assert.equal(nodes(asHelper.tree, (node) => node.props["aria-label"] === "Request for you").length, 0, "no longer a pending request");
  await buttonText(asHelper.tree, "START").props.onClick();
  assert.deepEqual(asHelper.rpcs, [["request_start", { p_gig_id: "gig-1" }]]);

  const asPoster = await openRequest({ asUser: "poster-1", gig: { ...accepted, start_requested_at: "2026-10-02T10:00:00Z" } });
  await buttonText(asPoster.tree, "ACCEPT START — LET'S GO").props.onClick();
  assert.deepEqual(asPoster.rpcs, [["approve_start", { p_gig_id: "gig-1" }]]);

  const inProgress = await openRequest({ asUser: "poster-1", gig: { ...accepted, status: "in_progress" } });
  await buttonText(inProgress.tree, "COMPLETE").props.onClick();
  assert.equal(inProgress.rpcs[0][0], "submit_completion");
  const paying = await openRequest({ gig: { ...accepted, status: "awaiting_payment" } });
  assert.match(textOf(paying.tree), /Enter Amount Received/);
  const done = await openRequest({ asUser: "poster-1", gig: { ...accepted, status: "completed" } });
  assert.ok(buttonText(done.tree, "Skip"), "feedback step");
  assert.equal(nodes(done.tree, (node) => node.props["aria-label"] === "Private request").length, 0, "the poster's request panel disappears once a helper is assigned");
});

// ---- My Gigs and notifications ----
test("My Gigs (helper side) lists an unanswered request addressed to the helper under 'Requests for you', before proposals", () => {
  const { helperSection, helperBadge, HELPER_SECTIONS } = myGigsLib;
  const request = { status: "active", selected_provider_id: null, requested_helper_id: "me" };
  assert.equal(HELPER_SECTIONS[0].key, "requests");
  assert.equal(helperSection(request, null, "me"), "requests");
  assert.deepEqual({ ...helperBadge("requests", request, null) }, { label: "New request", tone: "pending" });
  assert.equal(helperSection(request, "pending", "me"), "proposals", "a counteroffer is an ordinary proposal");
  assert.equal(helperSection(request, "withdrawn", "me"), "closed");
  assert.equal(helperBadge("closed", request, "withdrawn").label, "Declined");
  assert.equal(helperBadge("closed", { ...request, requested_helper_id: null }, "withdrawn").label, "Withdrawn", "public gigs keep their wording");
  assert.equal(helperSection({ ...request, requested_helper_id: "someone-else" }, null, "me"), "closed", "a request for another helper is never listed");
  assert.equal(helperSection({ status: "active", selected_provider_id: null }, null, "me"), "closed", "public gigs without a claim are unchanged");
  assert.equal(helperSection({ ...request, selected_provider_id: "me", status: "in_progress" }, "selected", "me"), "in_progress", "after accepting, the normal sections");
});

test("My Gigs fetches gigs addressed to the helper (no claim needed) and marks the poster's private requests", async () => {
  const queries = [];
  const request = myGig("g-req", { poster_id: "c1", requested_helper_id: user.id, price_type: "negotiable" });
  const mine = myGig("g-mine", { requested_helper_id: "h1" });
  const client = fakeDb((query) => {
    queries.push(query);
    if (query.table === "gigs" && query.eq.poster_id) return { data: [mine], error: null };
    if (query.table === "gigs" && query.or) return { data: [request], error: null };
    if (query.table === "public_profiles") return { data: [{ id: "h1", username: "helper1" }, { id: "c1", username: "customer1" }].filter((row) => query.in.id.includes(row.id)), error: null };
    return { data: [], error: null };
  });
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client });
  app.render(); await flush();
  const posted = app.render();
  assert.match(textOf(sectionNamed(posted, "Open")), /Private request to @helper1/);
  assert.match(queries.find((query) => query.or).or, new RegExp(`requested_helper_id\\.eq\\.${user.id}`));
  nodes(posted, (node) => node.props.role === "tab")[1].props.onClick();
  const helping = app.render();
  assert.deepEqual(sectionLabels(helping), ["Requests for you"]);
  const text = textOf(sectionNamed(helping, "Requests for you"));
  assert.match(text, /Request from @customer1/);
  assert.match(text, /Offered: 50 CAD · Negotiable/);
  assert.match(text, /New request/);
});

test("A request notification opens the request panel; other notifications still open their gig or proposals", async () => {
  const bell = await loadLib("src/components/GigUpdatesBell.tsx", {
    react: {}, "next/navigation": {}, "@/lib/supabase/client": {}, "@/lib/auth-context": {}, "@/components/Icon": {}, "react/jsx-runtime": { jsx() {}, jsxs() {} },
  });
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "gig_request" }), "/gigs/g1#request");
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "claim_received" }), "/gigs/g1#proposals");
  for (const type of ["request_accepted", "request_declined", "request_withdrawn", "selected"]) assert.equal(bell.notificationHref({ gig_id: "g1", type }), "/gigs/g1");
});


// ---- /location: postcode, neighborhood, map pin ----
async function openLocationPage({ lookup, reverse, geolocation } = {}) {
  const locations = [];
  const app = await component("src/app/location/page.tsx", "LocationEntryInner", {
    storage: { setItem: (_key, value) => locations.push(JSON.parse(value)) },
    globals: { setTimeout: (fn) => { Promise.resolve().then(fn); return 1; }, clearTimeout() {}, navigator: { geolocation } },
    mocks: {
      "@/lib/area-lookup": { resolveAreaQuery: lookup ?? (async () => ({ kind: "none" })) },
      "@/lib/location": { LOCATION_KEY: "esg:general-area", loadJourneyLocation: () => ({ text: "", lat: null, lng: null }), reverseGeocodeGeneralArea: reverse ?? (async () => null) },
      "next/navigation": { useRouter: () => ({ push() {} }) },
    },
  });
  app.render();
  const type = async (value) => { nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value } }); app.render(); await flush(); await flush(); return app.render(); };
  const mapOf = (tree) => nodes(tree, (node) => node.type === "map-picker")[0];
  return { app, locations, type, mapOf };
}
const singleArea = (areaLabel, lat, lng) => async () => ({ kind: "single", area: { label: areaLabel, areaLabel, lat, lng } });

test("/location: a Swedish postcode resolves to a place and a map pin, and Continue saves exactly that place", async () => {
  const { locations, type, mapOf } = await openLocationPage({ lookup: singleArea("244 31 Kävlinge, Skåne, Sweden", 55.79, 13.12) });
  const tree = await type("244 31");
  assert.deepEqual([mapOf(tree).props.lat, mapOf(tree).props.lng], [55.79, 13.12], "the map appears with the pin on the postcode");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status").at(-1)), /244 31 Kävlinge, Skåne, Sweden — approximate area/);
  button(tree, "Continue").props.onClick();
  assert.deepEqual(locations, [{ text: "244 31 Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 }]);
});

test("/location: Continue waits for a postcode to resolve, and a postcode that does not exist says so", async () => {
  const slow = await openLocationPage({ lookup: () => new Promise(() => {}) });
  let tree = await slow.type("24431");
  assert.equal(button(tree, "Continue").props.disabled, true, "no Continue while the postcode is still being looked up");
  const none = await openLocationPage({ lookup: async () => ({ kind: "none" }) });
  tree = await none.type("00000");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Couldn't find that postcode/);
  assert.equal(none.mapOf(tree), undefined, "no map for a place that was not found");
  assert.equal(none.locations.length, 0);
});

test("/location: an unavailable geocoder is reported, never saved as a place, and neighborhoods can still be entered by hand", async () => {
  const down = await openLocationPage({ lookup: async () => { throw new Error("offline"); } });
  let tree = await down.type("24431");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Couldn't look up that postcode right now/);
  assert.equal(down.locations.length, 0);
  const hand = await openLocationPage({ lookup: async () => { throw new Error("offline"); } });
  tree = await hand.type("Södermalm");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /You can still continue with what you typed/);
  button(tree, "Continue").props.onClick();
  assert.deepEqual(hand.locations, [{ text: "Södermalm" }], "typed text alone is enough; no invented coordinates");
});

test("/location: an ambiguous postcode or a neighborhood search offers choices, and picking one drops the pin there", async () => {
  const choices = [
    { label: "Crimora, VA 24431", areaLabel: "Crimora, VA 24431", lat: 38.15, lng: -78.87 },
    { label: "244 31 Kävlinge", areaLabel: "244 31 Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 },
  ];
  const { locations, type, app, mapOf } = await openLocationPage({ lookup: async () => ({ kind: "choices", choices }) });
  let tree = await type("24431");
  const list = nodes(tree, (node) => node.props["aria-label"] === "Matching areas")[0];
  assert.deepEqual(nodes(list, (node) => node.type === "button").map(textOf), ["Crimora, VA 24431", "244 31 Kävlinge, Skåne, Sweden"]);
  assert.equal(button(tree, "Continue").props.disabled, true, "an ambiguous postcode must be chosen first");
  assert.equal(mapOf(tree), undefined);
  nodes(list, (node) => node.type === "button")[1].props.onClick();
  tree = app.render();
  assert.deepEqual([mapOf(tree).props.lat, mapOf(tree).props.lng], [55.79, 13.12]);
  assert.equal(nodes(tree, (node) => node.props["aria-label"] === "Matching areas").length, 0, "the list closes once chosen");
  button(tree, "Continue").props.onClick();
  assert.deepEqual(locations, [{ text: "244 31 Kävlinge, Skåne, Sweden", lat: 55.79, lng: 13.12 }]);
});

test("/location: moving the pin changes the saved coordinates and label together (rounded), and a failed label lookup keeps the pin", async () => {
  const labelled = await openLocationPage({ lookup: singleArea("Stockholm, Sweden", 59.33, 18.07), reverse: async (lat, lng) => { assert.deepEqual([lat, lng], [59.31, 18.06]); return "Södermalm, Stockholm"; } });
  let tree = await labelled.type("Stockholm");
  labelled.mapOf(tree).props.onPick({ lat: 59.31, lng: 18.06 });
  tree = labelled.app.render();
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status").at(-1)), /Pinned location — approximate area/, "the text never describes the old place while the pin is elsewhere");
  await flush(); await flush();
  tree = labelled.app.render();
  assert.deepEqual([labelled.mapOf(tree).props.lat, labelled.mapOf(tree).props.lng], [59.31, 18.06]);
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status").at(-1)), /Södermalm, Stockholm — approximate area/);
  button(tree, "Continue").props.onClick();
  assert.deepEqual(labelled.locations, [{ text: "Södermalm, Stockholm", lat: 59.31, lng: 18.06 }]);

  const offline = await openLocationPage({ lookup: singleArea("Stockholm, Sweden", 59.33, 18.07), reverse: async () => { throw new Error("offline"); } });
  tree = await offline.type("Stockholm");
  offline.mapOf(tree).props.onPick({ lat: 59.4, lng: 18.1 });
  await flush(); await flush();
  tree = offline.app.render();
  button(tree, "Continue").props.onClick();
  assert.deepEqual(offline.locations, [{ text: "Pinned location", lat: 59.4, lng: 18.1 }]);
});

test("/location: current location shows the pin without re-searching its own label, and a denial leaves manual entry working", async () => {
  const searches = [];
  const granted = await openLocationPage({
    lookup: async (text) => { searches.push(text); return { kind: "none" }; },
    geolocation: { getCurrentPosition: (ok) => ok({ coords: { latitude: 59.329323, longitude: 18.068581 } }) },
    reverse: async () => "Stockholm, Sweden",
  });
  button(granted.app.render(), "Use My Location").props.onClick();
  await flush(); await flush();
  granted.app.render(); await flush(); await flush();
  let tree = granted.app.render();
  assert.deepEqual([granted.mapOf(tree).props.lat, granted.mapOf(tree).props.lng], [59.33, 18.07], "rounded coordinates on the map");
  assert.equal(nodes(tree, (node) => node.type === "input")[0].props.value, "Stockholm, Sweden");
  assert.deepEqual(searches, [], "the label the page wrote itself is not searched again");
  const denied = await openLocationPage({ geolocation: { getCurrentPosition: (_ok, fail) => fail() } });
  button(denied.app.render(), "Use My Location").props.onClick();
  tree = denied.app.render();
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Location permission denied/);
  tree = await denied.type("Lund");
  button(tree, "Continue").props.onClick();
  assert.deepEqual(denied.locations, [{ text: "Lund" }]);
});

// ===========================================================================
// Profile save: the OTHER text columns are sent only when they change (migration 0020 grants them)
// ===========================================================================
test("profileUpdate: an ordinary save names only skills and services; the OTHER text columns are sent exactly when they change", () => {
  const { profileUpdate, otherTextsChanged, otherTextFor } = profileSaveLib;
  const draft = (fields) => ({ skills: ["Cleaning"], services: ["Handyman"], skillsOtherText: "", servicesOtherText: "", ...fields });
  const none = { skills_other_text: null, services_other_text: null };
  const keys = (update) => Object.keys(update).sort().join(",");

  assert.equal(keys(profileUpdate(draft(), none)), "services,skills", "ordinary profile: nothing else is written");
  assert.equal(keys(profileUpdate(draft({ skills: ["Cleaning", "Errands"] }), none)), "services,skills", "skills changed, text untouched");

  // OTHER skills / services, newly chosen with their text.
  const withSkill = profileUpdate(draft({ skills: ["Cleaning", "Other"], skillsOtherText: "  Piano tuning  " }), none);
  assert.deepEqual({ ...withSkill }, { skills: ["Cleaning", "Other"], services: ["Handyman"], skills_other_text: "Piano tuning" }, "trimmed, and only the changed side is sent");
  const withService = profileUpdate(draft({ services: ["Other"], servicesOtherText: "Dog walking" }), none);
  assert.deepEqual({ ...withService }, { skills: ["Cleaning"], services: ["Other"], services_other_text: "Dog walking" });

  // Existing values are preserved by omission, never overwritten with a blank.
  const saved = { skills_other_text: "Piano tuning", services_other_text: "Dog walking" };
  const kept = profileUpdate(draft({ skills: ["Cleaning", "Other"], services: ["Handyman", "Other"], skillsOtherText: "Piano tuning", servicesOtherText: "Dog walking" }), saved);
  assert.equal(keys(kept), "services,skills", "both stored texts unchanged: neither column is in the payload");
  const keptOneSide = profileUpdate(draft({ skills: ["Cleaning", "Other"], services: ["Handyman", "Other"], skillsOtherText: "Piano and organ tuning", servicesOtherText: "Dog walking" }), saved);
  assert.equal(keptOneSide.skills_other_text, "Piano and organ tuning", "an edit to one text is never dropped");
  assert.equal("services_other_text" in keptOneSide, false, "and the other stored text is left alone");

  // Unticking OTHER clears its text (the database requires text exactly while OTHER is selected).
  const cleared = profileUpdate(draft({ skills: ["Cleaning"], skillsOtherText: "Piano tuning" }), saved);
  assert.equal(cleared.skills_other_text, null);
  assert.equal("services_other_text" in cleared, true, "the services side is also reconciled: OTHER is not selected there");

  // A draft left over from an unticked OTHER is not a change; empty and missing are the same.
  assert.deepEqual({ ...otherTextsChanged(draft({ skillsOtherText: "left over" }), none) }, { skills: false, services: false });
  assert.deepEqual({ ...otherTextsChanged(draft({ services: ["Other"] }), none) }, { skills: false, services: false }, "OTHER selected with no stored or typed text: unchanged");
  assert.equal(otherTextFor(["Other"], "   "), null);
  assert.equal(otherTextFor(["Cleaning"], "text"), null);
});

async function openProfileForSave({ profileFields = {}, updateResult = { error: null } } = {}) {
  const updates = [];
  const client = {
    from: (table) => table === "profile_tags"
      ? { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
      : { update: (payload) => { updates.push(JSON.parse(JSON.stringify(payload))); return { eq: () => ({ select: () => ({ single: async () => updateResult }) }) }; } },
    rpc: async () => ({ data: null, error: null }),
  };
  const app = await component("src/app/profile/page.tsx", "ProfileEditor", { client });
  const props = { profile: { ...profile, skills: ["Cleaning"], services: ["Other"], skills_other_text: null, services_other_text: "Dog walking", ...profileFields } };
  app.render(props); await flush();
  const submit = async () => { await nodes(app.render(props), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); return app.render(props); };
  return { app, props, updates, submit };
}

test("friendlyError: 42501 is a permission message unless our own function says authentication is required; other mappings are unchanged", () => {
  const { friendlyError, rpcActionError } = journeyLib;
  assert.match(friendlyError({ code: "42501", message: "permission denied for table profiles" }), /don't have permission/);
  assert.match(friendlyError({ code: "42501", message: "new row violates row-level security policy for table \"profiles\"" }), /don't have permission/);
  assert.match(friendlyError({ code: "42501", message: "Not authorized" }), /don't have permission/);
  assert.match(friendlyError({ code: "42501" }), /don't have permission/, "no message: still a permission problem");
  assert.doesNotMatch(friendlyError({ code: "42501", message: "permission denied for table profiles" }), /sign in/i);
  assert.match(friendlyError({ code: "42501", message: "Authentication required" }), /sign in again/, "a genuine missing session still asks to sign in");
  assert.match(friendlyError({ code: "42501", message: "authentication required." }), /sign in again/);
  assert.match(friendlyError({ code: "email_not_confirmed" }), /Verify your email/);
  assert.match(friendlyError({ code: "invalid_credentials" }), /isn't right/);
  assert.match(friendlyError({ code: "22023", message: "Pick a future date/time before posting." }), /future date/);
  assert.equal(friendlyError({ code: "XX000" }, "fallback"), "fallback");
  assert.match(rpcActionError({ code: "42501", message: "Not authorized" }), /sign in again/, "lifecycle RPC errors keep their existing wording (unchanged here)");
});

// ---- Gig page: full-width link buttons must center their text ----
// .touch-link is `display: inline-flex` and sits outside Tailwind's layers, so it beats `block` and
// makes `text-center` a no-op: the label hugged the left edge of its box. Link-styled buttons that
// fill their row use an explicit flex centering instead.
test("Gig page: the proposal's View profile link centers its text and keeps a touch-size target, and there is no separate Message button", async () => {
  const accepted = await openGig({ poster_id: user.id, selected_provider_id: "helper-1" });
  assert.equal(nodes(accepted.tree, (node) => node.type === "a" && node.props.href === "#messages").length, 0);
  const claims = [{ id: "c1", gig_id: "gig-1", provider_id: "helper-1", state: "pending", offer_amount: 40, created_at: "2026-10-01T10:00:00Z" }];
  const open = await openGig({ poster_id: user.id }, { claims });
  const profileLink = nodes(open.tree, (node) => node.type === "a" && /View profile/.test(textOf(node)));
  assert.ok(profileLink.length > 0, "the proposal shows a View profile link");
  for (const link of profileLink) {
    assert.match(link.props.className, /\bjustify-center\b/);
    assert.doesNotMatch(link.props.className, /\btouch-link\b/);
  }
});

// ---- Chat panel presentation ----
async function openChat({ rows = [], readOnly = false, proposals = [], negotiation, rpcError = null, onPriceChanged, proposalsError = null, insertError = null } = {}) {
  const inserts = [], rpcs = [], current = { proposals: proposals.map((proposal) => ({ ...proposal })) };
  const table = (data, error = null) => {
    const query = {
      select() { return query; }, eq() { return query; },
      order() { return { then: (ok) => Promise.resolve(error ? { data: null, error } : { data: data() }).then(ok) }; },
      update() { const chain = { eq() { return chain; }, neq() { return chain; }, is() { return Promise.resolve({ error: null }); } }; return chain; },
      // Like supabase-js: awaitable on its own, or chained with .select().single() to get the new row back.
      insert: (payload) => {
        inserts.push(JSON.parse(JSON.stringify(payload)));
        const row = { ...payload, id: `new-${inserts.length}`, created_at: new Date().toISOString(), read_at: null };
        const result = insertError ? { data: null, error: insertError } : { data: row, error: null };
        return { select() { return { single: async () => result }; }, then: (ok, bad) => Promise.resolve({ error: result.error }).then(ok, bad) };
      },
    };
    return query;
  };
  const messages = table(() => rows), proposalTable = table(() => current.proposals, proposalsError);
  const client = {
    from: (name) => (name === "price_proposals" ? proposalTable : messages),
    rpc: async (name, args) => { rpcs.push([name, JSON.parse(JSON.stringify(args))]); return { data: null, error: rpcError }; },
    channel() { const c = { on() { return c; }, subscribe() { return c; } }; return c; }, removeChannel() {},
  };
  const app = await component("src/components/ChatPanel.tsx", "ChatPanel", {
    client, globals: { Event: class { constructor(type) { this.type = type; } }, window: { dispatchEvent() {} } },
  });
  const props = { gigId: "g1", currentUserId: "me", readOnly, negotiation, otherName: "@helper1", onPriceChanged };
  app.render(props); await flush();
  return { app, props, inserts, rpcs, current, tree: app.render(props) };
}
const chatBubbles = (tree) => nodes(tree, (node) => node.type === "div" && typeof node.props.className === "string" && /\brounded-2xl\b/.test(node.props.className) && /\bpx-3\.5\b/.test(node.props.className));
const chatStamps = (tree) => nodes(tree, (node) => node.type === "p" && /text-\[11px\]/.test(node.props.className ?? "")).map(textOf);

test("Chat: bubbles are grouped per sender, dated, timed, and only your last read message says Seen", async () => {
  const at = (daysAgo, hh, mm) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hh, mm, 0, 0); return d.toISOString(); };
  const rows = [
    { id: "1", sender_id: "them", body: "I accept", created_at: at(1, 9, 0), read_at: at(1, 9, 1) },
    { id: "2", sender_id: "them", body: "Hello", created_at: at(0, 10, 0), read_at: at(0, 10, 1) },
    { id: "3", sender_id: "me", body: "Good", created_at: at(0, 10, 1), read_at: at(0, 10, 2) },
    { id: "4", sender_id: "me", body: "See you Saturday", created_at: at(0, 10, 2), read_at: at(0, 10, 3) },
  ];
  const { tree } = await openChat({ rows });
  const log = nodes(tree, (node) => node.props.role === "log")[0];
  assert.ok(log, "the conversation is an accessible live log");
  const chips = nodes(log, (node) => node.type === "span" && /rounded-full/.test(node.props.className ?? "")).map(textOf);
  assert.deepEqual(chips, ["Yesterday", "Today"], "a date chip starts each day");
  assert.equal(chatBubbles(tree).length, 4);
  const mine = chatBubbles(tree).filter((node) => /bg-brand-600/.test(node.props.className));
  assert.equal(mine.length, 2);
  assert.doesNotMatch(mine[0].props.className, /rounded-br-md/, "inside a group only the last bubble gets the corner tail");
  assert.match(mine[1].props.className, /rounded-br-md/);
  const stamps = chatStamps(tree);
  assert.equal(stamps.length, 3, "one time stamp per group: yesterday's message, today's 'Hello', your two messages");
  assert.ok(stamps.every((text) => /\d{1,2}:\d{2}/.test(text)));
  assert.equal(stamps.filter((text) => /Seen/.test(text)).length, 1, "Seen appears once");
  assert.match(stamps.at(-1), /Seen/, "on the last message you sent");
  assert.match(chatBubbles(tree)[0].props.className, /bg-white/, "their messages are white with a border");
  assert.doesNotMatch(JSON.stringify(tree), /touch-link/);
});

test("Chat: an unread message of yours is not marked Seen, and an empty chat invites the first message", async () => {
  const unread = await openChat({ rows: [{ id: "1", sender_id: "me", body: "Hi", created_at: new Date().toISOString(), read_at: null }] });
  assert.equal(chatStamps(unread.tree).filter((text) => /Seen/.test(text)).length, 0);
  const empty = await openChat();
  assert.match(textOf(empty.tree), /No messages yet/);
  assert.match(textOf(empty.tree), /Say hello/);
});

test("Chat: the composer is a form; Send is disabled until there is text, Enter or the button sends the trimmed text once", async () => {
  const { app, props, inserts, tree } = await openChat();
  const form = () => nodes(app.render(props), (node) => node.type === "form")[0];
  const sendButton = () => nodes(form(), (node) => node.type === "button")[0];
  assert.equal(sendButton().props["aria-label"], "Send message");
  assert.equal(sendButton().props.disabled, true, "nothing to send yet");
  assert.equal(nodes(tree, (node) => node.type === "input")[0].props["aria-label"], "Message");
  nodes(form(), (node) => node.type === "input")[0].props.onChange({ target: { value: "   " } });
  assert.equal(sendButton().props.disabled, true, "whitespace is not a message");
  nodes(form(), (node) => node.type === "input")[0].props.onChange({ target: { value: "  On my way  " } });
  assert.equal(sendButton().props.disabled, false);
  let prevented = false;
  await form().props.onSubmit({ preventDefault() { prevented = true; } });
  await flush();
  assert.equal(prevented, true, "the page never reloads");
  assert.deepEqual(inserts, [{ gig_id: "g1", sender_id: "me", body: "On my way" }]);
  assert.equal(nodes(form(), (node) => node.type === "input")[0].props.value, "", "the box clears after a successful send");
});

test("Chat: a sent message appears immediately, without waiting for the realtime feed", async () => {
  const { app, props } = await openChat();
  const form = () => nodes(app.render(props), (node) => node.type === "form")[0];
  nodes(form(), (node) => node.type === "input")[0].props.onChange({ target: { value: "Hello there" } });
  await form().props.onSubmit({ preventDefault() {} });
  await flush();
  assert.match(textOf(app.render(props)), /Hello there/);
});

test("Chat: a failed send keeps the typed text and says so instead of failing silently", async () => {
  const { app, props } = await openChat({ insertError: { message: "boom" } });
  const form = () => nodes(app.render(props), (node) => node.type === "form")[0];
  nodes(form(), (node) => node.type === "input")[0].props.onChange({ target: { value: "Are you there?" } });
  await form().props.onSubmit({ preventDefault() {} });
  await flush();
  const tree = app.render(props);
  assert.equal(nodes(tree, (node) => node.type === "input")[0].props.value, "Are you there?", "the draft is kept for a retry");
  assert.match(nodes(tree, (node) => node.props.role === "alert").map(textOf).join(" "), /didn't send/);
  assert.doesNotMatch(textOf(nodes(tree, (node) => node.props.role === "log")[0]), /Are you there/);
});

test("Chat: a closed gig shows the read-only notice instead of a composer", async () => {
  const { tree } = await openChat({ readOnly: true });
  assert.equal(nodes(tree, (node) => node.type === "form").length, 0);
  assert.match(textOf(tree), /read-only/);
});

test("Chat: Seen is shown once, on your most recent message, even if earlier messages of yours were read too", async () => {
  const at = (hh, mm) => { const d = new Date(); d.setHours(hh, mm, 0, 0); return d.toISOString(); };
  const { tree } = await openChat({ rows: [
    { id: "1", sender_id: "me", body: "First", created_at: at(9, 0), read_at: at(9, 1) },
    { id: "2", sender_id: "them", body: "Reply", created_at: at(9, 2), read_at: at(9, 2) },
    { id: "3", sender_id: "me", body: "Second", created_at: at(9, 3), read_at: at(9, 4) },
  ] });
  const stamps = chatStamps(tree);
  assert.equal(stamps.length, 3);
  assert.equal(stamps.filter((text) => /Seen/.test(text)).length, 1);
  assert.match(stamps.at(-1), /Seen/);
});

// ===========================================================================
// Price negotiation in the chat (migration 0021): up to three rounds, propose / counter / accept / decline
// ===========================================================================
test("negotiation helpers: rounds, who may propose, amount checks, error wording and card status", () => {
  const { negotiationView, proposalAmountError, negotiationActionError, proposalStatus, MAX_PRICE_ROUNDS } = negotiationLib;
  const p = (fields) => ({ id: "p" + Math.random(), gig_id: "g", proposer_id: "them", round: 1, from_amount: 100, amount: 120, state: "declined", created_at: "2026-10-01T10:00:00Z", responded_at: "2026-10-01T10:01:00Z", ...fields });
  assert.equal(MAX_PRICE_ROUNDS, 3);
  const none = negotiationView([], "me", true);
  assert.deepEqual({ ...none }, { used: 0, remaining: 3, nextRound: 1, pending: null, agreed: false, pendingFromOther: false, pendingFromMe: false, canPropose: true });
  assert.equal(negotiationView([], "me", false).canPropose, false, "not before the helper is chosen, nor after start");
  const theirs = p({ state: "pending", responded_at: null });
  const owed = negotiationView([theirs], "me", true);
  assert.equal(owed.pendingFromOther, true);
  assert.equal(owed.canPropose, true, "you can counter their proposal");
  const mine = negotiationView([p({ proposer_id: "me", state: "pending", responded_at: null })], "me", true);
  assert.equal(mine.pendingFromMe, true);
  assert.equal(mine.canPropose, false, "you wait for their answer");
  const used = negotiationView([p({ round: 1 }), p({ round: 2 }), p({ round: 3 })], "me", true);
  assert.deepEqual([used.used, used.remaining, used.canPropose], [3, 0, false], "three rounds is the limit, whatever happened to them");
  assert.equal(negotiationView([p({ state: "withdrawn" }), p({ round: 2 })], "me", true).remaining, 1, "a withdrawn proposal still counts as a round");
  const agreed = negotiationView([p({ state: "accepted" })], "me", true);
  assert.deepEqual([agreed.agreed, agreed.canPropose], [true, false], "an accepted price ends the negotiation");

  assert.equal(proposalAmountError("120", 100), null);
  assert.equal(proposalAmountError(" 99.5 ", 100), null);
  for (const bad of ["", "abc", "-5", "0", "100.123", "1e3", "10000000000"]) assert.match(proposalAmountError(bad, 100), /positive price/, bad);
  assert.equal(proposalAmountError("100", 100), "That is already the agreed price.");
  assert.equal(proposalAmountError("100.00", 100), "That is already the agreed price.");

  assert.equal(negotiationActionError({ code: "P0001", message: "You already have a proposal waiting for a reply. Withdraw it first." }), "You already have a proposal waiting for a reply. Withdraw it first.");
  assert.equal(negotiationActionError({ code: "22023", message: "That is already the agreed price." }), "That is already the agreed price.");
  assert.match(negotiationActionError({ code: "42501", message: "Not authorized" }), /can't change the price/);
  assert.equal(negotiationActionError({ code: "XX000", message: "relation \"price_proposals\" does not exist" }), "Couldn't send that. Please try again.", "internal details are never shown");
  assert.equal(negotiationActionError(null), "Couldn't send that. Please try again.");

  assert.equal(proposalStatus(theirs, "me", true), "answer");
  assert.equal(proposalStatus(mine.pending, "me", true), "waiting");
  assert.equal(proposalStatus(theirs, "me", false), "closed");
  for (const state of ["accepted", "declined", "withdrawn"]) assert.equal(proposalStatus(p({ state }), "me", true), state);
});

const nowIso = (minutesAgo) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const prop = (fields = {}) => ({ id: "pp" + (fields.round ?? 1), gig_id: "g1", proposer_id: "them", round: 1, from_amount: 100, amount: 120, state: "pending", created_at: nowIso(5), responded_at: null, ...fields });
const open = { open: true, agreedAmount: 100 };
const buttonLabelled = (tree, pattern) => nodes(tree, (node) => node.type === "button" && pattern.test(String(node.props["aria-label"] ?? textOf(node))))[0];
const proposeButton = (tree) => nodes(tree, (node) => node.type === "button" && /(Propose a new price|Counter with another price)/.test(textOf(node)))[0];
const proposalCards = (tree) => nodes(tree, (node) => node.type === "section" && /^Price proposal/.test(node.props["aria-label"] ?? ""));

test("Chat negotiation: a proposal appears as a card in the conversation, in time order, and the recipient can Accept or Decline", async () => {
  const rows = [
    { id: "m1", sender_id: "them", body: "Could we do a bit more?", created_at: nowIso(10), read_at: null },
    { id: "m2", sender_id: "me", body: "Maybe", created_at: nowIso(2), read_at: null },
  ];
  const { app, props, rpcs, tree } = await openChat({ rows, proposals: [prop({ created_at: nowIso(5) })], negotiation: open });
  const log = nodes(tree, (node) => node.props.role === "log")[0];
  const order = nodes(log, (node) => (node.type === "section" && /^Price proposal/.test(node.props["aria-label"] ?? "")) || (node.type === "div" && /rounded-2xl/.test(node.props.className ?? "") && /px-3\.5/.test(node.props.className ?? "")))
    .map((node) => (node.type === "section" ? "proposal" : textOf(node)));
  assert.deepEqual(order, ["Could we do a bit more?", "proposal", "Maybe"], "the card sits between the messages around it, by time");
  const card = proposalCards(tree)[0];
  assert.match(textOf(card), /Price proposal · Round 1 of 3/);
  assert.match(textOf(card), /120 CAD/);
  assert.match(textOf(card), /100 CAD/, "the price it started from is shown, struck through");
  assert.match(textOf(card), /@helper1 proposed this/, "named after the other person");

  buttonLabelled(card, /^Accept/).props.onClick();
  await flush(); await flush();
  assert.deepEqual(rpcs, [["respond_price_proposal", { p_proposal_id: "pp1", p_accept: true }]]);
  buttonLabelled(app.render(props), /^Decline/).props.onClick();
  await flush(); await flush();
  assert.deepEqual(rpcs.at(-1), ["respond_price_proposal", { p_proposal_id: "pp1", p_accept: false }]);
});

test("Chat negotiation: your own proposal says it is waiting and can be withdrawn, but cannot be accepted by you", async () => {
  const { tree, rpcs } = await openChat({ proposals: [prop({ proposer_id: "me" })], negotiation: open });
  const card = proposalCards(tree)[0];
  assert.match(textOf(card), /You proposed this/);
  assert.match(textOf(card), /Waiting for a reply/);
  assert.equal(buttonLabelled(card, /^(Accept|Decline)/), undefined, "no Accept/Decline on your own proposal");
  nodes(card, (node) => node.type === "button" && textOf(node) === "Withdraw")[0].props.onClick();
  await flush(); await flush();
  assert.deepEqual(rpcs, [["withdraw_price_proposal", { p_proposal_id: "pp1" }]]);
  assert.equal(proposeButton(tree), undefined, "you cannot stack a second proposal while yours waits");
});

test("Chat negotiation: answered proposals show their outcome, and a late one says the price can no longer change", async () => {
  const states = [["accepted", /Accepted\. The agreed price is 120 CAD/], ["declined", /Declined/], ["withdrawn", /Withdrawn/]];
  for (const [state, pattern] of states) {
    const { tree } = await openChat({ proposals: [prop({ state, responded_at: nowIso(1) })], negotiation: open });
    const card = proposalCards(tree)[0];
    assert.match(textOf(card), pattern, state);
    assert.equal(buttonLabelled(card, /^(Accept|Decline|Withdraw)/), undefined, "no actions on an answered proposal");
  }
  const late = await openChat({ proposals: [prop()], negotiation: { open: false, agreedAmount: 100 } });
  assert.match(textOf(proposalCards(late.tree)[0]), /can no longer be changed/);
  assert.equal(buttonLabelled(proposalCards(late.tree)[0], /^(Accept|Decline)/), undefined, "once start was requested the pending proposal cannot be answered");
  const accepted = proposalCards((await openChat({ proposals: [prop({ state: "accepted", responded_at: nowIso(1) })], negotiation: open })).tree)[0];
  assert.match(accepted.props.className, /border-brand-300/, "an accepted price is highlighted");
});

test("Chat negotiation: Propose a new price opens a small form, checks the amount, and sends it through propose_price", async () => {
  let changed = 0;
  const { app, props, rpcs, tree } = await openChat({ negotiation: open, onPriceChanged: () => { changed++; } });
  assert.match(textOf(proposeButton(tree)), /Propose a new price/);
  assert.match(textOf(proposeButton(tree)), /3 of 3 left/);
  proposeButton(tree).props.onClick();
  let form = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price")[0];
  assert.ok(form, "the form opens above the message box");
  assert.match(textOf(form), /now 100 CAD/);
  assert.match(textOf(form), /round 1 of 3/);
  const type = (value) => nodes(form, (node) => node.type === "input")[0].props.onChange({ target: { value } });
  // Nothing is sent for an unusable amount, and the reason is shown.
  for (const [bad, message] of [["abc", /positive price/], ["100", /already the agreed price/], ["12.345", /positive price/]]) {
    type(bad);
    form = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price")[0];
    form.props.onSubmit({ preventDefault() {} });
    await flush(); await flush();
    assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), message);
  }
  assert.deepEqual(rpcs, [], "no request for invalid amounts");
  type("120.50");
  form = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price")[0];
  form.props.onSubmit({ preventDefault() {} });
  await flush(); await flush();
  assert.deepEqual(rpcs, [["propose_price", { p_gig_id: "g1", p_amount: 120.5, p_payment_method: null }]]);
  assert.equal(changed, 1, "the gig page is told to refresh");
  assert.equal(nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price").length, 0, "the form closes after a successful proposal");
});

test("Chat negotiation: a refusal from the server is explained in words, and Cancel closes the form", async () => {
  const { app, props, tree } = await openChat({ negotiation: open, rpcError: { code: "P0001", message: "The price has already been proposed three times." } });
  proposeButton(tree).props.onClick();
  let form = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price")[0];
  nodes(form, (node) => node.type === "input")[0].props.onChange({ target: { value: "130" } });
  form = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price")[0];
  form.props.onSubmit({ preventDefault() {} });
  await flush(); await flush();
  assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), /proposed three times/);
  const cancel = nodes(app.render(props), (node) => node.type === "button" && textOf(node) === "Cancel")[0];
  cancel.props.onClick();
  assert.equal(nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Propose a new price").length, 0);
});

test("Chat negotiation: the propose control is hidden when the price cannot change, and says why when the rounds are used up", async () => {
  const closed = await openChat({ negotiation: { open: false, agreedAmount: 100 } });
  assert.equal(proposeButton(closed.tree), undefined, "after start (or before a helper is chosen) there is no price control");
  const none = await openChat({});
  assert.equal(proposeButton(none.tree), undefined, "no negotiation prop: plain chat");
  const readOnly = await openChat({ readOnly: true, negotiation: open });
  assert.equal(proposeButton(readOnly.tree), undefined, "a finished conversation is read-only");
  const done = (n, state = "declined") => Array.from({ length: n }, (_, i) => prop({ id: `d${i}`, round: i + 1, state, proposer_id: i % 2 ? "me" : "them", responded_at: nowIso(1) }));
  const exhausted = await openChat({ negotiation: open, proposals: done(3) });
  assert.equal(proposeButton(exhausted.tree), undefined);
  assert.match(textOf(exhausted.tree), /All three price proposals have been used/);
  const agreed = await openChat({ negotiation: open, proposals: [prop({ state: "accepted", responded_at: nowIso(1) })] });
  assert.equal(proposeButton(agreed.tree), undefined);
  assert.match(textOf(agreed.tree), /A new price was agreed/);
  const two = await openChat({ negotiation: open, proposals: done(2) });
  assert.match(textOf(proposeButton(two.tree)), /1 of 3 left/, "the button counts what is left");
  const counter = await openChat({ negotiation: open, proposals: [prop({ round: 1 })] });
  assert.match(textOf(proposeButton(counter.tree)), /Counter with another price/, "while an answer is owed, proposing is a counter");
});

test("Gig page: the chat is told when the price can be negotiated (helper chosen, start not yet requested) and who the other person is", async () => {
  const chat = (tree) => nodes(tree, (node) => node.type === "chat-panel")[0];
  const selected = await openGig({ poster_id: user.id, selected_provider_id: "helper-1", agreed_amount: 55, amount: 50, price_type: "negotiable" });
  assert.deepEqual(JSON.parse(JSON.stringify(chat(selected.tree).props.negotiation)), { open: true, agreedAmount: 55, methods: [] }, "negotiate from the agreed price, not the original budget");
  assert.equal(chat(selected.tree).props.otherName, "@helper1");
  assert.equal(typeof chat(selected.tree).props.onPriceChanged, "function", "the page reloads the gig when a price is accepted");
  const asHelper = await openGig({ selected_provider_id: user.id, agreed_amount: 50, price_type: "negotiable" });
  assert.equal(chat(asHelper.tree).props.otherName, "@customer1");
  assert.equal(chat(asHelper.tree).props.negotiation.open, true);
  const started = await openGig({ poster_id: user.id, selected_provider_id: "helper-1", start_requested_at: "2026-10-02T10:00:00Z" });
  assert.equal(chat(started.tree).props.negotiation.open, false, "the price is fixed once the helper asks to start");
  const running = await openGig({ poster_id: user.id, selected_provider_id: "helper-1", status: "in_progress" });
  assert.equal(chat(running.tree).props.negotiation.open, false);
});

test("A price notification opens the chat where the proposal waits; other notification links are unchanged", async () => {
  const bell = await loadLib("src/components/GigUpdatesBell.tsx", {
    react: {}, "next/navigation": {}, "@/lib/supabase/client": {}, "@/lib/auth-context": {}, "@/components/Icon": {}, "react/jsx-runtime": { jsx() {}, jsxs() {} },
  });
  for (const type of ["price_proposed", "price_accepted", "price_declined", "price_withdrawn"]) assert.equal(bell.notificationHref({ gig_id: "g1", type }), "/gigs/g1#messages", type);
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "gig_request" }), "/gigs/g1#request");
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "claim_received" }), "/gigs/g1#proposals");
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "selected" }), "/gigs/g1");
  assert.equal(bell.notificationHref({ gig_id: "g1", type: "proof_photos" }), "/gigs/g1", "photos added opens the gig, where the photos are");
});

test("Chat negotiation: on a server without migration 0021 the price controls stay hidden and the chat still works", async () => {
  const missing = { code: "PGRST205", message: "Could not find the table 'public.price_proposals' in the schema cache" };
  const { tree, inserts, app, props } = await openChat({ negotiation: open, proposalsError: missing, rows: [{ id: "m1", sender_id: "them", body: "Hi", created_at: nowIso(3), read_at: null }] });
  assert.equal(proposeButton(tree), undefined, "no button that could not work");
  assert.equal(proposalCards(tree).length, 0);
  assert.equal(nodes(tree, (node) => node.props.role === "alert").length, 0, "and no scary error");
  assert.match(textOf(tree), /Hi/, "messages still load");
  nodes(app.render(props), (node) => node.type === "input")[0].props.onChange({ target: { value: "Still here" } });
  await nodes(app.render(props), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  await flush();
  assert.deepEqual(inserts, [{ gig_id: "g1", sender_id: "me", body: "Still here" }], "sending messages is unaffected");
});

test("negotiation errors: an upgrade-pending server is reported as unavailable, not as a generic failure", () => {
  const { negotiationUnavailable, negotiationActionError } = negotiationLib;
  for (const code of ["PGRST205", "PGRST202", "42P01", "42883"]) assert.equal(negotiationUnavailable({ code }), true, code);
  for (const bad of [null, undefined, {}, { code: "P0001" }, { code: "42501" }]) assert.equal(negotiationUnavailable(bad), false);
  assert.equal(negotiationActionError({ code: "PGRST202", message: "Could not find the function public.propose_price(p_amount, p_gig_id) in the schema cache" }), "Price negotiation isn't available on this server yet.");
  assert.doesNotMatch(negotiationActionError({ code: "PGRST202", message: "Could not find the function public.propose_price" }), /schema cache|public./);
});

// ===========================================================================
// Repost a closed gig as a new gig
// ===========================================================================
test("repost helpers: only your own cancelled, completed or incomplete gigs, a validated id, and a draft that leaves out what must not be copied", () => {
  const { canRepost, repostParam, repostHref, repostPrivateHref, repostDraft, REPOSTABLE_STATUSES } = repostLib;
  assert.deepEqual([...REPOSTABLE_STATUSES], ["cancelled", "completed", "incomplete"]);
  for (const status of REPOSTABLE_STATUSES) assert.equal(canRepost({ poster_id: "me", status }, "me"), true, status);
  for (const status of ["draft", "active", "in_progress", "awaiting_payment", "disputed"]) assert.equal(canRepost({ poster_id: "me", status }, "me"), false, status);
  assert.equal(canRepost({ poster_id: "someone", status: "cancelled" }, "me"), false, "only the poster");
  assert.equal(canRepost({ poster_id: "me", status: "cancelled" }, null), false);
  assert.equal(repostParam("11111111-2222-4333-8444-555555555555"), "11111111-2222-4333-8444-555555555555");
  assert.equal(repostParam("11111111-2222-4333-8444-55555555555G"), null);
  for (const bad of [null, undefined, "", "abc", "../x", "1; drop table gigs", "11111111-2222-4333-8444-5555555555555"]) assert.equal(repostParam(bad), null, String(bad));
  assert.equal(repostHref("g-1"), "/post?repost=g-1");
  assert.equal(repostPrivateHref("g-1", "HelperOne", "Yard Work"), "/post?helper=HelperOne&category=Yard+Work&repost=g-1");

  const gig = { service_type: "Cleaning", title: "Rake leaves", description: "Front yard", amount: 55, location_text: "Kävlinge", lat: 55.79, lng: 13.11, photo_url: "https://x.invalid/p.jpg",
    gig_tags: [{ tag_id: "t1" }, { tag_id: "t2" }, { tag_id: "t1" }],
    // Everything below must never reach the draft:
    status: "cancelled", scheduled_at: "2020-01-01T00:00:00Z", selected_provider_id: "h", requested_helper_id: "h", agreed_amount: 70, id: "old" };
  const draft = repostDraft(gig, "Storgatan 1");
  assert.deepEqual({ ...draft, tagIds: [...draft.tagIds] }, { serviceType: "Cleaning", title: "Rake leaves", description: "Front yard", amount: "55", locationText: "Kävlinge", lat: 55.79, lng: 13.11,
    photoUrl: "https://x.invalid/p.jpg", tagIds: ["t1", "t2"], privateAddress: "Storgatan 1" }, "the original budget, tags de-duplicated, the private address kept");
  assert.equal(repostDraft({ ...gig, location_text: null, photo_url: null, gig_tags: null }, null).locationText, "");
  assert.deepEqual(Object.keys(draft).sort(), ["amount", "description", "lat", "lng", "locationText", "photoUrl", "privateAddress", "serviceType", "tagIds", "title"], "no date, status, helper or price history in the draft");
});

test("Gig page: a closed gig of yours offers Repost as a new gig; nobody else, and no other status, does", async () => {
  const repostSection = (tree) => nodes(tree, (node) => node.props["aria-label"] === "Repost this gig")[0];
  for (const status of ["cancelled", "completed", "incomplete"]) {
    const { tree } = await openGig({ poster_id: user.id, status, selected_provider_id: status === "cancelled" ? null : "helper-1" });
    const section = repostSection(tree);
    assert.ok(section, status);
    const link = nodes(section, (node) => node.type === "a" && textOf(node) === "Repost as a new gig")[0];
    assert.equal(link.props.href, "/post?repost=gig-1");
    assert.match(link.props.className, /min-h-11/, "44px target");
    assert.match(textOf(section), /stays in your history as it is/);
    assert.equal(nodes(section, (node) => node.type === "a").length, 1, "a public gig has only the one action");
  }
  for (const status of ["draft", "active", "in_progress", "awaiting_payment", "disputed"]) {
    assert.equal(repostSection((await openGig({ poster_id: user.id, status, selected_provider_id: status === "draft" || status === "active" ? null : "helper-1" })).tree), undefined, status);
  }
  assert.equal(repostSection((await openGig({ poster_id: "poster-1", status: "cancelled" })).tree), undefined, "someone else's gig");
  assert.equal(repostSection((await openGig({ poster_id: "poster-1", status: "completed", selected_provider_id: user.id })).tree), undefined, "the helper cannot repost the poster's gig");
});

test("Gig page: a closed private request can be reposted publicly or sent to the same helper again", async () => {
  const { tree } = await openGig({ poster_id: user.id, status: "cancelled", requested_helper_id: "helper-1", service_type: "Yard Work", price_type: "negotiable" });
  const section = nodes(tree, (node) => node.props["aria-label"] === "Repost this gig")[0];
  const links = nodes(section, (node) => node.type === "a");
  assert.deepEqual(links.map(textOf), ["Repost as a new gig", "Send to @helper1 again"]);
  assert.equal(links[1].props.href, "/post?helper=helper1&category=Yard+Work&repost=gig-1");
  assert.match(textOf(section), /private request.*visible to every helper/);
});

// ---- the Post a Gig form, prefilled ----
const REPOST_ID = "11111111-2222-4333-8444-555555555555";
async function openRepostForm({ search = `repost=${REPOST_ID}`, gig, address = "Storgatan 1, 2tr", gigError = null, stored = new Map(), asUser = user, helper = null } = {}) {
  const calls = [], destinations = [], queries = [];
  const base = { id: REPOST_ID, poster_id: asUser.id, status: "cancelled", service_type: "Cleaning", title: "Rake leaves", description: "Front yard", amount: 55, agreed_amount: 70,
    location_text: "Kävlinge", lat: 55.79, lng: 13.11, photo_url: "https://x.invalid/p.jpg", requested_helper_id: null, selected_provider_id: null, scheduled_at: "2020-01-01T00:00:00Z",
    gig_tags: [{ tag_id: "t1" }], ...gig };
  const tables = { gigs: gig === null ? null : base, gig_private_locations: address == null ? null : { address_text: address }, public_profiles: helper };
  const client = {
    from: (table) => {
      const api = { select: () => api, eq: (field, value) => { queries.push([table, field, value]); return api; }, maybeSingle: async () => ({ data: tables[table] ?? null, error: table === "gigs" ? gigError : null }) };
      return api;
    },
    rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "new-gig", status: payload.p_publish ? "active" : "draft" }, error: null }; },
  };
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client,
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) },
    globals: { crypto: { randomUUID: () => "99999999-9999-4999-8999-999999999999" } },
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Somewhere else", lat: 1, lng: 2 }), reverseGeocodeGeneralArea: async () => null },
    },
  });
  app.auth.user = asUser;
  app.render(); await flush(); await flush();
  return { app, calls, destinations, queries, stored, tree: app.render() };
}
const setField = (app, predicate, value) => { nodes(app.render(), predicate)[0].props.onChange({ target: { value } }); };
const titleInput = (node) => node.type === "input" && node.props.maxLength === 120;
const dateInput = (node) => node.props.type === "datetime-local";

test("Repost: the form opens prefilled from the closed gig, asks for a new date, and posts a NEW public gig through create_gig", async () => {
  const { app, calls, destinations, queries, tree } = await openRepostForm();
  assert.deepEqual(queries.filter(([table]) => table === "gigs"), [["gigs", "id", REPOST_ID]], "reads only the gig named in the link");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "note")[0]), /Reposting .Rake leaves. as a new gig/);
  assert.match(textOf(nodes(tree, (node) => node.props.role === "note")[0]), /every helper can see/);
  assert.equal(nodes(tree, titleInput)[0].props.value, "Rake leaves");
  assert.equal(nodes(tree, (node) => node.type === "textarea")[0].props.value, "Front yard");
  assert.equal(nodes(tree, (node) => node.props.type === "number")[0].props.value, "55", "the original budget, not the 70 the price was renegotiated to");
  assert.equal(nodes(tree, dateInput)[0].props.value, "", "the old date is not carried over; the poster picks a new one");
  assert.match(textOf(tree), /original photo will be reused/);
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.role === "radio" && node.props.selected)[0].props.children, "Cleaning");

  // Without a date the gig cannot be published, and nothing is sent.
  button(app.render(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls.length, 0);
  assert.match(textOf(nodes(app.render(), (node) => node.props.role === "alert")[0]), /future date/);

  setField(app, dateInput, new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 16));
  button(app.render(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls.length, 0, "a gig that goes to helpers needs a payment method");
  assert.match(textOf(nodes(app.render(), (node) => node.props.role === "alert")[0]), /at least one payment method/);
  nodes(app.render(), (node) => node.type === "payment-methods-field")[0].props.onChange(["zelle", "cash"]);
  button(app.render(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls.length, 1);
  assert.deepEqual([...calls[0].payload.p_payment_methods], ["zelle", "cash"]);
  const payload = calls[0].payload;
  assert.equal(calls[0].name, "create_gig");
  assert.equal(payload.p_request_id, "99999999-9999-4999-8999-999999999999", "a brand-new creation request, not the old gig");
  assert.deepEqual([payload.p_service_type, payload.p_title, payload.p_description, payload.p_amount, payload.p_price_type], ["Cleaning", "Rake leaves", "Front yard", 55, "fixed"]);
  assert.deepEqual([payload.p_location_text, payload.p_lat, payload.p_lng], ["Kävlinge", 55.79, 13.11]);
  assert.equal(payload.p_photo_url, "https://x.invalid/p.jpg", "the photo is reused, not re-uploaded");
  assert.deepEqual([...payload.p_tag_ids], ["t1"]);
  assert.equal(payload.p_private_address, "Storgatan 1, 2tr");
  assert.equal(payload.p_publish, true);
  assert.equal("p_requested_helper_id" in payload, false, "a plain repost is public");
  assert.match(payload.p_scheduled_at, /^20\d\d-/);
  assert.ok(new Date(payload.p_scheduled_at) > new Date(), "the new date is in the future");
  assert.deepEqual(destinations, ["/gigs/new-gig"]);
});

test("Repost: Save as Draft works too, and the poster can change anything before posting", async () => {
  const { app, calls, destinations } = await openRepostForm({ gig: { status: "completed", selected_provider_id: "h" } });
  setField(app, titleInput, "Rake leaves again");
  setField(app, (node) => node.props.type === "number", "60");
  button(app.render(), "Save as Draft").props.onClick(); await flush();
  assert.equal(calls[0].payload.p_title, "Rake leaves again");
  assert.equal(calls[0].payload.p_amount, 60);
  assert.equal(calls[0].payload.p_publish, false);
  assert.equal(calls[0].payload.p_scheduled_at, null);
  assert.deepEqual(destinations, ["/my-gigs?created=new-gig"]);
});

test("Repost: only your own cancelled, completed or incomplete gig can be reposted; anything else stops with a reason and no form", async () => {
  const cases = [
    [{ gig: { poster_id: "someone-else" } }, /only repost your own gigs/],
    [{ gig: { status: "active" } }, /Only a cancelled or completed gig/],
    [{ gig: { status: "in_progress" } }, /Only a cancelled or completed gig/],
    [{ gig: null }, /couldn't be found/],
    [{ gigError: new Error("offline") }, /Couldn't load that gig/],
    [{ search: "repost=not-an-id" }, /repost link isn't valid/],
    [{ search: "repost=../../etc" }, /repost link isn't valid/],
  ];
  for (const [options, message] of cases) {
    const { tree, calls } = await openRepostForm(options);
    assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), message, JSON.stringify(options).slice(0, 60));
    assert.equal(nodes(tree, titleInput).length, 0, "no form to submit");
    assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/post"), "a way to post from scratch");
    assert.equal(calls.length, 0);
  }
});

test("Repost: a request still awaiting confirmation takes priority over the repost link", async () => {
  const stored = new Map([[`esg:post:${user.id}`, JSON.stringify({ p_request_id: "r1", p_service_type: "Other", p_title: "Pending thing", p_description: "d", p_amount: 9, p_price_type: "fixed",
    p_scheduled_at: null, p_location_text: "x", p_lat: null, p_lng: null, p_photo_url: null, p_publish: true, p_tag_ids: [], p_requested_helper_id: null })]]);
  const { tree, queries } = await openRepostForm({ stored });
  assert.equal(queries.filter(([table]) => table === "gigs").length, 0, "the old gig is not even read");
  assert.equal(nodes(tree, titleInput)[0].props.value, "Pending thing");
  assert.equal(nodes(tree, (node) => node.props.role === "note").length, 0);
});

test("Repost to the same helper: the private-request form keeps the helper's categories and copies the details, but not the category tags", async () => {
  const helper = { id: "helper-9", username: "HelperNine", skills: ["Cleaning", "Other"] };
  const { app, calls, tree } = await openRepostForm({ search: `helper=HelperNine&category=Cleaning&repost=${REPOST_ID}`, helper, gig: { requested_helper_id: "helper-9", price_type: "negotiable" } });
  assert.match(textOf(nodes(tree, (node) => node.type === "h1")[0]), /for @HelperNine/);
  assert.equal(nodes(tree, titleInput)[0].props.value, "Rake leaves");
  assert.equal(nodes(tree, (node) => node.type === "selection-chip" && node.props.role === "radio" && node.props.selected)[0].props.children, "Cleaning");
  assert.equal(nodes(tree, (node) => node.props.role === "note").length, 2, "the repost note and the private-request note");
  setField(app, dateInput, new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 16));
  nodes(app.render(), (node) => node.type === "payment-methods-field")[0].props.onChange(["cash"]);
  button(app.render(), "Send request").props.onClick(); await flush();
  assert.equal(calls[0].payload.p_requested_helper_id, "helper-9");
  assert.deepEqual([...calls[0].payload.p_tag_ids], [], "tags belong to the gig's category and are re-picked for a private request");
  assert.equal(calls[0].payload.p_title, "Rake leaves");
});

// ===========================================================================
// Delay start, wait or withdraw, then post it again (migration 0022)
// ===========================================================================
test("start-flow helpers: who sees which step of the start request, and when the server can delay at all", () => {
  const { startView, delayAvailable, helperWithdrew } = startFlowLib;
  const gig = (fields) => ({ status: "active", poster_id: "poster", selected_provider_id: "helper", start_requested_at: "2026-10-01T10:00:00Z", start_delayed_at: null, ...fields });
  assert.equal(startView(gig(), "poster"), "poster-review");
  assert.equal(startView(gig(), "helper"), "helper-waiting");
  assert.equal(startView(gig({ start_delayed_at: "2026-10-01T11:00:00Z" }), "poster"), "poster-delayed");
  assert.equal(startView(gig({ start_delayed_at: "2026-10-01T11:00:00Z" }), "helper"), "helper-delayed");
  assert.equal(startView(gig(), "stranger"), "none", "only the two people in the gig");
  assert.equal(startView(gig(), null), "none");
  assert.equal(startView(gig({ start_requested_at: null }), "poster"), "none", "no request, nothing to review");
  assert.equal(startView(gig({ selected_provider_id: null }), "poster"), "none");
  for (const status of ["draft", "in_progress", "awaiting_payment", "completed", "cancelled", "disputed"]) assert.equal(startView(gig({ status }), "poster"), "none", status);
  assert.equal(delayAvailable({ start_delayed_at: null }), true, "the column comes back (even when empty)");
  assert.equal(delayAvailable({ id: "g" }), false, "a server without migration 0022 does not send it");
  assert.equal(helperWithdrew({ status: "cancelled", helper_withdrawn_at: "2026-10-02T10:00:00Z" }), true);
  assert.equal(helperWithdrew({ status: "cancelled", helper_withdrawn_at: null }), false, "a plain cancellation");
  assert.equal(helperWithdrew({ status: "active", helper_withdrawn_at: "2026-10-02T10:00:00Z" }), false);
});

const startGig = (fields) => ({ requested_helper_id: null, selected_provider_id: "helper-1", agreed_amount: 55, start_requested_at: "2026-10-02T10:00:00Z", start_delayed_at: null, helper_withdrawn_at: null, ...fields });

const helperClaim = { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } };

test("start-flow: at most two delays, the helper can ask again only after the first, and the poster has 24 hours after the second", () => {
  const { delaysUsed, delaysLeft, canResubmitStart, finalDelay, START_MAX_DELAYS } = startFlowLib;
  assert.equal(START_MAX_DELAYS, 2);
  assert.equal(delaysUsed({ start_delay_count: 2 }), 2);
  assert.equal(delaysUsed({ start_delayed_at: "2026-10-01T10:00:00Z" }), 1, "a server without the count: a delayed start used one");
  assert.equal(delaysUsed({}), 0);
  assert.deepEqual([0, 1, 2].map((start_delay_count) => delaysLeft({ start_delay_count })), [2, 1, 0]);
  assert.equal(canResubmitStart({ start_delayed_at: "2026-10-01T10:00:00Z", start_delay_count: 1 }), true);
  assert.equal(canResubmitStart({ start_delayed_at: "2026-10-01T10:00:00Z", start_delay_count: 2 }), false, "not after the second delay");
  assert.equal(canResubmitStart({ start_delayed_at: null, start_delay_count: 1 }), false, "nothing delayed, nothing to ask again");
  const delayedAt = "2026-10-01T10:00:00Z", at = Date.parse(delayedAt);
  assert.deepEqual(finalDelay({ start_delayed_at: delayedAt, start_delay_count: 1 }, at + 1000), { final: false, deadline: 0, overdue: false });
  assert.deepEqual(finalDelay({ start_delayed_at: delayedAt, start_delay_count: 2 }, at + 23 * 3600000), { final: true, deadline: at + 24 * 3600000, overdue: false });
  assert.equal(finalDelay({ start_delayed_at: delayedAt, start_delay_count: 2 }, at + 24 * 3600000).overdue, true);
});

test("Poster: the delay warning is on the page, the last delay warns about the lemon, and once both delays are used there is no Delay start", async () => {
  const first = await openRequest({ asUser: "poster-1", gig: startGig({ start_delay_count: 0 }) });
  assert.match(textOf(first.tree), /You can delay the start twice/);
  assert.doesNotMatch(textOf(first.tree), /last delay/);
  await buttonText(first.tree, "Delay start").props.onClick();
  assert.deepEqual(first.rpcs, [], "the first click only asks for confirmation");
  assert.deepEqual(first.confirms, [], "no browser pop-up is used");
  assert.match(textOf(first.again()), /Delay the start\? Your helper will be asked to wait/);
  const second = await openRequest({ asUser: "poster-1", gig: startGig({ start_delay_count: 1 }) });
  assert.match(textOf(second.tree), /This is your last delay.*lemon/);
  await buttonText(second.tree, "Delay start").props.onClick();
  const askedAgain = second.again();
  assert.match(textOf(askedAgain), /for the last time.*lemon/);
  await buttonText(askedAgain, "Yes, delay the start").props.onClick();
  assert.deepEqual(second.rpcs, [["delay_start", { p_gig_id: "gig-1" }]]);
  const used = await openRequest({ asUser: "poster-1", gig: startGig({ start_delay_count: 2 }) });
  assert.equal(buttonText(used.tree, "Delay start"), undefined, "both delays used");
  assert.ok(buttonText(used.tree, "ACCEPT START — LET'S GO"));
});

test("Poster: after the second delay they are told to accept within 24 hours, and removing the helper warns of the lemon", async () => {
  const afterFirst = await openRequest({ asUser: "poster-1", gig: startGig({ start_delayed_at: hoursAgo(1), start_delay_count: 1, helper_removed_at: null }) });
  assert.doesNotMatch(textOf(afterFirst.tree), /last delay/);
  const afterSecond = await openRequest({ asUser: "poster-1", gig: startGig({ start_delayed_at: hoursAgo(1), start_delay_count: 2, helper_removed_at: null }) });
  assert.match(textOf(afterSecond.tree), /This was your last delay: accept the start within 2[23] h/);
  assert.match(textOf(afterSecond.tree), /you will receive a lemon/);
  await buttonText(afterSecond.tree, "Remove helper").props.onClick();
  const form = afterSecond.again();
  assert.match(textOf(nodes(form, (node) => node.props.role === "note")[0]), /removing your helper will give you a lemon/);
  await buttonText(afterFirst.tree, "Remove helper").props.onClick();
  assert.equal(nodes(afterFirst.again(), (node) => node.props.role === "note").length, 0, "no lemon warning after only one delay");
});

test("Helper: asks to start again only after the first delay; after the second there is a countdown, then a withdrawal that gives the poster a lemon", async () => {
  const afterFirst = await openRequest({ asUser: "helper-1", gig: startGig({ start_delayed_at: hoursAgo(1), start_delay_count: 1 }), claims: helperClaim });
  assert.ok(buttonText(afterFirst.tree, "Ask to start again"));

  const waiting = await openRequest({ asUser: "helper-1", gig: startGig({ start_delayed_at: hoursAgo(2), start_delay_count: 2 }), claims: helperClaim });
  assert.equal(buttonText(waiting.tree, "Ask to start again"), undefined, "not after the second delay");
  assert.match(textOf(waiting.tree), /can't ask to start again/);
  assert.match(textOf(waiting.tree), /The poster has 2[12] h .* left to answer/);
  assert.equal(buttonText(waiting.tree, "Withdraw: the poster didn't answer"), undefined, "too early for the lemon withdrawal");
  assert.ok(buttonText(waiting.tree, "Withdraw"), "the ordinary withdraw (no lemon) is always there");

  const overdue = await openRequest({ asUser: "helper-1", gig: startGig({ start_delayed_at: hoursAgo(30), start_delay_count: 2 }), claims: helperClaim });
  const lemonWithdraw = buttonText(overdue.tree, "Withdraw: the poster didn't answer");
  assert.ok(lemonWithdraw, "24 hours have passed");
  await lemonWithdraw.props.onClick();
  assert.match(overdue.confirms[0], /poster will receive a lemon/);
  assert.deepEqual(overdue.rpcs, [["withdraw_after_second_delay", { p_gig_id: "gig-1" }]]);
  const plain = await openRequest({ asUser: "helper-1", gig: startGig({ start_delayed_at: hoursAgo(30), start_delay_count: 2 }), claims: helperClaim });
  await buttonText(plain.tree, "Withdraw").props.onClick();
  assert.deepEqual(plain.rpcs, [["withdraw_from_gig", { p_gig_id: "gig-1" }]], "the plain Withdraw is still the penalty-free one");
});

test("Poster: a start request can be accepted or delayed (after a confirmation), and a delayed start can still be accepted", async () => {
  const review = await openRequest({ asUser: "poster-1", gig: startGig() });
  assert.ok(buttonText(review.tree, "ACCEPT START — LET'S GO"));
  const delay = buttonText(review.tree, "Delay start");
  assert.ok(delay, "Delay start sits next to Accept");
  assert.match(delay.props.className, /min-h-11/);
  await delay.props.onClick();
  assert.deepEqual(review.rpcs, [], "asks first");
  const confirming = review.again();
  assert.match(textOf(confirming), /helper will be asked to wait.*withdraw/);
  await buttonText(confirming, "Yes, delay the start").props.onClick();
  assert.deepEqual(review.rpcs, [["delay_start", { p_gig_id: "gig-1" }]]);

  const declined = await openRequest({ asUser: "poster-1", gig: startGig() });
  await buttonText(declined.tree, "Delay start").props.onClick();
  await buttonText(declined.again(), "Cancel").props.onClick();
  assert.deepEqual(declined.rpcs, [], "cancelling sends nothing");
  assert.ok(buttonText(declined.again(), "Delay start"), "back to the plain button");

  const delayed = await openRequest({ asUser: "poster-1", gig: startGig({ start_delayed_at: "2026-10-02T11:00:00Z" }) });
  assert.match(textOf(delayed.tree), /You delayed the start\. @helper1 can wait or withdraw/);
  assert.equal(buttonText(delayed.tree, "Delay start"), undefined, "a start can be delayed once");
  await buttonText(delayed.tree, "ACCEPT START — LET'S GO").props.onClick();
  assert.deepEqual(delayed.rpcs, [["approve_start", { p_gig_id: "gig-1" }]], "the existing approval still works");
});

test("Poster: on a server without migration 0022 the Delay button is not offered, and Accept still works", async () => {
  const gig = startGig(); delete gig.start_delayed_at; delete gig.helper_withdrawn_at;
  const { tree } = await openRequest({ asUser: "poster-1", gig });
  assert.equal(buttonText(tree, "Delay start"), undefined);
  assert.ok(buttonText(tree, "ACCEPT START — LET'S GO"));
});

test("Helper: waits quietly until the poster responds; when the start is delayed they can wait or withdraw", async () => {
  const waiting = await openRequest({ asUser: "helper-1", gig: startGig(), claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  assert.match(textOf(waiting.tree), /Waiting for the Poster to approve start/);
  assert.equal(nodes(waiting.tree, (node) => node.props["aria-label"] === "Start delayed").length, 0);

  const delayedGig = startGig({ start_delayed_at: "2026-10-02T11:00:00Z" });
  const delayed = await openRequest({ asUser: "helper-1", gig: delayedGig, claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  const card = nodes(delayed.tree, (node) => node.props["aria-label"] === "Start delayed")[0];
  assert.ok(card, "the choice card");
  assert.match(textOf(card), /The poster asked you to wait/);
  assert.deepEqual(nodes(card, (node) => node.type === "button").map(textOf), ["Ask to start again", "I'll wait", "Withdraw"]);
  for (const b of nodes(card, (node) => node.type === "button")) assert.match(b.props.className, /min-h-11/);

  // Wait: no server call, the choices go away, and the helper is told what happens next.
  nodes(card, (node) => node.type === "button" && textOf(node) === "I'll wait")[0].props.onClick();
  const after = delayed.again();
  assert.deepEqual(delayed.rpcs, []);
  assert.equal(nodes(after, (node) => node.type === "button" && textOf(node) === "Withdraw").length, 0);
  assert.match(textOf(after), /notified as soon as the poster approves/);

  // Ask to start again: one call, no dialog; the delay is cleared server-side so the poster is asked again.
  const again = await openRequest({ asUser: "helper-1", gig: delayedGig, claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  await nodes(again.tree, (node) => node.type === "button" && textOf(node) === "Ask to start again")[0].props.onClick();
  assert.deepEqual(again.rpcs, [["resubmit_start", { p_gig_id: "gig-1" }]]);

  // After a resubmit the delay is gone, so the poster sees Accept start and Delay start once more.
  const { startView } = startFlowLib;
  const resubmitted = { status: "active", poster_id: "poster", selected_provider_id: "helper", start_requested_at: "2026-10-03T10:00:00Z", start_delayed_at: null };
  assert.equal(startView(resubmitted, "poster"), "poster-review");
  assert.equal(startView(resubmitted, "helper"), "helper-waiting");

  // Withdraw: asks first, then calls the new function.
  const leaving = await openRequest({ asUser: "helper-1", gig: delayedGig, claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  await nodes(leaving.tree, (node) => node.type === "button" && textOf(node) === "Withdraw")[0].props.onClick();
  assert.deepEqual(leaving.rpcs, [["withdraw_from_gig", { p_gig_id: "gig-1" }]]);
  assert.match(leaving.confirms[0], /cannot claim it again/);
  const kept = await openRequest({ asUser: "helper-1", gig: delayedGig, confirm: false, claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  await nodes(kept.tree, (node) => node.type === "button" && textOf(node) === "Withdraw")[0].props.onClick();
  assert.deepEqual(kept.rpcs, [], "cancelling the dialog does not withdraw");
});

test("Nobody else gets the start decisions: not a stranger, not the poster as helper, not the helper as poster", async () => {
  const delayedGig = startGig({ start_delayed_at: "2026-10-02T11:00:00Z" });
  const stranger = await openRequest({ asUser: "stranger", gig: delayedGig });
  for (const label of ["Delay start", "Withdraw", "I'll wait", "ACCEPT START — LET'S GO"]) assert.equal(buttonText(stranger.tree, label), undefined, label);
  const helperView = await openRequest({ asUser: "helper-1", gig: startGig(), claims: { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } } });
  assert.equal(buttonText(helperView.tree, "Delay start"), undefined, "the helper cannot delay their own request");
  assert.equal(buttonText(helperView.tree, "ACCEPT START — LET'S GO"), undefined);
  const posterView = await openRequest({ asUser: "poster-1", gig: delayedGig });
  assert.equal(buttonText(posterView.tree, "Withdraw"), undefined, "the poster cannot withdraw the helper");
});

test("After the helper leaves with the date still ahead: Post it publicly again reopens the same gig directly, after one confirmation", async () => {
  const future = new Date(Date.now() + 3 * 86400000).toISOString();
  const left = { status: "cancelled", selected_provider_id: null, agreed_amount: null, scheduled_at: future, helper_removed_at: "2026-10-03T10:00:00Z", requested_helper_id: null };
  const ok = await openRequest({ asUser: "poster-1", gig: left });
  const section = nodes(ok.tree, (node) => node.props["aria-label"] === "Repost this gig")[0];
  assert.match(textOf(section), /You removed your helper/);
  await buttonText(section, "Post it publicly again").props.onClick();
  assert.deepEqual(ok.rpcs, [["reopen_gig_publicly", { p_gig_id: "gig-1" }]], "the same gig is reopened, not re-created through the form");
  assert.equal(ok.confirms.length, 1, "one confirmation, then it is published");
  assert.equal(nodes(section, (node) => node.type === "a").map((node) => node.props.href)[0], "/post?repost=gig-1", "changing details still goes through the form");

  const declined = await openRequest({ asUser: "poster-1", gig: left, confirm: false });
  await buttonText(nodes(declined.tree, (node) => node.props["aria-label"] === "Repost this gig")[0], "Post it publicly again").props.onClick();
  assert.deepEqual(declined.rpcs, [], "cancelling the dialog publishes nothing");

  // A date that has passed has to be re-entered, so that case keeps the form.
  const past = await openRequest({ asUser: "poster-1", gig: { ...left, scheduled_at: "2020-01-01T10:00:00Z" } });
  assert.equal(buttonText(past.tree, "Post it publicly again"), undefined);
  assert.equal(textOf(nodes(nodes(past.tree, (node) => node.props["aria-label"] === "Repost this gig")[0], (node) => node.type === "a")[0]), "Post it publicly as a new gig");
});

test("canReopenPublicly: only the poster, only a cancelled gig whose helper left, only with a future date", () => {
  const { canReopenPublicly } = repostLib;
  const now = Date.parse("2026-11-01T00:00:00Z");
  const gig = (fields) => ({ poster_id: "p", status: "cancelled", scheduled_at: "2026-11-05T00:00:00Z", selected_provider_id: null, helper_removed_at: "2026-10-30T00:00:00Z", helper_withdrawn_at: null, ...fields });
  assert.equal(canReopenPublicly(gig(), "p", now), true);
  assert.equal(canReopenPublicly(gig({ helper_removed_at: null, helper_withdrawn_at: "2026-10-30T00:00:00Z" }), "p", now), true, "a withdrawal counts too");
  assert.equal(canReopenPublicly(gig(), "someone-else", now), false);
  assert.equal(canReopenPublicly(gig(), null, now), false);
  assert.equal(canReopenPublicly(gig({ helper_removed_at: null }), "p", now), false, "a plain cancelled gig is reposted, not reopened");
  assert.equal(canReopenPublicly(gig({ status: "completed" }), "p", now), false);
  assert.equal(canReopenPublicly(gig({ scheduled_at: "2026-10-01T00:00:00Z" }), "p", now), false, "past date");
  assert.equal(canReopenPublicly(gig({ scheduled_at: null }), "p", now), false, "no date");
});

test("After the helper withdraws: the poster is offered to post it publicly again, the helper sees they withdrew", async () => {
  const withdrawn = { status: "cancelled", selected_provider_id: null, agreed_amount: null, start_requested_at: null, start_delayed_at: null, helper_withdrawn_at: "2026-10-03T10:00:00Z", requested_helper_id: null };
  const poster = await openRequest({ asUser: "poster-1", gig: withdrawn });
  const section = nodes(poster.tree, (node) => node.props["aria-label"] === "Repost this gig")[0];
  assert.match(textOf(section), /Your helper withdrew/);
  const link = nodes(section, (node) => node.type === "a")[0];
  assert.equal(textOf(link), "Post it publicly as a new gig");
  assert.equal(link.props.href, "/post?repost=gig-1", "the existing repost opens the form prefilled");
  assert.equal(nodes(section, (node) => node.type === "a").length, 1);

  // A private request: the withdrawn helper is not offered the request again.
  const privateGig = await openRequest({ asUser: "poster-1", gig: { ...withdrawn, requested_helper_id: "helper-1" } });
  const privateLinks = nodes(nodes(privateGig.tree, (node) => node.props["aria-label"] === "Repost this gig")[0], (node) => node.type === "a").map(textOf);
  assert.deepEqual(privateLinks, ["Post it publicly as a new gig"], "no 'Send to @helper again' for the helper who withdrew");

  const helper = await openRequest({ asUser: "helper-1", gig: withdrawn, claims: { "helper-1": { id: "c", state: "withdrawn", provider_id: "helper-1" } } });
  assert.match(textOf(helper.tree), /You withdrew from this gig/);
  assert.equal(nodes(helper.tree, (node) => node.props["aria-label"] === "Repost this gig").length, 0, "only the poster can repost");
  assert.equal(nodes(helper.tree, (node) => node.type === "chat-panel").length, 0, "and the conversation is closed for the helper");

  // An ordinary cancellation keeps its old wording.
  const plain = await openRequest({ asUser: "poster-1", gig: { ...withdrawn, helper_withdrawn_at: null } });
  assert.match(textOf(nodes(plain.tree, (node) => node.props["aria-label"] === "Repost this gig")[0]), /Need this done again\?/);
});

test("My Gigs: a gig whose helper withdrew says so on the poster's card", async () => {
  const gig = myGig("g-w", { status: "cancelled", helper_withdrawn_at: "2026-10-03T10:00:00Z", requested_helper_id: null });
  const client = fakeDb((query) => {
    if (query.table === "gigs" && query.eq.poster_id) return { data: [gig, myGig("g-plain", { status: "cancelled" })], error: null };
    return { data: [], error: null };
  });
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client });
  app.render(); await flush();
  const cancelled = sectionNamed(app.render(), "Cancelled");
  assert.equal((textOf(cancelled).match(/Your helper withdrew/g) ?? []).length, 1, "only the withdrawn gig carries the note");
  assert.match(textOf(cancelled), /post it again for everyone/);
});

// ===========================================================================
// An unanswered start request (wait twice, then withdraw: the poster gets a lemon) and removing a helper (migration 0023)
// ===========================================================================
test("start-flow silence: the poster has 24 hours, then two waits of 24 hours, then the helper may withdraw", () => {
  const { silence, timeUntil, helperRemoved, removeAvailable, waitAvailable } = startFlowLib;
  const hour = 3600 * 1000;
  const t0 = Date.parse("2026-10-01T10:00:00Z");
  const iso = (ms) => new Date(ms).toISOString();
  const asked = { start_requested_at: iso(t0), start_wait_count: 0, start_wait_until: null };
  assert.equal(silence({ start_requested_at: null }, t0), null, "no request, nothing to wait for");
  assert.deepEqual(silence(asked, t0 + 23 * hour), { phase: "answering", waitsUsed: 0, waitsLeft: 2, nextAt: t0 + 24 * hour });
  assert.equal(silence(asked, t0 + 24 * hour).phase, "can-wait", "after 24 hours of silence");
  const first = { ...asked, start_wait_count: 1, start_wait_until: iso(t0 + 48 * hour) };
  assert.equal(silence(first, t0 + 30 * hour).phase, "answering", "the first wait is still running");
  assert.deepEqual(silence(first, t0 + 48 * hour), { phase: "can-wait", waitsUsed: 1, waitsLeft: 1, nextAt: t0 + 48 * hour });
  const second = { ...asked, start_wait_count: 2, start_wait_until: iso(t0 + 72 * hour) };
  assert.equal(silence(second, t0 + 60 * hour).phase, "answering");
  assert.deepEqual(silence(second, t0 + 72 * hour), { phase: "can-withdraw", waitsUsed: 2, waitsLeft: 0, nextAt: t0 + 72 * hour });
  assert.equal(silence({ start_requested_at: "not a date" }, t0), null);
  assert.equal(timeUntil(t0 + 5 * hour + 12 * 60000, t0), "5 h 12 min");
  assert.equal(timeUntil(t0 + 42 * 60000, t0), "42 min");
  assert.equal(timeUntil(t0, t0), "1 min", "never shows zero");
  assert.equal(helperRemoved({ status: "cancelled", helper_removed_at: "2026-10-02T10:00:00Z" }), true);
  assert.equal(helperRemoved({ status: "cancelled", helper_removed_at: null }), false);
  assert.equal(helperRemoved({ status: "active", helper_removed_at: "2026-10-02T10:00:00Z" }), false);
  assert.equal(removeAvailable({ helper_removed_at: null }), true);
  assert.equal(removeAvailable({ id: "g" }), false, "a server without migration 0023");
  assert.equal(waitAvailable({ start_wait_count: 0 }), true);
  assert.equal(waitAvailable({ id: "g" }), false);
});

const hoursAgo = (hours) => new Date(Date.now() - hours * 3600 * 1000).toISOString();
const hoursAhead = (hours) => new Date(Date.now() + hours * 3600 * 1000).toISOString();
const quietGig = (fields) => startGig({ start_wait_count: 0, start_wait_until: null, helper_removed_at: null, ...fields });
const selectedClaim = { "helper-1": { id: "c", state: "selected", provider_id: "helper-1" } };

test("Helper: while the poster still has time there is nothing to do but withdraw (ESG-CAN-001 v1.0, no reason required)", async () => {
  const { tree, rpcs } = await openRequest({ asUser: "helper-1", gig: quietGig({ start_requested_at: hoursAgo(2) }), claims: selectedClaim });
  const card = nodes(tree, (node) => node.props["aria-label"] === "Start request")[0];
  assert.match(textOf(card), /Waiting for the Poster to approve start/);
  assert.match(textOf(card), /you can wait again in 2[12] h \d+ min/);
  assert.equal(nodes(card, (node) => node.type === "button").length, 1, "only Withdraw, no wait/withdraw-with-lemon buttons yet");
  const withdraw = buttonText(card, "Withdraw");
  withdraw.props.onClick();
  assert.deepEqual(rpcs, [["withdraw_before_start", { p_gig_id: "gig-1" }]], "no reason required, unlike Exit Gig or Remove helper");
  const second = await openRequest({ asUser: "helper-1", gig: quietGig({ start_requested_at: hoursAgo(60), start_wait_count: 2, start_wait_until: hoursAhead(12) }), claims: selectedClaim });
  assert.match(textOf(second.tree), /waited 2 times.*can withdraw in 1[12] h/);
  const secondCard = nodes(second.tree, (node) => node.props["aria-label"] === "Start request")[0];
  assert.equal(nodes(secondCard, (node) => node.type === "button").length, 0, "not before the second wait is over; withdraw_before_start is blocked past the first 24h so it can never dodge the eventual lemon");
  assert.equal(nodes(second.tree, (node) => node.type === "button").length, 1, "the only button anywhere on the page now is Block, unrelated to the wait/withdraw state");
  assert.ok(buttonText(second.tree, "Block @customer1"), "Block is unaffected by the silence timer");
});

test("Helper: can withdraw right after being selected, before ever requesting a start (ESG-CAN-001 v1.0)", async () => {
  const { tree, rpcs } = await openRequest({ asUser: "helper-1", gig: quietGig({ start_requested_at: null }), claims: selectedClaim });
  assert.match(textOf(tree), /Your offer was accepted.*Press START/);
  const withdraw = buttonText(tree, "Withdraw");
  assert.ok(withdraw, "withdraw is available before a start is even requested");
  withdraw.props.onClick();
  assert.deepEqual(rpcs, [["withdraw_before_start", { p_gig_id: "gig-1" }]]);
});

test("Helper: after 24 hours of silence they can wait another 24 hours, up to twice", async () => {
  const first = await openRequest({ asUser: "helper-1", gig: quietGig({ start_requested_at: hoursAgo(25) }), claims: selectedClaim });
  const wait = buttonText(first.tree, "Wait another 24 hours");
  assert.ok(wait, "the first wait");
  assert.match(wait.props.className, /min-h-11/);
  assert.match(textOf(first.tree), /up to 2 times/);
  assert.equal(buttonText(first.tree, "Withdraw (the poster gets a lemon)"), undefined, "withdrawing comes only after both waits");
  await wait.props.onClick();
  assert.deepEqual(first.rpcs, [["wait_for_start", { p_gig_id: "gig-1" }]]);
  assert.deepEqual(first.confirms, [], "waiting needs no dialog");

  const last = await openRequest({ asUser: "helper-1", gig: quietGig({ start_requested_at: hoursAgo(50), start_wait_count: 1, start_wait_until: hoursAgo(1) }), claims: selectedClaim });
  assert.match(textOf(last.tree), /one last time/);
  assert.ok(buttonText(last.tree, "Wait another 24 hours"));
  assert.equal(buttonText(last.tree, "Withdraw (the poster gets a lemon)"), undefined, "one wait is left, so no withdrawing yet");
});

test("Helper: after two waits and no answer they can withdraw, after a confirmation that says the poster gets a lemon", async () => {
  const gig = quietGig({ start_requested_at: hoursAgo(80), start_wait_count: 2, start_wait_until: hoursAgo(1) });
  const open = await openRequest({ asUser: "helper-1", gig, claims: selectedClaim });
  assert.equal(buttonText(open.tree, "Wait another 24 hours"), undefined, "there is no third wait");
  const withdraw = buttonText(open.tree, "Withdraw (the poster gets a lemon)");
  assert.ok(withdraw);
  assert.match(textOf(open.tree), /lemon/);
  await withdraw.props.onClick();
  assert.deepEqual(open.rpcs, [["withdraw_unanswered", { p_gig_id: "gig-1" }]]);
  assert.match(open.confirms[0], /poster gets a lemon.*cannot claim it again/);
  const kept = await openRequest({ asUser: "helper-1", gig, claims: selectedClaim, confirm: false });
  await buttonText(kept.tree, "Withdraw (the poster gets a lemon)").props.onClick();
  assert.deepEqual(kept.rpcs, [], "cancelling the dialog withdraws nothing");
});

test("Silence controls never reach the wrong person or the wrong moment", async () => {
  const silent = quietGig({ start_requested_at: hoursAgo(80), start_wait_count: 2, start_wait_until: hoursAgo(1) });
  const labels = ["Wait another 24 hours", "Withdraw (the poster gets a lemon)"];
  for (const asUser of ["poster-1", "stranger"]) {
    const { tree } = await openRequest({ asUser, gig: silent });
    for (const label of labels) assert.equal(buttonText(tree, label), undefined, `${asUser}: ${label}`);
  }
  // Once the poster answered by delaying, the delayed-start choices apply instead (migration 0022), not the silence ones.
  const delayed = await openRequest({ asUser: "helper-1", gig: { ...silent, start_delayed_at: hoursAgo(1) }, claims: selectedClaim });
  for (const label of labels) assert.equal(buttonText(delayed.tree, label), undefined, label);
  assert.ok(buttonText(delayed.tree, "Withdraw"));
  // A server without migration 0023 shows the plain waiting line and nothing to press.
  const old = quietGig({ start_requested_at: hoursAgo(80) });
  delete old.start_wait_count; delete old.start_wait_until; delete old.helper_removed_at;
  const plain = await openRequest({ asUser: "helper-1", gig: old, claims: selectedClaim });
  assert.match(textOf(plain.tree), /Waiting for the Poster to approve start/);
  assert.equal(nodes(plain.tree, (node) => node.type === "button" && labels.includes(textOf(node))).length, 0);
});

test("Poster: can remove the helper before the gig starts, with a required reason (ESG-CAN-002 v1.0), also while a start request waits", async () => {
  for (const gig of [quietGig(), quietGig({ start_requested_at: null }), quietGig({ start_delayed_at: hoursAgo(1) })]) {
    const open = await openRequest({ asUser: "poster-1", gig });
    const remove = buttonText(open.tree, "Remove helper");
    assert.ok(remove, "Remove helper is offered");
    assert.match(remove.props.className, /min-h-11/);
    remove.props.onClick();
    let tree = open.again();
    const confirmRemoval = buttonText(tree, "Confirm removal");
    assert.equal(confirmRemoval.props.disabled, true, "no reason typed yet");
    nodes(tree, (node) => node.type === "textarea")[0].props.onChange({ target: { value: "No longer needed" } });
    tree = open.again();
    assert.match(textOf(tree), /post it again for everyone/, "explains what happens next, same as before");
    await buttonText(tree, "Confirm removal").props.onClick();
    assert.deepEqual(open.rpcs, [["remove_helper", { p_gig_id: "gig-1", p_reason: "No longer needed" }]]);
  }
  const cancelled = await openRequest({ asUser: "poster-1", gig: quietGig() });
  buttonText(cancelled.tree, "Remove helper").props.onClick();
  let tree = cancelled.again();
  nodes(tree, (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Changed my mind about this" } });
  tree = cancelled.again();
  buttonText(tree, "Cancel").props.onClick();
  tree = cancelled.again();
  assert.deepEqual(cancelled.rpcs, [], "Cancel removes nobody");
  assert.ok(buttonText(tree, "Remove helper"), "back to the plain button, reason cleared");
});

test("Remove helper is not offered once the gig has started, to the helper or a stranger, or on a server without 0023", async () => {
  const started = await openRequest({ asUser: "poster-1", gig: quietGig({ status: "in_progress" }) });
  assert.equal(buttonText(started.tree, "Remove helper"), undefined, "after the start the helper cannot be removed");
  for (const asUser of ["helper-1", "stranger"]) {
    const { tree } = await openRequest({ asUser, gig: quietGig(), claims: selectedClaim });
    assert.equal(buttonText(tree, "Remove helper"), undefined, asUser);
  }
  const old = quietGig();
  delete old.start_wait_count; delete old.start_wait_until; delete old.helper_removed_at;
  assert.equal(buttonText((await openRequest({ asUser: "poster-1", gig: old })).tree, "Remove helper"), undefined);
});

test("Provider: Exit Gig needs a reason, Other needs a comment too, and it's separate from Complete/Incomplete (ESG-CAN-001 v1.0)", async () => {
  const { tree, rpcs, again } = await openRequest({ asUser: "helper-1", gig: quietGig({ status: "in_progress" }), claims: selectedClaim });
  assert.ok(buttonText(tree, "COMPLETE"), "Complete/Incomplete is still there");
  assert.ok(buttonText(tree, "INCOMPLETE"));
  buttonText(tree, "EXIT GIG").props.onClick();
  let form = again();
  assert.equal(buttonText(form, "Confirm exit").props.disabled, true, "no reason chosen yet");
  assert.equal(nodes(form, (node) => node.type === "textarea").length, 0, "no comment box until Other is picked");

  radioLabel(form, "Safety concern").props.onChange();
  form = again();
  assert.equal(buttonText(form, "Confirm exit").props.disabled, false, "no comment required for this reason");
  await buttonText(form, "Confirm exit").props.onClick();
  assert.deepEqual(rpcs, [["exit_gig", { p_gig_id: "gig-1", p_reason: "safety_concern", p_comment: null }]]);

  const other = await openRequest({ asUser: "helper-1", gig: quietGig({ status: "in_progress" }), claims: selectedClaim });
  buttonText(other.tree, "EXIT GIG").props.onClick();
  let otherForm = other.again();
  radioLabel(otherForm, "Other").props.onChange();
  otherForm = other.again();
  assert.equal(buttonText(otherForm, "Confirm exit").props.disabled, true, "Other requires a comment");
  nodes(otherForm, (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  Felt unsafe on site  " } });
  otherForm = other.again();
  await buttonText(otherForm, "Confirm exit").props.onClick();
  assert.deepEqual(other.rpcs, [["exit_gig", { p_gig_id: "gig-1", p_reason: "other", p_comment: "Felt unsafe on site" }]], "trimmed before sending");

  const cancelled = await openRequest({ asUser: "helper-1", gig: quietGig({ status: "in_progress" }), claims: selectedClaim });
  buttonText(cancelled.tree, "EXIT GIG").props.onClick();
  buttonText(cancelled.again(), "Cancel").props.onClick();
  assert.deepEqual(cancelled.rpcs, []);
  assert.ok(buttonText(cancelled.again(), "EXIT GIG"), "back to the plain button");

  const poster = await openRequest({ asUser: "poster-1", gig: quietGig({ status: "in_progress" }) });
  assert.equal(buttonText(poster.tree, "EXIT GIG"), undefined, "only the provider can exit");
});

test("Poster: told when the helper has waited, with the lemon risk spelled out", async () => {
  const waited = await openRequest({ asUser: "poster-1", gig: quietGig({ start_requested_at: hoursAgo(30), start_wait_count: 1, start_wait_until: hoursAhead(18) }) });
  assert.match(textOf(waited.tree), /@helper1 is still waiting for your answer.*withdraw.*lemon/);
  assert.ok(buttonText(waited.tree, "ACCEPT START — LET'S GO"));
  const fresh = await openRequest({ asUser: "poster-1", gig: quietGig({ start_requested_at: hoursAgo(1) }) });
  assert.doesNotMatch(textOf(fresh.tree), /still waiting for your answer/);
});

test("After the poster removes the helper: the poster may post it again, the helper is told", async () => {
  const removed = { status: "cancelled", selected_provider_id: null, agreed_amount: null, start_requested_at: null, start_delayed_at: null, helper_withdrawn_at: null, helper_removed_at: hoursAgo(1), start_wait_count: 0, start_wait_until: null, requested_helper_id: null };
  const poster = await openRequest({ asUser: "poster-1", gig: removed });
  const section = nodes(poster.tree, (node) => node.props["aria-label"] === "Repost this gig")[0];
  assert.match(textOf(section), /You removed your helper/);
  assert.equal(textOf(nodes(section, (node) => node.type === "a")[0]), "Post it publicly as a new gig");
  const privateGig = await openRequest({ asUser: "poster-1", gig: { ...removed, requested_helper_id: "helper-1" } });
  assert.deepEqual(nodes(nodes(privateGig.tree, (node) => node.props["aria-label"] === "Repost this gig")[0], (node) => node.type === "a").map(textOf), ["Post it publicly as a new gig"], "no 'Send to @helper again' for the helper who was removed");

  const helper = await openRequest({ asUser: "helper-1", gig: removed, claims: { "helper-1": { id: "c", state: "rejected", provider_id: "helper-1" } } });
  assert.match(textOf(helper.tree), /The poster removed you from this gig/);
  assert.equal(nodes(helper.tree, (node) => node.props["aria-label"] === "Repost this gig").length, 0);
  const requestedHelper = await openRequest({ asUser: "helper-1", gig: { ...removed, requested_helper_id: "helper-1" }, claims: { "helper-1": { id: "c", state: "rejected", provider_id: "helper-1" } } });
  assert.equal((textOf(requestedHelper.tree).match(/removed you/g) ?? []).length, 1, "said once, not twice");
});

test("My Gigs: a gig whose helper was removed says so on the poster's card", async () => {
  const gig = myGig("g-r", { status: "cancelled", helper_removed_at: "2026-10-03T10:00:00Z", requested_helper_id: null });
  const client = fakeDb((query) => {
    if (query.table === "gigs" && query.eq.poster_id) return { data: [gig, myGig("g-plain", { status: "cancelled" })], error: null };
    return { data: [], error: null };
  });
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client });
  app.render(); await flush();
  const cancelled = sectionNamed(app.render(), "Cancelled");
  assert.equal((textOf(cancelled).match(/You removed your helper/g) ?? []).length, 1, "only the gig with a removed helper carries the note");
});

// ===========================================================================
// The other offers are kept when a helper is chosen (migration 0024)
// ===========================================================================
test("My Gigs grouping: an offer kept after another helper was chosen is 'On hold', and closes with the gig", () => {
  const { helperSection, helperBadge } = myGigsLib;
  const gig = (status) => ({ status, selected_provider_id: "someone-else", requested_helper_id: null });
  for (const status of ["active", "in_progress", "awaiting_payment", "disputed"]) assert.equal(helperSection(gig(status), "pending", "me"), "proposals", status);
  for (const status of ["completed", "incomplete", "cancelled"]) assert.equal(helperSection(gig(status), "pending", "me"), "closed", status);
  assert.equal(helperSection(gig("active"), "rejected", "me"), "closed", "an offer that was rejected stays closed");
  assert.deepEqual(helperBadge("proposals", gig("active"), "pending"), { label: "On hold", tone: "neutral" });
  assert.deepEqual(helperBadge("proposals", { ...gig("active"), selected_provider_id: null }, "pending"), { label: "Proposal pending", tone: "pending" }, "an open gig keeps its old label");
});

test("Gig page: a helper whose offer is kept sees where it stands and can still withdraw it", async () => {
  const claims = { "other-1": { id: "c2", state: "pending", provider_id: "other-1", offer_amount: 90, message: null } };
  const chosen = await openRequest({ asUser: "other-1", gig: startGig({ requested_helper_id: null }), claims });
  assert.match(textOf(chosen.tree), /Offer sent: 90 CAD.*the poster chose another helper.*can choose you/);
  assert.ok(buttonText(chosen.tree, "Withdraw offer"), "they can still take the offer back");
  const open = await openRequest({ asUser: "other-1", gig: startGig({ requested_helper_id: null, selected_provider_id: null }), claims });
  assert.match(textOf(open.tree), /waiting for the poster to choose a helper/);
  assert.equal(nodes(chosen.tree, (node) => node.type === "chat-panel").length, 0, "a waiting helper gets no chat");
});

test("Gig page: the poster sees the offers that are kept, and removing the helper says the gig reopens", async () => {
  const pending = [{ id: "c2", gig_id: "gig-1", provider_id: "other-1", state: "pending", offer_amount: 90, message: null, created_at: "2026-10-01T10:00:00Z" },
    { id: "c3", gig_id: "gig-1", provider_id: "other-2", state: "pending", offer_amount: 95, message: null, created_at: "2026-10-01T11:00:00Z" }];
  const open = await openRequest({ asUser: "poster-1", gig: quietGig(), pending });
  const section = nodes(open.tree, (node) => node.props["aria-label"] === "Other offers")[0];
  assert.ok(section);
  assert.match(textOf(section), /2 other offers kept/);
  assert.match(textOf(section), /90 CAD/);
  assert.match(textOf(section), /95 CAD/);
  assert.match(textOf(section), /gig reopens/);
  assert.equal(nodes(section, (node) => node.type === "button").length, 0, "no way to swap helpers while one is chosen");
  buttonText(open.tree, "Remove helper").props.onClick();
  assert.match(textOf(open.again()), /The gig reopens so you can choose another offer/);

  const one = await openRequest({ asUser: "poster-1", gig: quietGig(), pending: pending.slice(0, 1) });
  assert.match(textOf(nodes(one.tree, (node) => node.props["aria-label"] === "Other offers")[0]), /1 other offer kept/);
  const none = await openRequest({ asUser: "poster-1", gig: quietGig() });
  assert.equal(nodes(none.tree, (node) => node.props["aria-label"] === "Other offers").length, 0, "nothing to show without other offers");
  buttonText(none.tree, "Remove helper").props.onClick();
  assert.match(textOf(none.again()), /The gig will close and you can post it again for everyone/, "with no other offers the old wording stays");
  const started = await openRequest({ asUser: "poster-1", gig: quietGig({ status: "in_progress" }), pending });
  assert.equal(nodes(started.tree, (node) => node.props["aria-label"] === "Other offers").length, 0, "once started there is no fallback to offer");
  const helperView = await openRequest({ asUser: "helper-1", gig: quietGig(), claims: selectedClaim });
  assert.equal(nodes(helperView.tree, (node) => node.props["aria-label"] === "Other offers").length, 0, "the helper never sees the others");
});

// ---- Find Help, Gig Saving & Provider Profile Swiping v1.0 ----
const providerProfile = (fields = {}) => ({ id: "provider-1", username: "HelperOne", photo_url: null, skills: ["Cleaning"],
  wom_count: 2, public_lat: null, public_lng: null, profile_tags: [], ...fields });
const findHelpersGig = (fields = {}) => ({ id: "gig-1", poster_id: "poster-1", service_type: "Cleaning", title: "Assemble IKEA bed",
  amount: 50, price_type: "fixed", status: "saved_non_public", lat: null, lng: null, scheduled_at: null, location_text: "Kävlinge", photo_url: null, ...fields });

test("ProfilePhoto: a profile photo opens full size and closes again; with no photo there is nothing to open", async () => {
  const app = await component("src/components/ProfilePhoto.tsx", "ProfilePhoto", { globals: { window: { addEventListener() {}, removeEventListener() {} } } });
  const props = { url: "https://img.example/a.jpg", username: "HelperOne", sizeClass: "h-16 w-16" };
  const tree = app.render(props);
  const open = nodes(tree, (node) => node.type === "button")[0];
  assert.equal(open.props["aria-label"], "View @HelperOne's photo");
  assert.equal(nodes(tree, (node) => node.props.role === "dialog").length, 0, "closed until tapped");
  open.props.onClick();
  const expanded = app.render(props);
  const dialog = nodes(expanded, (node) => node.props.role === "dialog")[0];
  assert.ok(dialog, "the full-size photo opens");
  assert.equal(nodes(dialog, (node) => node.type === "img")[0].props.src, "https://img.example/a.jpg");
  dialog.props.onClick();
  assert.equal(nodes(app.render(props), (node) => node.props.role === "dialog").length, 0, "tapping the photo closes it");

  const none = app.render({ ...props, url: null });
  assert.equal(nodes(none, (node) => node.type === "button").length, 0, "no photo, nothing to tap");
  assert.equal(nodes(none, (node) => node.type === "icon" && node.props.name === "profile").length, 1, "the placeholder avatar icon");
});

test("ProviderCard: shows the provider's summary, and Skip/View Full Profile/Send Gig call their own callbacks without any drag", async () => {
  const calls = [];
  const app = await component("src/components/ProviderCard.tsx", "ProviderCard", {});
  const tree = app.render({
    profile: providerProfile(), category: "Cleaning", distanceKm: 3.2, stats: { gigsWorkedCount: 5, womPercentage: 80 },
    onView: () => calls.push("view"), onSendGig: () => calls.push("send"), onSkip: () => calls.push("skip"),
  });
  assert.match(textOf(tree), /HelperOne/);
  assert.match(textOf(tree), /3\.2 km away/);
  assert.match(textOf(tree), /80% WOM/);
  assert.match(textOf(tree), /5 gigs completed/);
  button(tree, "Skip (✕)").props.onClick();
  button(tree, "View Full Profile").props.onClick();
  button(tree, "Send Gig").props.onClick();
  assert.deepEqual(calls, ["skip", "view", "send"]);
});

test("ProviderCard: buttons read Skip | View Full Profile | Send Gig left-to-right, matching the left-swipe/right-swipe directions either side", async () => {
  const app = await component("src/components/ProviderCard.tsx", "ProviderCard", {});
  const tree = app.render({ profile: providerProfile(), category: "Cleaning", stats: null, onView: () => {}, onSendGig: () => {}, onSkip: () => {} });
  const labels = nodes(tree, (node) => node.type === "button").map((node) => node.props.children);
  assert.deepEqual(labels, ["Skip (✕)", "View Full Profile", "Send Gig"]);
});

test("ProviderCard: missing distance/stats render as Not available, never fabricated", async () => {
  const app = await component("src/components/ProviderCard.tsx", "ProviderCard", {});
  const tree = app.render({ profile: providerProfile(), category: "Cleaning", stats: null, onView: () => {}, onSendGig: () => {}, onSkip: () => {} });
  assert.match(textOf(tree), /Distance: Not available/);
  assert.match(textOf(tree), /Not available WOM/);
  assert.match(textOf(tree), /Not available gigs completed/);
  assert.match(textOf(tree), /ID Verified: Not available/);
  assert.match(textOf(tree), /Typical rate: Not available/);
});

test("ProviderCard: tapping the tile itself opens View, and each button stops the tap from also doing that", async () => {
  const calls = [];
  const app = await component("src/components/ProviderCard.tsx", "ProviderCard", {});
  const tree = app.render({ profile: providerProfile(), category: "Cleaning", stats: null, onView: () => calls.push("view"), onSendGig: () => calls.push("send"), onSkip: () => calls.push("skip") });
  tree.props.onClick();
  assert.deepEqual(calls, ["view"], "a plain tap on the tile opens View, the same as the View Full Profile button");
  let stopped = false;
  button(tree, "Send Gig").props.onClick({ stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, true, "a button click stops the tap from bubbling up to the tile's own onClick");
  assert.deepEqual(calls, ["view", "send"]);
});

test("ProviderCard: a right drag past the threshold calls onSendGig, left calls onSkip, and a small drag or plain tap commits neither", async () => {
  const app = await component("src/components/ProviderCard.tsx", "ProviderCard", {});
  const calls = [];
  const render = () => app.render({ profile: providerProfile(), category: "Cleaning", stats: null, onView: () => {}, onSendGig: () => calls.push("send"), onSkip: () => calls.push("skip") });
  drag(render, 0, 0);
  drag(render, 30, 0);
  assert.deepEqual(calls, [], "a tap and a small drag commit nothing");
  drag(render, 90, 0);
  assert.deepEqual(calls, ["send"]);
  drag(render, -90, 0);
  assert.deepEqual(calls, ["send", "skip"]);
});

test("FullProviderView: shows trust info with fallbacks, and Skip/Send Gig call their own callbacks", async () => {
  const calls = [];
  const app = await component("src/components/FullProviderView.tsx", "FullProviderView", {});
  const tree = app.render({
    profile: providerProfile({ profile_tags: [{ tag: { id: "t1", name: "Deep Cleaning", service_type: "Cleaning" } }] }),
    category: "Cleaning", distanceKm: undefined, stats: null,
    onClose: () => calls.push("close"), onSendGig: () => calls.push("send"), onSkip: () => calls.push("skip"),
  });
  assert.match(textOf(tree), /HelperOne/);
  assert.match(textOf(tree), /Distance: Not available/);
  assert.match(textOf(tree), /Not available WOM/);
  assert.match(textOf(tree), /ID Verified: Not available/);
  assert.match(textOf(tree), /Typical rate: Not available/);
  assert.match(textOf(tree), /Deep Cleaning/);
  button(tree, "Back").props.onClick();
  button(tree, "Skip").props.onClick();
  button(tree, "Send Gig").props.onClick();
  assert.deepEqual(calls, ["close", "skip", "send"]);
});

test("FullProviderView: opening it never sends anything by itself -- only the explicit actions do", async () => {
  const calls = [];
  const app = await component("src/components/FullProviderView.tsx", "FullProviderView", {});
  app.render({ profile: providerProfile(), category: "Cleaning", stats: null, onClose: () => {}, onSendGig: () => calls.push("send"), onSkip: () => calls.push("skip") });
  assert.deepEqual(calls, [], "merely rendering the overlay calls neither callback");
});

function findHelpersClient({ gig = findHelpersGig(), profiles = [], activeRequests = [], stats = {}, rpcCalls = [], rpcError = null } = {}) {
  return {
    from(table) {
      if (table === "gigs") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: gig, error: null }) }) }) };
      if (table === "public_profiles") return { select: () => ({ contains: () => ({ neq: async () => ({ data: profiles, error: null }) }) }) };
      if (table === "direct_requests") return { select: () => ({ eq: () => ({ in: async () => ({ data: activeRequests.map((id) => ({ provider_id: id })), error: null }) }) }) };
      throw new Error(`findHelpersClient: unhandled table "${table}"`);
    },
    rpc: async (name, args) => {
      rpcCalls.push([name, args]);
      if (name === "get_public_stats") return { data: [{ gigs_worked_count: stats[args.p_profile_id]?.gigsWorkedCount ?? 0, wom_percentage: stats[args.p_profile_id]?.womPercentage ?? null }] };
      if (rpcError) return { error: rpcError };
      return { error: null };
    },
  };
}

test("Find Helpers Nearby: fetches the saved gig and shows its summary, radius, and the first matching provider", async () => {
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient({ profiles: [providerProfile()] }),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ gig: "gig-1" }), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  const tree = app.render();
  assert.match(textOf(tree), /Assemble IKEA bed/);
  assert.match(textOf(tree), /Cleaning/);
  assert.match(textOf(tree), /50 CAD/);
  assert.match(textOf(tree), /10 km radius/);
  const card = nodes(tree, (node) => node.type === "provider-card")[0];
  assert.ok(card, "the first matching provider is shown");
  assert.equal(card.props.profile.username, "HelperOne");
  assert.match(textOf(tree), /Profile 1 of 1/);
});

test("Find Helpers Nearby: a provider with an existing active request is excluded from the deck entirely (avoids re-contacting)", async () => {
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient({ profiles: [providerProfile(), providerProfile({ id: "provider-2", username: "HelperTwo" })], activeRequests: ["provider-1"] }),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ gig: "gig-1" }), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  const tree = app.render();
  const card = nodes(tree, (node) => node.type === "provider-card")[0];
  assert.equal(card.props.profile.username, "HelperTwo", "the already-requested provider never appears, even as a later card");
  assert.match(textOf(tree), /Profile 1 of 1/, "the excluded provider does not count toward the total either");
});

test("Find Helpers Nearby: Send Gig calls send_direct_request, shows a toast, and advances to the next profile", async () => {
  const rpcCalls = [];
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient({ profiles: [providerProfile(), providerProfile({ id: "provider-2", username: "HelperTwo" })], rpcCalls }),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ gig: "gig-1" }), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "provider-card")[0].props.onSendGig();
  await flush();
  tree = app.render();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.filter(([name]) => name === "send_direct_request"))), [["send_direct_request", { p_gig_id: "gig-1", p_provider_id: "provider-1" }]]);
  assert.match(textOf(nodes(tree, (node) => node.props.role === "status")[0]), /Gig sent to @HelperOne/);
  const card = nodes(tree, (node) => node.type === "provider-card")[0];
  assert.equal(card.props.profile.username, "HelperTwo", "the deck advances to the next provider");
});

test("Find Helpers Nearby: a failed send surfaces an error toast and does not advance the deck", async () => {
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient({ profiles: [providerProfile()], rpcError: { code: "P0001", message: "That provider isn't available for requests." } }),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ gig: "gig-1" }), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "provider-card")[0].props.onSendGig();
  await flush();
  tree = app.render();
  const status = nodes(tree, (node) => node.props.role === "status")[0];
  assert.match(textOf(status), /isn't available for requests/);
  assert.match(status.props.className, /bg-red-600/);
  assert.ok(nodes(tree, (node) => node.type === "provider-card")[0], "the gig stays open for the same provider after a failed send");
});

test("Find Helpers Nearby: Skip advances the deck locally with no RPC call", async () => {
  const rpcCalls = [];
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient({ profiles: [providerProfile(), providerProfile({ id: "provider-2", username: "HelperTwo" })], rpcCalls }),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ gig: "gig-1" }), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (node) => node.type === "provider-card")[0].props.onSkip();
  tree = app.render();
  assert.deepEqual(rpcCalls.filter(([name]) => name !== "get_public_stats"), [], "skip never sends or responds to a request");
  const card = nodes(tree, (node) => node.type === "provider-card")[0];
  assert.equal(card.props.profile.username, "HelperTwo");
});

test("Find Helpers Nearby: an invalid or missing gig shows an error instead of a blank deck", async () => {
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client: findHelpersClient(),
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace() {}, push() {} }) } },
  });
  app.render(); await flush();
  const tree = app.render();
  assert.match(textOf(tree), /No gig was specified/);
});


// ---- Gig started signed out: helpers can be browsed, an account is asked for when one is picked ----
const draftFixture = (extra = {}) => ({ request_id: "r1", service_type: "Cleaning", title: "Clean flat", description: "", amount: "50", price_type: "fixed",
  scheduled_at: "2027-01-01T10:00", location_text: "Kävlinge", lat: 55.8, lng: 13.1, private_address: "", tag_ids: [], had_photo: false, helper_pick: null, ...extra });
async function openDraftDeck({ signedIn = false, draft = draftFixture(), rpc } = {}) {
  const store = new Map(), calls = [], pushed = [], tables = [];
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  if (draft) gigDraftLib.saveGuestDraft(draft, storage);
  const client = {
    from: (table) => { tables.push(table); const q = { select: () => q, contains: () => q, neq: () => q, then: (ok) => Promise.resolve({ data: [providerProfile()], error: null }).then(ok) }; return q; },
    rpc: async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return (rpc && rpc(name, args)) ?? { data: [{ gigs_worked_count: 0, wom_percentage: null }], error: null }; },
  };
  const app = await component("src/app/post/find-helpers/page.tsx", "FindHelpersInner", {
    client, storage,
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams("draft=1"), useRouter: () => ({ push: (url) => pushed.push(url), replace: (url) => pushed.push(url) }) } },
  });
  if (!signedIn) { app.auth.user = null; app.auth.profile = null; }
  app.render(); await flush(); app.render(); await flush();
  return { app, tree: app.render(), store, calls, pushed, tables };
}

test("Find Helpers Nearby, signed out: helpers are shown for the gig just typed in, and picking one asks for sign-in", async () => {
  const { tree, store, pushed, tables, calls } = await openDraftDeck();
  assert.match(textOf(tree), /Clean flat/);
  const card = nodes(tree, (node) => node.type === "provider-card")[0];
  assert.equal(card.props.profile.username, "HelperOne");
  assert.ok(!tables.includes("gigs") && !tables.includes("direct_requests"), "nothing about a saved gig is read: none exists yet");
  assert.deepEqual(calls.filter(([name]) => name === "create_gig" || name === "send_direct_request"), []);
  for (const choose of ["onSendGig", "onView"]) {
    pushed.length = 0;
    card.props[choose]();
    assert.deepEqual(pushed, [`/auth/sign-in?next=${encodeURIComponent("/post/find-helpers?draft=1")}`], `${choose} asks for sign-in`);
    assert.equal(JSON.parse(store.get("esg:guest-gig-draft")).helper_pick.id, "provider-1", "the chosen helper is remembered");
  }
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/post").length > 0, "a way back to the form, not to My Gigs");
});

test("Find Helpers Nearby, back from sign-in: the gig is saved, sent to the helper chosen earlier, and the deck carries on", async () => {
  const { calls, pushed, store } = await openDraftDeck({ signedIn: true, draft: draftFixture({ helper_pick: { id: "provider-1", username: "HelperOne" } }),
    rpc: (name) => name === "create_gig" ? { data: { id: "11111111-1111-1111-1111-111111111111", status: "saved_non_public" }, error: null } : undefined });
  const created = calls.find(([name]) => name === "create_gig")[1];
  assert.equal(created.p_find_helpers, true);
  assert.equal(created.p_publish, false);
  assert.equal(created.p_request_id, "r1", "the same request id, so it can never be created twice");
  assert.equal(created.p_amount, 50);
  assert.deepEqual(calls.find(([name]) => name === "send_direct_request")[1], { p_gig_id: "11111111-1111-1111-1111-111111111111", p_provider_id: "provider-1" });
  assert.deepEqual(pushed, ["/post/find-helpers?gig=11111111-1111-1111-1111-111111111111&sent=HelperOne"]);
  assert.equal(store.has("esg:guest-gig-draft"), false, "the stored copy is cleared once the gig is saved");
});

test("Find Helpers Nearby, back from sign-in: a gig the server refuses is explained and kept for editing, and nothing is sent", async () => {
  const { calls, pushed, store, tree } = await openDraftDeck({ signedIn: true, draft: draftFixture({ helper_pick: { id: "provider-1", username: "HelperOne" } }),
    rpc: (name) => name === "create_gig" ? { data: null, error: { code: "22023", message: "Pick a future date/time before posting." } } : undefined });
  assert.deepEqual(calls.filter(([name]) => name === "send_direct_request"), []);
  assert.deepEqual(pushed, []);
  assert.ok(store.has("esg:guest-gig-draft"), "the details stay, so the form can fix them");
  assert.match(textOf(tree), /future date|couldn't save/i);
});

test("Find Helpers Nearby, signed out with nothing kept: says so and leads back to the form", async () => {
  const { tree } = await openDraftDeck({ draft: null });
  assert.match(textOf(tree), /weren't kept on this device/);
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "/post").length > 0);
});

test("Post a Gig: the form offers Save as Draft, Save & Find Helpers Nearby and Post Gig", async () => {
  const { app } = await openRequestForm({ search: "" });
  const labels = nodes(app.render(), (node) => node.type === "button").map(textOf);
  assert.ok(labels.includes("Save as Draft") && labels.includes("Save & Find Helpers Nearby") && labels.includes("Post Gig"));
});

test("Post a Gig: 'Save & Find Helpers Nearby' sends p_find_helpers and routes to the new find-helpers deck on success", async () => {
  const calls = [];
  const destinations = [];
  const stored = new Map();
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "new-gig", status: "saved_non_public" }, error: null }; } },
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) },
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Kävlinge", lat: 55.79, lng: 13.12 }) },
    },
  });
  let tree = app.render();
  for (const [predicate, value] of [
    [(node) => node.type === "input" && node.props.maxLength === 120, "Assemble IKEA bed"],
    [(node) => node.type === "textarea", "Need help today"],
    [(node) => node.props.type === "number", "50"],
    [(node) => node.props.type === "datetime-local", new Date(Date.now() + 86400000).toISOString().slice(0, 16)],
  ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  tree = app.render();
  button(tree, "Save & Find Helpers Nearby").props.onClick();
  await flush();
  assert.equal(calls[0].name, "create_gig");
  assert.equal(calls[0].payload.p_find_helpers, true);
  assert.equal(calls[0].payload.p_publish, false);
  assert.deepEqual(destinations, ["/post/find-helpers?gig=new-gig"]);
});

test("Post a Gig: 'Save & Find Helpers Nearby' is not offered for a private request to one named helper", async () => {
  const { app } = await openRequestForm();
  const tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "button" && node.props.children === "Save & Find Helpers Nearby").length, 0,
    "a private single-helper request already has its own addressed flow");
});

test("Post a Gig: a retained find-helpers request from before the change is still re-sent unchanged and still opens the helper deck", async () => {
  const calls = [], destinations = [];
  const request = { p_request_id: "old-1", p_service_type: "Cleaning", p_title: "Assemble IKEA bed", p_description: "Need help today", p_amount: 50, p_price_type: "fixed",
    p_scheduled_at: new Date(Date.now() + 86400000).toISOString(), p_location_text: "Kävlinge", p_lat: null, p_lng: null, p_photo_url: null, p_publish: false, p_tag_ids: [], p_private_address: null, p_find_helpers: true };
  const stored = new Map([[`esg:post:${user.id}`, JSON.stringify(request)]]);
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "new-gig", status: "saved_non_public" }, error: null }; } },
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) },
    mocks: {
      "next/navigation": { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: (url) => destinations.push(url) }) },
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Kävlinge", lat: 55.79, lng: 13.12 }) },
    },
  });
  button(app.render(), "Retry previous request").props.onClick();
  await flush();
  assert.equal(calls[0].payload.p_find_helpers, true);
  assert.deepEqual(destinations, ["/post/find-helpers?gig=new-gig"]);
});

test("My Gigs: a saved non-public gig shows its sent requests (no Accept beside a pending one), and Resume Finding Helpers / Cancel wire to the right RPCs", async () => {
  const calls = [];
  const gig = myGig("g-saved", { status: "saved_non_public", title: "Assemble IKEA bed" });
  const sentRequests = [
    { id: "dr-1", gig_id: "g-saved", poster_id: user.id, provider_id: "h1", state: "pending", created_at: "2026-01-01T00:00:00Z" },
    { id: "dr-2", gig_id: "g-saved", poster_id: user.id, provider_id: "h2", state: "declined", created_at: "2026-01-02T00:00:00Z" },
  ];
  const db = fakeDb((query) => {
    if (query.table === "gigs" && query.eq.poster_id) return { data: [gig], error: null };
    if (query.table === "gigs" && query.or) return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "public_profiles") return { data: [{ id: "h1", username: "helper1" }, { id: "h2", username: "helper2" }].filter((p) => query.in.id.includes(p.id)), error: null };
    if (query.table === "direct_requests" && query.in.gig_id) return { data: sentRequests, error: null };
    if (query.table === "direct_requests") return { data: [], error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client: db });
  app.render(); await flush();
  app.render(); await flush();
  const tree = app.render();
  const section = sectionNamed(tree, "Saved (Private)");
  assert.ok(section, "a saved_non_public gig gets its own My Gigs section");
  assert.match(textOf(section), /@helper1 — Pending/);
  assert.match(textOf(section), /@helper2 — Declined/);
  assert.equal(nodes(section, (node) => node.type === "a" && node.props.href === "/post/find-helpers?gig=g-saved").length, 1, "Resume Finding Helpers links back to the deck for this exact gig");

  assert.equal(nodes(section, (node) => node.type === "button" && node.props.children === "Accept").length, 0, "a pending or declined request has no Accept button");

  button(section, "Cancel").props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "cancel_gig"))), [["cancel_gig", { p_gig_id: "g-saved" }]]);
});

test("My Gigs: a received direct request shows under Direct Requests, and Interested/Decline call respond_direct_request", async () => {
  const calls = [];
  const gig = myGig("g-recv", { poster_id: "poster-9", title: "Move a couch", status: "saved_non_public" });
  const receivedRequests = [{ id: "dr-9", gig_id: "g-recv", poster_id: "poster-9", provider_id: user.id, state: "pending", created_at: "2026-01-01T00:00:00Z", gig }];
  const db = fakeDb((query) => {
    if (query.table === "gigs" && query.eq.poster_id) return { data: [], error: null };
    if (query.table === "gigs" && query.or) return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: receivedRequests, error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  const tree = app.render();
  const section = sectionNamed(tree, "Direct Requests");
  assert.ok(section, "a received direct request gets its own section, separate from the claims-based ones");
  assert.match(textOf(section), /Move a couch/);
  assert.match(textOf(section), /Sent by @poster9/);

  button(section, "Interested").props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "respond_direct_request"))), [["respond_direct_request", { p_request_id: "dr-9", p_interested: true, p_payment_method: null }]]);
});

test("SwipeCard: right commits the positive answer, left the negative, and a short, vertical or disabled swipe does nothing", async () => {
  const calls = [];
  const app = await component("src/components/SwipeCard.tsx", "SwipeCard", {});
  const props = (fields = {}) => ({ enabled: true, onSwipeRight: () => calls.push("right"), onSwipeLeft: () => calls.push("left"), rightLabel: "Interested", leftLabel: "Decline", className: "card", children: "body", ...fields });
  const render = (fields) => app.render(props(fields));
  drag(render, 120); assert.deepEqual(calls, ["right"]);
  drag(render, -120); assert.deepEqual(calls, ["right", "left"]);
  drag(render, 30); drag(render, -30); drag(render, 120, 200);
  assert.deepEqual(calls, ["right", "left"], "short or mostly-vertical drags do not commit");
  drag((fields) => render({ enabled: false, ...fields }), 120); drag((fields) => render({ enabled: false, ...fields }), -120);
  assert.deepEqual(calls, ["right", "left"], "turned off: no gesture at all");
  render().props.onPointerDown({ clientX: 0, clientY: 0, pointerId: 1, target: {} });
  render().props.onPointerMove({ clientX: 60, clientY: 0 });
  assert.equal(textOf(render()), "Interested" + "body", "the card says what the swipe will do while it is being dragged");
});

test("SwipeCard: a drag cancels the click that follows it, a plain tap does not", async () => {
  const app = await component("src/components/SwipeCard.tsx", "SwipeCard", {});
  const render = () => app.render({ enabled: true, onSwipeRight() {}, onSwipeLeft() {}, rightLabel: "Interested", leftLabel: "Decline", children: "body" });
  const click = () => { const event = { prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; render().props.onClickCapture(event); return event.prevented; };
  render().props.onPointerDown({ clientX: 0, clientY: 0, pointerId: 1, target: {} });
  render().props.onPointerUp();
  assert.equal(click(), false, "a tap opens the link");
  drag(render, 120);
  assert.equal(click(), true, "the click after a swipe is swallowed");
  assert.equal(click(), false, "and only that one");
});

test("My Gigs: a pending direct request can be swiped (right = Interested, left = Decline); an answered one cannot", async () => {
  const calls = [];
  const gig = myGig("g-recv", { poster_id: "poster-9", title: "Move a couch", status: "saved_non_public" });
  const rows = [
    { id: "dr-1", gig_id: "g-recv", poster_id: "poster-9", provider_id: user.id, state: "pending", created_at: "2026-01-01T00:00:00Z", gig },
    { id: "dr-2", gig_id: "g-recv", poster_id: "poster-9", provider_id: user.id, state: "interested", created_at: "2026-01-02T00:00:00Z", gig },
  ];
  const db = fakeDb((query) => {
    if (query.table === "gigs") return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: rows, error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush(); app.render(); await flush();
  const cards = nodes(sectionNamed(app.render(), "Direct Requests"), (node) => node.type === "swipe-card");
  assert.equal(cards.length, 2);
  const [pending, answered] = cards;
  assert.equal(pending.props.enabled, true);
  assert.equal(answered.props.enabled, false, "already answered: no gesture");
  pending.props.onSwipeRight(); pending.props.onSwipeLeft();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "respond_direct_request"))), [
    ["respond_direct_request", { p_request_id: "dr-1", p_interested: true, p_payment_method: null }],
    ["respond_direct_request", { p_request_id: "dr-1", p_interested: false, p_payment_method: null }],
  ]);
  assert.equal(button(pending, "Interested") !== undefined && button(pending, "Decline") !== undefined, true, "the buttons stay as the non-gesture way to answer");
});

test("My Gigs: Direct Requests are a deck, one waiting request at a time, with answered ones listed underneath", async () => {
  const calls = [];
  const mk = (id, title, state, at) => ({ id, gig_id: `g-${id}`, poster_id: "poster-9", provider_id: user.id, state, created_at: at,
    gig: myGig(`g-${id}`, { poster_id: "poster-9", title, status: "saved_non_public" }) });
  const rows = [mk("dr-1", "Move a couch", "pending", "2026-01-03T00:00:00Z"), mk("dr-2", "Paint a fence", "pending", "2026-01-02T00:00:00Z"), mk("dr-3", "Rake leaves", "declined", "2026-01-01T00:00:00Z")];
  const db = fakeDb((query) => {
    if (query.table === "gigs") return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: rows, error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush(); app.render(); await flush();
  const section = sectionNamed(app.render(), "Direct Requests");
  assert.match(textOf(section), /Request 1 of 2 waiting for your answer/);
  const cards = nodes(section, (node) => node.type === "swipe-card");
  assert.equal(cards.length, 2, "one waiting request plus the answered one");
  assert.equal(cards[0].props.enabled, true);
  assert.match(textOf(cards[0]), /Move a couch/);
  assert.doesNotMatch(textOf(section.props.children), /Paint a fence/, "the second waiting request is not shown until the first is answered");
  assert.equal(cards[1].props.enabled, false);
  assert.match(textOf(cards[1]), /Rake leaves/);
  assert.match(textOf(section), /Answered/);
  cards[0].props.onSwipeRight();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "respond_direct_request"))), [["respond_direct_request", { p_request_id: "dr-1", p_interested: true, p_payment_method: null }]]);
});

test("My Gigs: Not now sends the waiting request to the back of the deck without answering it", async () => {
  const calls = [];
  const mk = (id, title, at) => ({ id, gig_id: `g-${id}`, poster_id: "poster-9", provider_id: user.id, state: "pending", created_at: at,
    gig: myGig(`g-${id}`, { poster_id: "poster-9", title, status: "saved_non_public" }) });
  const rows = [mk("dr-1", "Move a couch", "2026-01-03T00:00:00Z"), mk("dr-2", "Paint a fence", "2026-01-02T00:00:00Z"), mk("dr-3", "Rake leaves", "2026-01-01T00:00:00Z")];
  const db = fakeDb((query) => {
    if (query.table === "gigs") return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: rows.slice(0, query.__limit ?? 3), error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush(); app.render(); await flush();
  const shown = () => textOf(nodes(sectionNamed(app.render(), "Direct Requests"), (node) => node.type === "swipe-card")[0]);
  const notNow = () => button(sectionNamed(app.render(), "Direct Requests"), "Not now");
  assert.match(shown(), /Move a couch/);
  notNow().props.onClick();
  assert.match(shown(), /Paint a fence/, "the next request comes up");
  notNow().props.onClick();
  assert.match(shown(), /Rake leaves/);
  notNow().props.onClick();
  assert.match(shown(), /Move a couch/, "set-aside requests come back round, in the order they were set aside");
  assert.match(textOf(sectionNamed(app.render(), "Direct Requests")), /Request 1 of 3 waiting/, "nothing was answered or dropped");
  assert.deepEqual(calls.filter(([name]) => name === "respond_direct_request"), [], "Not now never answers anything");
});

test("My Gigs: Not now is only offered when there is another waiting request to look at", async () => {
  const gig = myGig("g-recv", { poster_id: "poster-9", title: "Move a couch", status: "saved_non_public" });
  const rows = [{ id: "dr-1", gig_id: "g-recv", poster_id: "poster-9", provider_id: user.id, state: "pending", created_at: "2026-01-01T00:00:00Z", gig }];
  const db = fakeDb((query) => {
    if (query.table === "gigs" || query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: rows, error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush(); app.render(); await flush();
  assert.equal(button(sectionNamed(app.render(), "Direct Requests"), "Not now"), undefined, "a single waiting request has nothing to move behind");
});

test("My Gigs: a received direct request's Decline button calls respond_direct_request with p_interested: false", async () => {
  const calls = [];
  const gig = myGig("g-recv", { poster_id: "poster-9", title: "Move a couch", status: "saved_non_public" });
  const receivedRequests = [{ id: "dr-9", gig_id: "g-recv", poster_id: "poster-9", provider_id: user.id, state: "pending", created_at: "2026-01-01T00:00:00Z", gig }];
  const db = fakeDb((query) => {
    if (query.table === "gigs") return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "direct_requests" && query.eq.provider_id) return { data: receivedRequests, error: null };
    if (query.table === "public_profiles") return { data: [{ id: "poster-9", username: "poster9" }].filter((p) => query.in.id.includes(p.id)), error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  db.rpc = async (name, args) => { calls.push([name, args]); return { error: null }; };
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", {
    client: db, mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams({ tab: "helping" }) } },
  });
  app.render(); await flush();
  app.render(); await flush();
  const tree = app.render();
  const section = sectionNamed(tree, "Direct Requests");
  button(section, "Decline").props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([name]) => name === "respond_direct_request"))), [["respond_direct_request", { p_request_id: "dr-9", p_interested: false, p_payment_method: null }]]);
});

// ---- Proof photos (migration 0035) ----
test("proof-photos helpers: who can add, what file is acceptable, and the folder layout the database checks", () => {
  const { canAddProofPhotos, proofPhotoError, proofPhotoPath, MAX_PROOF_PHOTOS } = proofPhotosLib;
  const gig = (fields) => ({ status: "in_progress", selected_provider_id: "h", ...fields });
  assert.equal(canAddProofPhotos(gig(), "h", "complete"), true);
  for (const status of ["awaiting_payment", "completed", "incomplete"]) assert.equal(canAddProofPhotos(gig({ status }), "h", "complete"), true, status);
  for (const status of ["draft", "active", "cancelled", "disputed"]) assert.equal(canAddProofPhotos(gig({ status }), "h", "complete"), false, status);
  assert.equal(canAddProofPhotos(gig(), "h", null), false);
  assert.equal(canAddProofPhotos(gig(), "h", "incomplete"), false);
  assert.equal(canAddProofPhotos(gig(), "poster", "complete"), false);
  assert.equal(canAddProofPhotos(gig(), null, "complete"), false);
  assert.equal(proofPhotoError({ type: "image/jpeg", size: 1000 }, 0), null);
  assert.equal(proofPhotoError({ type: "image/webp", size: 5 * 1024 * 1024 }, MAX_PROOF_PHOTOS - 1), null);
  assert.match(proofPhotoError({ type: "application/pdf", size: 1000 }, 0), /JPG, PNG or WebP/);
  assert.match(proofPhotoError({ type: "image/png", size: 5 * 1024 * 1024 + 1 }, 0), /smaller than 5 MB/);
  assert.match(proofPhotoError({ type: "image/png", size: 1000 }, MAX_PROOF_PHOTOS), /up to 5/);
  assert.equal(proofPhotoPath("gig-1", "user-1", "file-1"), "gig-1/user-1/file-1");
});

async function openProofPhotos({ rows = [], userId = "me", canAdd = true, rpcError = null, uploadError = null } = {}) {
  const calls = [];
  const client = {
    from: () => { const q = { select: () => q, eq: () => q, order: () => Promise.resolve({ data: rows, error: null }) }; return q; },
    storage: { from: (bucket) => ({
      createSignedUrls: async (paths) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}` })) }),
      upload: async (path, file, options) => { calls.push(["upload", bucket, path, options.contentType]); return { error: uploadError }; },
      remove: async (paths) => { calls.push(["remove", bucket, paths]); return { error: null }; },
    }) },
    rpc: async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return { error: rpcError }; },
  };
  const app = await component("src/components/ProofPhotos.tsx", "ProofPhotos", { client, globals: { crypto: { randomUUID: () => "file-1" } } });
  const props = { gigId: "g1", userId, canAdd, helperName: "helper1" };
  app.render(props); await flush();
  return { app, props, calls, tree: () => app.render(props) };
}
const proofRow = (id, uploader = "me") => ({ id, gig_id: "g1", uploader_id: uploader, storage_path: `g1/${uploader}/${id}`, created_at: "2026-11-01T00:00:00Z" });

test("ProofPhotos: the poster sees the helper's photos through signed links and cannot add or remove any", async () => {
  const { tree } = await openProofPhotos({ rows: [proofRow("p1", "helper-1"), proofRow("p2", "helper-1")], userId: "poster-1", canAdd: false });
  assert.match(textOf(tree()), /Photos from @helper1/);
  const images = nodes(tree(), (node) => node.type === "img").map((node) => node.props.src);
  assert.deepEqual(images, ["https://signed.example/g1/helper-1/p1", "https://signed.example/g1/helper-1/p2"]);
  assert.equal(nodes(tree(), (node) => node.type === "input").length, 0, "no upload control");
  assert.equal(nodes(tree(), (node) => node.type === "button").length, 0, "no remove control");
});

test("ProofPhotos: with nothing to show and nothing to add, nothing is rendered", async () => {
  const { tree } = await openProofPhotos({ rows: [], canAdd: false });
  assert.equal(tree(), null);
});

test("ProofPhotos: the helper uploads a photo into their own folder, then records it", async () => {
  const { tree, calls } = await openProofPhotos({ rows: [] });
  assert.match(textOf(tree()), /Proof photos/);
  const input = nodes(tree(), (node) => node.type === "input")[0];
  assert.equal(input.props.accept, "image/jpeg,image/png,image/webp");
  await input.props.onChange({ target: { files: [{ type: "image/jpeg", size: 1000 }], value: "x" } });
  await flush();
  assert.deepEqual(calls, [["upload", "proof-photos", "g1/me/file-1", "image/jpeg"], ["add_proof_photo", { p_gig_id: "g1", p_path: "g1/me/file-1" }]]);
});

test("ProofPhotos: a wrong type or size is refused before anything is uploaded", async () => {
  const { tree, calls } = await openProofPhotos({ rows: [] });
  await nodes(tree(), (node) => node.type === "input")[0].props.onChange({ target: { files: [{ type: "application/pdf", size: 1000 }], value: "x" } });
  await flush();
  assert.deepEqual(calls, []);
  assert.match(textOf(nodes(tree(), (node) => node.props.role === "alert")[0]), /JPG, PNG or WebP/);
});

test("ProofPhotos: if the record is refused, the uploaded file is removed again and the reason is shown", async () => {
  const { tree, calls } = await openProofPhotos({ rows: [], rpcError: { code: "22023", message: "Mark the gig complete before adding photos." } });
  await nodes(tree(), (node) => node.type === "input")[0].props.onChange({ target: { files: [{ type: "image/png", size: 1000 }], value: "x" } });
  await flush();
  assert.deepEqual(calls.map((call) => call[0]), ["upload", "add_proof_photo", "remove"], "no orphaned file");
  assert.equal(nodes(tree(), (node) => node.props.role === "alert").length, 1);
});

test("ProofPhotos: the helper can remove their own photo, and the upload control goes away at the limit", async () => {
  const { tree, calls } = await openProofPhotos({ rows: [proofRow("p1"), proofRow("p2", "helper-1")] });
  const remove = nodes(tree(), (node) => node.type === "button" && textOf(node) === "Remove");
  assert.equal(remove.length, 1, "only their own photo has a Remove control");
  await remove[0].props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["remove_proof_photo", { p_photo_id: "p1" }], ["remove", "proof-photos", ["g1/me/p1"]]]);

  const full = await openProofPhotos({ rows: ["a", "b", "c", "d", "e"].map((id) => proofRow(id)) });
  assert.equal(nodes(full.tree(), (node) => node.type === "input").length, 0, "five photos is the limit");
});

test("ProofPhotos: the helper still sees every photo they added when a private link can't be made, and is told", async () => {
  const rows = [proofRow("p1"), proofRow("p2")];
  const client = {
    from: () => { const q = { select: () => q, eq: () => q, order: () => Promise.resolve({ data: rows, error: null }) }; return q; },
    storage: { from: () => ({ createSignedUrls: async () => ({ data: null, error: { message: "denied" } }) }) },
    rpc: async () => ({ error: null }),
  };
  const app = await component("src/components/ProofPhotos.tsx", "ProofPhotos", { client });
  const props = { gigId: "g1", userId: "me", canAdd: true };
  app.render(props); await flush();
  const tree = app.render(props);
  assert.equal(nodes(tree, (node) => node.type === "img").length, 0);
  assert.equal(nodes(tree, (node) => /Couldn't load this photo/.test(textOf(node)) && node.type === "div").length, 2, "a visible tile per photo, not blank space");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "alert")[0]), /Some photos couldn't be shown/);
  assert.match(textOf(tree), /2 of 5 photos added/);
  assert.ok(nodes(tree, (node) => node.type === "label" && /Add another photo/.test(textOf(node))).length === 1);
});

// ---- Services Selection screen (spec v2.0) ----
async function openSelector({ mode = "onboarding", initial, saveResult, revisions = { OFFER: 0, NEED: 0 }, confirm = true } = {}) {
  const saves = [], events = [], confirms = [];
  const app = await component("src/components/ServiceSelector.tsx", "ServiceSelector", {
    globals: { window: { addEventListener() {}, removeEventListener() {}, confirm: (message) => { confirms.push(message); return confirm; } } },
  });
  const props = {
    initial: initial ?? { OFFER: serviceSelectionLib.emptySelection(), NEED: serviceSelectionLib.emptySelection() }, revisions, mode,
    onSave: async (branch, state, revision) => { saves.push(JSON.parse(JSON.stringify([branch, serviceSelectionLib.toPayload(state), revision]))); return typeof saveResult === "function" ? saveResult(branch, saves.length) : saveResult ?? { ok: true, revision: revision + 1 }; },
    onFinish: () => events.push("finish"), onSkip: () => events.push("skip"),
  };
  const render = () => app.render(props);
  return { app, render, saves, events, confirms };
}
const textButton = (tree, text) => nodes(tree, (node) => node.type === "button" && textOf(node).includes(text))[0];
const tabs = (tree) => nodes(tree, (node) => node.props.role === "tab");
const checkboxes = (tree) => nodes(tree, (node) => node.type === "input" && node.props.type === "checkbox");
const checkboxLabel = (tree, text) => nodes(tree, (node) => node.type === "label" && textOf(node).trim() === text)[0];
const checkboxOf = (tree, text) => nodes(checkboxLabel(tree, text), (node) => node.type === "input")[0];
const searchBox = (tree) => nodes(tree, (node) => node.type === "input" && node.props.type === "search")[0];
async function drillTo(sel, categoryName, serviceName) {
  textButton(sel.render(), categoryName).props.onClick();
  if (serviceName) textButton(sel.render(), serviceName).props.onClick();
  return sel.render();
}

test("Services screen: two equal-width tabs stay visible, the full catalog of 20 categories shows under each, and nothing is selected yet", async () => {
  const sel = await openSelector();
  let tree = sel.render();
  const [offer, need] = tabs(tree);
  assert.match(textOf(offer), /Services to Make Money/);
  assert.match(textOf(need), /Services I Need Help/);
  assert.equal(offer.props["aria-selected"], true, "Make Money is the default tab");
  for (const side of [offer, need]) assert.match(side.props.className, /flex-1/, "equal width");
  const categories = () => nodes(sel.render(), (node) => node.props["aria-label"] === "Categories")[0];
  assert.equal(nodes(categories(), (node) => node.type === "li").length, 20);
  need.props.onClick();
  tree = sel.render();
  assert.equal(tabs(tree)[1].props["aria-selected"], true);
  assert.equal(nodes(categories(), (node) => node.type === "li").length, 20, "the same catalog under the other list");
  assert.match(textOf(tabs(tree)[0]), /0 selected/);
});

test("Services screen: Category > Service > Subservice drill-down with breadcrumbs, and changing levels keeps what is checked", async () => {
  const sel = await openSelector();
  let tree = await drillTo(sel, "Technology & Electronics");
  assert.match(textOf(nodes(tree, (node) => node.props["aria-label"] === "Breadcrumb")[0]), /Catalog.*Technology & Electronics/);
  assert.ok(textButton(tree, "App & Software Testing") && textButton(tree, "Smart Home"), "the category's services");
  tree = await drillTo(sel, "App & Software Testing");
  assert.ok(checkboxLabel(tree, "Mobile App Testing (iOS / Android)"));
  assert.ok(checkboxLabel(tree, "All") && checkboxLabel(tree, "Other"));
  checkboxOf(tree, "Mobile App Testing (iOS / Android)").props.onChange({ target: { checked: true } });
  textButton(sel.render(), "Technology & Electronics").props.onClick();   // breadcrumb back up a level
  tree = sel.render();
  assert.match(textOf(textButton(tree, "App & Software Testing")), /1 selected/, "the count survives changing level");
  textButton(tree, "Catalog").props.onClick();
  assert.match(textOf(textButton(sel.render(), "Technology & Electronics")), /1 selected/);
  assert.match(textOf(tabs(sel.render())[0]), /1 selected/);
});

test("Services screen: the two lists are independent: a checkbox in one is never checked in the other", async () => {
  const sel = await openSelector();
  const tree = await drillTo(sel, "Technology & Electronics", "App & Software Testing");
  checkboxOf(tree, "Game Testing").props.onChange({ target: { checked: true } });
  assert.equal(checkboxOf(sel.render(), "Game Testing").props.checked, true);
  tabs(sel.render())[1].props.onClick();
  let need = sel.render();
  assert.match(textOf(tabs(need)[1]), /0 selected/);
  need = await drillTo(sel, "Technology & Electronics", "App & Software Testing");
  assert.equal(checkboxOf(need, "Game Testing").props.checked, false, "not selected under Services I Need Help");
  checkboxOf(need, "Bug Testing & Verification").props.onChange({ target: { checked: true } });
  tabs(sel.render())[0].props.onClick();
  const offer = sel.render();
  assert.equal(checkboxOf(offer, "Game Testing").props.checked, true, "still there after switching back");
  assert.equal(checkboxOf(offer, "Bug Testing & Verification").props.checked, false, "and the other list's choice did not leak in");
});

test("Services screen: All selects every subservice of that service, is indeterminate when partial, and leaves Other alone", async () => {
  const sel = await openSelector();
  let tree = await drillTo(sel, "Technology & Electronics", "App & Software Testing");
  const total = serviceCatalogLib.SERVICE_BY_ID.get("c12s05").service.subservices.length;
  const allBox = () => checkboxOf(sel.render(), "All");
  allBox().props.onChange({ target: { checked: true } });
  assert.equal(allBox().props.checked, true);
  assert.equal(checkboxes(sel.render()).filter((box) => box.props.checked).length, total + 1, "every subservice plus All itself");
  checkboxOf(sel.render(), "Game Testing").props.onChange({ target: { checked: false } });
  assert.equal(allBox().props.checked, false);
  assert.equal(allBox().props["aria-checked"], "mixed", "partial: indeterminate");
  checkboxOf(sel.render(), "Other").props.onChange({ target: { checked: true } });
  allBox().props.onChange({ target: { checked: false } });
  tree = sel.render();
  assert.equal(checkboxes(tree).filter((box) => box.props.checked).length, 1, "only Other is left checked");
  assert.equal(checkboxOf(tree, "Other").props.checked, true, "unchecking All kept Other");
});

test("Services screen: Other reveals a text box, is required when checked, and a blank one blocks saving with a message", async () => {
  const sel = await openSelector();
  let tree = await drillTo(sel, "Technology & Electronics", "App & Software Testing");
  assert.equal(nodes(tree, (node) => node.type === "input" && node.props.type === "text").length, 0, "hidden until Other is checked");
  checkboxOf(tree, "Other").props.onChange({ target: { checked: true } });
  tree = sel.render();
  const text = () => nodes(sel.render(), (node) => node.type === "input" && node.props.type === "text")[0];
  assert.ok(text(), "free text appears");
  await textButton(sel.render(), "Save to Services to Make Money").props.onClick(); await flush();
  assert.deepEqual(sel.saves, [], "nothing is sent while Other is blank");
  assert.match(textOf(nodes(sel.render(), (node) => node.props.role === "alert")[0]), /Enter what you mean by Other/);
  text().props.onChange({ target: { value: "  Accessibility audits  " } });
  await textButton(sel.render(), "Save to Services to Make Money").props.onClick(); await flush();
  assert.deepEqual(sel.saves, [["OFFER", { subserviceIds: [], custom: [{ service_id: "c12s05", text: "Accessibility audits" }] }, 0]], "trimmed, scoped to this service and list");
});

test("Services screen: search suggestions show the full path, selecting one opens that drill-down with the target highlighted", async () => {
  const sel = await openSelector();
  searchBox(sel.render()).props.onChange({ target: { value: "mobile app" } });
  let tree = sel.render();
  const results = nodes(tree, (node) => node.props["aria-label"] === "Search results")[0];
  const paths = nodes(results, (node) => node.type === "button").map(textOf);
  assert.ok(paths.includes("Technology & Electronics > App & Software Testing > Mobile App Testing (iOS / Android)›") || paths.some((p) => p.startsWith("Technology & Electronics > App & Software Testing > Mobile App Testing")));
  nodes(results, (node) => node.type === "button" && textOf(node).includes("Mobile App Testing (iOS / Android)"))[0].props.onClick();
  tree = sel.render();
  assert.equal(searchBox(tree).props.value, "", "the search is cleared on opening a result");
  assert.match(textOf(nodes(tree, (node) => node.props["aria-label"] === "Breadcrumb")[0]), /Technology & Electronics.*App & Software Testing/);
  assert.match(checkboxLabel(tree, "Mobile App Testing (iOS / Android)").props.className, /bg-brand-50/, "the target is highlighted");
  assert.equal(checkboxes(tree).filter((box) => box.props.checked).length, 0, "searching selected nothing and changed nothing");
});

test("Services screen: no matches says so, offers to clear, and each list keeps its own search", async () => {
  const sel = await openSelector();
  searchBox(sel.render()).props.onChange({ target: { value: "zzzz" } });
  let tree = sel.render();
  assert.match(textOf(tree), /No matching services/);
  assert.ok(textButton(tree, "Clear search") && textButton(tree, "Back to the catalog"));
  tabs(tree)[1].props.onClick();
  assert.equal(searchBox(sel.render()).props.value, "", "the other list's search box is its own");
  tabs(sel.render())[0].props.onClick();
  assert.equal(searchBox(sel.render()).props.value, "zzzz", "and the first list kept its query");
  textButton(sel.render(), "Clear search").props.onClick();
  assert.equal(nodes(sel.render(), (node) => node.props["aria-label"] === "Categories").length, 1, "back to the catalog");
});

test("Services screen: saving writes only the active list, with its revision; failing keeps every edit and offers Retry", async () => {
  let attempt = 0;
  const sel = await openSelector({ revisions: { OFFER: 4, NEED: 9 }, saveResult: () => (++attempt === 1 ? { ok: false, error: "Couldn't save your services. Check your connection and try again." } : { ok: true, revision: 5 }) });
  const tree = await drillTo(sel, "Pet Care & Animal Services", "Dog Walking");
  checkboxOf(tree, "15-minute walk").props.onChange({ target: { checked: true } });
  assert.match(textOf(tabs(sel.render())[0]), /unsaved/);
  await textButton(sel.render(), "Save to Services to Make Money").props.onClick(); await flush();
  assert.deepEqual(sel.saves[0], ["OFFER", { subserviceIds: ["c08s01u05"], custom: [] }, 4], "only OFFER, with the revision it was loaded at");
  assert.match(textOf(nodes(sel.render(), (node) => node.props.role === "alert")[0]), /Couldn't save your services/);
  assert.equal(checkboxOf(sel.render(), "15-minute walk").props.checked, true, "the edit is kept after a failed save");
  await textButton(sel.render(), "Retry").props.onClick(); await flush();
  assert.equal(sel.saves.length, 2, "retry sends it again");
  assert.match(textOf(nodes(sel.render(), (node) => node.props.role === "status")[0]), /Saved Services to Make Money/);
  assert.doesNotMatch(textOf(tabs(sel.render())[0]), /unsaved/);
  checkboxOf(sel.render(), "Group walking").props.onChange({ target: { checked: true } });
  await textButton(sel.render(), "Save to Services to Make Money").props.onClick(); await flush();
  assert.equal(sel.saves[2][2], 5, "the next save carries the revision the last one returned");
});

test("Services screen: Review shows the two lists separately grouped by category and service, and Save & Complete saves both then finishes", async () => {
  const sel = await openSelector();
  let tree = await drillTo(sel, "Technology & Electronics", "App & Software Testing");
  checkboxOf(tree, "Game Testing").props.onChange({ target: { checked: true } });
  tabs(sel.render())[1].props.onClick();
  tree = await drillTo(sel, "Home Cleaning & Housekeeping", "General Cleaning");
  checkboxOf(tree, "Deep cleaning").props.onChange({ target: { checked: true } });
  textButton(sel.render(), "Review").props.onClick();
  tree = sel.render();
  const offer = nodes(tree, (node) => node.props["aria-label"] === "Services to Make Money")[0];
  const need = nodes(tree, (node) => node.props["aria-label"] === "Services I Need Help")[0];
  assert.match(textOf(offer), /Technology & Electronics.*App & Software Testing.*Game Testing/);
  assert.doesNotMatch(textOf(offer), /Deep cleaning/);
  assert.match(textOf(need), /Home Cleaning & Housekeeping.*General Cleaning.*Deep cleaning/);
  assert.ok(nodes(offer, (node) => node.type === "button" && textOf(node) === "Edit" && !node.props["aria-label"]).length === 1, "an Edit link for the list");
  const editCategory = nodes(offer, (node) => node.props["aria-label"] === "Edit Technology & Electronics in Services to Make Money")[0];
  assert.ok(editCategory, "and one for each category");
  editCategory.props.onClick();
  assert.match(textOf(nodes(sel.render(), (node) => node.props["aria-label"] === "Breadcrumb")[0]), /Technology & Electronics/, "Edit opens that category in that list");
  assert.equal(tabs(sel.render())[0].props["aria-selected"], true);
  textButton(sel.render(), "Review").props.onClick();
  tree = sel.render();
  await textButton(tree, "Save & Complete Registration").props.onClick(); await flush();
  assert.deepEqual(sel.saves.map((save) => save[0]), ["OFFER", "NEED"], "both lists saved, each on its own");
  assert.deepEqual(sel.events, ["finish"]);
});

test("Services screen: registration can be completed with nothing chosen, and Skip leaves (after a warning if there are unsaved edits)", async () => {
  const empty = await openSelector();
  textButton(empty.render(), "Review").props.onClick();
  await textButton(empty.render(), "Save & Complete Registration").props.onClick(); await flush();
  assert.deepEqual(empty.saves, [], "nothing to save, nothing sent");
  assert.deepEqual(empty.events, ["finish"], "no services is allowed");

  const skip = await openSelector();
  textButton(skip.render(), "Skip for now").props.onClick();
  assert.deepEqual([skip.events, skip.confirms], [["skip"], []], "no edits, no warning");
  const tree = await drillTo(skip, "Pet Care & Animal Services", "Dog Walking");
  checkboxOf(tree, "15-minute walk").props.onChange({ target: { checked: true } });
  const refused = await openSelector({ confirm: false });
  const t2 = await drillTo(refused, "Pet Care & Animal Services", "Dog Walking");
  checkboxOf(t2, "15-minute walk").props.onChange({ target: { checked: true } });
  textButton(refused.render(), "Skip for now").props.onClick();
  assert.deepEqual(refused.events, [], "declining the warning stays on the page");
  assert.match(refused.confirms[0], /without saving/);
});

test("Services screen: on the profile (not registration) there is no Skip, and a licensed service says it is not searchable yet", async () => {
  const sel = await openSelector({ mode: "profile" });
  assert.equal(textButton(sel.render(), "Skip for now"), undefined);
  textButton(sel.render(), "Review").props.onClick();
  assert.ok(textButton(sel.render(), "Save changes"));
  textButton(sel.render(), "Keep editing").props.onClick();
  const tree = await drillTo(sel, "Plumbing, Electrical & HVAC", "Specialized Mechanical");
  assert.match(textOf(nodes(tree, (node) => node.props.role === "note")[0]), /won't show up in helper search until it is verified/);
  const ordinary = await drillTo(sel, "Catalog", null).then(() => drillTo(sel, "Pet Care & Animal Services", "Dog Walking"));
  assert.equal(nodes(ordinary, (node) => node.props.role === "note").length, 0);
});

test("OfferedServices: shows what a member offers grouped by category and service, with Other text, and nothing when empty", async () => {
  const app = await component("src/components/OfferedServices.tsx", "OfferedServices", {});
  assert.equal(app.render({ rows: [] }), null, "nothing offered, nothing shown");
  const tree = app.render({ rows: [
    { service_id: "c12s05", subservice_id: "c12s05u02", custom_text: null },
    { service_id: "c12s05", subservice_id: "c12s05u06", custom_text: null },
    { service_id: "c12s05", subservice_id: null, custom_text: "Accessibility audits" },
    { service_id: "c08s01", subservice_id: "c08s01u05", custom_text: null },
  ] });
  const section = nodes(tree, (node) => node.props["aria-label"] === "Services offered")[0];
  assert.ok(section);
  const text = textOf(section);
  assert.match(text, /Pet Care & Animal Services.*Dog Walking: 15-minute walk/);
  assert.match(text, /Technology & Electronics.*App & Software Testing: Mobile App Testing \(iOS \/ Android\) · Game Testing · Other: Accessibility audits/);
});

test("OfferedServices: licensed services are not advertised on a public profile until they are verified", async () => {
  const app = await component("src/components/OfferedServices.tsx", "OfferedServices", {});
  const onlyLicensed = app.render({ rows: [{ service_id: "c16s07", subservice_id: "c16s07u01", custom_text: null }] });
  assert.equal(onlyLicensed, null, "Plumbing alone shows nothing");
  const mixed = textOf(app.render({ rows: [{ service_id: "c16s07", subservice_id: "c16s07u01", custom_text: null }, { service_id: "c16s10", subservice_id: "c16s10u01", custom_text: null }] }));
  assert.match(mixed, /Appliance Services/);
  assert.doesNotMatch(mixed, /Plumbing(?!,)/);
});

test("Public profile passes a member's offered services to the profile, ignoring rows that are not offered-service rows", async () => {
  const calls = [];
  const profileRow = { id: "helper-1", username: "HelperOne", photo_url: null, skills: [], wom_count: 4, profile_tags: [] };
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileRow, error: null }) }) }) }),
    rpc: async (name, args) => {
      calls.push([name, JSON.parse(JSON.stringify(args))]);
      if (name === "get_public_offered_services") return { data: [{ category_id: "c08", service_id: "c08s01", subservice_id: "c08s01u01", custom_text: null }, { gigs_worked_count: 2 }], error: null };
      return { data: [{ gigs_worked_count: 2, wom_count: 4, wom_percentage: 80 }], error: null };
    },
  };
  const app = await component("src/app/profile/[username]/page.tsx", "PublicProfileView", { client });
  app.render({ username: "HelperOne" }); await flush();
  const tree = app.render({ username: "HelperOne" });
  const offered = nodes(tree, (node) => node.type === "offered-services")[0];
  assert.deepEqual(JSON.parse(JSON.stringify(offered.props.rows)), [{ category_id: "c08", service_id: "c08s01", subservice_id: "c08s01u01", custom_text: null }], "only the real row");
  assert.deepEqual(calls.filter(([name]) => name === "get_public_offered_services"), [["get_public_offered_services", { p_profile_id: "helper-1" }]]);
});

// ---- Find a Helper: search by service (matches what members OFFER, by id) ----
async function openServiceSearch({ profiles = [helperSkillsProfile("a", "HelperOne"), helperSkillsProfile("b", "HelperTwo")], providerIds = ["a"], rpcError = null, signedIn = null } = {}) {
  const calls = [], filters = [];
  const base = helperClient(profiles, filters);
  const client = {
    rpc: async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return rpcError ? { data: null, error: rpcError } : { data: providerIds.map((provider_id) => ({ provider_id })), error: null }; },
    from: (table) => ({ select: () => ({ ...base.from(table).select(), in: async (column, ids) => ({ data: profiles.filter((profile) => ids.includes(profile.id)), error: null }) }) }),
  };
  const app = await component("src/app/find-helper/page.tsx", "FindHelper", {
    client, mocks: { "@/lib/tags": { loadTagCatalog: async () => ({}), ...helperTagsMock }, "@/lib/location": originLocationMock },
  });
  app.auth.user = signedIn;
  app.render(); await flush();
  setDistance(app, app.render(), null);
  const type = (value) => nodes(app.render(), (node) => node.type === "input" && node.props.type === "search")[0].props.onChange({ target: { value } });
  const suggestions = () => nodes(nodes(app.render(), (node) => node.props["aria-label"] === "Matching services")[0] ?? {}, (node) => node.type === "button");
  const pick = async (text) => { suggestions().find((node) => textOf(node).includes(text)).props.onClick(); await flush(); app.render(); await flush(); };
  return { app, calls, type, suggestions, pick, results: () => nodes(nodes(app.render(), (node) => node.props["aria-label"] === "Helpers offering this service")[0] ?? {}, (node) => node.props?.profile?.username) };
}

test("Find a Helper: Search by service suggests catalog entries with their full path", async () => {
  const search = await openServiceSearch();
  search.type("mobile app");
  assert.ok(search.suggestions().map(textOf).includes("Technology & Electronics > App & Software Testing > Mobile App Testing (iOS / Android)"));
  search.type("zzzz");
  assert.match(textOf(app_tree(search)), /No matching services/);
});
const app_tree = (search) => search.app.render();

test("Find a Helper: choosing a service finds the members who OFFER it, by id, and opens their profile plainly", async () => {
  const search = await openServiceSearch({ providerIds: ["a"] });
  search.type("mobile app testing");
  await search.pick("Mobile App Testing (iOS / Android)");
  assert.deepEqual(search.calls, [["find_providers_by_service", { p_level: "subservice", p_id: "c12s05u02" }]], "by stable id and level, not by label");
  assert.deepEqual(search.results().map((card) => card.props.profile.username), ["HelperOne"], "only members the database returned");
  const link = search.results()[0].type(search.results()[0].props);
  assert.equal(link.props.href, "/profile/HelperOne", "no category-search context, so no private-request shortcut that needs the old categories");
  assert.match(textOf(nodes(search.app.render(), (node) => node.props["aria-label"] === "Helpers offering this service")[0]), /Helpers offering Technology & Electronics > App & Software Testing > Mobile App Testing/);
});

test("Find a Helper: a service or category match asks at that level; nobody offering it says so; your own profile is never listed", async () => {
  const byService = await openServiceSearch();
  byService.type("dog walking");
  await byService.pick("Pet Care & Animal Services > Dog Walking");
  assert.deepEqual(byService.calls[0], ["find_providers_by_service", { p_level: "service", p_id: "c08s01" }]);

  const byCategory = await openServiceSearch();
  byCategory.type("pet care");
  await byCategory.pick("Pet Care & Animal Services");
  assert.deepEqual(byCategory.calls[0], ["find_providers_by_service", { p_level: "category", p_id: "c08" }]);

  const none = await openServiceSearch({ providerIds: [] });
  none.type("dog walking");
  await none.pick("Dog Walking");
  assert.match(textOf(none.app.render()), /No helpers offer this yet/);

  const self = await openServiceSearch({ providerIds: ["a", "b"], signedIn: { id: "a" } });
  self.type("dog walking");
  await self.pick("Dog Walking");
  assert.deepEqual(self.results().map((card) => card.props.profile.username), ["HelperTwo"], "the searcher is not shown to themselves");
});

test("Find a Helper: a failed lookup says so, Clear removes the service filter, and choosing a category switches back to the category search", async () => {
  const failing = await openServiceSearch({ rpcError: { message: "boom" } });
  failing.type("dog walking");
  await failing.pick("Dog Walking");
  assert.match(textOf(nodes(failing.app.render(), (node) => node.props.role === "alert")[0]), /Couldn't load helpers/);

  const search = await openServiceSearch();
  search.type("dog walking");
  await search.pick("Dog Walking");
  assert.equal(search.results().length, 1);
  nodes(search.app.render(), (node) => node.type === "button" && textOf(node) === "Clear")[0].props.onClick();
  assert.equal(nodes(search.app.render(), (node) => node.props["aria-label"] === "Helpers offering this service").length, 0);

  search.type("dog walking");
  await search.pick("Dog Walking");
  nodes(search.app.render(), (node) => node.type === "selection-chip" && node.props.children === "Cleaning")[0].props.onClick();
  await flush(); search.app.render();
  assert.equal(nodes(search.app.render(), (node) => node.props["aria-label"] === "Helpers offering this service").length, 0, "the service filter is gone once a category is chosen");
});

test("Gig progress: the four stages are reached in order, and a gig that is not on its way shows no strip", async () => {
  const { progressReached, PROGRESS_STEPS } = await import("../src/lib/gig-progress.ts");
  assert.deepEqual([...PROGRESS_STEPS], ["Posted", "Matched", "Started", "Done"]);
  const gig = (status, selected_provider_id = null) => ({ status, selected_provider_id });
  assert.equal(progressReached(gig("active")), 1);
  assert.equal(progressReached(gig("active", "h1")), 2);
  assert.equal(progressReached(gig("in_progress", "h1")), 3);
  assert.equal(progressReached(gig("awaiting_payment", "h1")), 4);
  assert.equal(progressReached(gig("completed", "h1")), 4);
  for (const status of ["draft", "saved_non_public", "cancelled", "incomplete", "disputed"]) assert.equal(progressReached(gig(status)), 0, status);
  const app = await component("src/components/GigProgress.tsx", "GigProgress", { mocks: { "@/lib/gig-progress": { PROGRESS_STEPS, progressReached } } });
  const tree = app.render({ gig: gig("in_progress", "h1") });
  assert.equal(nodes(tree, (node) => node.type === "li").length, 4);
  assert.equal(nodes(tree, (node) => node.type === "li" && node.props["aria-current"] === "step").length, 1, "one current step");
  assert.equal(app.render({ gig: gig("draft") }), null);
});

test("Defect 002: Accept appears only once a helper has said they are interested, never beside a merely pending right-swipe", async () => {
  const gig = myGig("g-saved", { status: "saved_non_public", title: "Assemble IKEA bed" });
  const sentRequests = [
    { id: "dr-1", gig_id: "g-saved", poster_id: user.id, provider_id: "h1", state: "pending", created_at: "2026-01-01T00:00:00Z" },
    { id: "dr-2", gig_id: "g-saved", poster_id: user.id, provider_id: "h2", state: "interested", created_at: "2026-01-02T00:00:00Z" },
  ];
  const db = fakeDb((query) => {
    if (query.table === "gigs" && query.eq.poster_id) return { data: [gig], error: null };
    if (query.table === "gigs" && query.or) return { data: [], error: null };
    if (query.table === "claims") return { data: [], error: null };
    if (query.table === "public_profiles") return { data: [{ id: "h1", username: "helper1" }, { id: "h2", username: "helper2" }].filter((p) => query.in.id.includes(p.id)), error: null };
    if (query.table === "direct_requests" && query.in.gig_id) return { data: sentRequests, error: null };
    if (query.table === "direct_requests") return { data: [], error: null };
    throw new Error(`unhandled query for table "${query.table}"`);
  });
  const app = await component("src/app/my-gigs/page.tsx", "MyGigsInner", { client: db });
  app.render(); await flush();
  app.render(); await flush();
  const section = sectionNamed(app.render(), "Saved (Private)");
  const items = nodes(section, (node) => node.type === "li");
  const pending = items.find((item) => /@helper1/.test(textOf(item)));
  const interested = items.find((item) => /@helper2/.test(textOf(item)));
  assert.match(textOf(pending), /Pending/);
  assert.equal(nodes(pending, (node) => node.type === "button").length, 0, "no Accept beside the pending helper");
  assert.equal(nodes(interested, (node) => node.type === "button" && node.props.children === "Accept").length, 1);
});

test("Defect 003/004/006: Home has the two branches and the three-step How it works, with no Services panel; the Home tab opens it", async () => {
  const app = await component("src/app/page.tsx", "HomeInner");
  app.auth.user = user; app.auth.profile = { ...profile, onboarding_completed_at: "2026-01-01" };
  const tree = app.render();
  assert.equal(nodes(tree, (node) => node.type === "how-it-works").length, 1);
  assert.doesNotMatch(textOf(tree), /Services you offer|Choose services/);
  const src = await import("node:fs").then((fs) => fs.readFileSync("src/app/page.tsx", "utf8"));
  assert.doesNotMatch(src, /MyOfferedServices/, "the Services panel is gone from the landing page");
});

test("Defect 004 / UI spec: How it Works is a vertical list of the three agreed steps, numbered in the title, one illustration each", async () => {
  const app = await component("src/components/HowItWorks.tsx", "HowItWorks");
  const tree = app.render();
  assert.equal(textOf(nodes(tree, (node) => node.type === "h2")[0]), "How it Works", "Title Case header, not all caps");
  const headings = nodes(tree, (node) => node.type === "h3").map(textOf);
  assert.deepEqual(headings, ["1. Post or Browse", "2. Connect", "3. Complete & Review"]);
  const text = textOf(tree);
  for (const line of ["Post a task or find gigs nearby.", "Choose a helper or get selected.", "Finish the gig and share feedback."]) assert.ok(text.includes(line), line);
  assert.equal(nodes(tree, (node) => typeof node.type === "function").length, 3, "one illustration per step");
  assert.equal(nodes(tree, (node) => node.type === "ol")[0].props.className.includes("grid-cols"), false, "stacked vertically, not a cramped row");
});

test("Defect 005: your own gig is greyed out and inert in Help & Earn; other people's gigs stay selectable", async () => {
  const gig = { id: "g1", poster_id: "me", service_type: "Cleaning", title: "Rake the yard", description: "Leaves", amount: 40, price_type: "fixed", location_text: "Lund", scheduled_at: null, photo_url: null, gig_tags: [] };
  const calls = [];
  const handlers = { onView: () => calls.push("view"), onRequestAccept: () => calls.push("accept"), onReject: () => calls.push("reject") };
  const mine = await component("src/components/GigTile.tsx", "GigTile");
  const ownTree = mine.render({ gig, own: true, ...handlers });
  assert.equal(ownTree.props["aria-disabled"], "true");
  assert.match(ownTree.props.className, /opacity-60/);
  assert.equal(nodes(ownTree, (node) => node.type === "button").length, 0, "no Accept, Reject or View on your own gig");
  assert.equal(ownTree.props.onClick, undefined, "tapping it does nothing");
  assert.match(textOf(ownTree), /your gig.*can.t accept/);
  const theirs = await component("src/components/GigTile.tsx", "GigTile");
  const theirTree = theirs.render({ gig, own: false, ...handlers });
  assert.ok(nodes(theirTree, (node) => node.type === "button" && node.props.children === "Accept").length === 1);
});

test("Bottom navigation is there for signed-out visitors too, including on the sign-in screen they land on from My Gigs or Profile", async () => {
  const mocks = (path) => ({ "@/components/GigUpdatesBell": { default: "notifications-bell" }, "next/navigation": { usePathname: () => path, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace() {}, push() {} }) } });
  const home = await component("src/components/Nav.tsx", "Nav", { mocks: mocks("/") });
  home.auth.user = null; home.auth.profile = null;
  const tree = home.render();
  const links = nodes(nodes(tree, (node) => node.type === "nav")[0], (node) => node.type === "a");
  assert.deepEqual(links.map((link) => link.props.href), ["/", "/browse", "/my-gigs", "/profile"]);
  assert.equal(links[0].props["aria-current"], "page", "Home is the active tab on the landing page");
  const signIn = await component("src/components/Nav.tsx", "Nav", { mocks: mocks("/auth/sign-in") });
  signIn.auth.user = null; signIn.auth.profile = null;
  const signInLinks = nodes(nodes(signIn.render(), (node) => node.type === "nav")[0], (node) => node.type === "a");
  assert.deepEqual(signInLinks.map((link) => link.props.href), ["/", "/browse", "/my-gigs", "/profile"], "the bar stays on the sign-in screen");
});

test("Sign-in reached from My Gigs or Profile keeps that bottom tab highlighted", async () => {
  const mocks = { "@/components/GigUpdatesBell": { default: "notifications-bell" }, "next/navigation": { usePathname: () => "/auth/sign-in", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace() {}, push() {} }) } };
  for (const [search, selected] of [["?next=%2Fmy-gigs", "/my-gigs"], ["?next=%2Fprofile", "/profile"], ["?next=%2Fmy-gigs%3Ftab%3Dhelping", "/my-gigs"], ["", null], ["?next=%2F%2Fevil.example", null]]) {
    const app = await component("src/components/Nav.tsx", "Nav", { mocks, globals: { window: { location: { search } } } });
    app.auth.user = null; app.auth.profile = null;
    const links = nodes(nodes(app.render(), (node) => node.type === "nav")[0], (node) => node.type === "a");
    assert.deepEqual(links.filter((link) => link.props["aria-current"] === "page").map((link) => link.props.href), selected ? [selected] : [], search || "no next");
  }
});

test("Services screen: every category tile shows its flat icon, not the icon's name as text", async () => {
  const sel = await openSelector();
  const tree = sel.render();
  const list = nodes(tree, (node) => node.props["aria-label"] === "Categories")[0];
  const icons = nodes(list, (node) => node.type === "icon");
  assert.equal(icons.length, 20, "one icon per active category");
  assert.deepEqual(icons.map((node) => node.props.name), Array.from({ length: 23 }, (_, i) => `cat${String(i + 1).padStart(2, "0")}`).filter((name) => !["cat10", "cat22", "cat23"].includes(name)));
  assert.doesNotMatch(textOf(list), /cat\d\d/, "no icon name leaks into the visible text");
});

test("Chat scrolls only its own conversation, never the whole page, when messages arrive", async () => {
  const src = await import("node:fs").then((fs) => fs.readFileSync("src/components/ChatPanel.tsx", "utf8"));
  assert.doesNotMatch(src, /scrollIntoView/, "scrollIntoView would also scroll the page and hide the message box under the bottom bar");
  assert.match(src, /log\?\.scrollTo\?\.\(\{ top: log\.scrollHeight/, "the conversation box scrolls itself to the newest message");
});

// ===========================================================================
// Defects 007-011: account deletion, email verification, registration, services
// ===========================================================================
test("DEF-007: Account Settings offers Delete Account (the action the test script looks for there)", async () => {
  const source = await readFile(new URL("../src/app/settings/page.tsx", import.meta.url), "utf8");
  assert.match(source, /import DeleteAccount from "@\/components\/DeleteAccount"/);
  assert.match(source, /<DeleteAccount \/>/);
  const component = await readFile(new URL("../src/components/DeleteAccount.tsx", import.meta.url), "utf8");
  assert.match(component, /Delete account/);
  assert.match(component, /\/api\/account\/delete/);
});

test("DEF-008: a verified link with no flow flag still continues registration for an unfinished account, never Sign-In", async () => {
  for (const [onboarding_completed_at, flow, expected] of [
    [null, "", "/auth/register"],                 // the flow flag was dropped from the link
    [null, "&flow=register", "/auth/register"],
    ["2026-01-01", "", "/onboarding?next=%2F"],   // a finished account signing in is unaffected
  ]) {
    const destinations = [];
    const app = await component("src/app/auth/callback/page.tsx", "CallbackInner", {
      client: { auth: {
        exchangeCodeForSession: async () => ({ error: null }),
        getSession: async () => ({ data: { session: { user } }, error: null }),
      }, rpc: async (name) => name === "ensure_profile" ? { data: { id: user.id, onboarding_completed_at }, error: null } : { data: null, error: null } },
      globals: { window: { location: { href: `http://localhost:3001/auth/callback?code=c-${onboarding_completed_at}${flow}` }, history: { replaceState() {} } } },
      mocks: { "next/navigation": {
        useSearchParams: () => new URLSearchParams(flow ? "flow=register" : ""),
        useRouter: () => ({ replace: (url) => destinations.push(url) }),
      } },
    });
    app.render(); await flush();
    assert.deepEqual(destinations, [expected]);
  }
});

test("DEF-008: an expired or other-browser verification link offers a fresh link first, not Sign-In", async () => {
  const app = await component("src/app/auth/callback/page.tsx", "CallbackInner", {
    client: { auth: { exchangeCodeForSession: async () => ({ error: { message: "bad" } }), getSession: async () => ({ data: { session: null }, error: null }) } },
    globals: { window: { location: { href: "http://localhost:3001/auth/callback?flow=register&code=old-code" }, history: { replaceState() {} } } },
    mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams("flow=register"), useRouter: () => ({ replace() {} }) } },
  });
  app.render(); await flush();
  const tree = app.render();
  const links = nodes(tree, (node) => node.type === "a").map((node) => node.props.href);
  assert.equal(links[0], "/auth/sign-up", "the first choice is a new verification link");
});

test("DEF-009: the old onboarding route repeats nothing: unfinished accounts go to the one registration flow, finished ones where they were heading", async () => {
  for (const [onboarding_completed_at, expected] of [[null, "/auth/register"], ["2026-01-01", "/post"]]) {
    const destinations = [];
    const app = await component("src/app/onboarding/page.tsx", "OnboardingInner", {
      mocks: { "next/navigation": { useRouter: () => ({ replace: (to) => destinations.push(to) }), useSearchParams: () => new URLSearchParams("next=%2Fpost") } },
    });
    app.auth.profile = { ...profile, onboarding_completed_at };
    app.render(); await flush();
    assert.deepEqual(destinations, [expected]);
  }
});

test("DEF-009/010: registration has no old services list, creates the account with no old-list picks, then goes once to the categorized services screen", async () => {
  const source = await readFile(new URL("../src/app/auth/register/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /CategoryList/, "the retired flat list is gone from registration");
  const calls = [], destinations = [], store = new Map();
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    auth: { updateUser: async () => ({ error: null }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://x.test/p.jpg" } }) }) },
    rpc: async (name, args) => { calls.push([name, args]); return { error: null }; },
  };
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const mount = () => component("src/app/auth/register/page.tsx", "RegisterInner", {
    client, storage, globals: { crypto: { randomUUID: () => "uuid" } },
    mocks: { "next/navigation": { useRouter: () => ({ replace: (to) => destinations.push(to) }) } },
  });
  const heading = (tree) => nodes(tree, (n) => n.type === "h1").map(textOf)[0];
  const typeInto = (tree, i, value) => nodes(tree, (n) => n.type === "input")[i].props.onChange({ target: { value } });

  let app = await mount();
  app.auth.profile = { ...profile, onboarding_completed_at: null };
  app.render(); await flush();
  let tree = app.render();
  assert.equal(heading(tree), "Username");
  typeInto(tree, 0, "Newmember1"); tree = app.render();
  await button(tree, "Continue").props.onClick(); await flush(); tree = app.render();
  assert.equal(heading(tree), "Password");

  // Leaving and coming back resumes at Password, not Username.
  app = await mount();
  app.auth.profile = { ...profile, onboarding_completed_at: null };
  app.render(); await flush(); tree = app.render();
  assert.equal(heading(tree), "Password", "progress survives a remount instead of looping back to Username");
  assert.equal(nodes(tree, (n) => n.type === "input")[0].props.value ?? "", "");
});

test("DEF-010: the categorized services screen scrolls (nothing clips or fixes its height) and is the only list shown after registration", async () => {
  const selector = await readFile(new URL("../src/components/ServiceSelector.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(selector, /overflow-hidden[^"]*h-screen|h-screen[^"]*overflow-hidden|fixed inset-0 overflow-hidden/);
  const page = await readFile(new URL("../src/app/services/page.tsx", import.meta.url), "utf8");
  assert.match(page, /ServiceSelector/);
  assert.doesNotMatch(page, /CategoryList/);
});

test("DEF-011: My Profile shows the saved categorized selections, and none of the retired flat lists", async () => {
  const source = await readFile(new URL("../src/app/profile/page.tsx", import.meta.url), "utf8");
  assert.match(source, /<SavedServices userId=\{profile\.id\} \/>/);
  assert.doesNotMatch(source, /CategoryList|set_helper_tags|profile\.skills/, "the old flat lists, which still offered retired categories, are gone");
  const publicPage = await readFile(new URL("../src/app/profile/[username]/page.tsx", import.meta.url), "utf8");
  assert.match(publicPage, /skills: await offeredCategories\(supabase, data\.id\)/, "a public profile shows only what is offered now");
});

test("DEF-011: SavedServices lists exactly the saved OFFER and NEED selections, and says so when there are none", async () => {
  const catalog = serviceCatalogLib.CATALOG, sub = catalog[0].services[0].subservices[0];
  for (const [rows, expectNone] of [
    [[{ selection_type: "OFFER", subservice_id: sub.id, service_id: catalog[0].services[0].id, is_custom: false, custom_text: null }], 1],
    [[], 2],
  ]) {
    const app = await component("src/components/SavedServices.tsx", "SavedServices", {
      client: { from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }) },
      mocks: { "@/lib/service-selection": serviceSelectionLib },
    });
    app.render({ userId: "u" }); await flush();
    const text = textOf(app.render({ userId: "u" }));
    assert.equal((text.match(/None chosen yet\./g) ?? []).length, expectNone);
    if (rows.length) assert.ok(text.includes(sub.name), "shows the saved subservice");
  }
});

// ===========================================================================
// ESG-FS-DISP-002: dispute settlement, escalation and closure
// ===========================================================================
const disputedGig = { id: "g1", status: "disputed", poster_id: "poster", selected_provider_id: "helper", title: "Move sofa" };

test("DISP AT-01/02/03: the settle action shows for both participants of a disputed gig only, and states stop duplicate requests", () => {
  const view = (gig, settlement, userId) => disputeLib.disputeView(gig, settlement, userId).kind;
  assert.equal(view(disputedGig, null, "poster"), "settle", "poster sees it (My Gigs > I Need Help)");
  assert.equal(view(disputedGig, null, "helper"), "settle", "helper sees it (My Gigs > I'm Helping)");
  assert.equal(view(disputedGig, null, "stranger"), "none", "not a participant");
  for (const status of ["active", "in_progress", "awaiting_payment", "completed", "incomplete", "cancelled", "dispute_settled", "dispute_admin_closed"]) {
    assert.equal(view({ ...disputedGig, status }, null, "poster"), "none", `${status}: no button`);
  }
  const requested = { status: "requested", requested_by: "poster" };
  assert.equal(view(disputedGig, requested, "poster"), "requested_by_me", "Settlement Requested, no second request");
  assert.equal(view(disputedGig, requested, "helper"), "requested_by_other", "the other person is pointed at the chat");
  assert.equal(view(disputedGig, { status: "reported", requested_by: "poster" }, "helper"), "reported");
});

test("DISP-001: the My Gigs card for a disputed gig carries Settle Dispute & Close; non-disputed cards carry nothing", async () => {
  const source = await readFile(new URL("../src/app/my-gigs/page.tsx", import.meta.url), "utf8");
  assert.equal((source.match(/<SettleDisputeButton /g) ?? []).length, 2, "both the poster card and the helper card");
  const requests = [];
  const make = (view) => component("src/components/SettleDisputeButton.tsx", "SettleDisputeButton", {
    client: { rpc: async (name, args) => { requests.push([name, args]); return { error: null }; } },
    mocks: { "@/lib/disputes": { ...disputeLib, notifyAdmin: async (gigId, event) => { requests.push(["notify-admin", gigId, event]); } }, "next/link": { default: "a" } },
  });
  const none = await make(); assert.equal(none.render({ gigId: "g1", view: { kind: "none" }, onChanged() {} }), null);
  const app = await make(); let changed = 0;
  const props = { gigId: "g1", view: { kind: "settle" }, onChanged: () => { changed++; } };
  let tree = app.render(props);
  button(tree, "Settle Dispute & Close").props.onClick();
  tree = app.render(props);
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [], "one confirmation first: nothing is sent by the first tap");
  await button(tree, "Send request").props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [["request_dispute_settlement", { p_gig_id: "g1" }], ["notify-admin", "g1", "requested"]]);
  assert.equal(changed, 1);
  const waiting = await make();
  assert.match(textOf(waiting.render({ gigId: "g1", view: { kind: "requested_by_me" }, onChanged() {} })), /Settlement Requested/);
});

test("DISP-006/008: the other person must explicitly agree; Send Report sits at the bottom of the dispute chat; closed states say so", async () => {
  const calls = [];
  const make = () => component("src/components/DisputePanel.tsx", "DisputePanel", {
    client: { rpc: async (name, args) => { calls.push([name, args]); return { error: null }; } },
    globals: { fetch: async () => ({ ok: true }) },
    mocks: { "@/lib/disputes": disputeLib, "@/components/SettleDisputeButton": { default: "settle-button" } },
  });
  const asked = { gig_id: "g1", status: "requested", requested_by: "poster" };
  const app = await make();
  let props = { gig: disputedGig, userId: "helper", settlement: asked, onChanged() {} };
  let tree = app.render(props);
  button(tree, "Agree to Settle").props.onClick(); tree = app.render(props);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [], "agreeing needs a confirmation too");
  await button(tree, "Yes, settle and close").props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["agree_dispute_settlement", { p_gig_id: "g1" }]]);
  // the requester cannot agree to their own request
  const own = (await make()).render({ ...props, userId: "poster" });
  assert.equal(button(own, "Agree to Settle"), undefined);
  assert.match(textOf(own), /Waiting for the other person/);
  // Send Report
  const reporter = await make(); calls.length = 0;
  tree = reporter.render(props);
  button(tree, "Send Report").props.onClick(); tree = reporter.render(props);
  nodes(tree, (n) => n.type === "textarea")[0].props.onChange({ target: { value: "Never showed up" } });
  tree = reporter.render(props);
  await nodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["report_dispute", { p_gig_id: "g1", p_reason: "Never showed up" }]]);
  // closed states
  const closed = async (status, extra = {}) => textOf((await make()).render({ gig: { ...disputedGig, status }, userId: "poster", settlement: { ...asked, ...extra }, onChanged() {} }));
  assert.match(await closed("dispute_settled"), /Dispute Settled – Closed/);
  assert.match(await closed("dispute_admin_closed", { closure_reason: "Refunded in person" }), /Admin Closed[\s\S]*Refunded in person/);
  assert.match(await closed("dispute_settled"), /doesn.t change the payment status/, "closure never implies payment");
  assert.equal((await make()).render({ gig: { ...disputedGig, status: "completed" }, userId: "poster", settlement: null, onChanged() {} }), null);
});

test("DISP: the gig chat stays open during a dispute and the old 'not handled in-app' message is gone", async () => {
  const page = await readFile(new URL("../src/app/gigs/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /readOnly=\{gig\.status !== "in_progress" && gig\.status !== "active" && gig\.status !== "disputed"\}/);
  assert.match(page, /<DisputePanel /);
  assert.doesNotMatch(page, /Resolution isn&apos;t handled in-app yet/);
});

test("DISP database: one terminal closure, participants/admin only, audit trail, no payment writes", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000043_dispute_settlement.sql", import.meta.url), "utf8");
  const enumSql = await readFile(new URL("../supabase/migrations/20240101000042_dispute_status_values.sql", import.meta.url), "utf8");
  assert.match(enumSql, /add value if not exists 'dispute_settled'/);
  assert.match(enumSql, /add value if not exists 'dispute_admin_closed'/);
  assert.doesNotMatch(enumSql, /create function|update /i, "enum values only, per the one-value-per-transaction rule");
  for (const fn of ["request_dispute_settlement", "agree_dispute_settlement", "report_dispute", "admin_close_dispute"]) {
    const body = sql.match(new RegExp(`create function public\\.${fn}\\([\\s\\S]+?\\n\\$\\$;`))[0];
    assert.match(body, /security definer set search_path = ''/, `${fn} is a locked-down definer function`);
    assert.match(body, /Authentication required/, `${fn} needs a session`);
    assert.match(body, /for update/, `${fn} locks the gig so only one closure can win`);
    assert.match(body, /dispute_events/, `${fn} writes the audit trail`);
    assert.doesNotMatch(body, /paid|payment|money/i, `${fn} never touches payment state`);
  }
  assert.match(sql.match(/create function public\.admin_close_dispute[\s\S]+?\n\$\$;/)[0], /is_esg_admin\(\)/, "only an administrator can close administratively");
  assert.match(sql, /status <> 'reported'/, "and only a reported dispute");
  assert.match(sql, /requested_by = auth\.uid\(\) then raise exception 'The other person has to agree/, "your own request is not their agreement");
  assert.match(sql, /status in \('active', 'in_progress', 'disputed'\)/, "chat remains writable while disputed");
  assert.match(sql, /revoke all on public\.dispute_settlements, public\.dispute_events from anon, authenticated;/, "no direct client writes");
});

test("DISP-003: the admin email route is participant-only, uses configuration not a hardcoded address, sends no chat content, and never repeats", async () => {
  const source = await readFile(new URL("../src/app/api/disputes/notify-admin/route.ts", import.meta.url), "utf8");
  assert.match(source, /process\.env\.ESG_ADMIN_EMAIL/);
  assert.doesNotMatch(source, /to: \["[^"]*@/, "the recipient is never a literal address");
  assert.doesNotMatch(source, /chat_messages/, "no chat content in the email");
  assert.match(source, /event", "admin_emailed"/, "an email already sent for the event is not sent again");
});

test("DEF-013: Saved Services is grouped by category in collapsed drill-downs, with counts, and offers nothing to edit", async () => {
  const [first, second] = serviceCatalogLib.CATALOG;
  const rows = [
    { selection_type: "OFFER", subservice_id: first.services[0].subservices[0].id, service_id: first.services[0].id, is_custom: false, custom_text: null },
    { selection_type: "OFFER", subservice_id: first.services[0].subservices[1].id, service_id: first.services[0].id, is_custom: false, custom_text: null },
    { selection_type: "OFFER", subservice_id: second.services[0].subservices[0].id, service_id: second.services[0].id, is_custom: false, custom_text: null },
  ];
  const app = await component("src/components/SavedServices.tsx", "SavedServices", {
    client: { from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }) },
    mocks: { "@/lib/service-selection": serviceSelectionLib },
  });
  app.render({ userId: "u" }); await flush();
  const tree = app.render({ userId: "u" });
  const groups = nodes(tree, (node) => node.type === "details");
  assert.equal(groups.length, 2, "one drill-down per category with saved services");
  for (const group of groups) assert.ok(!group.props.open, "collapsed until opened");
  assert.deepEqual(groups.map((group) => textOf(nodes(group, (n) => n.type === "summary")[0]).replace(/icon/g, "").trim()), [`${first.name}2 selected`, `${second.name}1 selected`]);
  assert.ok(textOf(groups[0]).includes(first.services[0].subservices[1].name), "each category lists its own saved entries");
  assert.ok(!textOf(groups[0]).includes(second.services[0].subservices[0].name), "and no other category's");
  assert.equal(nodes(tree, (node) => ["button", "input", "textarea", "select", "form"].includes(node.type)).length, 0, "read-only: nothing to add, edit or remove here");
});

// ===========================================================================
// ESG-FS-SVC-002 / DEF-014 / DEF-015: catalog migration framework (structure; behaviour is checked by
// supabase/tests/service_sync_verification.sql on a real database)
// ===========================================================================
test("DEF-014: the sync never guesses, never deletes legacy data, runs once per value, and is repeat-safe", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000044_catalog_migration_framework.sql", import.meta.url), "utf8");
  const body = sql.match(/create function esg_private\.sync_service_selections[\s\S]+?\n\$\$;/)[0];
  assert.match(body, /g\.approved/, "only APPROVED mappings are applied");
  assert.match(body, /No approved mapping for this value/, "unmapped values are flagged, not assigned");
  assert.match(body, /continue when exists \(select 1 from public\.service_legacy_migrated/, "each legacy value migrates once, so later edits are not overwritten");
  assert.match(body, /on conflict do nothing/, "inserts are repeat-safe");
  assert.match(body, /t\.regulated/, "regulated services are flagged, never activated");
  assert.match(body, /service_selection_archive/, "retired selections are archived before removal");
  assert.doesNotMatch(body, /update public\.profiles|delete from public\.profiles/, "legacy profile values are left untouched");
  assert.doesNotMatch(body, /insert into public\.user_service_selections[^;]*select[^;]*from public\.subservices\s*;/, "never bulk-enrols new services");
  assert.match(body, /pg_advisory_xact_lock/, "one sync per member at a time");
  assert.doesNotMatch(sql, /insert into public\.service_legacy_mappings|insert into public\.service_id_remaps/, "no mapping data until product approves it");
});

test("DEF-014: only the member (their own) or the service role can run a sync; review items are admin-only", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000044_catalog_migration_framework.sql", import.meta.url), "utf8");
  assert.match(sql, /sync_my_service_selections\(\) returns jsonb[\s\S]+?esg_private\.sync_service_selections\(auth\.uid\(\)\)/);
  assert.match(sql, /grant execute on function public\.sync_all_service_selections\(integer\) to service_role;/);
  assert.match(sql, /admin_resolve_service_exception[\s\S]+?is_esg_admin\(\)/);
  assert.match(sql, /revoke all on public\.service_catalog_meta[\s\S]+?from public, anon, authenticated;/, "no direct client access to the mapping and exception tables");
  assert.match(sql, /sv\.enabled and c\.enabled and \(s\.is_custom or u\.enabled\)/, "retired entries are hidden from the public profile");
});

test("DEF-014: opening Services or Saved Services brings the account up to date first, and a failed sync never blocks the screen", async () => {
  for (const file of ["src/app/services/page.tsx", "src/components/SavedServices.tsx"]) {
    assert.match(await readFile(new URL(`../${file}`, import.meta.url), "utf8"), /syncMyServiceSelections\(supabase\)/, file);
  }
  await serviceSyncLib.syncMyServiceSelections({ rpc: () => { throw new Error("offline"); } });
  await serviceSyncLib.syncMyServiceSelections({});
});

// ---- DEF-015: eligibility comes from selected services, in the 20 gig categories ----
const offersFor = async (calls, rows) => {
  const source = await readFile(new URL("../src/lib/helper-offers.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  const names = serviceCatalogLib.CATALOG.map((c) => c.name);
  runInNewContext(`(function(require, module, exports) { ${code}\n})`, {})((id) => ({
    "@/lib/service-catalog": serviceCatalogLib,
    "@/lib/services": { categoryIdFor: (name) => serviceCatalogLib.CATALOG.find((c) => c.name === name)?.id ?? null, SERVICE_TYPES: names },
  })[id], loaded, loaded.exports);
  const client = {
    rpc: async (name, args) => { calls.push([name, args]); return { data: rows[name] ?? [], error: null }; },
    from: () => ({ select: () => ({ in: async (_column, ids) => ({ data: ids.map((id) => ({ id, username: id, skills: ["Cleaning"] })), error: null }) }) }),
  };
  return { lib: loaded.exports, client };
};

test("DEF-015: a helper's categories come from selected services, without retired or verification-only ones", async () => {
  const { lib, client } = await offersFor([], { get_public_offered_services: [
    { service_id: "c08s01" }, { service_id: "c16s07" }, { service_id: "c23s01" }, { service_id: "c01s01" },
  ] });
  assert.deepEqual([...await lib.offeredCategories(client, "h")], ["Home Cleaning & Housekeeping", "Pet Care & Animal Services"]);
});

test("DEF-015: helper search matches by category id on selections, never old profile skills, and never yourself", async () => {
  const calls = [];
  const { lib, client } = await offersFor(calls, { find_providers_by_service: [{ provider_id: "me" }, { provider_id: "h" }], get_public_offered_services: [{ service_id: "c08s01" }] });
  const rows = await lib.helpersInCategory(client, "Pet Care & Animal Services", "me");
  assert.deepEqual([...rows.map((row) => row.id)], ["h"]);
  assert.deepEqual([...rows[0].skills], ["Pet Care & Animal Services"], "the old 'Cleaning' skill is replaced");
  assert.equal(JSON.stringify(calls[0]), JSON.stringify(["find_providers_by_service", { p_level: "category", p_id: "c08" }]));
  assert.deepEqual([...await lib.helpersInCategory(client, "Cleaning")], [], "an old category matches nobody");
});

test("a token_hash email link verifies without the requesting browser's code verifier and continues registration", async () => {
  for (const failure of [null, { code: "otp_expired" }]) {
    const calls = [], destinations = [];
    const app = await component("src/app/auth/callback/page.tsx", "CallbackInner", {
      client: {
        auth: {
          verifyOtp: async (args) => { calls.push(args); return { error: failure }; },
          exchangeCodeForSession: async () => { throw new Error("Exchange must not run"); },
          getSession: async () => ({ data: { session: { user } }, error: null }),
        },
        rpc: async () => ({ data: { onboarding_completed_at: null } }),
      },
      globals: { window: {
        location: { href: "http://localhost:3001/auth/callback?flow=register&token_hash=test-hash&type=email" },
        history: { replaceState() {} },
      } },
      mocks: { "next/navigation": { useSearchParams: () => new URLSearchParams("flow=register"), useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
    });
    app.render(); await flush(); await flush();
    assert.equal(JSON.stringify(calls), JSON.stringify([{ token_hash: "test-hash", type: "email" }]));
    assert.deepEqual(destinations, failure ? [] : ["/auth/register"]);
    assert.equal(nodes(app.render(), (node) => node.props.role === "alert").length, failure ? 1 : 0);
  }
});

test("Sign Up: after the email is sent, the code typed on this screen verifies on any device and continues registration", async () => {
  for (const failure of [null, { code: "otp_expired", status: 403 }]) {
    const verified = [], destinations = [];
    const app = await component("src/app/auth/sign-up/page.tsx", "SignUpInner", {
      client: { rpc: async () => ({ data: false, error: null }), auth: { signInWithOtp: async () => ({ error: null }), verifyOtp: async (args) => { verified.push(args); return { error: failure }; } } },
      globals: { window: { location: { origin: "http://localhost:3001" } } },
      mocks: { "next/navigation": { useRouter: () => ({ replace: (url) => destinations.push(url) }) } },
    });
    app.auth.user = null; app.auth.profile = null;
    let tree = app.render();
    nodes(tree, (node) => node.props.id === "signup-email")[0].props.onChange({ target: { value: "person@example.com" } });
    await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    tree = app.render();
    nodes(tree, (node) => node.props.id === "signup-code")[0].props.onChange({ target: { value: "123 456" } });
    await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(JSON.stringify(verified), JSON.stringify([{ email: "person@example.com", token: "123456", type: "email" }]));
    assert.deepEqual(destinations, failure ? [] : ["/auth/register"]);
    assert.equal(nodes(app.render(), (node) => node.props.role === "alert").length, failure ? 1 : 0);
  }
  const rejected = [];
  const app = await component("src/app/auth/sign-up/page.tsx", "SignUpInner", {
    client: { rpc: async () => ({ data: false, error: null }), auth: { signInWithOtp: async () => ({ error: null }), verifyOtp: async (args) => { rejected.push(args); return { error: null }; } } },
    globals: { window: { location: { origin: "http://localhost:3001" } } },
  });
  app.auth.user = null; app.auth.profile = null;
  nodes(app.render(), (node) => node.props.id === "signup-email")[0].props.onChange({ target: { value: "person@example.com" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  nodes(app.render(), (node) => node.props.id === "signup-code")[0].props.onChange({ target: { value: "abc" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(rejected, [], "a non-numeric code is refused without calling the server");
});

test("Create Account shows Account Created once the profile is saved, instead of sticking on Loading", async () => {
  const store = new Map([["esg:register-progress", JSON.stringify({ userId: "test-user", step: "terms", username: "Newmember1", photoUrl: "https://x.test/p.jpg", phone: "" })]]);
  const destinations = [];
  const app = await component("src/app/auth/register/page.tsx", "RegisterInner", {
    client: { rpc: async () => ({ error: null }) },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    mocks: { "next/navigation": { useRouter: () => ({ replace: (to) => destinations.push(to) }) } },
  });
  app.auth.profile = { ...profile, onboarding_completed_at: null };
  app.auth.refreshProfile = async () => { app.auth.profile = { ...profile, onboarding_completed_at: "2026-12-18" }; };
  app.render(); await flush();
  let tree = app.render();
  nodes(tree, (n) => n.props.type === "checkbox")[0].props.onChange({ target: { checked: true } });
  tree = app.render();
  await button(tree, "Create Account").props.onClick(); await flush();
  tree = app.render();
  assert.equal(nodes(tree, (n) => n.type === "h1").map(textOf)[0], "Account Created");
  assert.deepEqual(destinations, [], "no bounce to Home before the services step");
});

// ---- Post a Gig started signed out ----
async function guestPost({ signedIn = false, search = "", draft = null, fill = true } = {}) {
  const store = new Map(), calls = [], pushed = [], replaced = [];
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  if (draft) gigDraftLib.saveGuestDraft(draft, storage);
  const app = await component("src/app/post/page.tsx", "PostGigForm", {
    client: { rpc: async (name, payload) => { calls.push({ name, payload }); return { data: { id: "created", status: "active" }, error: null }; } },
    storage, globals: { crypto: { randomUUID: () => "new-request" } },
    mocks: {
      "@/lib/location": { loadJourneyLocation: () => ({ text: "Kävlinge", lat: null, lng: null }), rememberAreaForAuth: () => false },
      "next/navigation": { useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push: (url) => pushed.push(url), replace: (url) => replaced.push(url) }) },
    },
  });
  if (!signedIn) { app.auth.user = null; app.auth.profile = null; }
  let tree = app.render();
  if (fill) for (const [predicate, value] of [
    [(node) => node.type === "input" && node.props.maxLength === 120, "Clean flat"],
    [(node) => node.type === "textarea", "Two rooms"],
    [(node) => node.props.type === "number", "50"],
    [(node) => node.props.type === "datetime-local", "2099-01-01T10:00"],
  ]) nodes(tree, predicate)[0].props.onChange({ target: { value } });
  nodes(tree, (node) => node.type === "payment-methods-field")[0]?.props.onChange(["cash"]);
  return { app, calls, pushed, replaced, store, tree: () => app.render() };
}

test("Post a Gig, signed out: the form opens without sign-in, and Post Gig keeps the details and asks for sign-in instead of posting", async () => {
  const { tree, calls, pushed, store } = await guestPost();
  assert.ok(nodes(tree(), (node) => node.type === "input" && node.props.maxLength === 120).length === 1, "the form is there");
  await button(tree(), "Post Gig").props.onClick(); await flush();
  assert.deepEqual(calls, [], "nothing is posted");
  assert.deepEqual(pushed, [`/auth/sign-in?next=${encodeURIComponent("/post")}`]);
  const kept = JSON.parse(store.get("esg:guest-gig-draft"));
  assert.equal(kept.title, "Clean flat"); assert.equal(kept.amount, "50"); assert.equal(kept.location_text, "Kävlinge");
  assert.equal(kept.helper_pick, null);
});

test("Post a Gig, signed out: an incomplete form is corrected first, before any sign-in is asked for", async () => {
  const { tree, pushed, store } = await guestPost({ fill: false });
  await button(tree(), "Post Gig").props.onClick(); await flush();
  assert.deepEqual(pushed, []);
  assert.equal(store.size, 0);
  assert.equal(nodes(tree(), (node) => node.props.role === "alert").length, 1);
});

test("Post a Gig, signed out: Save & Find Helpers Nearby opens the helper deck for the details typed in; Save as Draft asks for sign-in", async () => {
  const deck = await guestPost();
  await button(deck.tree(), "Save & Find Helpers Nearby").props.onClick(); await flush();
  assert.deepEqual(deck.pushed, ["/post/find-helpers?draft=1"]);
  assert.deepEqual(deck.calls, []);
  const draft = await guestPost();
  await button(draft.tree(), "Save as Draft").props.onClick(); await flush();
  assert.deepEqual(draft.pushed, [`/auth/sign-in?next=${encodeURIComponent("/post")}`]);
});

test("Post a Gig: after signing in, the details typed earlier are back in the form, and posting clears the stored copy", async () => {
  const saved = { request_id: "r1", service_type: "Cleaning", title: "Clean flat", description: "Two rooms", amount: "50", price_type: "negotiable",
    scheduled_at: "2099-01-01T10:00", location_text: "Kävlinge", lat: null, lng: null, private_address: "", tag_ids: [], had_photo: true, helper_pick: null };
  const { tree, calls, store } = await guestPost({ signedIn: true, draft: saved, fill: false });
  assert.equal(nodes(tree(), (node) => node.type === "input" && node.props.maxLength === 120)[0].props.value, "Clean flat");
  assert.equal(nodes(tree(), (node) => node.props.type === "number")[0].props.value, "50");
  assert.match(textOf(tree()), /Your gig is back as you left it\. Add your photo again/);
  await button(tree(), "Post Gig").props.onClick(); await flush();
  assert.equal(calls[0].name, "create_gig");
  assert.equal(calls[0].payload.p_title, "Clean flat");
  assert.equal(calls[0].payload.p_price_type, "negotiable");
  assert.equal(store.has("esg:guest-gig-draft"), false);
});

test("Post a Gig gate: signed out can open /post, but a private request or repost needs the account first; unfinished profiles go to setup", async () => {
  for (const [search, signedIn, completed, expected] of [
    ["", false, null, []],
    ["helper=HelperOne", false, null, [`/auth/sign-in?next=${encodeURIComponent("/post?helper=HelperOne")}`]],
    ["repost=11111111-1111-1111-1111-111111111111", false, null, [`/auth/sign-in?next=${encodeURIComponent("/post?repost=11111111-1111-1111-1111-111111111111")}`]],
    ["", true, null, [`/onboarding?next=${encodeURIComponent("/post")}`]],
    ["", true, "2026-01-01", []],
  ]) {
    const replaced = [];
    const app = await component("src/app/post/page.tsx", "PostGate", {
      client: {}, mocks: { "@/lib/location": { rememberAreaForAuth: () => false, loadJourneyLocation: () => ({ text: "", lat: null, lng: null }) },
        "next/navigation": { useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ replace: (url) => replaced.push(url), push() {} }) } },
    });
    if (!signedIn) { app.auth.user = null; app.auth.profile = null; } else app.auth.profile = { ...profile, onboarding_completed_at: completed };
    app.render();
    assert.deepEqual(replaced, expected, `${search || "plain"} signedIn=${signedIn} completed=${completed}`);
  }
});

// ===========================================================================
// ESG-PAY-001: payment methods
// ===========================================================================
test("Payment methods: six in a fixed order, Pay through ESG cannot be ticked, and picks are validated", () => {
  const lib = paymentMethodsLib;
  assert.deepEqual(lib.PAYMENT_METHODS.map((method) => method.label), ["Cash", "Zelle", "Interac e-Transfer", "Cash App", "PayPal", "Pay through ESG"]);
  assert.deepEqual(lib.toggleMethod(["zelle"], "cash"), ["cash", "zelle"], "kept in the fixed order");
  assert.deepEqual(lib.toggleMethod(["cash", "zelle"], "cash"), ["zelle"]);
  assert.deepEqual(lib.toggleMethod(["cash"], "pay_through_esg"), ["cash"], "coming soon, not selectable");
  assert.deepEqual(lib.cleanMethods(["paypal", "paypal", "bitcoin", "cash", 7]), ["cash", "paypal"]);
  assert.deepEqual(lib.pickableMethods(["cash", "pay_through_esg"]), ["cash"]);
  assert.equal(lib.paymentPickProblem([], null), null, "a gig from before payment methods needs none");
  assert.equal(lib.paymentPickProblem(["cash", "zelle"], null), "Choose a payment method.");
  assert.equal(lib.paymentPickProblem(["cash", "zelle"], "paypal"), "Choose a payment method.", "only an offered method");
  assert.equal(lib.paymentPickProblem(["cash", "zelle"], "zelle"), null);
  assert.equal(lib.defaultPick(["cash"]), "cash");
  assert.equal(lib.defaultPick(["cash", "zelle"]), null);
  assert.equal(lib.paymentMethodsLabel(["cash", "interac_e_transfer"]), "Cash, Interac e-Transfer");
});

test("Gig hub (helper): an offer on a gig with several payment methods needs one picked, then sends it", async () => {
  const { app, rpcs, tree, props } = await openGig({ amount: 50, payment_methods: ["cash", "zelle"] });
  assert.match(textOf(tree), /Pays by Cash, Zelle/);
  const form = nodes(tree, (node) => node.type === "form" && node.props["aria-label"] === "Make an offer")[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(rpcs.length, 0, "no method picked, nothing sent");
  assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), /Choose a payment method/);
  nodes(app.render(props), (node) => node.type === "payment-method-choice")[0].props.onChange("zelle");
  const picked = nodes(app.render(props), (node) => node.type === "form" && node.props["aria-label"] === "Make an offer")[0];
  await picked.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["create_claim", { p_gig_id: "gig-1", p_offer_amount: 50, p_message: null, p_payment_method: "zelle" }]);
});

test("Gig hub (helper): a gig with a single payment method sends it without asking", async () => {
  const { rpcs, tree } = await openGig({ amount: 50, payment_methods: ["paypal"] });
  const form = nodes(tree, (node) => node.type === "form" && node.props["aria-label"] === "Make an offer")[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(rpcs[0][1].p_payment_method, "paypal");
});

test("Gig hub (owner, draft): a draft saved without a payment method needs one before it is posted or sent to helpers", async () => {
  const { app, rpcs, tree, props } = await openGig({ poster_id: user.id, status: "draft", payment_methods: [] });
  const field = nodes(tree, (node) => node.type === "payment-methods-field")[0];
  assert.ok(field, "the draft asks for methods");
  await nodes(tree, (node) => node.type === "button" && textOf(node) === "Post publicly")[0].props.onClick();
  assert.equal(rpcs.length, 0);
  assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), /at least one payment method/);
  nodes(app.render(props), (node) => node.type === "payment-methods-field")[0].props.onChange(["cash", "paypal"]);
  await nodes(app.render(props), (node) => node.type === "button" && textOf(node) === "Find helpers nearby")[0].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcs[0])), ["find_helpers_for_gig", { p_gig_id: "gig-1", p_payment_methods: ["cash", "paypal"] }]);
});

test("Gig hub: the agreed price is shown with the agreed payment method", async () => {
  const { tree } = await openGig({ poster_id: user.id, selected_provider_id: "helper-1", agreed_amount: 40, amount: 50, payment_methods: ["cash", "zelle"], agreed_payment_method: "zelle" });
  assert.match(textOf(tree), /Agreed 40 CAD · Zelle/);
});

test("A private request that offers several payment methods asks the helper to pick one before Accept", async () => {
  const { tree, rpcs, again } = await openRequest({ gig: { payment_methods: ["cash", "interac_e_transfer"] } });
  await buttonText(tree, "Accept").props.onClick();
  assert.equal(rpcs.length, 0);
  assert.match(textOf(nodes(again(), (node) => node.props.role === "alert")[0]), /Choose a payment method/);
  nodes(again(), (node) => node.type === "payment-method-choice")[0].props.onChange("interac_e_transfer");
  await buttonText(again(), "Accept").props.onClick();
  assert.deepEqual(rpcs, [["accept_gig_request", { p_gig_id: "gig-1", p_payment_method: "interac_e_transfer" }]]);
});

test("Browse: a fixed-price gig with several payment methods opens the confirm step; with one it sends that method at once", async () => {
  const run = async (methods) => {
    const calls = [];
    const gigs = [swipeGig({ id: "g1", price_type: "fixed", amount: 50, payment_methods: methods })];
    const client = {
      from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: gigs, error: null }) }) }) }),
      rpc: async (name, args) => { calls.push([name, args]); return { error: null }; },
    };
    const app = await component("src/app/browse/page.tsx", "BrowseInner", { client, mocks: { "@/components/AcceptConfirm": { default: "accept-confirm" } } });
    app.render(); await flush();
    nodes(app.render(), (node) => node.type === "gig-tile")[0].props.onRequestAccept();
    await flush();
    return { calls: JSON.parse(JSON.stringify(calls)), confirm: nodes(app.render(), (node) => node.type === "accept-confirm")[0] };
  };
  const several = await run(["cash", "zelle"]);
  assert.ok(several.confirm, "a method has to be picked first");
  assert.deepEqual(several.calls, []);
  const one = await run(["cash"]);
  assert.equal(one.confirm, undefined);
  assert.deepEqual(one.calls, [["create_claim", { p_gig_id: "g1", p_offer_amount: 50, p_message: null, p_payment_method: "cash" }]]);
});

test("AcceptConfirm: Confirm waits for a payment method when the gig offers several, and passes it on", async () => {
  const app = await component("src/components/AcceptConfirm.tsx", "AcceptConfirm", {});
  const sent = [];
  const gig = { id: "g1", title: "Rake", price_type: "fixed", amount: 50, payment_methods: ["cash", "zelle"] };
  const props = { gig, busy: false, error: null, onConfirm: (...args) => sent.push(args), onCancel() {} };
  let tree = app.render(props);
  assert.equal(button(tree, "Confirm").props.disabled, true);
  nodes(tree, (node) => node.type === "payment-method-choice")[0].props.onChange("zelle");
  tree = app.render(props);
  assert.equal(button(tree, "Confirm").props.disabled, false);
  button(tree, "Confirm").props.onClick();
  assert.deepEqual(sent, [[50, null, "zelle"]]);
});

test("Chat negotiation: a proposal can change only the payment method, and shows the method it proposes", async () => {
  const lib = (await import("../src/lib/negotiation.ts"));
  assert.match(lib.proposalAmountError("100", 100), /already the agreed price/);
  assert.equal(lib.proposalAmountError("100", 100, true), null, "same price is fine when the method changes");
  assert.match(lib.proposalAmountError("abc", 100, true), /positive price/);
});

// ===========================================================================
// ESG-OPS-001: Admin Portal foundation (user / gig search, audit log)
// ===========================================================================
const adminRpc = (handlers, calls = []) => ({
  ...fakeDb(() => ({ data: [], error: null })),
  rpc: async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args ?? {}))]); const result = handlers[name]; return typeof result === "function" ? result(args) : result ?? { data: null, error: null }; },
});
const adminUser = (fields = {}) => ({ id: "u-1", username: "Alice", email: "alice@example.com", created_at: "2026-11-01T10:00:00Z", onboarding_completed_at: "2026-11-01T10:05:00Z", gigs_posted: 2, gigs_helped: 1, total_count: 1, ...fields });

test("Admin lib: relationship labels explain why a gig matched, errors are told apart, ids are recognised", () => {
  assert.deepEqual(adminLib.roleLines([{ user_id: "a", username: "Alice", role: "poster" }, { user_id: "b", username: "Bob", role: "claimant" }]), ["@Alice posted it", "@Bob sent an offer"]);
  assert.match(adminLib.adminError({ code: "42501" }), /don't have access/);
  assert.match(adminLib.adminError({ code: "P0002" }), /wasn't found/);
  assert.equal(adminLib.adminError({ code: "22023", message: "Type at least 2 characters to search." }), "Type at least 2 characters to search.");
  assert.match(adminLib.adminError({ code: "500" }), /Couldn't load/, "a failure is never shown as an empty result");
  assert.equal(adminLib.isUuid("12345678-1234-1234-1234-123456789012"), true);
  assert.equal(adminLib.isUuid("alice"), false);
  assert.equal(adminLib.showingRange(25, 25, 140), "Showing 26–50 of 140");
  assert.equal(adminLib.showingRange(0, 0, 0), "No results");
});

test("Admin: users are searched by one box and paginated; a failed search says so instead of showing no results", async () => {
  const calls = [];
  const client = adminRpc({ admin_search_users: { data: [adminUser({ total_count: 60 })], error: null } }, calls);
  const app = await component("src/app/admin/users/page.tsx", "AdminUsers", { client });
  app.render(); await flush();
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: " alice " } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.deepEqual(calls, [["admin_search_users", { p_query: "alice", p_limit: 25, p_offset: 0 }]]);
  const tree = app.render();
  assert.match(textOf(tree), /@Alice/);
  assert.equal(nodes(tree, (node) => node.type === "a")[0].props.href, "/admin/users/u-1");
  const pager = nodes(tree, (node) => node.type === "admin-pager")[0];
  assert.equal(pager.props.total, 60);
  await pager.props.onPage(25); await flush();
  assert.deepEqual(calls[1], ["admin_search_users", { p_query: "alice", p_limit: 25, p_offset: 25 }]);

  const broken = await component("src/app/admin/users/page.tsx", "AdminUsers", { client: adminRpc({ admin_search_users: { data: null, error: { code: "500", message: "boom" } } }) });
  broken.render(); await flush();
  nodes(broken.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "alice" } });
  await nodes(broken.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.match(textOf(nodes(broken.render(), (node) => node.props.role === "alert")[0]), /Couldn't load/);
  assert.doesNotMatch(textOf(broken.render()), /No users match/);
});

test("Admin: a one-letter search is not sent", async () => {
  const calls = [];
  const app = await component("src/app/admin/users/page.tsx", "AdminUsers", { client: adminRpc({}, calls) });
  app.render(); await flush();
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "a" } });
  assert.equal(button(app.render(), "Search").props.disabled, true);
});

const detailRow = { id: "u-1", username: "Alice", email: "alice@example.com", email_confirmed_at: null, last_sign_in_at: null, phone: "5551234567", created_at: "2026-11-01T10:00:00Z",
  onboarding_completed_at: null, terms_accepted_at: null, public_location_text: "Edmonton, Alberta", private_location_text: "Oliver", wom_count: 3, lemon_count: 0, money_made: 0,
  is_admin: false, gigs_posted: 2, gigs_helped: 1, claims: 4, requests_received: 0 };
const gigRow = (fields = {}) => ({ id: "g-1", title: "Rake leaves", service_type: "Lawn", status: "completed", amount: 50, created_at: "2026-11-02T10:00:00Z",
  roles: [{ user_id: "u-1", username: "Alice", role: "poster" }, { user_id: "u-2", username: "Bob", role: "claimant" }], claim_ids: ["c-9"], dispute_id: null, total_count: 1, ...fields });

test("Admin user page: shows the record, lists the user's gigs with why each matched, and narrows to gigs shared with a second user", async () => {
  const calls = [];
  const client = adminRpc({
    admin_user_detail: { data: detailRow, error: null },
    admin_user_gigs: { data: [gigRow()], error: null },
    admin_search_users: { data: [adminUser({ id: "u-2", username: "Bob" }), adminUser({ id: "u-1" })], error: null },
  }, calls);
  const app = await component("src/app/admin/users/[id]/page.tsx", "AdminUser", { client });
  app.render({ id: "u-1" }); await flush();
  let tree = app.render({ id: "u-1" });
  assert.match(textOf(tree), /@Alice/);
  assert.match(textOf(tree), /alice@example\.com/);
  assert.match(textOf(tree), /recorded in the audit log/);
  await button(tree, "Show their gigs").props.onClick(); await flush();
  assert.deepEqual(calls[1], ["admin_user_gigs", { p_user_id: "u-1", p_other_user_id: null, p_limit: 50, p_offset: 0 }]);
  tree = app.render({ id: "u-1" });
  assert.match(textOf(tree), /@Alice posted it/);
  assert.match(textOf(tree), /@Bob sent an offer/);
  assert.match(textOf(tree), /Claim c-9/);
  nodes(tree, (node) => node.type === "input")[0].props.onChange({ target: { value: "bob" } });
  await nodes(app.render({ id: "u-1" }), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.deepEqual(calls[2], ["admin_search_users", { p_query: "bob", p_limit: 5, p_offset: 0 }]);
  assert.deepEqual(calls[3], ["admin_user_gigs", { p_user_id: "u-1", p_other_user_id: "u-2", p_limit: 50, p_offset: 0 }], "the user themselves is never offered as the second user");
  assert.match(textOf(app.render({ id: "u-1" })), /Gigs involving @Alice and @Bob/);
});

test("Admin user page: refused or missing users show a clear message, not a blank record", async () => {
  for (const [code, pattern] of [["42501", /don't have access/], ["P0002", /wasn't found/]]) {
    const app = await component("src/app/admin/users/[id]/page.tsx", "AdminUser", { client: adminRpc({ admin_user_detail: { data: null, error: { code, message: "x" } } }) });
    app.render({ id: "u-1" }); await flush();
    assert.match(textOf(nodes(app.render({ id: "u-1" }), (node) => node.props.role === "alert")[0]), pattern);
  }
});

test("Admin gigs: search sends the text, status and category, and a gig page lists its claims with their own IDs", async () => {
  const calls = [];
  const app = await component("src/app/admin/gigs/page.tsx", "AdminGigs", { client: adminRpc({ admin_search_gigs: { data: [{ id: "g-1", title: "Rake leaves", service_type: "Lawn", status: "active", amount: 50, agreed_amount: null, created_at: "2026-11-02T10:00:00Z", poster_id: "u-1", poster_username: "Alice", helper_id: null, helper_username: null, total_count: 1 }], error: null } }, calls) });
  app.render(); await flush();
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "rake" } });
  nodes(app.render(), (node) => node.type === "select" && node.props.id === "gig-status")[0].props.onChange({ target: { value: "active" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.deepEqual(calls[0], ["admin_search_gigs", { p_query: "rake", p_status: "active", p_service: null, p_limit: 25, p_offset: 0 }]);
  assert.match(textOf(app.render()), /Rake leaves/);

  const detail = { id: "g-1", title: "Rake leaves", description: "Front yard", service_type: "Lawn", status: "completed", amount: 50, agreed_amount: 45, price_type: "negotiable",
    payment_methods: ["cash", "zelle"], agreed_payment_method: "zelle", scheduled_at: null, location_text: "Edmonton", created_at: "2026-11-02T10:00:00Z",
    poster: { id: "u-1", username: "Alice" }, helper: { id: "u-2", username: "Bob" }, requested_helper_id: null,
    claims: [{ id: "c-9", provider_id: "u-2", username: "Bob", state: "selected", offer_amount: 45, payment_method: "zelle", created_at: "2026-11-02T11:00:00Z" }],
    dispute: { id: "d-1", status: "open", settlement_status: "reported" } };
  const page = await component("src/app/admin/gigs/[id]/page.tsx", "AdminGig", { client: adminRpc({ admin_gig_detail: { data: detail, error: null } }) });
  page.render({ id: "g-1" }); await flush();
  const text = textOf(page.render({ id: "g-1" }));
  assert.match(text, /agreed 45 CAD \(Zelle\)/);
  assert.match(text, /Cash, Zelle/);
  assert.match(text, /Claim ID c-9/);
  assert.match(text, /Dispute: reported/);
});

test("Admin frame: only an administrator sees the admin pages; everyone else is told it is not for them", async () => {
  const frame = async (isAdmin) => {
    const app = await component("src/app/admin/layout.tsx", "AdminFrame", { client: adminRpc({ is_esg_admin: { data: isAdmin, error: null } }) });
    app.render({ children: "inside" }); await flush();
    return textOf(app.render({ children: "inside" }));
  };
  assert.match(await frame(true), /inside/);
  assert.doesNotMatch(await frame(false), /inside/);
  assert.match(await frame(false), /administrators only/);
});

test("Admin audit page lists who did what and is read-only", async () => {
  const app = await component("src/app/admin/audit/page.tsx", "AdminAudit", { client: adminRpc({ admin_audit_events: { data: [{ id: 1, admin_id: "a", admin_username: "Owner", action: "user_view", target_type: "user", target_id: "u-1", detail: {}, created_at: "2026-11-03T10:00:00Z", total_count: 1 }], error: null } }) });
  app.render(); await flush();
  assert.match(textOf(app.render()), /@Owner Opened a user · user u-1/);
  assert.equal(nodes(app.render(), (node) => node.type === "button").filter((node) => !/Previous|Next/.test(textOf(node))).length, 0);
});

test("forgot-password: a code that was already used by an earlier send, which signed the person in, carries on instead of saying it expired", async () => {
  const { app, destinations } = await codeStep({ auth: {
    resetPasswordForEmail: async () => ({ error: null }),
    verifyOtp: async () => ({ error: { code: "otp_expired", message: "Token has expired or is invalid" } }),
    getSession: async () => ({ data: { session: { user: { email: "Person@Example.com" } } } }),
  } });
  nodes(app.render(), (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "12345678" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(destinations, ["/auth/reset-password"]);
  assert.equal(nodes(app.render(), (node) => node.props.role === "alert").length, 0);
  assert.equal(button(app.render(), "Verifying…").props.disabled, true, "stays locked until the next page replaces it, so it cannot be sent again");
});

test("forgot-password: a wrong code still fails when someone ELSE is signed in on this device", async () => {
  const { app, destinations } = await codeStep({ auth: {
    resetPasswordForEmail: async () => ({ error: null }),
    verifyOtp: async () => ({ error: { code: "otp_expired", message: "Token has expired or is invalid" } }),
    getSession: async () => ({ data: { session: { user: { email: "someone-else@example.com" } } } }),
  } });
  nodes(app.render(), (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "12345678" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(destinations, []);
  assert.equal(String(nodes(app.render(), (node) => node.props.role === "alert")[0].props.children), "Verification code expired.");
});

// ===========================================================================
// ESG-OPS-001 sections 14-17: dashboard and category analytics
// ===========================================================================
test("Dashboard maths: a zero denominator is N/A, percentages have one decimal, times are readable, completion counts final outcomes only", () => {
  const lib = analyticsLib;
  assert.equal(lib.percent(0, 0), "N/A");
  assert.equal(lib.percent(1, 3), "33.3%");
  assert.equal(lib.percent(5, 5), "100.0%");
  assert.equal(lib.average(7, 0), "N/A");
  assert.equal(lib.average(7, 2), "3.5");
  assert.equal(lib.formatDuration(null), "N/A");
  assert.equal(lib.formatDuration(45), "45 sec");
  assert.equal(lib.formatDuration(1800), "30 min");
  assert.equal(lib.formatDuration(7200), "2 hours");
  assert.equal(lib.formatDuration(259200), "3 days");
  assert.equal(lib.completionRate({ completed: 3, cancelled: 1, disputed: 9, active: 20 }), "75.0%", "open and disputed gigs are outside the rate");
  assert.equal(lib.completionRate({ active: 4 }), "N/A");
  assert.equal(lib.barWidth(0, 10), 0);
  assert.equal(lib.barWidth(1, 1000), 2, "a non-zero count is always visible");
  assert.equal(lib.barWidth(10, 10), 100);
  const rows = [{ id: "c1", name: "B", count: 0 }, { id: "c2", name: "A", count: 2 }, { id: "c3", name: "C", count: 5 }];
  assert.deepEqual(lib.visibleCategories(rows, false, "order").map((row) => row.id), ["c2", "c3"]);
  assert.deepEqual(lib.visibleCategories(rows, true, "count").map((row) => row.id), ["c3", "c2", "c1"]);
  assert.equal(lib.moneyText(1500, "CAD"), "1,500 CAD");
  assert.equal(lib.moneyText(null, "CAD"), "—");
});

const dashboardData = (market = "all") => ({
  basis: { timezone: "America/Edmonton", from: "2026-12-20", to: "2026-12-26", market, as_of: "2026-12-26T18:00:00Z" },
  users: { registered_total: 40, new_in_period: 6, active_in_period: 11, suspended: null },
  gigs: { posted: 10, posted_public: 8, posted_direct: 2, fixed_price: 6, negotiable: 4, by_status: { completed: 3, cancelled: 1, active: 4, disputed: 2 } },
  flow: { active_now: 9, in_progress_now: 2, claims_in_period: 14, disputes_opened_in_period: 2, cohort_claimed: 7, cohort_claims: 15, cohort_matched_now: 4, cohort_ever_matched: 5,
    cohort_with_dispute: 2, first_claim_seconds_median: 5400, first_claim_seconds_average: 7200 },
  trend: [{ date: "2026-12-25", gigs: 3, claims: 5 }, { date: "2026-12-26", gigs: 0, claims: 0 }],
  finance: [{ market: "edmonton", currency: "CAD", posted: 8, posted_total: 800, agreed: 3, agreed_total: 270, paid_reports: 0, paid_total: null, received_reports: 0, received_total: null },
    { market: "bay_area", currency: "USD", posted: 2, posted_total: 300, agreed: 0, agreed_total: null, paid_reports: 1, paid_total: 120, received_reports: 0, received_total: null }],
});
const categoryData = () => ({ basis: dashboardData().basis, metric: "posted", categories: [{ id: "c1", name: "Home Cleaning", count: 6 }, { id: "c2", name: "Handyman", count: 0 }], unclassified: 4, total: 10 });

test("Admin dashboard: asks for the chosen period and market, states its basis, and shows N/A, not zero, where something is not measured", async () => {
  const calls = [];
  const client = adminRpc({ admin_dashboard: { data: dashboardData(), error: null }, admin_category_analytics: { data: categoryData(), error: null } }, calls);
  const app = await component("src/app/admin/dashboard/page.tsx", "AdminDashboard", { client, mocks: { "@/components/CategoryBars": { default: "category-bars" } } });
  app.render(); await flush();
  assert.deepEqual(calls.map(([name, args]) => [name, args.p_period, args.p_market]), [["admin_dashboard", "7d", "all"], ["admin_category_analytics", "7d", "all"]]);
  const text = textOf(app.render());
  assert.match(text, /dates inclusive, America\/Edmonton time/);
  assert.match(text, /All markets are reported on Edmonton time/);
  assert.match(text, /Suspended\s*N\/A/, "suspension is not recorded, so it is N/A and not 0");
  assert.match(text, /Completion rate\s*75\.0%/);
  assert.match(text, /Time to first offer\s*1\.5 hours/);
  assert.match(text, /800 CAD/);
  assert.match(text, /300 USD/);
  assert.doesNotMatch(text, /1,?100 /, "currencies are never added together");
  assert.match(text, /No reports/, "no payment report is not a zero payment");
  const bars = nodes(app.render(), (node) => node.type === "category-bars")[0];
  assert.equal(bars.props.unclassified, 4);
  assert.equal(bars.props.total, 10);
});

test("Admin dashboard: changing market or measure asks again; a failed load shows an error instead of zeros; a custom range waits for both dates", async () => {
  const calls = [];
  const client = adminRpc({ admin_dashboard: { data: dashboardData("edmonton"), error: null }, admin_category_analytics: { data: categoryData(), error: null } }, calls);
  const app = await component("src/app/admin/dashboard/page.tsx", "AdminDashboard", { client, mocks: { "@/components/CategoryBars": { default: "category-bars" } } });
  app.render(); await flush();
  nodes(app.render(), (node) => node.type === "select" && textOf(node).includes("Edmonton"))[0].props.onChange({ target: { value: "edmonton" } });
  app.render(); await flush();
  assert.equal(calls.at(-2)[1].p_market, "edmonton");
  nodes(app.render(), (node) => node.type === "select" && textOf(node).includes("Completed"))[0].props.onChange({ target: { value: "completed" } });
  app.render(); await flush();
  assert.equal(calls.at(-1)[1].p_metric, "completed");
  const before = calls.length;
  nodes(app.render(), (node) => node.type === "select" && textOf(node).includes("Custom"))[0].props.onChange({ target: { value: "custom" } });
  app.render(); await flush();
  assert.equal(calls.length, before, "no request until both dates are chosen");
  assert.match(textOf(app.render()), /Choose a start date and an end date/);

  const broken = await component("src/app/admin/dashboard/page.tsx", "AdminDashboard", { client: adminRpc({ admin_dashboard: { data: null, error: { code: "42501" } }, admin_category_analytics: { data: null, error: { code: "42501" } } }), mocks: { "@/components/CategoryBars": { default: "category-bars" } } });
  broken.render(); await flush();
  assert.match(textOf(nodes(broken.render(), (node) => node.props.role === "alert")[0]), /don't have access/);
  assert.doesNotMatch(textOf(broken.render()), /Registered/);
});

// ===========================================================================
// ESG-OPS-001 section 12: safety reports
// ===========================================================================
test("Safety lib: a reason is required, 'something else' needs a few words, closing needs an outcome and a reason", () => {
  assert.equal(safetyLib.reportProblem("", ""), "Choose a reason.");
  assert.equal(safetyLib.reportProblem("harassment", ""), null, "details are optional for a named reason");
  assert.match(safetyLib.reportProblem("other", "abc"), /little about what happened/);
  assert.match(safetyLib.reportProblem("harassment", "x".repeat(1001)), /1000 characters/);
  assert.equal(safetyLib.closeProblem("", "because"), "Choose an outcome.");
  assert.match(safetyLib.closeProblem("no_action", "  ok "), /reason for closing/);
  assert.equal(safetyLib.closeProblem("unfounded", "Nothing found in the chat"), null);
  assert.equal(safetyLib.outcomeLabel("action_taken"), "Action taken (recorded)");
});

test("Report: sends the reason and details for the person or gig, thanks the reporter, and never sends twice; a refusal shows why", async () => {
  const calls = [];
  async function open(result) {
    const client = adminRpc({ submit_safety_report: result }, calls);
    const app = await component("src/components/ReportButton.tsx", "ReportButton", { client });
    const props = { targetType: "user", targetId: "u-2", label: "Report @Bob" };
    app.render(props);
    await button(app.render(props), "Report @Bob").props.onClick();
    return { app, props };
  }
  const { app, props } = await open({ data: "r-1", error: null });
  const form = () => nodes(app.render(props), (node) => node.type === "form")[0];
  await form().props.onSubmit({ preventDefault() {} });
  assert.match(textOf(app.render(props)), /Choose a reason/);
  assert.equal(calls.length, 0, "nothing is sent without a reason");
  radioLabel(app.render(props), "Something else").props.onChange();
  nodes(app.render(props), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "no" } });
  await form().props.onSubmit({ preventDefault() {} });
  assert.match(textOf(app.render(props)), /little about what happened/);
  radioLabel(app.render(props), "Harassment or abuse").props.onChange();
  nodes(app.render(props), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  Kept messaging me  " } });
  await Promise.all([form().props.onSubmit({ preventDefault() {} }), form().props.onSubmit({ preventDefault() {} })]); await flush();
  assert.deepEqual(calls, [["submit_safety_report", { p_target_type: "user", p_target_id: "u-2", p_reason: "harassment", p_details: "Kept messaging me" }]]);
  assert.match(textOf(app.render(props)), /Thank you\. Your report was sent/);
  assert.equal(button(app.render(props), "Report @Bob"), undefined, "the form is gone once it is sent");

  calls.length = 0;
  const refused = await open({ data: null, error: { code: "P0001", message: "You have already reported this. We are looking into it." } });
  radioLabel(refused.app.render(refused.props), "Fraud or scam").props.onChange();
  await nodes(refused.app.render(refused.props), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  assert.match(textOf(nodes(refused.app.render(refused.props), (node) => node.props.role === "alert")[0]), /already reported this/);
});

const reportRow = (fields = {}) => ({ id: "r-1", target_type: "user", reason: "harassment", priority: "high", status: "open", outcome: null,
  created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:00Z", reporter_username: "Alice", target_label: "@Bob", total_count: 1, open_count: 3, ...fields });

test("Admin safety queue: filters ask the server, the open count is shown, a failed load says so", async () => {
  const calls = [];
  const client = adminRpc({ admin_safety_reports: { data: [reportRow()], error: null } }, calls);
  const app = await component("src/app/admin/safety/page.tsx", "AdminSafety", { client, mocks: { "@/components/AdminPager": { default: "pager" } } });
  app.render(); await flush();
  assert.deepEqual(calls[0], ["admin_safety_reports", { p_status: null, p_priority: null, p_type: null, p_limit: 25, p_offset: 0 }]);
  let text = textOf(app.render());
  assert.match(text, /3 not yet closed/);
  assert.match(text, /Member: @Bob/);
  assert.match(text, /Harassment or abuse/);
  nodes(app.render(), (node) => node.type === "select" && textOf(node).includes("In review"))[0].props.onChange({ target: { value: "in_review" } });
  app.render(); await flush();
  assert.equal(calls.at(-1)[1].p_status, "in_review");
  const broken = await component("src/app/admin/safety/page.tsx", "AdminSafety", { client: adminRpc({ admin_safety_reports: { data: null, error: { code: "500" } } }), mocks: { "@/components/AdminPager": { default: "pager" } } });
  broken.render(); await flush();
  assert.match(textOf(nodes(broken.render(), (node) => node.props.role === "alert")[0]), /Couldn't load/);
});

const reportDetail = (fields = {}) => ({ id: "r-1", target_type: "gig", reason: "fraud_scam", details: "Asked to pay first", priority: "normal", status: "open", outcome: null,
  created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:00:00Z", closed_at: null, closed_by: null, snapshot: { title: "Fix sink" },
  reporter: { id: "u-1", username: "Alice" }, target_user: null, target_gig: { id: "g-1", title: "Fix sink", status: "active" },
  events: [{ id: 1, event: "submitted", note: null, actor: "Alice", created_at: "2026-12-20T10:00:00Z" }], ...fields });

test("Admin safety report: saves with the copy it was read from, needs a reason to close and to read messages, and a closed report has no controls", async () => {
  const calls = [];
  const client = adminRpc({
    admin_safety_report: { data: reportDetail(), error: null },
    admin_safety_update: { data: "2026-12-20T11:00:00Z", error: null },
    admin_safety_close: { data: null, error: null },
    admin_safety_evidence: { data: [{ id: "m-1", sender_username: "Bob", body: "pay me first", created_at: "2026-12-19T10:00:00Z" }], error: null },
  }, calls);
  const app = await component("src/app/admin/safety/[id]/page.tsx", "AdminSafetyReport", { client, globals: { window: { confirm: () => true } } });
  const props = { id: "r-1" };
  app.render(props); await flush();
  assert.match(textOf(app.render(props)), /recorded in the audit log/);
  assert.match(textOf(app.render(props)), /Asked to pay first/);

  nodes(app.render(props), (node) => node.type === "select" && textOf(node).includes("Urgent"))[0].props.onChange({ target: { value: "urgent" } });
  await button(app.render(props), "Start review").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_safety_update"), ["admin_safety_update",
    { p_id: "r-1", p_expected_updated_at: "2026-12-20T10:00:00Z", p_priority: "urgent", p_status: "in_review", p_note: null }]);
  app.render(props); await flush(); // the reload that follows a save settles first

  await button(app.render(props), "Close report").props.onClick();
  assert.match(textOf(app.render(props)), /Choose an outcome/);
  assert.equal(calls.some(([name]) => name === "admin_safety_close"), false);

  await button(app.render(props), "Show messages").props.onClick();
  assert.match(textOf(app.render(props)), /Write why you need to read these messages/);
  assert.equal(calls.some(([name]) => name === "admin_safety_evidence"), false, "no purpose, no messages");
  nodes(app.render(props), (node) => node.type === "textarea" && node.props.id === "purpose")[0].props.onChange({ target: { value: "Checking the payment claim" } });
  await button(app.render(props), "Show messages").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_safety_evidence"), ["admin_safety_evidence", { p_id: "r-1", p_purpose: "Checking the payment claim" }]);
  assert.match(textOf(app.render(props)), /pay me first/);

  const done = await component("src/app/admin/safety/[id]/page.tsx", "AdminSafetyReport", { client: adminRpc({ admin_safety_report: { data: reportDetail({ status: "closed", outcome: "no_action", closed_by: "Carl" }), error: null } }) });
  done.render(props); await flush();
  assert.equal(button(done.render(props), "Close report"), undefined);
  assert.equal(button(done.render(props), "Save"), undefined);
  assert.match(textOf(done.render(props)), /No action needed by @Carl/);
});

test("ESG-OPS-001: migration 0051 limits safety reports to the right people, keeps the trail append-only, and logs evidence access", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000051_safety_reports.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_safety_reports", "admin_safety_report", "admin_safety_update", "admin_safety_close", "admin_safety_evidence"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /require_admin\(\)/, name);
    assert.match(body, /security definer/i, name);
  }
  const submit = code.slice(code.indexOf("create function public.submit_safety_report(")).split(/\n\$\$;/)[0];
  assert.match(submit, /auth\.uid\(\)/);
  assert.match(submit, /You cannot report yourself/);
  assert.match(code, /alter table public\.safety_reports enable row level security/);
  assert.match(code, /revoke all on public\.safety_reports, public\.safety_report_events from anon, authenticated/);
  assert.match(code, /before update or delete on public\.safety_report_events/);
  assert.match(code, /before truncate on public\.safety_report_events/);
  const evidence = code.slice(code.indexOf("create function public.admin_safety_evidence(")).split(/\n\$\$;/)[0];
  assert.ok(evidence.indexOf("admin_log(") < evidence.indexOf("return query"), "access is logged before any message is returned");
  assert.match(code, /for update;[\s\S]*updated_at is distinct from p_expected_updated_at/, "stale copies are refused");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// Forgot password: the reset has to be finished (team decision, option B)
// ===========================================================================
const memoryStore = () => { const data = new Map(); return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) }; };

test("Reset: a verified code marks the reset unfinished; setting the password clears it", async () => {
  const store = memoryStore();
  globalThis.localStorage = store;
  try {
    const { destinations } = await codeStep({ auth: { resetPasswordForEmail: async () => ({ error: null }), verifyOtp: async () => ({ error: null }) } });
    assert.equal(destinations.length, 0, "not marked before the code is typed");
    assert.equal(resetPendingLib.resetPending(store), false);
    const { app, destinations: moved } = await codeStep({ auth: { resetPasswordForEmail: async () => ({ error: null }), verifyOtp: async () => ({ error: null }) } });
    nodes(app.render(), (node) => node.props.id === "recovery-code")[0].props.onChange({ target: { value: "12345678" } });
    await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.deepEqual(moved, ["/auth/reset-password"]);
    assert.equal(resetPendingLib.resetPending(store), true);

    const page = await recoveryPage({ client: { auth: { getSession: async () => ({ data: { session: { user: { id: "u" } } }, error: null }), updateUser: async () => ({ error: null }), signOut: async () => ({ error: null }) } } });
    page.render(); await flush();
    nodes(page.render(), (node) => node.props.id === "new-password")[0].props.onChange({ target: { value: "Brand-new-pass1" } });
    nodes(page.render(), (node) => node.props.id === "confirm-password")[0].props.onChange({ target: { value: "Brand-new-pass1" } });
    await recoveryForm(page.render()).props.onSubmit({ preventDefault() {} });
    assert.equal(resetPendingLib.resetPending(store), false, "finished, so nothing is left to enforce");
  } finally { delete globalThis.localStorage; }
});

test("Reset: leaving the reset page without a new password signs the person out; the reset page itself does not", async () => {
  const store = memoryStore();
  const signedOut = [];
  const supabase = { auth: { signOut: async () => { signedOut.push(1); return { error: null }; } } };
  assert.equal(await resetPendingLib.endUnfinishedReset(supabase, "/", store), false, "nothing pending, nobody is signed out");
  resetPendingLib.markResetPending(store);
  assert.equal(await resetPendingLib.endUnfinishedReset(supabase, "/auth/reset-password", store), false);
  assert.equal(signedOut.length, 0);
  assert.equal(await resetPendingLib.endUnfinishedReset(supabase, "/", store), true);
  assert.equal(signedOut.length, 1);
  assert.equal(resetPendingLib.resetPending(store), false);
  assert.equal(await resetPendingLib.endUnfinishedReset(supabase, "/gigs", store), false, "only once");

  resetPendingLib.markResetPending(store);
  const failing = { auth: { signOut: async () => ({ error: { message: "offline" } }) } };
  assert.equal(await resetPendingLib.endUnfinishedReset(failing, "/", store), false);
  assert.equal(resetPendingLib.resetPending(store), true, "kept so the next page tries again");
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(resetPendingLib.resetPending(blocked), false, "blocked storage never breaks the page");
});

// ===========================================================================
// ESG-OPS-001 section 11: notifications and notices
// ===========================================================================
const GIG_ID = "12345678-1234-1234-1234-123456789012";
const noticeRow = (fields = {}) => ({ id: "n-1", recipient_username: "Alice", type: "admin_announcement", message: "Notice from ESG: hello", gig_id: null, announcement_id: "a-1", read: false, created_at: "2026-12-20T10:00:00Z", total_count: 1, ...fields });

test("Notices: preview shows exactly who gets it, sending uses one notice id and the previewed head count, a changed ID needs a new preview", async () => {
  const calls = [];
  const client = adminRpc({
    admin_notifications: { data: [noticeRow()], error: null },
    admin_announcement_audience: { data: [{ user_id: "u-1", username: "Alice", role: "posted the gig" }, { user_id: "u-2", username: "Bob", role: "sent an offer" }], error: null },
    admin_send_announcement: { data: 2, error: null },
  }, calls);
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client, globals: { window: { confirm: () => true } }, mocks: { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams(`audience=gig&id=${GIG_ID}`) } } });
  app.render(); await flush();
  assert.match(textOf(app.render()), /@Alice · ESG notice · not read yet/);
  assert.match(textOf(app.render()), /not proof the member received or read it/);
  assert.equal(nodes(app.render(), (node) => node.type === "input")[0].props.value, GIG_ID, "the gig page link pre-fills the ID");

  await button(app.render(), "Preview who gets it").props.onClick();
  assert.match(textOf(app.render()), /Write the notice/);
  assert.equal(calls.some(([name]) => name === "admin_announcement_audience"), false);
  nodes(app.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  The gig was removed.  " } });
  await button(app.render(), "Preview who gets it").props.onClick(); await flush();
  let text = textOf(app.render());
  assert.match(text, /2 people get this/);
  assert.match(text, /Notice from ESG: The gig was removed\./);
  assert.match(text, /@Bob \(sent an offer\)/);

  await button(app.render(), "Send to 2 people").props.onClick(); await flush();
  const send = calls.find(([name]) => name === "admin_send_announcement");
  assert.equal(send[1].p_audience_type, "gig");
  assert.equal(send[1].p_target_id, GIG_ID);
  assert.equal(send[1].p_message, "The gig was removed.");
  assert.equal(send[1].p_expected_count, 2);
  assert.match(send[1].p_id, /^[0-9a-f-]{36}$/);
  assert.match(textOf(app.render()), /Sent to 2 people/);
  assert.equal(button(app.render(), "Send to 2 people"), undefined, "the preview is gone after sending");
  assert.ok(calls.filter(([name]) => name === "admin_notifications").length >= 2, "the list reloads");
});

test("Notices: a bad ID or an empty audience never sends; a refusal from the server is shown", async () => {
  const calls = [];
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client: adminRpc({
    admin_notifications: { data: [], error: null },
    admin_announcement_audience: { data: [], error: null },
    admin_send_announcement: { data: null, error: { code: "22023", message: "The audience changed since you previewed it. Preview it again." } },
  }, calls), mocks: { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams("") } } });
  app.render(); await flush();
  nodes(app.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Hello" } });
  await button(app.render(), "Preview who gets it").props.onClick();
  assert.match(textOf(app.render()), /Paste the Gig ID/);
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: GIG_ID } });
  await button(app.render(), "Preview who gets it").props.onClick(); await flush();
  assert.match(textOf(app.render()), /No one would receive this notice/);
  assert.equal(calls.some(([name]) => name === "admin_send_announcement"), false);
});

test("ESG-OPS-001: migration 0052 limits notices to administrators, keeps them idempotent and audited, and has no all-member broadcast", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000052_admin_notifications.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_announcement_audience", "admin_send_announcement", "admin_notifications"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /require_admin\(\)/, name);
    assert.match(body, /security definer/i, name);
  }
  const send = code.slice(code.indexOf("create function public.admin_send_announcement(")).split(/\n\$\$;/)[0];
  assert.match(send, /on conflict \(id\) do nothing/, "the same notice id is never sent twice");
  assert.match(send, /p_expected_count is distinct from v_count/, "the audience must match the preview");
  assert.match(send, /v_count > 50/);
  assert.match(send, /admin_log\('announcement_send'/);
  assert.doesNotMatch(code, /audience_type in \([^)]*'all'/, "no all-member audience");
  assert.match(code, /enable row level security/);
  assert.match(code, /before update or delete on public\.admin_announcements/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// ESG-OPS-001 5.2 / 5.3 / 6.2: write actions
// ===========================================================================
test("Admin action: needs a written reason and a confirmation, runs once, keeps the box open with the server's refusal", async () => {
  const runs = [];
  let outcome = "This member was changed by someone else. Reload and try again.";
  const app = await component("src/components/AdminReasonAction.tsx", "AdminReasonAction", { globals: { window: { confirm: () => true } } });
  const props = { label: "Suspend account", run: async (reason) => { runs.push(reason); return outcome; } };
  app.render(props);
  nodes(app.render(props), (node) => node.type === "button" && textOf(node) === "Suspend account")[0].props.onClick();
  const submit = () => nodes(app.render(props), (node) => node.type === "button" && textOf(node) === "Suspend account")[0];
  await submit().props.onClick();
  assert.match(textOf(app.render(props)), /Write the reason/);
  assert.equal(runs.length, 0);
  nodes(app.render(props), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  Harassing members  " } });
  const tap = submit().props.onClick;
  await Promise.all([tap(), tap()]); await flush();
  assert.deepEqual(runs, ["Harassing members"], "one run, trimmed reason");
  assert.match(textOf(nodes(app.render(props), (node) => node.props.role === "alert")[0]), /changed by someone else/);
  assert.equal(nodes(app.render(props), (node) => node.type === "textarea")[0].props.value, "  Harassing members  ", "what was typed is kept");
  outcome = null;
  await submit().props.onClick(); await flush();
  assert.equal(nodes(app.render(props), (node) => node.type === "textarea").length, 0, "closes after success");
});

test("Admin user controls: send the state the screen showed, so a stale screen is refused; administrators cannot be suspended", async () => {
  const calls = [];
  const controls = (fields = {}) => ({ posting_restricted_at: null, suspended_at: null, is_admin: false, open_gigs: 2, history: [{ action: "restrict_posting", reason: "Spam", admin: "Owner", created_at: "2026-12-01T10:00:00Z" }], ...fields });
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const app = await component("src/components/AdminUserControls.tsx", "AdminUserControls", { client: adminRpc({ admin_user_controls: { data: controls(), error: null }, admin_set_suspension: { data: null, error: null }, admin_set_posting_restriction: { data: null, error: null } }, calls), mocks });
  const props = { userId: "u-1" };
  app.render(props); await flush();
  const text = textOf(app.render(props));
  assert.match(text, /Posting:\s*Allowed/);
  assert.match(text, /2 open or in-progress gigs involve them/);
  assert.match(text, /Posting restricted by @Owner|Posting restricted/);
  const actions = nodes(app.render(props), (node) => node.type === "reason-action");
  assert.deepEqual(actions.map((node) => node.props.label), ["Restrict posting", "Suspend account"]);
  assert.equal(await actions[1].props.run("Fraud"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_set_suspension"), ["admin_set_suspension", { p_user_id: "u-1", p_suspended: true, p_was_suspended: false, p_reason: "Fraud" }]);
  assert.equal(await actions[0].props.run("Too many reports"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_set_posting_restriction")[1], { p_user_id: "u-1", p_restricted: true, p_was_restricted: false, p_reason: "Too many reports" });

  const restricted = await component("src/components/AdminUserControls.tsx", "AdminUserControls", { client: adminRpc({ admin_user_controls: { data: controls({ posting_restricted_at: "2026-12-01T10:00:00Z", suspended_at: "2026-12-02T10:00:00Z" }), error: null } }), mocks });
  restricted.render(props); await flush();
  assert.deepEqual(nodes(restricted.render(props), (node) => node.type === "reason-action").map((node) => node.props.label), ["Restore posting", "Reactivate account"]);
  const admin = await component("src/components/AdminUserControls.tsx", "AdminUserControls", { client: adminRpc({ admin_user_controls: { data: controls({ is_admin: true }), error: null } }), mocks });
  admin.render(props); await flush();
  assert.deepEqual(nodes(admin.render(props), (node) => node.type === "reason-action").map((node) => node.props.label), ["Restrict posting"]);
  assert.match(textOf(admin.render(props)), /Administrators cannot be suspended here/);
  const refused = await component("src/components/AdminUserControls.tsx", "AdminUserControls", { client: adminRpc({ admin_user_controls: { data: null, error: { code: "42501" } } }), mocks });
  refused.render(props); await flush();
  assert.match(textOf(refused.render(props)), /don't have access/);
});

test("Admin gig controls: hide and show carry the visibility the screen saw", async () => {
  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const app = await component("src/components/AdminGigControls.tsx", "AdminGigControls", { client: adminRpc({ admin_gig_controls: { data: { hidden_at: null, history: [] }, error: null }, admin_set_gig_hidden: { data: null, error: { code: "P0001", message: "This gig was changed by someone else. Reload and try again." } } }, calls), mocks });
  const props = { gigId: "g-1" };
  app.render(props); await flush();
  const action = nodes(app.render(props), (node) => node.type === "reason-action")[0];
  assert.equal(action.props.label, "Hide from browse and search");
  assert.match(await action.props.run("Unsafe request"), /changed by someone else/);
  assert.deepEqual(calls.find(([name]) => name === "admin_set_gig_hidden")[1], { p_gig_id: "g-1", p_hidden: true, p_was_hidden: false, p_reason: "Unsafe request" });
  assert.match(textOf(app.render(props)), /Visibility:\s*Visible/);
});

test("ESG-OPS-001: migration 0053 enforces restrictions in the database, checks the state the admin saw, records who and why, and never lets members change the flags", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000053_admin_write_actions.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_user_controls", "admin_gig_controls", "admin_set_posting_restriction", "admin_set_suspension", "admin_set_gig_hidden"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /require_admin\(\)/, name);
    assert.match(body, /security definer/i, name);
  }
  for (const name of ["admin_set_posting_restriction", "admin_set_suspension", "admin_set_gig_hidden"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /for update;/, `${name} locks the row`);
    assert.match(body, /changed by someone else/, `${name} refuses a stale screen`);
    assert.match(body, /char_length\(v_reason\) < 5/, `${name} needs a reason`);
    assert.match(body, /admin_action_events/, `${name} records who and why`);
    assert.match(body, /admin_log\(/, `${name} is audited`);
    assert.match(body, /insert into public\.notifications/, `${name} tells the person`);
  }
  assert.match(code, /An administrator cannot be suspended here/);
  assert.match(code, /You cannot suspend your own account/);
  assert.match(code, /create trigger trg_enforce_poster_rules before insert or update of status on public\.gigs/);
  assert.match(code, /create trigger trg_enforce_claim_rules before insert on public\.claims/);
  assert.match(code, /create trigger trg_enforce_chat_rules before insert on public\.chat_messages/);
  const poster = code.slice(code.indexOf("create function esg_private.enforce_poster_rules")).split(/\n\$\$;/)[0];
  assert.match(poster, /not in \('active', 'saved_non_public'\)/, "drafts and later steps are untouched");
  assert.match(poster, /selected_provider_id is not null then return new/, "a helper accepting a request is not new posting");
  assert.equal((code.match(/and hidden_at is null/g) ?? []).length, 2, "both discovery policies hide hidden gigs");
  assert.doesNotMatch(code, /grant (update|all)[^;]*on public\.(profiles|gigs)/i, "no member write access to the flags");
  assert.match(code, /'suspended', \(select pg_catalog\.count/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// ESG-OPS-001 section 9: admin-assisted posting
// ===========================================================================
const goodDraft = { serviceType: "Cleaning", title: "Clean my flat", description: "Two rooms", amount: "80", priceType: "fixed", scheduledAt: "", location: "Edmonton", methods: ["cash"] };

test("Assisted lib: a draft needs a service, a short description, a real price and an area; labels cover every state", () => {
  assert.equal(assistedLib.draftProblem(goodDraft), null);
  assert.match(assistedLib.draftProblem({ ...goodDraft, serviceType: "" }), /Choose a service/);
  assert.match(assistedLib.draftProblem({ ...goodDraft, description: "x".repeat(101) }), /1-100/);
  assert.match(assistedLib.draftProblem({ ...goodDraft, amount: "0" }), /positive amount/);
  assert.match(assistedLib.draftProblem({ ...goodDraft, amount: "10.505" }), /two decimal/);
  assert.equal(assistedLib.draftProblem({ ...goodDraft, amount: "10.50" }), null);
  assert.match(assistedLib.draftProblem({ ...goodDraft, location: " " }), /general area/);
  assert.match(assistedLib.draftProblem({ ...goodDraft, scheduledAt: "2001-01-01T10:00" }), /future/);
  for (const state of ["pending", "authorized", "rejected", "expired", "published"]) assert.notEqual(assistedLib.stateLabel(state), state);
  assert.equal(assistedLib.methodLabel("poster_in_app"), "Approved by the member in the app");
  assert.equal(assistedLib.localToIso(""), null);
});

test("Assisted new: the member is picked, the request id stays the same for a retry, and success opens the draft", async () => {
  const calls = [], pushed = [];
  const client = adminRpc({ admin_create_assisted_draft: { data: "g-9", error: null } }, calls);
  const mocks = { "@/components/AssistedDraftForm": { default: "draft-form" }, "next/navigation": { useRouter: () => ({ push: (url) => pushed.push(url) }), useSearchParams: () => new URLSearchParams("poster=u-7&name=Alice") } };
  const app = await component("src/app/admin/assisted/new/page.tsx", "NewAssistedDraft", { client, mocks });
  app.render(); await flush();
  assert.match(textOf(app.render()), /For @Alice/);
  const form = () => nodes(app.render(), (node) => node.type === "draft-form")[0];
  assert.equal(await form().props.onSubmit({ ...goodDraft, amount: "80.5" }, "Phoned from her own number"), null);
  assert.equal(await form().props.onSubmit({ ...goodDraft }, "Phoned from her own number"), null);
  const sent = calls.filter(([name]) => name === "admin_create_assisted_draft");
  assert.equal(sent[0][1].p_poster_id, "u-7");
  assert.equal(sent[0][1].p_amount, 80.5);
  assert.equal(sent[0][1].p_scheduled_at, null);
  assert.equal(sent[0][1].p_verification, "Phoned from her own number");
  assert.equal(sent[0][1].p_request_id, sent[1][1].p_request_id, "a retry reuses the request id, so it cannot make two drafts");
  assert.deepEqual(pushed, ["/admin/assisted/g-9", "/admin/assisted/g-9"]);
});

const assistedDetail = (fields = {}) => ({ gig_id: "g-1", status: "draft", service_type: "Cleaning", title: "Clean my flat", description: "Two rooms", amount: 80, price_type: "fixed",
  scheduled_at: "2027-01-10T10:00:00Z", location_text: "Edmonton", payment_methods: ["cash"], poster: { id: "u-1", username: "Alice" }, state: "pending", version: 2,
  pending_since: "2026-12-20T10:00:00Z", expires_at: "2027-01-19T10:00:00Z", authorization_method: null, authorization_reference: null, authorized_at: null, authorized_version: null,
  published_at: null, created_by: "Owner", published_by_admin: null, poster_restricted: false, events: [{ event: "created", version: 1, note: "Verified by phone", actor: "Owner", created_at: "2026-12-20T10:00:00Z" }], ...fields });

test("Assisted draft page: approval is recorded against the version shown, posting appears only once that version is approved, a revision names the version it replaces", async () => {
  const calls = [];
  const mocks = { "@/components/AssistedDraftForm": { default: "draft-form" } };
  const open = async (detail) => {
    const app = await component("src/app/admin/assisted/[id]/page.tsx", "AdminAssistedDraft", { client: adminRpc({ admin_assisted_draft: { data: detail, error: null }, admin_record_authorization: { data: null, error: null }, admin_update_assisted_draft: { data: 3, error: null }, admin_publish_assisted_draft: { data: null, error: null } }, calls), mocks, globals: { window: { confirm: () => true } } });
    app.render({ id: "g-1" }); await flush();
    return app;
  };
  const app = await open(assistedDetail());
  const props = { id: "g-1" };
  let text = textOf(app.render(props));
  assert.match(text, /Waiting for the member · version 2/);
  assert.match(text, /Verified by phone/);
  assert.equal(button(app.render(props), "Post for the member"), undefined, "not approved, so there is nothing to post");
  await button(app.render(props), "Record approval").props.onClick(); await flush();
  assert.equal(calls.some(([name]) => name === "admin_record_authorization"), true, "the server refuses an incomplete approval; the screen just sends what was entered");
  assert.deepEqual(calls.find(([name]) => name === "admin_record_authorization")[1], { p_gig_id: "g-1", p_expected_version: 2, p_method: "", p_reference: "", p_verified: false });

  await button(app.render(props), "Revise the draft").props.onClick();
  const form = nodes(app.render(props), (node) => node.type === "draft-form")[0];
  assert.equal(form.props.initial.amount, "80");
  assert.equal(await form.props.onSubmit({ ...goodDraft, title: "Clean my flat today" }, "Poster asked for today"), null);
  assert.equal(calls.find(([name]) => name === "admin_update_assisted_draft")[1].p_expected_version, 2);

  const ready = await open(assistedDetail({ state: "authorized", authorization_method: "phone", authorization_reference: "Ticket 55", authorized_version: 2 }));
  assert.match(textOf(ready.render(props)), /Approval: Phone call · Ticket 55 · version 2/);
  await button(ready.render(props), "Post for the member").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_publish_assisted_draft")[1], { p_gig_id: "g-1", p_expected_version: 2 });

  const restricted = await open(assistedDetail({ state: "authorized", poster_restricted: true, authorization_method: "phone", authorized_version: 2 }));
  assert.match(textOf(restricted.render(props)), /cannot be posted/);
  const done = await open(assistedDetail({ state: "expired" }));
  assert.equal(button(done.render(props), "Revise the draft"), undefined, "an expired draft stays expired");
  assert.equal(button(done.render(props), "Record approval"), undefined);
});

test("Assisted notice for the member: approval and sending back both carry the version they read; nothing shows for an ordinary gig", async () => {
  const calls = [];
  const make = async (info) => component("src/components/AssistedDraftNotice.tsx", "AssistedDraftNotice", { client: adminRpc({ my_assisted_draft: { data: info, error: null }, authorize_assisted_publish: { data: null, error: null }, reject_assisted_draft: { data: null, error: null } }, calls) });
  const none = await make(null);
  none.render({ gigId: "g-1" }); await flush();
  assert.equal(none.render({ gigId: "g-1" }), null);
  const app = await make({ state: "pending", version: 3, expires_at: "2027-01-19T10:00:00Z" });
  const props = { gigId: "g-1" };
  app.render(props); await flush();
  assert.match(textOf(app.render(props)), /Nothing is posted until you decide/);
  await button(app.render(props), "Approve, and let ESG post it").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "authorize_assisted_publish")[1], { p_gig_id: "g-1", p_version: 3 });
  await button(app.render(props), "Send back for changes").props.onClick();
  nodes(app.render(props), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  Wrong day  " } });
  await button(app.render(props), "Send it back").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "reject_assisted_draft")[1], { p_gig_id: "g-1", p_version: 3, p_comment: "Wrong day" });
});

test("ESG-OPS-001: migration 0054 gates publishing on the approved version, never lets a restricted member's draft be posted, and expires from the clock", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000054_assisted_posting.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_create_assisted_draft", "admin_update_assisted_draft", "admin_record_authorization", "admin_publish_assisted_draft", "admin_assisted_drafts", "admin_assisted_draft"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /require_admin\(\)/, name);
  }
  const publish = code.slice(code.indexOf("create function public.admin_publish_assisted_draft(")).split(/\n\$\$;/)[0];
  assert.match(publish, /v_d\.authorized_version is distinct from v_d\.version/, "approval must be for the current version");
  assert.match(publish, /expired/);
  assert.match(publish, /posting_restricted_at is not null/);
  assert.match(publish, /suspended_at is not null/);
  assert.match(publish, /c\.enabled/, "the service must still be available");
  assert.match(publish, /scheduled_at <= pg_catalog\.now\(\)/);
  const update = code.slice(code.indexOf("create function public.admin_update_assisted_draft(")).split(/\n\$\$;/)[0];
  assert.match(update, /version = version \+ 1/);
  assert.match(update, /authorized_version = null/, "a new version withdraws earlier approval");
  assert.match(code, /interval '7 days'/);
  assert.match(code, /interval '30 days'/);
  assert.match(code, /reminder_sent_at is null/, "one reminder only");
  assert.match(code, /create trigger trg_enforce_assisted_publish before update of status on public\.gigs/);
  assert.match(code, /enable row level security/);
  assert.match(code, /before update or delete on public\.assisted_draft_events/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// ESG-OPS-001 section 13: marketplace settings
// ===========================================================================
const settingsData = () => ({
  categories: [
    { id: "cleaning", name: "Cleaning", enabled: true, gigs: 3, can_enable: false, services: [{ id: "deep", name: "Deep clean", enabled: true, requires_verification: false, can_enable: false }] },
    { id: "taxi", name: "Taxi Rides", enabled: false, gigs: 0, can_enable: false, services: [] },
    { id: "moving", name: "Moving", enabled: false, gigs: 1, can_enable: true, services: [{ id: "van", name: "Van help", enabled: false, requires_verification: true, can_enable: false }] },
  ],
  changes: [{ id: 7, setting: "category", target_name: "Moving", old_enabled: true, new_enabled: false, reason: "Safety review", effective_at: "2026-12-20T10:00:00Z", rollback_of: null, admin: "Owner", can_rollback: true }],
});

test("Admin settings: a service is turned off with the value the screen saw, only what an admin turned off can be turned on, and a change can be undone", async () => {
  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const app = await component("src/app/admin/settings/page.tsx", "AdminSettings", { client: adminRpc({ admin_marketplace_settings: { data: settingsData(), error: null }, admin_set_service_enabled: { data: null, error: null }, admin_rollback_setting_change: { data: null, error: { code: "P0001", message: "A later change exists for this service. Undo that one first." } } }, calls), mocks });
  app.render(); await flush();
  const text = textOf(app.render());
  assert.match(text, /Recorded in the audit log|recorded in the audit log/);
  assert.match(text, /Moving turned off by @Owner/);
  assert.match(text, /Notification templates:\s*not editable yet/);
  assert.match(text, /3 gigs so far/);
  const labels = nodes(app.render(), (node) => node.type === "reason-action").map((node) => node.props.label);
  assert.deepEqual(labels, ["Turn off Cleaning", "Turn off Deep clean", "Turn on Moving", "Undo this change"],
    "no switch for Taxi (off in the catalog) or for a service that needs verification");
  const actions = nodes(app.render(), (node) => node.type === "reason-action");
  assert.equal(await actions[0].props.run("Seasonal pause"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_set_service_enabled")[1], { p_setting: "category", p_target_id: "cleaning", p_enabled: false, p_was_enabled: true, p_reason: "Seasonal pause" });
  await actions[2].props.run("Reviewed again");
  assert.deepEqual(calls.filter(([name]) => name === "admin_set_service_enabled")[1][1], { p_setting: "category", p_target_id: "moving", p_enabled: true, p_was_enabled: false, p_reason: "Reviewed again" });
  assert.match(await actions[3].props.run("Mistake"), /later change exists/);
  assert.deepEqual(calls.find(([name]) => name === "admin_rollback_setting_change")[1], { p_change_id: 7, p_reason: "Mistake" });
});

test("ESG-OPS-001: migration 0055 only flips availability, never deletes, checks the value seen, and refuses to enable what the catalog turned off", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000055_marketplace_settings.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_marketplace_settings", "admin_set_service_enabled", "admin_rollback_setting_change"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /require_admin\(\)/, name);
    assert.match(body, /security definer/i, name);
  }
  const set = code.slice(code.indexOf("create function public.admin_set_service_enabled(")).split(/\n\$\$;/)[0];
  assert.match(set, /for update;/);
  assert.match(set, /changed by someone else/);
  assert.match(set, /requires_verification/);
  assert.match(set, /Only a service an administrator switched off/);
  assert.match(set, /char_length\(v_reason\) < 5/);
  const back = code.slice(code.indexOf("create function public.admin_rollback_setting_change(")).split(/\n\$\$;/)[0];
  assert.match(back, /A later change exists/);
  assert.match(back, /already undone/);
  assert.doesNotMatch(code.replace(/create trigger[\s\S]*?;/g, ""), /\bdelete from\b|\bdrop table\b/i);
  assert.doesNotMatch(code, /update public\.(service_categories|services) set (name|id|category_id|sort_order)/, "only the enabled flag changes");
  assert.match(code, /before update or delete on public\.admin_setting_changes/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Registration password step: the same password again (set earlier in this sign-up) carries on; a refused password and an expired session say what happened", async () => {
  async function passwordStep(updateUserResult) {
    const store = new Map();
    const client = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
      auth: { updateUser: async () => updateUserResult },
      storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://x.test/p.jpg" } }) }) },
      rpc: async () => ({ error: null }),
    };
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const app = await component("src/app/auth/register/page.tsx", "RegisterInner", { client, storage, globals: { crypto: { randomUUID: () => "uuid" } }, mocks: { "next/navigation": { useRouter: () => ({ replace() {} }) } } });
    app.auth.profile = { ...profile, onboarding_completed_at: null };
    app.render(); await flush();
    nodes(app.render(), (n) => n.type === "input")[0].props.onChange({ target: { value: "Newmember1" } });
    await button(app.render(), "Continue").props.onClick(); await flush();
    const inputs = () => nodes(app.render(), (n) => n.type === "input");
    inputs()[0].props.onChange({ target: { value: "Replacement1!" } });
    inputs()[1].props.onChange({ target: { value: "Replacement1!" } });
    await button(app.render(), "Continue").props.onClick(); await flush();
    return app;
  }
  const heading = (app) => nodes(app.render(), (n) => n.type === "h1").map(textOf)[0];
  const alert = (app) => nodes(app.render(), (n) => n.props.role === "alert").map(textOf)[0];

  const same = await passwordStep({ error: { code: "same_password", message: "New password should be different from the old password." } });
  assert.equal(heading(same), "Profile Photo", "an account that already has this password just moves on");
  const weak = await passwordStep({ error: { code: "weak_password" } });
  assert.equal(heading(weak), "Password");
  assert.match(alert(weak), /stronger password/);
  const expired = await passwordStep({ error: { code: "session_expired" } });
  assert.match(alert(expired), /sign-up session has expired/);
  const other = await passwordStep({ error: { code: "500" } });
  assert.equal(alert(other), "Couldn't set your password. Please try again.");
});

// ===========================================================================
// ESG-OPS-001 3.2: adding a new administrator
// ===========================================================================
const accessData = (fields = {}) => ({ needed: 2, admins: [{ id: "a-1", username: "Owner", since: "2026-11-01T10:00:00Z" }, { id: "a-2", username: "Partner", since: "2026-11-01T10:00:00Z" }],
  requests: [{ id: "r-1", status: "pending", reason: "I run support", created_at: "2026-12-20T10:00:00Z", decided_at: null, applicant: { id: "u-9", username: "Newperson" }, my_decision: null, decisions: [{ admin: "Partner", decision: "approve", note: null, created_at: "2026-12-21T10:00:00Z" }] }], ...fields });

test("Admin access review: an administrator approves or declines for themselves; a decline needs a reason; one approval is shown as one of two", async () => {
  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" }, "@/components/AdminRemoval": { default: "admin-removal" } };
  const app = await component("src/app/admin/admins/page.tsx", "AdminAdmins", { client: adminRpc({ admin_access_requests_list: { data: accessData(), error: null }, admin_decide_access_request: { data: "pending", error: null } }, calls), mocks, globals: { window: { confirm: () => true } } });
  app.render(); await flush();
  const text = textOf(app.render());
  assert.match(text, /@Newperson · Waiting for approvals · 1 of 2 approvals/);
  assert.match(text, /@Partner approved/);
  assert.match(text, /There is no override/);
  await button(app.render(), "Approve").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_decide_access_request")[1], { p_request_id: "r-1", p_approve: true, p_note: null });
  assert.match(textOf(app.render()), /Waiting for the other administrator/);
  const decline = nodes(app.render(), (node) => node.type === "reason-action")[0];
  await decline.props.run("Not needed");
  assert.deepEqual(calls.filter(([name]) => name === "admin_decide_access_request")[1][1], { p_request_id: "r-1", p_approve: false, p_note: "Not needed" });

  const done = await component("src/app/admin/admins/page.tsx", "AdminAdmins", { client: adminRpc({ admin_access_requests_list: { data: accessData({ requests: [{ ...accessData().requests[0], my_decision: "approve" }] }), error: null } }), mocks });
  done.render(); await flush();
  assert.equal(button(done.render(), "Approve"), undefined, "no second vote");
  assert.match(textOf(done.render()), /You approved\. Waiting for the other administrator/);
  const alone = await component("src/app/admin/admins/page.tsx", "AdminAdmins", { client: adminRpc({ admin_access_requests_list: { data: accessData({ admins: [accessData().admins[0]], requests: [] }), error: null } }), mocks });
  alone.render(); await flush();
  assert.match(textOf(alone.render()), /Only one administrator exists/);
});

test("Admin access, applicant side: a request needs a reason; after approval the code is checked with the authenticator first, and only then is access asked for", async () => {
  const calls = [], authCalls = [];
  let status = { status: "none", is_admin: false };
  const client = {
    ...adminRpc({ my_admin_access: { get data() { return status; }, error: null }, request_admin_access: { data: "r-1", error: null }, activate_admin_access: { data: null, error: null } }, calls),
    auth: { mfa: {
      listFactors: async () => ({ data: { totp: [], all: [] } }),
      enroll: async () => ({ data: { id: "f-1", totp: { qr_code: "data:image/svg+xml;base64,AAA", secret: "SECRETKEY" } }, error: null }),
      challengeAndVerify: async (args) => { authCalls.push(args); return { error: null }; },
    } },
  };
  const app = await component("src/app/admin-access/page.tsx", "AdminAccess", { client });
  app.render(); await flush();
  await button(app.render(), "Ask for admin access").props.onClick();
  assert.match(textOf(app.render()), /Say why you need admin access/);
  assert.equal(calls.some(([name]) => name === "request_admin_access"), false);
  nodes(app.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "  I run support  " } });
  await button(app.render(), "Ask for admin access").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "request_admin_access")[1], { p_reason: "I run support" });

  status = { status: "pending", approvals: 1, needed: 2, is_admin: false };
  app.render(); await flush(); app.render(); await flush();
  assert.match(textOf(app.render()), /1 of 2 administrators have approved/);
  assert.match(textOf(app.render()), /no admin access yet/);

  status = { status: "approved", is_admin: false };
  const approved = await component("src/app/admin-access/page.tsx", "AdminAccess", { client });
  approved.render(); await flush(); approved.render(); await flush();
  assert.equal(nodes(approved.render(), (node) => node.type === "img").length, 1, "the authenticator QR code is shown");
  nodes(approved.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "12ab" } });
  await button(approved.render(), "Finish").props.onClick();
  assert.match(textOf(approved.render()), /6-digit code/);
  assert.equal(authCalls.length, 0);
  nodes(approved.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "123456" } });
  await button(approved.render(), "Finish").props.onClick(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(authCalls)), [{ factorId: "f-1", code: "123456" }]);
  assert.equal(calls.some(([name]) => name === "activate_admin_access"), true, "access is asked for only after the code was accepted");
});

test("ESG-OPS-001: migration 0057 needs every administrator's own approval and a multi-factor sign-in, and cannot be approved by the applicant or by link", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000057_admin_access_approval.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const decide = code.slice(code.indexOf("create function public.admin_decide_access_request(")).split(/\n\$\$;/)[0];
  assert.match(decide, /require_admin\(\)/);
  assert.match(decide, /You cannot decide your own request/);
  assert.match(decide, /You already decided this request/);
  assert.match(decide, /for update;/);
  assert.match(decide, /v_approvals >= esg_private\.admin_approvals_needed\(\)/);
  assert.match(code, /greatest\(2, /, "never fewer than two approvals");
  assert.match(code, /unique \(request_id, admin_id\)/, "one vote each");
  assert.match(code, /before update or delete on public\.admin_access_decisions/);
  const activate = code.slice(code.indexOf("create function public.activate_admin_access(")).split(/\n\$\$;/)[0];
  assert.match(activate, /status = 'approved'/);
  assert.match(activate, /auth\.mfa_factors/);
  assert.match(activate, /auth\.jwt\(\) ->> 'aal'/);
  assert.match(activate, /'aal2'/);
  assert.ok(activate.indexOf("aal2") < activate.indexOf("insert into public.esg_admins"), "the multi-factor check comes before access is granted");
  assert.equal((code.match(/insert into public\.esg_admins/g) ?? []).length, 1, "the only way in is the activation function");
  assert.doesNotMatch(code, /delete from public\.esg_admins/, "this feature never removes an administrator");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Readable IDs: admin lists show the ESG-USR reference next to the name, and a missing one is not invented", async () => {
  const users = await component("src/app/admin/users/page.tsx", "AdminUsers", { client: adminRpc({ admin_search_users: { data: [adminUser({ user_reference: "ESG-USR-000125" }), adminUser({ id: "u-2", username: "Bob" })], error: null } }), mocks: { "@/components/AdminPager": { default: "pager" } } });
  nodes(users.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "esg-usr-125" } });
  await nodes(users.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  const text = textOf(users.render());
  assert.match(text, /@Alice\s*ESG-USR-000125/);
  assert.doesNotMatch(text, /@Bob\s*ESG-USR/);
  assert.match(nodes(users.render(), (node) => node.type === "input")[0].props.placeholder, /ESG-USR number/);
});

test("ESG-OPS-001 section 4: migration 0058 numbers from a sequence, never reuses or changes a number, numbers old rows once oldest first, and searches by alias after the admin check", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000058_readable_ids.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /create sequence esg_private\.user_reference_seq as bigint minvalue 1 start 1 no cycle/);
  assert.match(code, /create sequence esg_private\.gig_reference_seq as bigint minvalue 1 start 1 no cycle/);
  assert.match(code, /unique \(reference\)/, "globally unique");
  assert.match(code, /before update or delete on public\.admin_references/, "immutable");
  assert.match(code, /revoke all on public\.admin_references from anon, authenticated/, "members cannot read it");
  assert.match(code, /when p_number < 1000000 then pg_catalog\.lpad\(p_number::text, 6, '0'\) else p_number::text/, "six digits, then it just grows");
  assert.match(code, /order by p\.created_at, p\.id/, "oldest first, deterministic");
  assert.match(code, /order by g\.created_at, g\.id/);
  assert.equal((code.match(/not exists \(select 1 from public\.admin_references x/g) ?? []).length, 2, "the backfill only touches rows with no reference, so it can be re-run");
  assert.match(code, /create trigger trg_assign_user_reference after insert on public\.profiles/);
  assert.match(code, /create trigger trg_assign_gig_reference after insert on public\.gigs/);
  for (const name of ["admin_search_users", "admin_user_detail", "admin_search_gigs", "admin_gig_detail"]) {
    const body = code.slice(code.indexOf(`function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.ok(body.indexOf("require_admin()") > 0, name);
  }
  const search = code.slice(code.indexOf("function public.admin_search_users(")).split(/\n\$\$;/)[0];
  assert.ok(search.indexOf("require_admin()") < search.indexOf("resolve_reference"), "the alias is resolved only after the administrator check");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Post a Gig no longer offers a category an administrator turned off, and moves a turned-off default to the first open one", async () => {
    const client = { from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }), rpc: async () => ({ data: null, error: null }) };
  const ids = { Cleaning: "c01", Other: "c99" };
  const app = await component("src/app/post/page.tsx", "PostGigForm", { client, mocks: { "@/lib/location": { loadJourneyLocation: () => ({ text: "Test city", lat: null, lng: null }) }, "@/lib/services": { categoryIdFor: (name) => ids[name] ?? null, loadDisabledCategoryIds: async () => new Set(["c01"]), SERVICE_TYPES: ["Cleaning", "Other"], SPECIALIZATION_PROMPTS: {} } } });
  app.render(); await flush(); app.render(); await flush();
  const names = nodes(app.render(), (node) => node.type === "selection-chip" && !["Fixed", "Negotiable"].includes(node.props.children)).map((node) => node.props.children);
  assert.equal(names.includes("Cleaning"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(names)), ["Other"]);
  const selected = nodes(app.render(), (node) => node.type === "selection-chip" && node.props.selected && node.props.role === "radio" && names.includes(node.props.children));
  assert.equal(selected[0].props.children, names[0]);
  const lib = await import("../src/lib/services.ts");
  await assert.rejects(lib.loadDisabledCategoryIds({ from: () => ({ select: () => ({ eq: async () => ({ data: null, error: new Error("down") }) }) }) }), /down/);
});

test("Admin gig controls: cancel is offered only for a gig that can be cancelled, and carries the status the screen saw", async () => {
  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const app = await component("src/components/AdminGigControls.tsx", "AdminGigControls", { client: adminRpc({ admin_gig_controls: { data: { hidden_at: null, status: "in_progress", can_cancel: true, history: [] }, error: null }, admin_cancel_gig: { data: null, error: null } }, calls), mocks });
  const props = { gigId: "g-1" };
  app.render(props); await flush();
  const actions = nodes(app.render(props), (node) => node.type === "reason-action");
  assert.deepEqual(actions.map((node) => node.props.label), ["Hide from browse and search", "Cancel this gig"]);
  assert.equal(await actions[1].props.run("Unsafe meeting place"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_cancel_gig")[1], { p_gig_id: "g-1", p_was_status: "in_progress", p_reason: "Unsafe meeting place" });
  const done = await component("src/components/AdminGigControls.tsx", "AdminGigControls", { client: adminRpc({ admin_gig_controls: { data: { hidden_at: null, status: "completed", can_cancel: false, history: [] }, error: null } }), mocks });
  done.render(props); await flush();
  assert.deepEqual(nodes(done.render(props), (node) => node.type === "reason-action").map((node) => node.props.label), ["Hide from browse and search"]);
});

test("Admin profile edit: only the approved fields, a reason is required, the screen's current value travels with the edit, and the history shows redacted values", async () => {
  const calls = [];
  const data = { phone: "5551234567", skills_other_text: "Knitting", services_other_text: null, has_photo: true, skills_has_other: true, services_has_other: false,
    history: [{ field: "phone", before: "••••••••67", after: "••••••••90", reason: "Member asked by phone", admin: "Owner", created_at: "2026-12-20T10:00:00Z" }] };
  const app = await component("src/components/AdminProfileEdit.tsx", "AdminProfileEdit", { client: adminRpc({ admin_profile_fields: { data, error: null }, admin_edit_profile_field: { data: null, error: null } }, calls), globals: { window: { confirm: () => true } } });
  const props = { userId: "u-1" };
  app.render(props); await flush();
  let tree = app.render(props);
  const select = nodes(tree, (node) => node.type === "select")[0];
  assert.deepEqual(nodes(select, (node) => node.type === "option").map((node) => node.props.value), ["phone", "skills_other_text", "services_other_text", "photo_url"]);
  assert.match(textOf(tree), /••••••••67 → ••••••••90/);
  assert.doesNotMatch(textOf(nodes(tree, (node) => node.props["aria-label"] === "Edit history")[0]), /5551234567/, "the history never holds the number itself");
  const [valueInput] = nodes(tree, (node) => node.type === "input");
  valueInput.props.onChange({ target: { value: "5559990000" } });
  await button(app.render(props), "Save change").props.onClick();
  assert.match(textOf(app.render(props)), /Write the reason/);
  nodes(app.render(props), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Member asked by phone" } });
  await button(app.render(props), "Save change").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_edit_profile_field")[1], { p_user_id: "u-1", p_field: "phone", p_new_value: "5559990000", p_was_value: "5551234567", p_reason: "Member asked by phone" });
  select.props.onChange({ target: { value: "services_other_text" } });
  assert.match(textOf(app.render(props)), /has not chosen Other there/);
  assert.equal(button(app.render(props), "Save change"), undefined);
  select.props.onChange({ target: { value: "photo_url" } });
  tree = app.render(props);
  assert.equal(nodes(tree, (node) => node.type === "input").length, 0, "a photo can only be removed, never replaced");
  assert.ok(button(tree, "Remove photo"));
});

test("ESG-OPS-001 5.2 / 6.2: migration 0059 limits editable fields, redacts history, refuses stale or disputed changes and cancels through the status only", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000059_admin_profile_edit_cancel_gig.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const edit = code.slice(code.indexOf("create function public.admin_edit_profile_field(")).split(/\n\$\$;/)[0];
  assert.match(edit, /require_admin\(\)/);
  assert.match(edit, /p_field not in \('phone', 'skills_other_text', 'services_other_text', 'photo_url'\)/);
  assert.doesNotMatch(edit, /username|email/i, "identity fields are not editable here");
  assert.match(edit, /for update;/);
  assert.match(edit, /changed by someone else/);
  assert.match(edit, /A photo can only be removed here/);
  assert.match(edit, /redact_profile_value\(p_field, v_current\)/);
  assert.match(code, /before update or delete on public\.admin_profile_edits/);
  assert.match(code, /'••••••••' \|\| pg_catalog\.right\(p_value, 2\)/, "a phone keeps its last two digits only");
  assert.match(edit, /insert into public\.notifications/);
  const cancel = code.slice(code.indexOf("create function public.admin_cancel_gig(")).split(/\n\$\$;/)[0];
  assert.match(cancel, /require_admin\(\)/);
  assert.match(cancel, /for update;/);
  assert.match(cancel, /v_gig\.status::text is distinct from p_was_status/);
  assert.match(cancel, /from public\.disputes d where d\.gig_id = p_gig_id/);
  assert.match(cancel, /not in \('saved_non_public', 'active', 'in_progress', 'awaiting_payment'\)/);
  assert.match(cancel, /update public\.gigs set status = 'cancelled'/);
  assert.doesNotMatch(cancel, /delete from/, "nothing is deleted");
  assert.match(cancel, /state = 'rejected' where gig_id = p_gig_id and state = 'pending'/);
  assert.match(code, /'cancel_gig'\)\)/, "the action list allows the new action");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

const removalData = (fields = {}) => ({ me: "a-1", requests: [], ...fields });
const removalAdmins = [{ id: "a-1", username: "Owner" }, { id: "a-2", username: "Partner" }, { id: "a-3", username: "Third" }];

test("Remove an administrator: step down for yourself, ask to remove others, vote on open requests but never one about yourself", async () => {
  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const request = (fields = {}) => ({ id: "q-1", status: "pending", reason: "Left the company", created_at: "2026-12-20T10:00:00Z", target: { id: "a-3", username: "Third" }, requested_by: "Partner", my_decision: null, decisions: [{ admin: "Partner", decision: "approve", note: null }], ...fields });
  const app = await component("src/components/AdminRemoval.tsx", "AdminRemoval", { client: adminRpc({ admin_removal_requests_list: { data: removalData({ requests: [request()] }), error: null }, admin_step_down: { data: null, error: null }, admin_request_admin_removal: { data: "q-2", error: null }, admin_decide_removal: { data: "pending", error: null } }, calls), mocks, globals: { window: { confirm: () => true } } });
  const props = { admins: removalAdmins };
  app.render(props); await flush();
  const actions = nodes(app.render(props), (node) => node.type === "reason-action");
  assert.deepEqual(actions.map((node) => node.props.label), ["Step down as administrator", "Ask to remove @Partner", "Decline"], "no removal button for someone who already has an open request");
  assert.equal(await actions[0].props.run("Handing over"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_step_down")[1], { p_reason: "Handing over" });
  await actions[1].props.run("Not active any more");
  assert.deepEqual(calls.find(([name]) => name === "admin_request_admin_removal")[1], { p_target_id: "a-2", p_reason: "Not active any more" });
  await button(app.render(props), "Approve removal").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_decide_removal")[1], { p_request_id: "q-1", p_approve: true, p_note: null });
  await nodes(app.render(props), (node) => node.type === "reason-action").at(-1).props.run("Still needed");
  assert.deepEqual(calls.filter(([name]) => name === "admin_decide_removal")[1][1], { p_request_id: "q-1", p_approve: false, p_note: "Still needed" });

  const aboutMe = await component("src/components/AdminRemoval.tsx", "AdminRemoval", { client: adminRpc({ admin_removal_requests_list: { data: removalData({ requests: [request({ target: { id: "a-1", username: "Owner" } })] }), error: null } }), mocks });
  aboutMe.render(props); await flush();
  assert.equal(button(aboutMe.render(props), "Approve removal"), undefined);
  assert.match(textOf(aboutMe.render(props)), /about you\. You cannot vote/);
  const voted = await component("src/components/AdminRemoval.tsx", "AdminRemoval", { client: adminRpc({ admin_removal_requests_list: { data: removalData({ requests: [request({ my_decision: "approve" })] }), error: null } }), mocks });
  voted.render(props); await flush();
  assert.equal(button(voted.render(props), "Approve removal"), undefined, "no second vote");
  const refused = await component("src/components/AdminRemoval.tsx", "AdminRemoval", { client: adminRpc({ admin_step_down: { data: null, error: { code: "P0001", message: "You are the last administrator, so you cannot step down. Add another administrator first." } }, admin_removal_requests_list: { data: removalData(), error: null } }), mocks });
  refused.render(props); await flush();
  assert.match(await nodes(refused.render(props), (node) => node.type === "reason-action")[0].props.run("Handing over"), /last administrator/);
});

test("ESG-OPS-001 3.1 / AT-22: migration 0060 protects the last administrator in the database, and removal of another needs every other admin and at least two", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000060_remove_administrator.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /create trigger trg_protect_last_admin before delete on public\.esg_admins/);
  assert.match(code, /count\(\*\) from public\.esg_admins\)\s*<= 1 then\s*raise exception 'The last administrator cannot be removed\.'/);
  const step = code.slice(code.indexOf("create function public.admin_step_down(")).split(/\n\$\$;/)[0];
  assert.match(step, /require_admin\(\)/);
  assert.match(step, /last administrator, so you cannot step down/);
  assert.match(step, /remove_admin_role\(v_admin, v_admin/, "it only ever removes the caller");
  const ask = code.slice(code.indexOf("create function public.admin_request_admin_removal(")).split(/\n\$\$;/)[0];
  assert.match(ask, /p_target_id = v_admin/);
  assert.match(ask, /where a\.user_id <> p_target_id\) < 2/, "needs two other administrators");
  const decide = code.slice(code.indexOf("create function public.admin_decide_removal(")).split(/\n\$\$;/)[0];
  assert.match(decide, /require_admin\(\)/);
  assert.match(decide, /You cannot decide a request about yourself/);
  assert.match(decide, /You already decided this request/);
  assert.match(decide, /v_others >= 2 and v_approvals >= v_others/, "every other administrator, and at least two");
  assert.match(decide, /for update;/);
  assert.match(code, /before update or delete on public\.admin_removal_decisions/);
  assert.equal((code.match(/delete from public\.esg_admins/g) ?? []).length, 1, "a single place removes the role");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Readable IDs elsewhere: a notice accepts an ESG-GIG number (resolved by the server), and the lists show references", async () => {
  const calls = [];
  const client = adminRpc({
    admin_notifications: { data: [noticeRow({ recipient_reference: "ESG-USR-000007", gig_reference: "ESG-GIG-000042" })], error: null },
    admin_resolve_reference: { data: GIG_ID, error: null },
    admin_announcement_audience: { data: [{ user_id: "u-1", username: "Alice", role: "posted the gig" }], error: null },
    admin_send_announcement: { data: 1, error: null },
  }, calls);
  const mocks = { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams("") } };
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client, globals: { window: { confirm: () => true } }, mocks });
  app.render(); await flush();
  assert.match(textOf(app.render()), /@Alice \(ESG-USR-000007\).*ESG-GIG-000042/);
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "esg-gig-42" } });
  nodes(app.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Hello" } });
  await button(app.render(), "Preview who gets it").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_resolve_reference")[1], { p_kind: "gig", p_text: "esg-gig-42" });
  assert.equal(calls.find(([name]) => name === "admin_announcement_audience")[1].p_target_id, GIG_ID);
  await button(app.render(), "Send to 1 person").props.onClick(); await flush();
  assert.equal(calls.find(([name]) => name === "admin_send_announcement")[1].p_target_id, GIG_ID, "the resolved UUID is what gets sent");

  const none = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client: adminRpc({ admin_notifications: { data: [], error: null }, admin_resolve_reference: { data: null, error: null } }), mocks });
  none.render(); await flush();
  nodes(none.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "ESG-GIG-999999" } });
  nodes(none.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Hello" } });
  await button(none.render(), "Preview who gets it").props.onClick(); await flush();
  assert.match(textOf(none.render()), /Nothing matches that/);
});

test("ESG-OPS-001 section 4: migration 0061 adds references to the other admin lists and resolves an alias only for administrators", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000061_readable_ids_everywhere.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_safety_reports", "admin_safety_report", "admin_assisted_drafts", "admin_assisted_draft", "admin_notifications", "admin_audit_events", "admin_resolve_reference"]) {
    const body = code.slice(code.indexOf(`function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.ok(body.includes("require_admin()"), `${name} checks for an administrator`);
  }
  const resolve = code.slice(code.indexOf("function public.admin_resolve_reference(")).split(/\n\$\$;/)[0];
  assert.ok(resolve.indexOf("require_admin()") < resolve.indexOf("esg_private.resolve_reference("), "alias resolved after the administrator check");
  assert.match(code, /target_reference text/);
  assert.match(code, /gig_reference text/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

const tpl = (fields = {}) => ({ key: "gig_hidden", label: "Gig hidden from browse", prefix: "Notice from ESG: ", allowed: ["title", "reason"], required: ["title", "reason"], sample: { title: "Sofa move", reason: "Unsafe place" }, version: 2,
  body: 'Notice from ESG: Your gig "{title}" was removed. Reason: {reason}',
  history: [{ version: 2, body: 'Notice from ESG: Your gig "{title}" was removed. Reason: {reason}', reason: "Shorter", rollback_of: null, effective_at: "2026-12-20T10:00:00Z", admin: "Owner" },
    { version: 1, body: 'Notice from ESG: Your gig "{title}" was removed from browse and search. Reason: {reason}', reason: "Original wording", rollback_of: null, effective_at: "2026-12-01T10:00:00Z", admin: null }], ...fields });

test("Notice templates: the wording is checked like the database does, the preview is filled in, a save needs a reason and carries the version the screen saw", async () => {
  const lib = noticeTemplatesLib;
  assert.equal(lib.renderNotice("Notice from ESG: {title} - {reason}", { reason: "{title}", title: "Sofa" }), "Notice from ESG: Sofa - {title}", "typed text is never read as a placeholder");
  const t = tpl();
  assert.equal(lib.templateProblem(t, 'Notice from ESG: "{title}" removed. Reason: {reason}'), null);
  assert.match(lib.templateProblem(t, 'Your gig "{title}" removed. {reason}'), /must start with/);
  assert.match(lib.templateProblem(t, "Notice from ESG: {title} removed {secret} {reason}"), /\{secret\} cannot be used/);
  assert.match(lib.templateProblem(t, "Notice from ESG: {title} removed"), /must keep \{reason\}/);
  assert.match(lib.templateProblem(t, `Notice from ESG: ${"x".repeat(600)} {title} {reason}`), /between 10 and 500/);

  const calls = [];
  const mocks = { "@/components/AdminReasonAction": { default: "reason-action" } };
  const app = await component("src/components/NoticeTemplateCard.tsx", "NoticeTemplateCard", { client: adminRpc({ admin_save_notice_template: { data: 3, error: null }, admin_rollback_notice_template: { data: 3, error: null } }, calls), mocks, globals: { window: { confirm: () => true } } });
  const props = { template: t, onChanged: () => { calls.push(["changed"]); } };
  app.render(props); await flush();
  assert.match(textOf(app.render(props)), /Preview with an exampleNotice from ESG: Your gig "Sofa move" was removed\. Reason: Unsafe place/);
  assert.equal(button(app.render(props), "Save new version"), undefined, "nothing to save until the text changes");
  const [bodyBox] = nodes(app.render(props), (node) => node.type === "textarea");
  bodyBox.props.onChange({ target: { value: "Notice from ESG: {title} removed" } });
  assert.match(textOf(app.render(props)), /must keep \{reason\}/);
  await button(app.render(props), "Save new version").props.onClick();
  assert.equal(calls.some(([name]) => name === "admin_save_notice_template"), false);
  bodyBox.props.onChange({ target: { value: 'Notice from ESG: "{title}" is hidden. Reason: {reason}' } });
  await button(app.render(props), "Save new version").props.onClick();
  assert.match(textOf(app.render(props)), /Write the reason/);
  nodes(app.render(props), (node) => node.type === "textarea")[1].props.onChange({ target: { value: "Clearer wording" } });
  await button(app.render(props), "Save new version").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_save_notice_template")[1], { p_key: "gig_hidden", p_body: 'Notice from ESG: "{title}" is hidden. Reason: {reason}', p_expected_version: 2, p_reason: "Clearer wording" });
  const rollbacks = nodes(app.render(props), (node) => node.type === "reason-action");
  assert.deepEqual(rollbacks.map((node) => node.props.label), ["Roll back to version 1"], "the current version cannot be rolled back to");
  assert.equal(await rollbacks[0].props.run("Old wording was clearer"), null);
  assert.deepEqual(calls.find(([name]) => name === "admin_rollback_notice_template")[1], { p_key: "gig_hidden", p_to_version: 1, p_expected_version: 2, p_reason: "Old wording was clearer" });
});

test("ESG-OPS-001 AT-56: migration 0062 versions templates append-only, validates placeholders, and the sending functions use the templates", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000062_notice_templates.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /before update or delete on public\.notice_template_versions/);
  for (const name of ["admin_notice_templates", "admin_save_notice_template", "admin_rollback_notice_template"]) {
    const body = code.slice(code.indexOf(`function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.ok(body.includes("require_admin()"), name);
  }
  const save = code.slice(code.indexOf("function public.admin_save_notice_template(")).split(/\n\$\$;/)[0];
  assert.match(save, /changed by someone else/);
  assert.match(save, /check_notice_body\(p_key, v_body\)/);
  assert.match(save, /for update;/);
  const check = code.slice(code.indexOf("function esg_private.check_notice_body(")).split(/\n\$\$;/)[0];
  assert.match(check, /cannot be used here/);
  assert.match(check, /must keep/);
  assert.match(code, /order by \(k = 'reason'\), k/, "reason is filled in last");
  const notify = code.slice(code.indexOf("function esg_private.notify_template(")).split(/\n\$\$;/)[0];
  assert.match(notify, /exception when others then\s*raise warning/, "a notice failure never undoes the business action");
  for (const name of ["admin_set_posting_restriction", "admin_set_suspension", "admin_set_gig_hidden", "admin_edit_profile_field", "admin_cancel_gig", "admin_publish_assisted_draft"]) {
    const body = code.slice(code.indexOf(`function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /esg_private\.notify_template\(/, name);
    assert.doesNotMatch(body, /insert into public\.notifications/, `${name} no longer writes the wording itself`);
  }
  const proc = code.slice(code.indexOf("function esg_private.process_assisted_drafts(")).split(/\n\$\$;/)[0];
  assert.doesNotMatch(proc, /insert into public\.notifications/);
  assert.equal((code.match(/Original wording/g) ?? []).length, 11);
  assert.doesNotMatch(code, /pg_catalog\.(position|substring|overlay|extract|trim)\(/, "special-syntax functions cannot be schema-qualified");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// CSV export (ESG-OPS-001 7.4, 19)
// ===========================================================================
test("CSV: cells are quoted, spreadsheet formulas are defanged, and the file carries what it is, its filters and its as-of time", () => {
  const { csvCell, buildCsv, exportFileName } = csvLib;
  assert.equal(csvCell('He said "hi", ok'), '"He said ""hi"", ok"');
  assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(csvCell("=HYPERLINK(\"x\")"), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell("-5 off"), "'-5 off");
  assert.equal(csvCell(-12.5), "-12.5", "a real negative number stays a number");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(0), "0");
  const file = buildCsv([["Report", "Users"], ["Search", "ann"]], ["ESG User ID", "Username"], [["ESG-USR-000001", "Ann"]]);
  assert.equal(file, "\uFEFFReport,Users\r\nSearch,ann\r\n\r\nESG User ID,Username\r\nESG-USR-000001,Ann\r\n");
  assert.equal(exportFileName("esg-users", "2026-12-26T10:00:00Z"), "esg-users-2026-12-26.csv");
});

test("CSV: pages are collected up to the cap, a failure returns no partial file, and a longer result is marked truncated", async () => {
  const { collectPages } = csvLib;
  const page = (n, total) => async (offset) => ({ rows: Array.from({ length: Math.min(n, total - offset) }, (_, i) => offset + i), total, error: null });
  const all = await collectPages(page(100, 250), 100);
  assert.equal(all.rows.length, 250);
  assert.equal(all.truncated, false);
  const capped = await collectPages(page(100, 1000), 100, 300);
  assert.equal(capped.rows.length, 300);
  assert.equal(capped.truncated, true);
  const failing = await collectPages(async (offset) => offset === 0 ? { rows: [1, 2], total: 500, error: null } : { rows: [], total: 0, error: "down" }, 2);
  assert.equal(failing.error, "down");
  assert.equal(failing.rows.length, 0, "no half-finished file");
});

test("Export button: the server records and re-checks the export first, the file carries the server's as-of time, and a refusal produces no file", async () => {
  const calls = [], saved = [];
  class FakeBlob { constructor(parts) { this.text = parts.join(""); } }
  const link = { click() { saved.push({ href: link.href, name: link.download }); }, remove() {} };
  const globals = { Blob: FakeBlob, URL: { createObjectURL: (blob) => { saved.push({ blob }); return "blob:1"; }, revokeObjectURL() {} },
    document: { createElement: () => link, body: { appendChild() {} } } };
  const props = { kind: "users", label: "Export these results (CSV)", fileBase: "esg-users", filters: { query: "ann" },
    collect: async () => ({ meta: [["Report", "Users"]], headers: ["Username"], rows: [["Ann"], ["=EVIL()"]] }) };
  const app = await component("src/components/AdminExportButton.tsx", "AdminExportButton", { client: adminRpc({ admin_log_export: { data: "2026-12-26T10:00:00Z", error: null } }, calls), globals });
  app.render(props);
  await button(app.render(props), "Export these results (CSV)").props.onClick(); await flush();
  assert.deepEqual(calls.find(([name]) => name === "admin_log_export")[1], { p_kind: "users", p_filters: { query: "ann" }, p_rows: 2, p_truncated: false });
  const text = saved.find((entry) => entry.blob).blob.text;
  assert.match(text, /Report,Users\r\nData as of \(UTC\),2026-12-26T10:00:00Z\r\nRows,2\r\n\r\nUsername\r\nAnn\r\n'=EVIL\(\)/);
  assert.equal(saved.find((entry) => entry.name).name, "esg-users-2026-12-26.csv");
  assert.match(textOf(app.render(props)), /Exported 2 rows/);
  assert.match(textOf(app.render(props)), /Leaves out email, phone and addresses/);

  const before = saved.length;
  const denied = await component("src/components/AdminExportButton.tsx", "AdminExportButton", { client: adminRpc({ admin_log_export: { data: null, error: { code: "42501" } } }), globals });
  denied.render(props);
  await button(denied.render(props), "Export these results (CSV)").props.onClick(); await flush();
  assert.match(textOf(denied.render(props)), /don't have access/);
  assert.equal(saved.length, before, "no file when the server refuses");
  const failed = await component("src/components/AdminExportButton.tsx", "AdminExportButton", { client: adminRpc({}), globals });
  const failProps = { ...props, collect: async () => ({ meta: [], headers: [], rows: [], error: "Couldn't load that." }) };
  failed.render(failProps);
  await button(failed.render(failProps), "Export these results (CSV)").props.onClick(); await flush();
  assert.match(textOf(failed.render(failProps)), /Couldn't load that/);
  assert.equal(saved.length, before);
});

test("Users export: reads the searched text page by page, includes the readable ID and UUID, and leaves out email", async () => {
  const calls = [];
  const rowsFor = (n, offset) => Array.from({ length: n }, (_, i) => adminUser({ id: `u-${offset + i}`, username: `User${offset + i}`, user_reference: `ESG-USR-${String(offset + i + 1).padStart(6, "0")}`, total_count: 130 }));
  const client = { rpc: async (name, args) => { calls.push([name, args]); return { data: args.p_limit === 100 ? rowsFor(Math.min(100, 130 - args.p_offset), args.p_offset) : rowsFor(1, 0), error: null }; } };
  const app = await component("src/app/admin/users/page.tsx", "AdminUsers", { client, mocks: { "@/components/AdminPager": { default: "pager" } } });
  nodes(app.render(), (node) => node.type === "input")[0].props.onChange({ target: { value: "user" } });
  await nodes(app.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
  const exportButton = nodes(app.render(), (node) => node.type === "export-button")[0];
  assert.equal(exportButton.props.kind, "users");
  assert.deepEqual(JSON.parse(JSON.stringify(exportButton.props.filters)), { query: "user" });
  const data = await exportButton.props.collect();
  assert.equal(data.rows.length, 130);
  assert.deepEqual(JSON.parse(JSON.stringify(data.headers)), ["ESG User ID", "User UUID", "Username", "Registered (UTC)", "Setup finished", "Gigs posted", "Gigs helped"]);
  assert.equal(data.rows[0][0], "ESG-USR-000001");
  assert.equal(data.rows[0][1], "u-0");
  assert.equal(JSON.stringify(data.rows).includes("@"), false, "no email address in the file");
  assert.deepEqual(calls.filter(([, args]) => args.p_limit === 100).map(([, args]) => args.p_offset), [0, 100]);
  assert.ok(calls.every(([, args]) => args.p_query === "user"), "the same search text as the screen");
});

test("ESG-OPS-001 7.4: migration 0063 records every export for administrators only, and changes nothing else", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000063_admin_export_log.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const body = code.slice(code.indexOf("create function public.admin_log_export(")).split(/\n\$\$;/)[0];
  assert.ok(body.indexOf("require_admin()") > 0 && body.indexOf("require_admin()") < body.indexOf("admin_log("));
  assert.match(body, /p_kind not in \('users', 'gigs', 'user_gigs', 'dashboard_categories', 'dashboard_finance'\)/);
  assert.match(body, /admin_log\('export', 'export', p_kind/);
  assert.doesNotMatch(code, /\b(update|delete from|drop|alter)\b/i);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

// ===========================================================================
// Refused attempts
// ===========================================================================
test("Refusals: only 'not allowed' and 'refused' errors are reported, the page name holds no identifiers, and a broken reporter never breaks the page", () => {
  const { noteRefusal, setRefusalReporter, refusalArea } = refusalsLib;
  const seen = [];
  const stop = setRefusalReporter((area, code, message) => seen.push([area, code, message]));
  noteRefusal({ code: "42501", message: "Not authorized" }, "/admin/users/12345678-1234-1234-1234-123456789012");
  noteRefusal({ code: "P0001", message: "This gig was changed by someone else." }, "/admin/gigs/ABCDEF12-1234-1234-1234-123456789012/");
  noteRefusal({ code: "22023", message: "Write the reason" }, "/admin/users");
  noteRefusal({ code: "P0002", message: "Not found" }, "/admin/users");
  noteRefusal(null, "/admin");
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [["/admin/users/:id", "42501", "Not authorized"], ["/admin/gigs/:id/", "P0001", "This gig was changed by someone else."]]);
  assert.equal(refusalArea("/admin/users?x=<script>"), "/admin/usersxscript");
  stop();
  noteRefusal({ code: "42501" }, "/admin");
  assert.equal(seen.length, 2, "nothing is reported once the frame is gone");
  setRefusalReporter(() => { throw new Error("boom"); });
  assert.doesNotThrow(() => noteRefusal({ code: "42501" }, "/admin"));
  setRefusalReporter(null);
  // adminError reports the refusal it formats, and still returns the same text
  
  const got = [];
  setRefusalReporter((...args) => got.push(args));
  assert.match(adminLib.adminError({ code: "42501", message: "Not authorized" }), /don't have access/);
  assert.equal(got.length, 1);
  setRefusalReporter(null);
});

test("Admin frame: a member who opens the admin area is reported once, and an administrator is not", async () => {
  const calls = [];
  const member = await component("src/app/admin/layout.tsx", "AdminFrame", { client: adminRpc({ is_esg_admin: { data: false, error: null }, log_refused_admin_attempt: { data: true, error: null } }, calls), globals: { window: { location: { pathname: "/admin/audit" } } } });
  member.render({ children: "x" }); await flush(); member.render({ children: "x" }); await flush();
  const logged = calls.filter(([name]) => name === "log_refused_admin_attempt");
  assert.equal(logged.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(logged[0][1])), { p_area: "/admin/audit", p_code: "42501", p_message: "Opened the admin area without admin access" });
  const adminCalls = [];
  const admin = await component("src/app/admin/layout.tsx", "AdminFrame", { client: adminRpc({ is_esg_admin: { data: true, error: null } }, adminCalls), globals: { window: { location: { pathname: "/admin" } } } });
  admin.render({ children: "x" }); await flush();
  assert.equal(adminCalls.some(([name]) => name === "log_refused_admin_attempt"), false);
  const failing = [];
  const unreachable = await component("src/app/admin/layout.tsx", "AdminFrame", { client: adminRpc({ is_esg_admin: { data: null, error: { code: "500" } } }, failing), globals: { window: { location: { pathname: "/admin" } } } });
  unreachable.render({ children: "x" }); await flush();
  assert.equal(failing.some(([name]) => name === "log_refused_admin_attempt"), false, "a network failure is not a refusal");
});

test("ESG-OPS-001 audit: migration 0064 keeps refusals append-only, writes only about the caller, validates and rate-limits, and only administrators read it", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000064_refused_attempts.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /before update or delete on public\.admin_refused_attempts/);
  assert.match(code, /revoke all on public\.admin_refused_attempts from anon, authenticated/);
  const log = code.slice(code.indexOf("create function public.log_refused_admin_attempt(")).split(/\n\$\$;/)[0];
  assert.match(log, /v_me uuid := auth\.uid\(\)/);
  assert.match(log, /values \(v_me, exists/, "the user id always comes from the login, never from an argument");
  assert.doesNotMatch(log, /p_user/);
  assert.match(log, /p_code not in \('42501', 'P0001'\)/);
  assert.match(log, />= 30 then\s*return false/, "rate limit");
  assert.match(log, /left\(/, "message is shortened");
  assert.doesNotMatch(log, /raise exception/, "reporting a refusal can never fail a page");
  const list = code.slice(code.indexOf("create function public.admin_refused_attempts(")).split(/\n\$\$;/)[0];
  assert.match(list, /require_admin\(\)/);
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Event notices: a resendable notice shows the resend button and its delivery count; a resend or a reminder does not", async () => {
  const mocks = { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams("") } };
  const rows = [
    noticeRow({ id: "n-1", type: "posting_restricted", can_resend: true, event_id: "n-1", attempts: 2, is_resend: false }),
    noticeRow({ id: "n-2", type: "posting_restricted", can_resend: false, event_id: "n-1", attempts: 2, is_resend: true, resent_by_username: "Partner" }),
    noticeRow({ id: "n-3", type: "assisted_draft_reminder", can_resend: false, event_id: "n-3", attempts: 1, is_resend: false }),
  ];
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client: adminRpc({ admin_notifications: { data: rows, error: null } }), mocks });
  app.render(); await flush();
  const resend = nodes(app.render(), (node) => node.type === "notice-resend");
  assert.equal(resend.length, 1, "only the original, resendable notice");
  assert.equal(resend[0].props.notificationId, "n-1");
  const text = textOf(app.render());
  assert.match(text, /2 deliveries in the app/);
  assert.match(text, /Sent again by @Partner/);
  const before = nodes(app.render(), (node) => node.type === "notice-resend").length;
  resend[0].props.onDone("Notice sent again.");
  await flush();
  assert.match(textOf(app.render()), /Notice sent again\./);
  assert.ok(before === 1);
});

test("Event notices: resending uses one attempt id for retries, sends the typed reason, and shows a refusal", async () => {
  const calls = [];
  let done = null;
  const ok = await component("src/components/AdminNoticeResend.tsx", "AdminNoticeResend", { client: adminRpc({ admin_resend_notice: { data: "x", error: null } }, calls), mocks: { "@/components/AdminReasonAction": { default: "reason-action" } }, props: undefined });
  const element = ok.render({ notificationId: "n-1", onDone: (message) => { done = message; } });
  const action = nodes(element, (node) => node.type === "reason-action")[0];
  assert.equal(await action.props.run("Member says it never arrived"), null);
  const first = calls.find(([name]) => name === "admin_resend_notice")[1];
  assert.equal(first.p_notification_id, "n-1");
  assert.equal(first.p_reason, "Member says it never arrived");
  assert.match(first.p_attempt_id, /^[0-9a-f-]{36}$/);
  assert.equal(done, "Notice sent again.");

  const refused = [];
  const bad = await component("src/components/AdminNoticeResend.tsx", "AdminNoticeResend", { client: adminRpc({ admin_resend_notice: { data: null, error: { code: "P0001", message: "Posting is no longer restricted for this member." } } }, refused), mocks: { "@/components/AdminReasonAction": { default: "reason-action" } } });
  const action2 = nodes(bad.render({ notificationId: "n-1", onDone: () => { throw new Error("must not run"); } }), (node) => node.type === "reason-action")[0];
  assert.match(await action2.props.run("Member says it never arrived"), /no longer restricted/);
  await action2.props.run("Member says it never arrived");
  const ids = refused.filter(([name]) => name === "admin_resend_notice").map(([, args]) => args.p_attempt_id);
  assert.equal(ids[0], ids[1], "a retry after a refusal reuses the same attempt id");
});

test("ESG-OPS-001 11.2/11.3: migration 0065 resends only verified event notices, never the reminder, once per attempt, at most 3 times, without repeating the action", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000065_event_notice_resend.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const resend = code.slice(code.indexOf("create function public.admin_resend_notice(")).split(/\n\$\$;/)[0];
  assert.match(resend, /require_admin\(\)/);
  assert.match(resend, /security definer/i);
  assert.match(resend, /notice_event_problem\(v_root\)/, "the event is verified first");
  assert.match(resend, /v_attempts >= 3/, "limited resends");
  assert.match(resend, /insert into public\.notifications \(id, /, "the caller's attempt id is the notification id, so a retry cannot duplicate");
  assert.match(resend, /admin_log\('notice_resend'/);
  assert.doesNotMatch(resend, /update public\.(profiles|gigs|assisted_drafts)/, "no business action is repeated");
  const types = code.slice(code.indexOf("create function esg_private.resendable_notice_type")).split(/\n\$\$;/)[0];
  assert.doesNotMatch(types, /assisted_draft_reminder/, "one reminder event only");
  for (const type of ["assisted_draft_ready", "assisted_draft_expired", "posting_restricted", "posting_restored", "gig_cancelled_by_admin"]) assert.match(types, new RegExp(type));
  assert.match(code, /alter table public\.admin_notice_resends enable row level security/);
  assert.match(code, /revoke all on public\.admin_notice_resends from anon, authenticated/);
  assert.match(code, /grant execute on function public\.admin_resend_notice\(uuid, uuid, text\)/);
  assert.doesNotMatch(code, /pg_catalog\.(position|substring|overlay|extract|trim)\(/);
});

test("ESG-OPS-001 11.3: migration 0066 lets a dispute-closure notice be resent only after the closure is committed and only to the two people on the gig", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000066_dispute_closure_resend.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const types = code.slice(code.indexOf("create or replace function esg_private.resendable_notice_type")).split(/\n\$\$;/)[0];
  assert.match(types, /'dispute_closed'/);
  assert.match(types, /'assisted_draft_ready'/, "the earlier kinds stay resendable");
  assert.doesNotMatch(types, /assisted_draft_reminder/, "still one reminder event only");
  const check = code.slice(code.indexOf("create or replace function esg_private.notice_event_problem")).split(/\n\$\$;/)[0];
  assert.match(check, /dispute_settlements/);
  assert.match(check, /'settled', 'admin_closed'/, "the closure must be committed");
  assert.match(check, /v_gig\.poster_id/);
  assert.match(check, /v_gig\.selected_provider_id/);
  assert.match(check, /assisted_draft_expired/, "the 0065 checks are kept");
  assert.doesNotMatch(code, /update public\./, "nothing is repeated or changed");
  assert.doesNotMatch(code, /pg_catalog\.(position|substring|overlay|extract|trim)\(/);
});

test("Email log: each notice shows its email state honestly, a failed one can be retried, and 'sent' is never called delivered", async () => {
  const mocks = { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams("") } };
  const rows = [
    noticeRow({ id: "n-1", email_status: "sent", email_attempts: 1, email_error: null, email_updated_at: "2026-12-20T10:01:00Z" }),
    noticeRow({ id: "n-2", email_status: "failed", email_attempts: 3, email_error: "provider_rejected", email_updated_at: "2026-12-20T10:02:00Z", can_retry_email: true }),
    noticeRow({ id: "n-3", email_status: "queued", email_attempts: 0 }),
    noticeRow({ id: "n-4", email_status: null }),
  ];
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client: adminRpc({ admin_notifications: { data: rows, error: null } }), mocks });
  app.render(); await flush();
  const text = textOf(app.render());
  assert.match(text, /Email accepted by the email provider \(not proof it arrived\) · 1 attempt/);
  assert.match(text, /Email failed · 3 attempts · the provider rejected it/);
  assert.match(text, /Email waiting to be sent/);
  assert.match(text, /No email for this notice/);
  assert.doesNotMatch(text, /delivered|received your/i, "never claims receipt");
  const retry = nodes(app.render(), (node) => node.type === "email-retry");
  assert.equal(retry.length, 1);
  assert.equal(retry[0].props.notificationId, "n-2");
});

test("Email log: 'Send waiting emails now' calls the sender and reports what happened, including a missing provider key", async () => {
  const mocks = { "@/components/AdminPager": { default: "pager" }, "next/navigation": { useSearchParams: () => new URLSearchParams("") } };
  let reply = { ok: true, json: async () => ({ ok: true, configured: true, sent: 2, failed: 1, skipped: 0 }) };
  const requests = [];
  const globals = { window: { confirm: () => true }, fetch: async (url, init) => { requests.push([url, init]); return reply; } };
  const app = await component("src/app/admin/notifications/page.tsx", "AdminNotifications", { client: adminRpc({ admin_notifications: { data: [], error: null } }), mocks, globals });
  app.render(); await flush();
  await button(app.render(), "Send waiting emails now").props.onClick(); await flush();
  assert.equal(requests[0][0], "/api/notifications/send-emails");
  assert.equal(requests[0][1].method, "POST");
  assert.match(textOf(app.render()), /2 accepted by the provider, 1 failed, 0 skipped\./);
  reply = { ok: true, json: async () => ({ ok: true, configured: false, sent: 0, failed: 0, skipped: 0 }) };
  await button(app.render(), "Send waiting emails now").props.onClick(); await flush();
  assert.match(textOf(app.render()), /not set up yet.*nothing was sent/);
  reply = { ok: false, json: async () => ({ error: "Not allowed." }) };
  await button(app.render(), "Send waiting emails now").props.onClick(); await flush();
  assert.match(textOf(app.render()), /Not allowed\./);
});

test("Email log: retrying a failed email sends the reason and shows a refusal", async () => {
  const calls = [];
  let done = null;
  const ok = await component("src/components/AdminEmailRetry.tsx", "AdminEmailRetry", { client: adminRpc({ admin_retry_email: { data: null, error: null } }, calls), mocks: { "@/components/AdminReasonAction": { default: "reason-action" } } });
  const action = nodes(ok.render({ notificationId: "n-2", onDone: (message) => { done = message; } }), (node) => node.type === "reason-action")[0];
  assert.equal(await action.props.run("Member says nothing arrived"), null);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([name]) => name === "admin_retry_email")[1])), { p_notification_id: "n-2", p_reason: "Member says nothing arrived" });
  assert.match(done, /queued/);
  const bad = await component("src/components/AdminEmailRetry.tsx", "AdminEmailRetry", { client: adminRpc({ admin_retry_email: { data: null, error: { code: "P0001", message: "Only an email that failed can be retried. This one is sent." } } }, []), mocks: { "@/components/AdminReasonAction": { default: "reason-action" } } });
  const action2 = nodes(bad.render({ notificationId: "n-2", onDone: () => { throw new Error("must not run"); } }), (node) => node.type === "reason-action")[0];
  assert.match(await action2.props.run("Member says nothing arrived"), /Only an email that failed/);
});

test("Email log: wording helpers never call a provider-accepted email delivered, and failure codes carry no provider text", () => {
  assert.match(emailLib.EMAIL_STATES.sent, /not proof it arrived/);
  assert.equal(emailLib.failureCode(null, true), "timeout");
  assert.equal(emailLib.failureCode(503, false), "provider_error");
  assert.equal(emailLib.failureCode(422, false), "provider_rejected");
  assert.equal(emailLib.failureCode(null, false), "send_error");
  assert.equal(emailLib.emailSubject("dispute_closed"), "A dispute on your gig was closed");
  assert.equal(emailLib.emailSubject("something_else"), "A notice from ESG");
  const text = emailLib.emailText('Notice from ESG: x', "https://example.com");
  assert.match(text, /not marketing/);
  assert.match(text, /^Notice from ESG: x/);
});

test("ESG-OPS-001 11.2: migration 0067 queues event emails, keeps attempts, restricts the sender to the service role, and retries only verified failed emails", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000067_email_delivery_log.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /alter table public\.notification_emails enable row level security/);
  assert.match(code, /alter table public\.notification_email_attempts enable row level security/);
  assert.match(code, /revoke all on public\.notification_emails, public\.notification_email_attempts from anon, authenticated/);
  assert.match(code, /grant execute on function public\.claim_notification_emails\(integer\), public\.record_notification_email_attempt\(uuid, text, text, text\)\s+to service_role/);
  const adminGrant = code.slice(code.indexOf("grant execute on function public.admin_retry_email"));
  assert.match(adminGrant, /to authenticated/);
  assert.doesNotMatch(code.slice(code.indexOf("grant execute on function public.claim_notification_emails")).split(";")[0], /authenticated/, "members cannot run the sender functions");
  const queue = code.slice(code.indexOf("create function esg_private.queue_notification_email")).split(/\n\$\$;/)[0];
  assert.match(queue, /exception when others then/, "a queueing failure never undoes the notification");
  assert.match(queue, /on conflict \(notification_id\) do nothing/);
  const types = code.slice(code.indexOf("create function esg_private.emailable_notice_type")).split(/\n\$\$;/)[0];
  for (const type of ["assisted_draft_ready", "assisted_draft_reminder", "assisted_draft_expired", "posting_restricted", "posting_restored", "gig_cancelled_by_admin", "dispute_closed"]) assert.match(types, new RegExp(type));
  assert.doesNotMatch(types, /new_gig|nearby/, "nearby alerts are push + in-app, not email");
  const claim = code.slice(code.indexOf("create function public.claim_notification_emails")).split(/\n\$\$;/)[0];
  assert.match(claim, /for update skip locked/, "two runs never send the same email");
  assert.match(claim, /e\.attempts < 3/, "automatic retries are capped");
  const record = code.slice(code.indexOf("create function public.record_notification_email_attempt")).split(/\n\$\$;/)[0];
  assert.match(record, /v_row\.status <> 'sending'/, "a late or repeated report changes nothing");
  const retry = code.slice(code.indexOf("create function public.admin_retry_email")).split(/\n\$\$;/)[0];
  assert.match(retry, /require_admin\(\)/);
  assert.match(retry, /v_email\.status <> 'failed'/);
  assert.match(retry, /v_email\.attempts >= 6/);
  assert.match(retry, /notice_event_problem\(v_root\)/, "the event is verified again");
  assert.match(retry, /admin_log\('email_retry'/);
  assert.doesNotMatch(retry, /insert into public\.notifications/, "no second in-app notice");
  assert.doesNotMatch(code, /pg_catalog\.(position|substring|overlay|extract|trim)\(/);
  assert.doesNotMatch(code, /(?<!pg_catalog\.)\bleft\(/, "left() is schema-qualified");
});
