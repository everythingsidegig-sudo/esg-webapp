import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CATALOG, RETIRED_CATEGORY_IDS, CATEGORY_BY_ID, SERVICE_BY_ID, SUBSERVICE_BY_ID } from "../src/lib/service-catalog.ts";
import {
  emptySelection, toggleSubservice, allState, setAll, setCustomChecked, setCustomText, customError, selectionProblems, isEmptySelection,
  countForService, countForCategory, totalSelected, toPayload, fromRows, sameSelection, summarize, searchCatalog, pathLabel,
} from "../src/lib/service-selection.ts";

const service = (id) => SERVICE_BY_ID.get(id).service;
const ids = (list) => list.map((item) => item.id);

// ---- the catalog ----
test("DEF-015: three categories are retired, leaving 20 active ones; retired ids are kept and never selectable", () => {
  assert.deepEqual(RETIRED_CATEGORY_IDS, ["c10", "c22", "c23"]);
  assert.equal(CATALOG.length, 20, "exactly 20 active categories");
  for (const id of RETIRED_CATEGORY_IDS) {
    assert.equal(CATALOG.some((c) => c.id === id), false);
    assert.equal(CATEGORY_BY_ID.has(id), false, "a retired category cannot be looked up for selection");
  }
  assert.equal(searchCatalog("Senior").some((hit) => hit.path[0].startsWith("Senior")), false, "search does not offer retired services");
});

test("catalog: the active categories, in the spec's order, with unique stable ids and a parent for every entry", () => {
  assert.equal(CATALOG.length, 20);
  assert.deepEqual(CATALOG.map((c) => c.name), [
    "Home Cleaning & Housekeeping", "Furniture Assembly & Installation", "Handyman & Minor Repairs", "Moving, Lifting & Hauling", "Errands, Shopping & Local Delivery",
    "Lawn, Garden & Landscaping", "Snow, Ice & Seasonal Outdoor", "Pet Care & Animal Services", "Childcare & Family Assistance",
    "Personal Assistance & Home Organization", "Technology & Electronics", "Tutoring, Teaching & Coaching", "Events, Parties & Entertainment", "Automotive & Bicycle Services",
    "Plumbing, Electrical & HVAC", "Construction, Renovation & Skilled Trades", "Beauty, Wellness & Fitness", "Business, Office & Administrative", "Photography, Video & Creative Arts",
    "Travel, Vacation & Property Management",
  ], "the spec's section 11 list in order, without the three retired categories");
  const all = [...CATALOG.map((c) => c.id), ...CATALOG.flatMap((c) => c.services.map((s) => s.id)), ...CATALOG.flatMap((c) => c.services.flatMap((s) => s.subservices.map((u) => u.id)))];
  assert.equal(new Set(all).size, all.length, "ids are unique");
  for (const category of CATALOG) {
    assert.match(category.id, /^c\d\d$/);
    assert.ok(category.services.length >= 3, `${category.name} has services`);
    for (const svc of category.services) {
      assert.ok(svc.id.startsWith(category.id) && /^c\d\ds\d\d$/.test(svc.id));
      assert.ok(svc.subservices.length >= 2, `${svc.name} has subservices`);
      for (const sub of svc.subservices) assert.ok(sub.id.startsWith(svc.id) && /^c\d\ds\d\du\d\d$/.test(sub.id));
    }
  }
});

test("catalog: carries the spec's Appendix A entries for the 20 active categories", () => {
  const services = CATALOG.flatMap((c) => c.services);
  assert.equal(services.length, 102);
  assert.equal(services.flatMap((s) => s.subservices).length, 556);
  const path = (serviceName) => CATALOG.flatMap((c) => c.services.filter((s) => s.name === serviceName).map((s) => [c.name, s.subservices.map((u) => u.name)]))[0];
  assert.equal(path("App & Software Testing")[0], "Technology & Electronics");
  assert.equal(path("App & Software Testing")[1].length, 11);
  assert.ok(path("App & Software Testing")[1].includes("AI Software Testing"));
  assert.equal(path("Dog Walking")[0], "Pet Care & Animal Services");
  assert.deepEqual(path("Marine Services"), undefined, "retired categories bring no services");
});

test("catalog: higher-risk services are flagged for verification", () => {
  const flagged = CATALOG.flatMap((c) => c.services).filter((s) => s.regulated).map((s) => s.name).sort();
  assert.deepEqual(flagged, ["Babysitting", "Beauty Services", "Child Transportation", "Construction", "Electrical", "Family Support", "Heating & Cooling",
    "Pet Boarding & Daycare", "Pet Transport", "Plumbing", "Renovation", "Roofing & Exterior", "Specialized Mechanical", "Specialized Property Services",
    "Travel Assistance", "Vehicle Transport", "Wellness"]);
});

// Replays the catalog migrations (0041 seed, 0045 retirement, 0046 spec catalog) and compares what is left enabled.
test("catalog: after migrations 0041, 0045 and 0046 the enabled database entries match the catalog exactly", async () => {
  const read = (name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
  const [seed, retire, update] = await Promise.all(["20240101000041_service_catalog_seed.sql", "20240101000045_retire_three_categories.sql", "20240101000046_spec_service_catalog.sql"].map(read));
  const rows = (sql, table) => {
    const block = sql.match(new RegExp(`insert into public\\.${table} \\([^)]*\\) values\\n([\\s\\S]+?)\\non conflict`))[1];
    return block.split("\n").map((line) => [...line.matchAll(/'((?:[^']|'')*)'|\b(\d+)\b|\b(true|false)\b/g)].map((m) => (m[1] !== undefined ? m[1].replaceAll("''", "'") : m[2] ?? m[3])));
  };
  const retired = new Set(retire.match(/where id in \(([^)]*)\)/)[1].match(/c\d\d/g));
  const notIn = (table) => new Set(update.match(new RegExp(`update public\\.${table} set enabled = false[\\s\\S]+?and id not in \\(([^)]*c\\d\\d[^;]*)\\);`))[1].match(/c\d\ds\d\d(u\d\d)?/g));
  const state = (table) => {
    const keep = notIn(table);
    const map = new Map(rows(seed, table).map((row) => [row[0], keep.has(row[0]) ? row : null]));
    for (const row of rows(update, table)) map.set(row[0], row);
    return [...map].filter(([id, row]) => row && !retired.has(id.slice(0, 3))).map(([, row]) => row).sort((a, b) => a[0].localeCompare(b[0]));
  };
  const sorted = (list) => list.sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(state("services"), sorted(CATALOG.flatMap((c) => c.services.map((s, i) => [s.id, c.id, s.name, String(i + 1), String(s.regulated)]))));
  assert.deepEqual(state("subservices"), sorted(CATALOG.flatMap((c) => c.services.flatMap((s) => s.subservices.map((u, i) => [u.id, s.id, u.name, String(i + 1)])))));
  // An id that already existed keeps its meaning: same name, never reassigned.
  for (const table of ["services", "subservices"]) {
    const before = new Map(rows(seed, table).map((row) => [row[0], table === "services" ? row[2] : row[2]]));
    for (const row of rows(update, table)) if (before.has(row[0])) assert.equal(row[2], before.get(row[0]), `${row[0]} was reused`);
  }
  assert.doesNotMatch(update, /delete from|drop table|truncate/i, "nothing is deleted");
  assert.match(update, /service_catalog_meta set version = version \+ 1/);
});

// ---- selection rules (spec section 4) ----
test("a subservice checkbox toggles only that subservice, across services", () => {
  let state = emptySelection();
  state = toggleSubservice(state, "c12s05u02");
  state = toggleSubservice(state, "c01s01u02");
  assert.deepEqual(state.subservices, ["c12s05u02", "c01s01u02"]);
  state = toggleSubservice(state, "c12s05u02");
  assert.deepEqual(state.subservices, ["c01s01u02"]);
  assert.deepEqual(emptySelection().subservices, [], "the empty state is never shared or mutated");
});

test("All selects every predefined subservice of that service only; partial is indeterminate; unchecking clears only those", () => {
  const target = "c12s05";
  const every = ids(service(target).subservices);
  let state = toggleSubservice(emptySelection(), "c01s01u02");
  assert.equal(allState(state, target), "none");
  state = setAll(state, target, true);
  assert.equal(allState(state, target), "all");
  assert.deepEqual(every.filter((id) => !state.subservices.includes(id)), [], "all of them");
  assert.ok(state.subservices.includes("c01s01u02"), "another service is untouched");
  state = toggleSubservice(state, every[0]);
  assert.equal(allState(state, target), "some", "partial state");
  state = setAll(state, target, true);
  assert.equal(allState(state, target), "all");
  state = setAll(state, target, false);
  assert.equal(allState(state, target), "none");
  assert.deepEqual(state.subservices, ["c01s01u02"], "only this service's subservices were cleared");
});

test("All does not select or clear Other, and unchecking All keeps a separately checked Other", () => {
  let state = setCustomText(setCustomChecked(emptySelection(), "c12s05", true), "c12s05", "Accessibility audits");
  state = setAll(state, "c12s05", true);
  assert.deepEqual(state.custom["c12s05"], { checked: true, text: "Accessibility audits" });
  state = setAll(state, "c12s05", false);
  assert.deepEqual(state.custom["c12s05"], { checked: true, text: "Accessibility audits" });
  let fresh = setAll(emptySelection(), "c12s05", true);
  assert.equal(fresh.custom["c12s05"], undefined, "checking All never checks Other");
  void fresh;
});

test("Other: trimmed, required when checked, at most 100 characters; unchecked text is kept but never validated or saved", () => {
  const entry = (checked, text) => ({ checked, text });
  assert.equal(customError(entry(false, "")), null, "unchecked is never invalid");
  assert.match(customError(entry(true, "   ")), /Enter what you mean/);
  assert.equal(customError(entry(true, "  fine  ")), null);
  assert.equal(customError(entry(true, "x".repeat(100))), null);
  assert.match(customError(entry(true, "x".repeat(101))), /100 characters/);
  assert.equal(customError(entry(true, ` ${"x".repeat(100)} `)), null, "length is measured after trimming");
  let state = setCustomChecked(emptySelection(), "c12s05", true);
  assert.deepEqual(selectionProblems(state), [{ serviceId: "c12s05", message: customError(state.custom["c12s05"]) }]);
  state = setCustomText(state, "c12s05", "Accessibility audits");
  assert.deepEqual(selectionProblems(state), []);
  state = setCustomChecked(state, "c12s05", false);
  assert.equal(state.custom["c12s05"].text, "Accessibility audits", "the text survives toggling");
  assert.deepEqual(toPayload(state).custom, [], "but an unchecked Other is not saved");
});

test("no selections is allowed, and the payload carries only ids, never an All pseudo-option", () => {
  assert.equal(isEmptySelection(emptySelection()), true);
  assert.equal(isEmptySelection(setCustomChecked(emptySelection(), "c12s05", true)), false);
  const state = setAll(emptySelection(), "c12s05", true);
  const payload = toPayload({ ...state, subservices: [...state.subservices, "bogus", state.subservices[0]] });
  assert.deepEqual(payload.subserviceIds, ids(service("c12s05").subservices), "real ids only, de-duplicated");
  assert.ok(payload.subserviceIds.every((id) => SUBSERVICE_BY_ID.has(id)));
});

test("rows from the database rebuild the same selection, and 'same' ignores order and blank unchecked Other", () => {
  const state = fromRows([
    { subservice_id: "c12s05u02", service_id: "c12s05", is_custom: false, custom_text: null },
    { subservice_id: "c01s01u02", service_id: "c01s01", is_custom: false, custom_text: null },
    { subservice_id: null, service_id: "c12s05", is_custom: true, custom_text: "Accessibility audits" },
  ]);
  assert.deepEqual(state, { subservices: ["c12s05u02", "c01s01u02"], custom: { c12s05: { checked: true, text: "Accessibility audits" } } });
  const reordered = { subservices: ["c01s01u02", "c12s05u02"], custom: { c12s05: { checked: true, text: " Accessibility audits " }, c01s01: { checked: false, text: "" } } };
  assert.equal(sameSelection(state, reordered), true);
  assert.equal(sameSelection(state, toggleSubservice(state, "c08s01u05")), false);
});

test("counts roll up service -> category -> total, and the review summary groups Category > Service > Subservice", () => {
  let state = setAll(emptySelection(), "c12s05", true);
  state = toggleSubservice(state, "c12s01u07");
  state = setCustomText(setCustomChecked(state, "c12s05", true), "c12s05", "Accessibility audits");
  const apps = service("c12s05").subservices.length;
  assert.equal(countForService(state, "c12s05"), apps + 1, "subservices plus a checked Other");
  assert.equal(countForCategory(state, "c12"), apps + 2);
  assert.equal(totalSelected(state), apps + 2);
  const summary = summarize(state);
  assert.deepEqual(summary.map((c) => c.category.id), ["c12"]);
  assert.deepEqual(summary[0].services.map((s) => s.service.id), ["c12s01", "c12s05"]);
  assert.equal(summary[0].services[1].other, "Accessibility audits");
  assert.equal(summary[0].services[1].subservices.length, apps);
  assert.deepEqual(summarize(emptySelection()), []);
});

test("the two branches are independent states: changing one never changes the other", () => {
  const offer = toggleSubservice(emptySelection(), "c12s05u02");
  const need = emptySelection();
  const offer2 = toggleSubservice(offer, "c01s01u02");
  assert.deepEqual(need, emptySelection());
  assert.deepEqual(offer.subservices, ["c12s05u02"], "toggling returns a new state and leaves the old one alone");
  assert.deepEqual(offer2.subservices, ["c12s05u02", "c01s01u02"]);
});

// ---- search (spec section 5) ----
test("search: case-insensitive partial match across categories, services and subservices, each with its full path", () => {
  const hits = searchCatalog("APP");
  assert.ok(hits.length > 3);
  const paths = hits.map(pathLabel);
  assert.ok(paths.includes("Technology & Electronics > App & Software Testing"), "a service");
  assert.ok(paths.includes("Technology & Electronics > Mobile Devices > App installation"), "a subservice, shown under its parent service");
  assert.ok(paths.includes("Business, Office & Administrative > Web & Software > App development"), "a match in another category");
  assert.ok(hits.every((hit) => hit.path.join(" ").toLowerCase().includes("app")));
  const one = searchCatalog("mobile app testing")[0];
  assert.equal(pathLabel(one), "Technology & Electronics > App & Software Testing > Mobile App Testing (iOS / Android)");
  assert.deepEqual([one.level, one.categoryId, one.serviceId, one.id], ["subservice", "c12", "c12s05", SERVICE_BY_ID.get("c12s05").service.subservices[1].id]);
});

test("search: a category match opens a category, a service match a service, and nothing matching returns nothing", () => {
  assert.deepEqual(searchCatalog("pet care").filter((hit) => hit.level === "category").map((hit) => hit.id), ["c08"]);
  const service = searchCatalog("dog walking")[0];
  assert.deepEqual([service.level, service.categoryId, service.serviceId], ["service", "c08", "c08s01"]);
  assert.deepEqual(searchCatalog("zzzz no such thing"), []);
  assert.deepEqual(searchCatalog("   "), []);
  assert.ok(searchCatalog("a", 5).length <= 5, "the list is bounded");
});

test("search: names that start with the query come before ones that merely contain it, and the catalog is never changed by searching", () => {
  const before = JSON.stringify(CATALOG);
  const levels = searchCatalog("lawn").map((hit) => hit.path.at(-1));
  assert.ok(levels[0].toLowerCase().startsWith("lawn"), levels[0]);
  assert.equal(JSON.stringify(CATALOG), before);
  assert.equal(CATEGORY_BY_ID.size, 20);
});

test("every catalog category has a grid icon", async () => {
  const { categoryIcon } = await import("../src/lib/service-selection.ts");
  const { CATALOG } = await import("../src/lib/service-catalog.ts");
  for (const category of CATALOG) assert.notEqual(categoryIcon(category.id), "", category.name);
  assert.equal(categoryIcon("c99"), "", "an unknown id just shows no icon");
});

test("DEF-015: migration 0045 switches off exactly the three retired categories, with their services and subservices, and deletes nothing", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20240101000045_retire_three_categories.sql", import.meta.url), "utf8");
  for (const id of RETIRED_CATEGORY_IDS) assert.ok(sql.includes(`'${id}'`), id);
  assert.equal((sql.match(/'c\d\d'/g) ?? []).filter((id, i, all) => all.indexOf(id) === i).length, 3, "no other category is touched");
  assert.match(sql, /update public\.service_categories set enabled = false/);
  assert.match(sql, /update public\.services set enabled = false/);
  assert.match(sql, /update public\.subservices set enabled = false/);
  assert.doesNotMatch(sql, /delete from|drop table|truncate/i, "nothing is deleted");
  assert.match(sql, /service_catalog_meta set version = version \+ 1/, "the bump makes the sync pick members up");
});
