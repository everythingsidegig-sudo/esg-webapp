"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import {
  MIN_EVIDENCE_PURPOSE, OUTCOMES, PRIORITIES, TARGET_LABEL, closeProblem, outcomeLabel, priorityLabel, reasonLabel, statusLabel,
} from "@/lib/safety";

type Detail = {
  id: string; target_type: string; reason: string; details: string; priority: string; status: string; outcome: string | null;
  created_at: string; updated_at: string; closed_at: string | null; closed_by: string | null; snapshot: Record<string, unknown>;
  reporter: { id: string; username: string } | null; target_user: { id: string; username: string; reference?: string | null } | null;
  target_gig: { id: string; title: string; status: string; reference?: string | null } | null;
  events: { id: number; event: string; note: string | null; actor: string | null; created_at: string }[];
};
type Message = { id: string; sender_username: string; body: string; created_at: string };
const EVENT_LABEL: Record<string, string> = {
  submitted: "Report received", priority_changed: "Priority changed", status_changed: "Status changed", note: "Private note", evidence_viewed: "Messages opened",
};
const eventLabel = (event: string) => EVENT_LABEL[event] ?? (event.startsWith("closed:") ? `Closed: ${outcomeLabel(event.slice(7))}` : event);

// One report: what was reported (frozen when it was sent), the trail so far, and the reviewer's controls.
function AdminSafetyReport({ id }: { id: string }) {
  const supabase = createClient();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [priority, setPriority] = useState("");
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("");
  const [closeReason, setCloseReason] = useState("");
  const [purpose, setPurpose] = useState("");
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_safety_report", { p_id: id }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) { setError(adminError(failure)); return; }
      const report = data as Detail;
      setDetail(report); setPriority(report.priority); setError(null);
    });
    return () => { alive = false; };
  }, [supabase, id, reload]);

  async function save(change: { status?: string; saveNote?: boolean }) {
    if (!detail || busy) return;
    const changedPriority = priority !== detail.priority ? priority : null;
    const text = change.saveNote ? note.trim() : "";
    if (!changedPriority && !change.status && !text) { setError("Change something or add a note."); return; }
    setBusy(true); setError(null); setNotice(null);
    const { error: failure } = await supabase.rpc("admin_safety_update", {
      p_id: id, p_expected_updated_at: detail.updated_at, p_priority: changedPriority, p_status: change.status ?? null, p_note: text || null });
    setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setNote(""); setNotice("Saved."); setReload((value) => value + 1);
  }

  async function close() {
    if (!detail || busy) return;
    const problem = closeProblem(outcome, closeReason);
    if (problem) { setError(problem); return; }
    if (!window.confirm("Close this report? It cannot be reopened.")) return;
    setBusy(true); setError(null); setNotice(null);
    const { error: failure } = await supabase.rpc("admin_safety_close", { p_id: id, p_expected_updated_at: detail.updated_at, p_outcome: outcome, p_reason: closeReason.trim() });
    setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setNotice("Report closed. The person who reported it has been thanked."); setReload((value) => value + 1);
  }

  async function readMessages() {
    if (busy) return;
    if (purpose.trim().length < MIN_EVIDENCE_PURPOSE) { setError(`Write why you need to read these messages (at least ${MIN_EVIDENCE_PURPOSE} characters).`); return; }
    setBusy(true); setError(null);
    const { data, error: failure } = await supabase.rpc("admin_safety_evidence", { p_id: id, p_purpose: purpose.trim() });
    setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setMessages((data as Message[] | null) ?? []); setReload((value) => value + 1);
  }

  if (!detail) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <p className="text-neutral-500">Loading…</p>;
  const closed = detail.status === "closed";
  const field = "w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  const person = (who: { id: string; username: string } | null) => who ? <Link href={`/admin/users/${who.id}`} className="font-medium text-brand-700 hover:underline">@{who.username}</Link> : "a removed member";
  return (
    <div className="space-y-5">
      <Link href="/admin/safety" className="touch-link text-sm font-medium text-brand-700">← Safety reports</Link>
      <h1 className="text-2xl font-extrabold">{TARGET_LABEL[detail.target_type] ?? detail.target_type} report: {reasonLabel(detail.reason)}</h1>
      <p className="text-xs text-neutral-500">Opening this report was recorded in the audit log. Report ID {detail.id}</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {notice && <p role="status" className="text-sm text-brand-700">{notice}</p>}

      <section aria-label="What was reported" className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
        <p>Status <strong>{statusLabel(detail.status)}</strong>{detail.outcome ? <> · {outcomeLabel(detail.outcome)} by @{detail.closed_by}</> : null} · Priority <strong>{priorityLabel(detail.priority)}</strong></p>
        <p>Reported by {person(detail.reporter)} on {new Date(detail.created_at).toLocaleString()}</p>
        {detail.target_user && <p>About {person(detail.target_user)}{detail.target_user.reference ? ` (${detail.target_user.reference})` : ""}</p>}
        {detail.target_gig && <p>About the gig <Link href={`/admin/gigs/${detail.target_gig.id}`} className="font-medium text-brand-700 hover:underline">{detail.target_gig.title}</Link>{detail.target_gig.reference ? ` (${detail.target_gig.reference})` : ""} ({detail.target_gig.status})</p>}
        {detail.details ? <p className="whitespace-pre-wrap rounded-xl bg-neutral-50 p-3">{detail.details}</p> : <p className="text-neutral-500">No details were written.</p>}
        <details className="pt-1"><summary className="cursor-pointer text-neutral-600">What it looked like when it was reported</summary>
          <dl className="mt-1 space-y-0.5 text-xs text-neutral-600">
            {Object.entries(detail.snapshot).map(([name, value]) => <div key={name}><dt className="inline font-medium">{name.replace(/_/g, " ")}: </dt><dd className="inline">{String(value ?? "—")}</dd></div>)}
          </dl>
        </details>
      </section>

      <section aria-label="Trail" className="space-y-1">
        <h2 className="text-lg font-semibold">Trail</h2>
        <ul className="space-y-1.5">
          {detail.events.map((event) => (
            <li key={event.id} className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
              <p><strong>{eventLabel(event.event)}</strong>{event.actor ? ` · @${event.actor}` : ""} <span className="text-xs text-neutral-400">{new Date(event.created_at).toLocaleString()}</span></p>
              {event.note && <p className="whitespace-pre-wrap text-neutral-700">{event.note}</p>}
            </li>
          ))}
        </ul>
      </section>

      {detail.target_gig && (
        <section aria-label="Messages" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="text-lg font-semibold">Gig messages</h2>
          <p className="text-xs text-neutral-500">Private messages are read only for a stated reason. Your reason and this access are recorded.</p>
          {messages === null ? <>
            <label className="block text-sm font-medium" htmlFor="purpose">Why do you need to read them?</label>
            <textarea id="purpose" rows={2} maxLength={500} value={purpose} onChange={(event) => setPurpose(event.target.value)} className={field} />
            <button type="button" disabled={busy} onClick={() => void readMessages()} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 font-medium text-brand-700 disabled:opacity-60">Show messages</button>
          </> : messages.length === 0 ? <p className="text-sm text-neutral-500">No messages on this gig.</p> : (
            <ul className="space-y-1">{messages.map((message) => <li key={message.id} className="text-sm"><strong>@{message.sender_username}</strong> <span className="text-xs text-neutral-400">{new Date(message.created_at).toLocaleString()}</span><br />{message.body}</li>)}</ul>
          )}
        </section>
      )}

      {!closed && (
        <>
          <section aria-label="Review" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="text-lg font-semibold">Review</h2>
            <label className="block text-sm font-medium">Priority
              <select value={priority} onChange={(event) => setPriority(event.target.value)} className={`${field} mt-1`}>{PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
            </label>
            <label className="block text-sm font-medium">Private note (only administrators see it)
              <textarea rows={2} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} className={`${field} mt-1`} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void save({ saveNote: true })} className="min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white disabled:opacity-60">Save</button>
              {detail.status === "open"
                ? <button type="button" disabled={busy} onClick={() => void save({ status: "in_review", saveNote: true })} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 font-medium disabled:opacity-60">Start review</button>
                : <button type="button" disabled={busy} onClick={() => void save({ status: "open", saveNote: true })} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 font-medium disabled:opacity-60">Back to open</button>}
            </div>
          </section>
          <section aria-label="Close" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="text-lg font-semibold">Close this report</h2>
            <p className="text-xs text-neutral-500">Suspending a member or hiding a gig is not built yet. &ldquo;Action taken&rdquo; only records that something was done elsewhere. The person who reported it gets a thank-you, not the outcome.</p>
            <label className="block text-sm font-medium">Outcome
              <select value={outcome} onChange={(event) => setOutcome(event.target.value)} className={`${field} mt-1`}>
                <option value="">Choose…</option>{OUTCOMES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Reason (required)
              <textarea rows={2} maxLength={2000} value={closeReason} onChange={(event) => setCloseReason(event.target.value)} className={`${field} mt-1`} />
            </label>
            <button type="button" disabled={busy} onClick={() => void close()} className="min-h-11 w-full rounded-xl bg-neutral-900 font-semibold text-white disabled:opacity-60">Close report</button>
          </section>
        </>
      )}
    </div>
  );
}

export default function AdminSafetyReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AdminSafetyReport id={id} />;
}
