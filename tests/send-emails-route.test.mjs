import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Exercises src/app/api/notifications/send-emails/route.ts: the real source in a sandbox with the Supabase
// clients, the provider fetch and the environment mocked.
const require = createRequire(import.meta.url);
const compile = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const libModule = { exports: {} };
runInNewContext(`(function(module, exports) { ${await compile("../src/lib/email-delivery.ts")}\n})`, {})(libModule, libModule.exports);

async function load({ env = {}, session, admin, fetchImpl } = {}) {
  const loaded = { exports: {} };
  const mocks = {
    "@/lib/supabase/server": { createClient: async () => session },
    "@/lib/supabase/admin": { createAdminClient: () => { if (!admin) throw new Error("not configured"); return admin; } },
    "@/lib/email-delivery": libModule.exports,
  };
  runInNewContext(`(function(require, module, exports) { ${await compile("../src/app/api/notifications/send-emails/route.ts")}\n})`,
    { URL, console: { error() {} }, process: { env }, fetch: fetchImpl ?? (async () => { throw new Error("no fetch expected"); }), AbortSignal, Error, Promise, JSON })(
    (id) => mocks[id] ?? require(id), loaded, loaded.exports);
  return loaded.exports;
}
const request = (method = "POST", headers = {}) => new Request("https://example.com/api/notifications/send-emails", { method, headers });
const sessionFor = (user, isAdmin) => ({ auth: { getUser: async () => ({ data: { user }, error: null }) }, rpc: async () => ({ data: isAdmin, error: null }) });
const queue = (rows, recorded, email = "member@example.com") => ({
  rpc: async (name, args) => {
    if (name === "claim_notification_emails") return { data: rows, error: null };
    recorded.push(args);
    return { data: null, error: null };
  },
  auth: { admin: { getUserById: async () => ({ data: { user: email ? { email } : null } }) } },
});
const row = { email_id: "e-1", recipient_id: "u-1", notification_id: "n-1", type: "posting_restricted", message: "Notice from ESG: Posting is paused.", attempts: 0 };

test("send-emails: a stranger, a signed-out visitor and a non-admin member get nothing", async () => {
  const route = await load({ env: { RESEND_API_KEY: "k", CRON_SECRET: "s3cret" }, session: sessionFor(null, false) });
  assert.equal((await route.GET(request("GET"))).status, 401, "no secret, GET");
  assert.equal((await route.GET(request("GET", { authorization: "Bearer wrong" }))).status, 401);
  assert.equal((await route.POST(request("POST"))).status, 401, "signed out");
  const member = await load({ env: { RESEND_API_KEY: "k" }, session: sessionFor({ id: "u-1" }, false) });
  assert.equal((await member.POST(request("POST"))).status, 403, "a member is not an administrator");
  const crossSite = await load({ env: { RESEND_API_KEY: "k" }, session: sessionFor({ id: "a-1" }, true) });
  assert.equal((await crossSite.POST(request("POST", { origin: "https://evil.example" }))).status, 403);
});

test("send-emails: without a provider key the queue is left alone and the answer says so", async () => {
  const recorded = [];
  const route = await load({ env: { CRON_SECRET: "s" }, admin: queue([row], recorded) });
  const body = await (await route.GET(request("GET", { authorization: "Bearer s" }))).json();
  assert.equal(body.configured, false);
  assert.equal(recorded.length, 0, "nothing was claimed or marked");
});

test("send-emails: an administrator's call sends the notification text to the member's address and records 'sent' with the provider reference", async () => {
  const recorded = []; const sends = [];
  const fetchImpl = async (url, init) => { sends.push([url, init]); return { ok: true, status: 200, json: async () => ({ id: "prov-1" }) }; };
  const route = await load({ env: { RESEND_API_KEY: "k" }, session: sessionFor({ id: "a-1" }, true), admin: queue([row], recorded), fetchImpl });
  const body = await (await route.POST(request("POST"))).json();
  assert.deepEqual(JSON.parse(JSON.stringify(body)), { ok: true, configured: true, sent: 1, failed: 0, skipped: 0 });
  const payload = JSON.parse(sends[0][1].body);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.to)), ["member@example.com"]);
  assert.match(payload.text, /Posting is paused\./);
  assert.equal(sends[0][1].headers["Idempotency-Key"], "esg-email-e-1-0");
  assert.deepEqual(JSON.parse(JSON.stringify(recorded[0])), { p_email_id: "e-1", p_outcome: "sent", p_error: null, p_provider_ref: "prov-1" });
});

test("send-emails: a provider refusal is recorded as failed with a short code only; a member with no address is skipped; one failure does not stop the rest", async () => {
  const recorded = [];
  let call = 0;
  const fetchImpl = async () => { call += 1; return { ok: false, status: 422, json: async () => ({ message: "secret provider text member@example.com" }) }; };
  const rows = [row, { ...row, email_id: "e-2", recipient_id: "u-2" }];
  const route = await load({ env: { RESEND_API_KEY: "k", CRON_SECRET: "s" }, admin: queue(rows, recorded), fetchImpl });
  const body = await (await route.GET(request("GET", { authorization: "Bearer s" }))).json();
  assert.equal(body.failed, 2);
  assert.equal(call, 2);
  assert.deepEqual(recorded.map((item) => item.p_error), ["provider_rejected", "provider_rejected"]);
  assert.doesNotMatch(JSON.stringify(recorded), /secret provider text|member@example\.com/, "no provider text or address is stored");

  const none = []; 
  const skipped = await load({ env: { RESEND_API_KEY: "k", CRON_SECRET: "s" }, admin: queue([row], none, null) });
  const skipBody = await (await skipped.GET(request("GET", { authorization: "Bearer s" }))).json();
  assert.equal(skipBody.skipped, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(none[0])), { p_email_id: "e-1", p_outcome: "skipped", p_error: "no_email_address", p_provider_ref: null });

  const timeouts = [];
  const timeout = await load({ env: { RESEND_API_KEY: "k", CRON_SECRET: "s" }, admin: queue([row], timeouts), fetchImpl: async () => { const failure = new Error("t"); failure.name = "TimeoutError"; throw failure; } });
  await timeout.GET(request("GET", { authorization: "Bearer s" }));
  assert.equal(timeouts[0].p_error, "timeout");
});
