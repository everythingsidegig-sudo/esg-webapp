import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { servicesStepHref, safeNext, setupDestination, registrationError, passwordError, approximateCoordinates, gigInputError, friendlyError, rpcActionError,
  AUTH_DESTINATION_KEY, findHelperHref, helperProfileHref, helperUsernameFromDestination, isHelperProfileDestination, rememberAuthDestination, takeAuthDestination } from "../src/lib/journey.ts";
import { generalAreaLabel } from "../src/lib/geocoding.ts";
import { posterSection, helperSection, helperBadge, proposalCountLabel, timeAgo } from "../src/lib/my-gigs.ts";
import { SERVICE_TYPES } from "../src/lib/services.ts";
import { CATALOG } from "../src/lib/service-catalog.ts";

for (const value of [null, "https://evil.invalid", "//evil.invalid", "javascript:alert(1)", "/\\evil.invalid", "/%2f/evil.invalid", "/%255c%255cevil.invalid", "/post\n", "/auth/callback", "/onboarding", "/unknown", "/post?x=%0aevil", "/post?x=%ZZ"]) {
  test(`unsafe or cyclic destination rejected: ${JSON.stringify(value)}`, () => assert.equal(safeNext(value), "/"));
}
for (const value of ["/", "/post", "/post?loc=New%20York", "/my-gigs", "/need-help", "/location?journey=need_help", "/browse?lat=0&lng=0", "/profile", "/gigs/12345678-1234-1234-1234-123456789012"]) {
  test(`safe destination preserved: ${value}`, () => assert.equal(safeNext(value), value));
}
test("setup preserves intended post destination", () => assert.equal(setupDestination("/post?loc=Test"), "/onboarding?next=%2Fpost%3Floc%3DTest"));
test("setup sanitizes external next", () => assert.equal(setupDestination("https://evil.invalid"), "/onboarding?next=%2F"));
test("valid registration", () => assert.equal(registrationError("Tester123", "Password1!", "Password1!"), null));
test("valid replacement password", () => assert.equal(passwordError("Replacement1!", "Replacement1!"), null));
test("replacement passwords must match", () => assert.match(passwordError("Replacement1!", "Different1!") ?? "", /match/));
for (const [username, password, confirm] of [["short", "Password1!", "Password1!"], ["has spaces", "Password1!", "Password1!"], ["Tester123", "short1!", "short1!"], ["Tester123", "Password!!", "Password!!"], ["Tester123", "Password12", "Password12"], ["Tester123", "Password1!", "different"]]) {
  test(`registration validation ${username}/${password.length}/${confirm.length}`, () => assert.ok(registrationError(username, password, confirm)));
}
test("approximation rounds exact coordinates", () => assert.deepEqual(approximateCoordinates(12.345678, -45.678912), { lat: 12.35, lng: -45.68 }));
test("zero coordinates valid", () => assert.deepEqual(approximateCoordinates(0, 0), { lat: 0, lng: 0 }));
test("manual area needs no fabricated coordinates", () => assert.deepEqual(approximateCoordinates(null, null), { lat: null, lng: null }));
test("reverse geocoding uses locality and country without street details", () => assert.equal(generalAreaLabel({ address: {
  house_number: "12", road: "Private Street", postcode: "12345", town: "Kävlinge", state: "Skåne", country: "Sweden",
} }), "Kävlinge, Sweden"));
test("reverse geocoding falls back to region and country", () => assert.equal(generalAreaLabel({ address: {
  road: "Private Street", state: "Skåne", country: "Sweden",
} }), "Skåne, Sweden"));
for (const pair of [[91, 0], [0, 181], [NaN, 0], [Infinity, 0], [null, 0]]) {
  test(`malformed coordinates ${pair}`, () => assert.throws(() => approximateCoordinates(...pair)));
}
const future = new Date(Date.now() + 86400000).toISOString();
test("valid gig input", () => assert.equal(gigInputError("Gig", "Description", "0.01", future, "Test city", true), null));
test("existing draft accepts no scheduled date", () => assert.equal(gigInputError("Gig", "Description", "10", "", "Test city", false), null));
for (const amount of ["", "0", "-1", "NaN", "Infinity", "1.001", "10000000000"]) {
  test(`invalid gig price ${amount}`, () => assert.ok(gigInputError("Gig", "Description", amount, future, "Test city", true)));
}
for (const date of ["", "not a date", "2000-01-01"]) {
  test(`invalid gig schedule ${date}`, () => assert.ok(gigInputError("Gig", "Description", "10", date, "Test city", true)));
}
test("blank title rejected", () => assert.ok(gigInputError(" ", "Description", "10", future, "Test city", true)));
test("oversized description rejected", () => assert.ok(gigInputError("Gig", "x".repeat(281), "10", future, "Test city", true)));
test("blank area rejected", () => assert.ok(gigInputError("Gig", "Description", "10", future, " ", true)));
test("database internals not shown", () => assert.equal(friendlyError({ code: "42P01", message: "secret SQL details" }), "Something went wrong. Please try again."));
test("unverified login actionable", () => assert.match(friendlyError({ code: "email_not_confirmed" }), /Verify your email/));
test("duplicate username actionable", () => assert.match(friendlyError({ code: "23505" }), /username is already taken/));
test("signup/sign-in errors that were previously generic now say what is wrong", () => {
  assert.match(friendlyError({ code: "email_address_invalid" }), /email address isn't valid/);
  assert.match(friendlyError({ code: "user_banned" }), /no longer available/);
  assert.match(friendlyError({ code: "signup_disabled" }), /Registration is currently unavailable/);
  assert.match(friendlyError({ code: "unexpected_failure", message: "Database error saving new user" }), /username may have just been taken/);
  assert.equal(friendlyError({ code: "unexpected_failure", message: "something else with user_id=1" }), "Something went wrong. Please try again.");
});
test("lifecycle RPC errors: only our own raised messages are shown, everything else is generic", () => {
  assert.equal(rpcActionError({ code: "P0001", message: "Gig is not open for claims" }), "Gig is not open for claims");
  assert.match(rpcActionError({ code: "42501", message: "Not authorized" }), /sign in again/);
  assert.match(rpcActionError({ code: "429" }), /Too many requests/);
  for (const error of [
    { code: "23505", message: 'duplicate key value violates unique constraint "claims_gig_id_provider_id_key"' },
    { code: "42883", message: "function public.secret_fn does not exist" },
    { message: "TypeError: Failed to fetch" },
    null,
  ]) assert.equal(rpcActionError(error), "Couldn't complete that action. Please try again.");
});
test("the gig page never renders a raw RPC error message", async () => {
  const source = await readFile(new URL("../src/app/gigs/[id]/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /setError\(actionError\.message\)/);
  assert.match(source, /rpcActionError\(actionError\)/);
});
test("mobile app shell: full-screen viewport, installable manifest, safe-area padding and 44px touch targets", async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const layout = await read("../src/app/layout.tsx");
  assert.match(layout, /viewportFit: "cover"/, "uses the full screen on notched phones");
  assert.match(layout, /themeColor/);
  assert.match(layout, /appleWebApp: \{ capable: true/);
  const manifest = await read("../src/app/manifest.ts");
  assert.match(manifest, /display: "standalone"/);
  assert.match(manifest, /start_url: "\/"/);
  assert.match(manifest, /sizes: "512x512"/);
  const nav = await read("../src/components/Nav.tsx");
  assert.match(nav, /pt-\[env\(safe-area-inset-top\)\]/, "header clears the status bar/notch");
  assert.match(nav, /pb-\[env\(safe-area-inset-bottom\)\]/, "bottom tab bar clears the home indicator");
  const css = await read("../src/app/globals.css");
  assert.match(css, /min-height: 2\.75rem/, "buttons and fields are at least 44px tall");
  assert.match(css, /touch-action: manipulation/);
  assert.match(css, /\.touch-link/);
  assert.match(css, /\.check-row/);
});
test("My Gigs sections are derived only from existing statuses and claim states", () => {
  const gig = (status, selected_provider_id = null) => ({ status, selected_provider_id });
  assert.deepEqual(
    ["draft", "saved_non_public", "active", "in_progress", "awaiting_payment", "completed", "incomplete", "disputed", "cancelled"].map((status) => posterSection(gig(status))),
    ["draft", "saved_non_public", "open", "in_progress", "in_progress", "completed", "completed", "disputed", "cancelled"]);
  assert.equal(posterSection(gig("active", "h")), "accepted", "a selected helper on an active gig is 'accepted'");
  const me = "me";
  assert.equal(helperSection(gig("active"), "pending", me), "proposals");
  assert.equal(helperSection(gig("active", me), "selected", me), "accepted");
  assert.equal(helperSection(gig("in_progress", me), "selected", me), "in_progress");
  assert.equal(helperSection(gig("awaiting_payment", me), "selected", me), "in_progress");
  assert.equal(helperSection(gig("incomplete", me), "selected", me), "completed");
  assert.equal(helperSection(gig("disputed", me), "selected", me), "disputed");
  assert.equal(helperSection(gig("active", "someone-else"), "rejected", me), "closed", "another helper was chosen");
  assert.equal(helperSection(gig("cancelled"), "rejected", me), "closed");
  assert.equal(helperSection(gig("active"), "withdrawn", me), "closed");
  assert.deepEqual(helperBadge("proposals", gig("active"), "pending"), { label: "Proposal pending", tone: "pending" });
  assert.equal(helperBadge("closed", gig("cancelled"), "rejected").label, "Gig cancelled");
  assert.equal(helperBadge("closed", gig("active", "x"), "rejected").label, "Not selected");
  assert.equal(helperBadge("closed", gig("active"), "withdrawn").label, "Withdrawn");
  assert.equal(proposalCountLabel(1), "1 proposal");
  assert.equal(proposalCountLabel(3), "3 proposals");
});
test("relative times for the Messages inbox", () => {
  const now = Date.parse("2026-10-10T12:00:00Z");
  assert.equal(timeAgo("2026-10-10T11:59:40Z", now), "now");
  assert.equal(timeAgo("2026-10-10T11:58:00Z", now), "2m");
  assert.equal(timeAgo("2026-10-10T09:00:00Z", now), "3h");
  assert.equal(timeAgo("2026-10-08T12:00:00Z", now), "2d");
});
test("/messages and My Gigs deep links survive sign-in via next", () => {
  assert.equal(safeNext("/messages"), "/messages");
  assert.equal(safeNext("/my-gigs?tab=helping"), "/my-gigs?tab=helping");
  assert.equal(safeNext("/gigs/12345678-1234-1234-1234-123456789012#proposals"), "/gigs/12345678-1234-1234-1234-123456789012#proposals");
  assert.equal(safeNext("/messages/../../evil"), "/");
});
// The categories used before ESG-DEF-015. Older migrations and old gigs still carry them.
const LEGACY_TYPES = [
  "Moving Help", "Cleaning", "Handyman", "Furniture Assembly", "Yard Work", "Delivery / Pickup",
  "Errands", "Auto Help", "Tech Help", "Pet Care", "Cooking / Catering", "Tutoring", "Event Help", "Other",
];
test("DEF-015: gig categories are the 20 active catalog categories, with nothing retired", () => {
  assert.equal(SERVICE_TYPES.length, 20);
  assert.deepEqual(SERVICE_TYPES, CATALOG.map((category) => category.name));
  assert.equal(SERVICE_TYPES.some((name) => /Cooking|Senior|Agricultural/.test(name)), false);
});
test("DEF-015: migration 0047 allows only enabled catalog categories, matches helpers on OFFER selections, and deletes nothing", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000047_gig_categories_catalog.sql", import.meta.url), "utf8");
  const check = sql.match(/add constraint tags_service_type_check check \(\s*service_type = any\(array\[([\s\S]+?)\]\)/)[1];
  const allowed = [...check.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
  assert.deepEqual(allowed, [...LEGACY_TYPES, ...SERVICE_TYPES]);
  assert.match(sql, /service_categories c where c\.name = p_service_type and c\.enabled/);
  assert.match(sql, /s\.selection_type = 'OFFER'[\s\S]+not sv\.requires_verification/);
  assert.doesNotMatch(sql, /delete from|drop table|truncate/i);
});
// 20240101000011 is the current authoritative source for these four server-side copies
// of the catalog (create_gig, save_onboarding, validate_profile_edit, tags' CHECK
// constraint) -- earlier migrations (0004/0006/0010) are frozen history and
// intentionally still contain whatever catalog was approved when each was written.
test("database validation uses the same approved catalog", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000011_taxonomy_and_identity.sql", import.meta.url), "utf8");
  const catalogs = [...sql.matchAll(/array\[\s*('Moving Help'[^\]]+)\]/g)];
  assert.equal(catalogs.length, 4, "create_gig, save_onboarding, validate_profile_edit, and the tags CHECK constraint");
  for (const [, catalog] of catalogs) {
    assert.deepEqual(catalog.split(",").map((label) => label.trim().slice(1, -1)), LEGACY_TYPES);
  }
});
test("seeded tag catalog only uses approved categories and excludes scheduling/location terms", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000006_gig_tags.sql", import.meta.url), "utf8");
  const seed = sql.match(/insert into public\.tags \(service_type, name\) values\n([\s\S]+?)\non conflict/)[1];
  const rows = [...seed.matchAll(/\('([^']+)','([^']+)'\)/g)].map(([, category, name]) => ({ category, name }));
  assert.ok(rows.length > 0);
  for (const { category } of rows) assert.ok([...LEGACY_TYPES, "Delivery"].includes(category), `unexpected category: ${category}`);
  const excluded = ["Weekend", "Same-Day", "Seasonal", "Local", "Long Distance"];
  for (const { name } of rows) assert.ok(!excluded.includes(name), `excluded scheduling/location term used as a tag: ${name}`);
});

// ---- signed-out helper browsing: destinations ----
const fakeStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value); }, removeItem: (key) => { map.delete(key); } };
};

test("only a single helper-profile path counts as a helper destination, including through safeNext's own checks", () => {
  for (const good of ["/profile/HelperOne", "/profile/helper_1?from=find-helper&category=Yard%20Work", "/profile/AB#top"]) {
    assert.equal(isHelperProfileDestination(good), true, good);
  }
  for (const bad of [
    "", null, undefined, "/", "/profile", "/profile/", "/profile/a/b", "/profile/a.b", "/profile/a%2Fb", "/profile/" + "a".repeat(41),
    "//evil.invalid/profile/x", "https://evil.invalid/profile/x", "javascript:alert(1)", "/\\evil.invalid", "/profile/x\\y", "/my-gigs", "/gigs/00000000-0000-0000-0000-000000000000",
  ]) {
    assert.equal(isHelperProfileDestination(bad), false, String(bad));
  }
});

test("helperProfileHref builds a validated profile link that carries the search category", () => {
  assert.equal(helperProfileHref("HelperOne"), "/profile/HelperOne");
  assert.equal(helperProfileHref("HelperOne", "Yard Work"), "/profile/HelperOne?from=find-helper&category=Yard%20Work");
  assert.equal(helperProfileHref("HelperOne", "x".repeat(61)), "/profile/HelperOne", "an oversized category is dropped, not embedded");
  for (const username of ["", "a b", "a/b", "../x", "a.b", "<x>", "a".repeat(41)]) assert.equal(helperProfileHref(username, "Cleaning"), null, JSON.stringify(username));
  assert.equal(safeNext(helperProfileHref("HelperOne", "Yard Work")), "/profile/HelperOne?from=find-helper&category=Yard%20Work", "and it passes the sign-in redirect validation unchanged");
  assert.equal(helperUsernameFromDestination("/profile/HelperOne?from=find-helper"), "HelperOne");
  assert.equal(helperUsernameFromDestination("/post"), null);
});

test("findHelperHref returns to the list, keeping only a known category", () => {
  assert.equal(findHelperHref("Yard Work"), "/find-helper?category=Yard%20Work");
  assert.equal(findHelperHref("Yard Work", ["Cleaning"]), "/find-helper", "unknown category");
  assert.equal(findHelperHref(null), "/find-helper");
  assert.equal(findHelperHref("x".repeat(61)), "/find-helper");
});

test("a remembered helper destination is one-shot, expires, and is re-validated when read", () => {
  const now = 1_800_000_000_000;
  const destination = "/profile/HelperOne?from=find-helper&category=Cleaning";
  const storage = fakeStorage();
  assert.equal(rememberAuthDestination(destination, storage, now), true);
  const saved = JSON.parse(storage.map.get(AUTH_DESTINATION_KEY));
  assert.deepEqual(saved, { path: destination, expires: now + 30 * 60 * 1000 });
  assert.equal(takeAuthDestination(storage, now + 1000), destination);
  assert.equal(storage.map.has(AUTH_DESTINATION_KEY), false, "forgotten once taken");
  assert.equal(takeAuthDestination(storage, now + 1000), null, "so it cannot be reused");

  rememberAuthDestination(destination, storage, now);
  assert.equal(takeAuthDestination(storage, now + 30 * 60 * 1000 + 1), null, "expired");
  assert.equal(storage.map.has(AUTH_DESTINATION_KEY), false, "and cleared even when expired");
});

test("only helper-profile destinations are ever stored, and tampered storage is ignored", () => {
  const now = 1_800_000_000_000;
  for (const refused of ["/post/find-helpers", "/post/other", "/my-gigs", "/", "https://evil.invalid/profile/x", "//evil.invalid", "/profile/a/b", "", null]) {
    const storage = fakeStorage();
    assert.equal(rememberAuthDestination(refused, storage, now), false, String(refused));
    assert.equal(storage.map.size, 0);
  }
  for (const tampered of [
    "not json", "null", "[]", JSON.stringify({ path: "https://evil.invalid/profile/x", expires: now + 1000 }),
    JSON.stringify({ path: "//evil.invalid", expires: now + 1000 }), JSON.stringify({ path: "/my-gigs", expires: now + 1000 }),
    JSON.stringify({ path: "/profile/HelperOne" }), JSON.stringify({ path: "/profile/HelperOne", expires: "soon" }), JSON.stringify({ expires: now + 1000 }),
  ]) {
    assert.equal(takeAuthDestination(fakeStorage({ [AUTH_DESTINATION_KEY]: tampered }), now), null, tampered);
  }
  for (const allowed of ["/post", "/post/find-helpers?draft=1"]) {
    const storage = fakeStorage();
    assert.equal(rememberAuthDestination(allowed, storage, now), true, allowed);
    assert.equal(takeAuthDestination(storage, now), allowed, "a gig started signed out resumes after sign-in or registration");
  }
  assert.equal(rememberAuthDestination("/post?helper=Someone", fakeStorage(), now), false, "private requests are not resumed this way");
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(rememberAuthDestination("/profile/HelperOne", broken, now), false, "unavailable storage never throws");
  assert.equal(takeAuthDestination(broken, now), null);
});

// Deleting an account cancels the open gigs it posted (migration 0034). That migration restates
// delete_own_account() from its previous body, so guard against it drifting from that body.
test("deleting an account closes its open gigs, and otherwise leaves delete_own_account() as it was", async () => {
  const body = (sql) => sql.match(/create or replace function public\.delete_own_account\(\)[\s\S]+?\n\$\$;/)[0];
  const before = body(await readFile(new URL("../supabase/migrations/20240101000019_helper_requests.sql", import.meta.url), "utf8"));
  const after = body(await readFile(new URL("../supabase/migrations/20240101000034_close_deleted_accounts_open_gigs.sql", import.meta.url), "utf8"));
  const added = after.split("\n").filter((line) => !before.split("\n").includes(line)).join("\n");
  assert.match(added, /update public\.gigs set status = 'cancelled'/);
  assert.match(added, /poster_id = v_uid and status in \('active', 'saved_non_public'\) and selected_provider_id is null/);
  assert.doesNotMatch(added, /selected_provider_id is not null/, "gigs with a helper selected are not touched (they block deletion instead)");
  assert.equal(before.split("\n").filter((line) => !after.split("\n").includes(line)).length, 0, "nothing from the old body was removed");
});

// Migration 0036 restates add_proof_photo() from migration 0035 to add the poster notification.
test("adding a proof photo notifies the poster once per batch, and otherwise add_proof_photo() is unchanged", async () => {
  const body = (sql) => sql.match(/function public\.add_proof_photo[\s\S]+?\n\$\$;/)[0].split("\n").slice(1);
  const before = body(await readFile(new URL("../supabase/migrations/20240101000035_proof_photos.sql", import.meta.url), "utf8"));
  const afterSql = await readFile(new URL("../supabase/migrations/20240101000036_proof_photo_notification.sql", import.meta.url), "utf8");
  const after = body(afterSql);
  assert.equal(before.filter((line) => !after.includes(line)).length, 0, "nothing from the 0035 body was removed");
  const added = after.filter((line) => !before.includes(line)).join("\n");
  assert.match(added, /perform public\.notify\(v_gig\.poster_id, p_gig_id, 'proof_photos'/);
  assert.match(added, /not v_existed/, "a retry of a photo that is already saved does not notify again");
  assert.match(added, /type = 'proof_photos' and not read/, "no second update while one is still unread");
  assert.match(afterSql, /create or replace function public\.add_proof_photo\(p_gig_id uuid, p_path text\)/);
});

// Migration 0037 restates create_gig() from migration 0030 to allow a negotiable price on every gig.
test("create_gig() accepts a negotiable price for any gig, and is otherwise unchanged from migration 0030", async () => {
  const body = (sql) => sql.match(/create or replace function public\.create_gig\([\s\S]+?\n\$\$;/)[0].split("\n");
  const before = body(await readFile(new URL("../supabase/migrations/20240101000030_description_limit_100.sql", import.meta.url), "utf8"));
  const after = body(await readFile(new URL("../supabase/migrations/20240101000037_negotiable_public_gigs.sql", import.meta.url), "utf8"));
  const added = after.filter((line) => !before.includes(line)).join("\n");
  const removed = before.filter((line) => !after.includes(line)).join("\n");
  assert.match(added, /p_price_type not in \('fixed', 'negotiable'\)/);
  assert.match(removed, /fixed-price gigs only/);
  assert.equal(removed.split("\n").length, 3, "only the old three-line price check was removed");
});

// Migration 0038: the only thing exposed about a Lemon comment is its text and date.
test("get_public_lemon_comments returns only lemon comment text and date: no author, gig or count", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000038_public_lemon_comments.sql", import.meta.url), "utf8");
  const fn = sql.match(/create function public\.get_public_lemon_comments[\s\S]+?\$\$;/)[0];
  assert.match(fn, /returns table\(comment text, created_at timestamptz\)/);
  assert.match(fn, /f\.type = 'lemon' and f\.comment is not null/);
  assert.doesNotMatch(fn, /from_id|gig_id|lemon_count/, "never reveals who wrote it, which gig, or the count");
  assert.match(sql, /grant execute on function public\.get_public_lemon_comments\(uuid\) to authenticated;/);
  assert.doesNotMatch(sql, /to anon/, "signed-in members only");
});

// Migration 0039 restates delay_start, resubmit_start and remove_helper from their current bodies.
test("delay limit and penalty: each redefined function differs from its source only by the added rule", async () => {
  const read = (name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
  const fnBody = (sql, name) => sql.match(new RegExp(`function public\\.${name}\\([\\s\\S]+?\\n\\$\\$;`))[0].split("\n").slice(1);
  const next = await read("20240101000039_delay_limit_and_penalty.sql");
  const check = (source, name, expectedAdds) => {
    const before = fnBody(source, name), after = fnBody(next, name);
    const removed = before.filter((line) => !after.includes(line));
    const added = after.filter((line) => !before.includes(line)).join("\n");
    for (const pattern of expectedAdds) assert.match(added, pattern, `${name}: ${pattern}`);
    return removed;
  };
  const delayRemoved = check(await read("20240101000022_delay_start_and_withdraw.sql"), "delay_start", [/c_max_delays constant smallint := 2/, /start_delay_count >= c_max_delays/, /start_delay_count = start_delay_count \+ 1/]);
  assert.equal(delayRemoved.length, 1, "delay_start: only the one update line was replaced");
  const resubmitRemoved = check(await read("20240101000031_resubmit_start.sql"), "resubmit_start", [/start_delay_count >= 2/]);
  assert.equal(resubmitRemoved.length, 0, "resubmit_start: nothing removed");
  const removeRemoved = check(await read("20240101000026_withdraw_exit_remove_reasons.sql"), "remove_helper", [/start_delay_count >= 2/, /'lemon'/, /lemon_count = lemon_count \+ 1/]);
  assert.equal(removeRemoved.length, 0, "remove_helper: nothing removed");
  const withdraw = next.match(/create function public\.withdraw_after_second_delay[\s\S]+?\n\$\$;/)[0];
  assert.match(withdraw, /start_delay_count < 2/, "only after the second delay");
  assert.match(withdraw, /start_delayed_at \+ c_wait/, "only once the 24 hours are up");
  assert.match(withdraw, /'lemon'/, "and it gives the poster a lemon");
  assert.match(next, /create trigger gigs_reset_start_delay_count before update of selected_provider_id/, "a new helper starts at zero");
});

test("registration continues to the optional services step, then on to where the member was heading", () => {
  assert.equal(servicesStepHref("/post"), "/services?onboarding=1&next=%2Fpost");
  assert.equal(servicesStepHref("https://evil.invalid"), "/services?onboarding=1&next=%2F", "an unsafe destination falls back to Home");
  assert.equal(servicesStepHref(null), "/services?onboarding=1&next=%2F");
  assert.equal(safeNext("/services"), "/services", "the services page can be a sign-in destination");
  assert.equal(safeNext("/services?onboarding=1&next=%2Fpost"), "/services?onboarding=1&next=%2Fpost");
  assert.equal(safeNext("/servicesx"), "/", "only that exact route");
});

test("ESG-PAY-001: migration 0048 stores offered, claimed and agreed payment methods, keeps Pay through ESG unpickable, and drops the old signatures", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000048_payment_methods.sql", import.meta.url), "utf8");
  for (const method of ["cash", "zelle", "interac_e_transfer", "cash_app", "paypal", "pay_through_esg"]) assert.match(sql, new RegExp(`'${method}'`));
  for (const column of ["payment_methods", "agreed_payment_method"]) assert.match(sql, new RegExp(`gigs[\\s\\S]*${column}`));
  assert.match(sql, /claims[\s\S]*add column[\s\S]*payment_method/i);
  assert.match(sql, /drop function public\.create_gig\(/i, "the old create_gig is dropped so PostgREST has no ambiguous overload");
  assert.match(sql, /drop function public\.find_helpers_for_gig\(uuid\)/i);
  assert.match(sql, /Choose at least one payment method/);
  assert.match(sql, /coming soon/i);
  assert.equal((sql.match(/^begin;/gm) ?? []).length, 1);
  assert.match(sql.trim(), /commit;$/);
  for (const fn of ["create_claim", "accept_gig_request", "respond_direct_request", "propose_price", "publish_gig", "find_helpers_for_gig"]) {
    assert.match(sql, new RegExp(`create function public\\.${fn}\\(`, "i"), fn);
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn}\\(`, "i"), `${fn} is granted to authenticated`);
  }
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /grant\s+execute[^;]*\bto\s+(anon|public)\b/i);
});

test("ESG-OPS-001: admin paths survive sign-in, and nothing else under /admin does", () => {
  for (const path of ["/admin", "/admin/users", "/admin/gigs", "/admin/audit", "/admin/users/12345678-1234-1234-1234-123456789012", "/admin/gigs/12345678-1234-1234-1234-123456789012"]) assert.equal(safeNext(path), path);
  for (const path of ["/admin/secret", "/admin/users/not-an-id", "/admin//evil.invalid", "/administrator"]) assert.equal(safeNext(path), "/");
});

test("ESG-OPS-001: migration 0049 makes the audit log append-only and every admin function check the caller", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000049_admin_foundation.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /create trigger trg_admin_audit_log_append_only before update or delete/i);
  assert.match(code, /before truncate on public\.admin_audit_log/i);
  assert.match(code, /revoke all on public\.admin_audit_log from anon, authenticated/i);
  assert.doesNotMatch(code, /grant[^;]*on public\.admin_audit_log/i, "no client can touch the log directly");
  const functions = [...code.matchAll(/create function public\.(admin_[a-z_]+)\(/gi)].map((match) => match[1]);
  assert.deepEqual(functions.sort(), ["admin_audit_events", "admin_gig_detail", "admin_search_gigs", "admin_search_users", "admin_user_detail", "admin_user_gigs"]);
  for (const name of functions) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /perform esg_private\.require_admin\(\)/, `${name} checks the caller is an administrator first`);
    assert.match(body, /security definer/i, name);
  }
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("ESG-OPS-001: migration 0050 limits the dashboard to administrators, never mixes currencies, and keeps unclassified gigs", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000050_admin_analytics.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  for (const name of ["admin_dashboard", "admin_category_analytics"]) {
    const body = code.slice(code.indexOf(`create function public.${name}(`)).split(/\n\$\$;/)[0];
    assert.match(body, /perform esg_private\.require_admin\(\)/, name);
    assert.match(body, /security definer/i, name);
    assert.match(body, /admin_log\(/, `${name} is logged`);
  }
  assert.match(code, /when 'edmonton' then 'CAD' when 'bay_area' then 'USD'/);
  assert.match(code, /group by 1, 2\) f/, "value is grouped by market and currency, never summed across them");
  assert.match(code, /'unclassified', v_unclassified|'unclassified'/, "a gig outside the catalog is reported, not dropped");
  assert.match(code, /'America\/Edmonton'/);
  assert.match(code, /'America\/Los_Angeles'/);
  assert.match(code, /'suspended', null/, "not recorded yet, so null and not 0");
  assert.doesNotMatch(code, /grant execute[^;]*\bto\s+(anon|public)\b/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});

test("Sign-up: an email whose owner never finished setting up is not 'already registered' (migration 0056)", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000056_email_registered_finished_only.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  assert.match(code, /join public\.profiles p on p\.id = u\.id/);
  assert.match(code, /p\.onboarding_completed_at is not null/, "only a finished account counts");
  assert.match(code, /lower\(u\.email\) = lower\(p_email\)/);
  assert.match(code, /grant execute on function public\.email_registered\(text\) to anon, authenticated/);
  assert.doesNotMatch(code, /grant[^;]*\bpublic\b[^;]*to\s+public/i);
  assert.equal((code.match(/^begin;/gm) ?? []).length, 1);
});
