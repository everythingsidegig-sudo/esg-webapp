"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import AdminEmailRetry from "@/components/AdminEmailRetry";
import AdminNoticeResend from "@/components/AdminNoticeResend";
import AdminPager from "@/components/AdminPager";
import { createClient } from "@/lib/supabase/client";
import { PAGE_SIZE, adminError, isUuid } from "@/lib/admin";
import { emailErrorLabel, emailStateLabel } from "@/lib/email-delivery";
import { AUDIENCES, NOTICE_MAX, READ_STATES, SOURCES, noticePreview, noticeProblem, sourceLabel } from "@/lib/notices";

type Recipient = { user_id: string; username: string; role: string };
type Row = { id: string; recipient_reference?: string | null; gig_reference?: string | null; template_key?: string | null; template_version?: number | null; recipient_username: string | null; type: string; message: string; gig_id: string | null; announcement_id: string | null; read: boolean; created_at: string; event_id?: string; attempts?: number; is_resend?: boolean; resent_by_username?: string | null; can_resend?: boolean; email_status?: string | null; email_attempts?: number | null; email_error?: string | null; email_updated_at?: string | null; can_retry_email?: boolean; total_count: number };
type Preview = { key: string; noticeId: string; recipients: Recipient[]; targetId: string };

// ESG-OPS-001 section 11: what members were sent, and notices to the people a problem affects.
function AdminNotifications() {
  const supabase = createClient();
  const params = useSearchParams();
  const pending = useRef(false);
  const startType = params.get("audience") === "user" ? "user" : "gig";
  const [audience, setAudience] = useState<string>(startType);
  const [targetId, setTargetId] = useState(params.get("id") ?? "");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [mailing, setMailing] = useState(false);
  const [mailNote, setMailNote] = useState<string | null>(null);

  const [source, setSource] = useState("");
  const [read, setRead] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: Row[]; error: string | null } | null>(null);
  const key = JSON.stringify([source, read, query, offset, reload]);
  const current = result && result.key === key ? result : null;

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_notifications", { p_source: source || null, p_read: read || null, p_query: query.trim() || null, p_limit: PAGE_SIZE, p_offset: offset })
      .then(({ data, error }) => { if (alive) setResult({ key, rows: (data as Row[] | null) ?? [], error: error ? adminError(error) : null }); });
    return () => { alive = false; };
  }, [supabase, source, read, query, offset, key]);

  const target = AUDIENCES.find((item) => item.value === audience) ?? AUDIENCES[0];
  const previewKey = `${audience}|${targetId.trim()}`;
  const ready = preview !== null && preview.key === previewKey;

  async function showPreview() {
    if (pending.current) return;
    setSent(null); setFormError(null);
    const typed = targetId.trim();
    if (!typed) { setFormError(`Paste the ${target.idLabel} (from the page that shows it).`); return; }
    const problem = noticeProblem(message);
    if (problem) { setFormError(problem); return; }
    pending.current = true; setBusy(true);
    // A UUID is used as typed; an ESG-USR / ESG-GIG number is turned into the UUID by the server first.
    let resolved = typed;
    if (!isUuid(typed)) {
      const { data: found, error: lookupError } = await supabase.rpc("admin_resolve_reference", { p_kind: audience === "gig" ? "gig" : "user", p_text: typed });
      if (lookupError) { pending.current = false; setBusy(false); setFormError(adminError(lookupError)); return; }
      if (!found) { pending.current = false; setBusy(false); setFormError(`Nothing matches that. Paste the ${target.idLabel} (from the page that shows it).`); return; }
      resolved = found as string;
    }
    const { data, error } = await supabase.rpc("admin_announcement_audience", { p_audience_type: audience, p_target_id: resolved });
    pending.current = false; setBusy(false);
    if (error) { setFormError(adminError(error)); return; }
    const recipients = (data as Recipient[] | null) ?? [];
    if (recipients.length === 0) { setPreview(null); setFormError("No one would receive this notice. Check the ID."); return; }
    setPreview({ key: previewKey, noticeId: crypto.randomUUID(), recipients, targetId: resolved });
  }

  async function send() {
    if (!preview || !ready || pending.current) return;
    const problem = noticeProblem(message);
    if (problem) { setFormError(problem); return; }
    if (!window.confirm(`Send this notice to ${preview.recipients.length} ${preview.recipients.length === 1 ? "person" : "people"}? It cannot be taken back.`)) return;
    pending.current = true; setBusy(true); setFormError(null);
    // The same notice id is used for a retry, so a second tap or a dropped connection never sends it twice.
    const { data, error } = await supabase.rpc("admin_send_announcement", {
      p_id: preview.noticeId, p_audience_type: audience, p_target_id: preview.targetId, p_message: message.trim(), p_expected_count: preview.recipients.length });
    pending.current = false; setBusy(false);
    if (error) { setFormError(adminError(error)); return; }
    setSent(`Sent to ${data as number} ${data === 1 ? "person" : "people"}.`);
    setPreview(null); setMessage(""); setReload((value) => value + 1);
  }

  // Emails also go out on a schedule when one is set up; this sends whatever is waiting right now.
  async function sendWaiting() {
    if (pending.current) return;
    pending.current = true; setMailing(true); setMailNote(null);
    try {
      const response = await fetch("/api/notifications/send-emails", { method: "POST" });
      const body = (await response.json().catch(() => null)) as { configured?: boolean; sent?: number; failed?: number; skipped?: number; error?: string } | null;
      if (!response.ok) setMailNote(body?.error ?? "Couldn't send the waiting emails.");
      else if (body?.configured === false) setMailNote("Email sending is not set up yet (the email provider key is missing), so nothing was sent.");
      else setMailNote(`${body?.sent ?? 0} accepted by the provider, ${body?.failed ?? 0} failed, ${body?.skipped ?? 0} skipped.`);
      setReload((value) => value + 1);
    } catch { setMailNote("Couldn't send the waiting emails."); }
    finally { pending.current = false; setMailing(false); }
  }

  const field = "w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  const rows = current?.rows ?? [];
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">Notifications</h1>

      <section aria-label="Send a notice" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
        <h2 className="text-lg font-semibold">Send a notice</h2>
        <p className="text-xs text-neutral-500">For people a problem affects. Notices to every member are switched off until ESG approves who may receive them.</p>
        <label className="block text-sm font-medium">Who is it for?
          <select value={audience} onChange={(event) => { setAudience(event.target.value); setFormError(null); }} className={`${field} mt-1`}>
            {AUDIENCES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">{target.idLabel}
          <input value={targetId} onChange={(event) => { setTargetId(event.target.value); setFormError(null); }} placeholder="Paste the ID" className={`${field} mt-1`} />
          <span className="text-xs font-normal text-neutral-500">{target.help}</span>
        </label>
        <label className="block text-sm font-medium">Notice
          <textarea rows={3} maxLength={NOTICE_MAX} value={message} onChange={(event) => { setMessage(event.target.value); setFormError(null); }} className={`${field} mt-1`} />
        </label>
        {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
        {sent && <p role="status" className="text-sm text-brand-700">{sent}</p>}
        {!ready ? (
          <button type="button" disabled={busy} onClick={() => void showPreview()} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 font-medium text-brand-700 disabled:opacity-60">Preview who gets it</button>
        ) : (
          <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
            <p className="text-sm font-medium">{preview.recipients.length} {preview.recipients.length === 1 ? "person gets" : "people get"} this:</p>
            <p className="rounded-lg bg-white p-2 text-sm">{noticePreview(message)}</p>
            <ul className="text-sm text-neutral-700">
              {preview.recipients.map((person) => <li key={person.user_id}>@{person.username} <span className="text-xs text-neutral-500">({person.role})</span></li>)}
            </ul>
            <button type="button" disabled={busy} onClick={() => void send()} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">
              {busy ? "Sending…" : `Send to ${preview.recipients.length} ${preview.recipients.length === 1 ? "person" : "people"}`}
            </button>
          </div>
        )}
      </section>

      <section aria-label="What was sent" className="space-y-3">
        <h2 className="text-lg font-semibold">What members were sent</h2>
        <p className="text-xs text-neutral-500">In-app notifications, and the email sent for event notices. &ldquo;Accepted by the email provider&rdquo; is not proof the member received or read it. Viewing this list is recorded in the audit log.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={mailing} onClick={() => void sendWaiting()} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 text-sm font-medium text-brand-700 disabled:opacity-60">{mailing ? "Sending…" : "Send waiting emails now"}</button>
          {mailNote && <p role="status" className="text-sm text-neutral-700">{mailNote}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="text-sm font-medium">Kind
            <select value={source} onChange={(event) => { setSource(event.target.value); setOffset(0); }} className={`${field} mt-1 block`}>
              {SOURCES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">Read
            <select value={read} onChange={(event) => { setRead(event.target.value); setOffset(0); }} className={`${field} mt-1 block`}>
              {READ_STATES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">Member
            <input value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0); }} placeholder="Username" className={`${field} mt-1 block`} />
          </label>
        </div>
        {!current && <p className="text-neutral-500">Loading…</p>}
        {current?.error && <p role="alert" className="text-sm text-red-600">{current.error}</p>}
        {current && !current.error && (rows.length === 0 ? <p className="text-sm text-neutral-500">Nothing matches.</p> : <>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="rounded-2xl border border-neutral-200 bg-white p-3 text-sm">
                <p><strong>@{row.recipient_username ?? "removed member"}</strong>{row.recipient_reference ? ` (${row.recipient_reference})` : ""} · {sourceLabel(row.type)} · {row.read ? "read" : "not read yet"}</p>
                <p className="text-neutral-700">{row.message}</p>
                {(row.attempts ?? 1) > 1 || row.is_resend ? <p className="text-xs text-neutral-500">{row.is_resend ? `Sent again by @${row.resent_by_username ?? "an administrator"} · ` : ""}Event {row.event_id} · {row.attempts} {row.attempts === 1 ? "delivery" : "deliveries"} in the app</p> : null}
                <p className="text-xs text-neutral-400">{new Date(row.created_at).toLocaleString()}{row.gig_reference ? ` · ${row.gig_reference}` : ""}{row.template_key ? ` · template ${row.template_key} v${row.template_version}` : ""}{row.announcement_id ? ` · notice ${row.announcement_id}` : ""}</p>
                {row.email_status !== undefined && <p className="text-xs text-neutral-500">{emailStateLabel(row.email_status)}{row.email_status && row.email_status !== "queued" && row.email_status !== "sending" ? ` · ${row.email_attempts ?? 0} ${row.email_attempts === 1 ? "attempt" : "attempts"}` : ""}{row.email_error ? ` · ${emailErrorLabel(row.email_error)}` : ""}{row.email_updated_at ? ` · ${new Date(row.email_updated_at).toLocaleString()}` : ""}</p>}
                {row.can_retry_email && <div className="mt-2"><AdminEmailRetry notificationId={row.id} onDone={(message) => { setSent(message); setReload((value) => value + 1); }} /></div>}
                {row.can_resend && <div className="mt-2"><AdminNoticeResend notificationId={row.id} onDone={(message) => { setSent(message); setReload((value) => value + 1); }} /></div>}
              </li>
            ))}
          </ul>
          <AdminPager offset={offset} shown={rows.length} total={rows[0]?.total_count ?? 0} pageSize={PAGE_SIZE} busy={!current} onPage={setOffset} />
        </>)}
      </section>
    </div>
  );
}

export default function AdminNotificationsPage() {
  return <Suspense fallback={<p className="text-neutral-500">Loading…</p>}><AdminNotifications /></Suspense>;
}
