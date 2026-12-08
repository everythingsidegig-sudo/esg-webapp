"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import { createClient } from "@/lib/supabase/client";
import { CLOSURE_OUTCOMES, MAX_DISPUTE_TEXT } from "@/lib/disputes";
import { rpcActionError } from "@/lib/journey";

type Case = { gig_id: string; title: string; poster_username: string | null; helper_username: string | null; reporter_username: string | null; report_reason: string | null; reported_at: string; requested_at: string | null };
type Message = { id: string; sender_username: string | null; body: string; created_at: string };

// ESG-FS-DISP-010/011: the administrator's review screen. Only an ESG administrator (a row in esg_admins) gets
// any data: the database functions refuse everyone else, so hiding this page is a courtesy, not the protection.
function AdminDisputesInner() {
  const supabase = createClient();
  const focus = useSearchParams().get("gig");
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [cases, setCases] = useState<Case[]>([]);
  const [selected, setSelected] = useState<string | null>(focus);
  const [messages, setMessages] = useState<{ gigId: string; rows: Message[] } | null>(null);
  const [reload, setReload] = useState(0);
  const [outcome, setOutcome] = useState<string>("resolved");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);

  useEffect(() => {
    let alive = true;
    async function run() {
      const { data: isAdmin, error: adminError } = await supabase.rpc("is_esg_admin");
      if (!alive) return;
      if (adminError || !isAdmin) { setAllowed(false); return; }
      setAllowed(true);
      const { data, error: queueError } = await supabase.rpc("admin_dispute_queue");
      if (!alive) return;
      if (queueError) { setError("Couldn't load reported disputes."); return; }
      setCases((data as Case[] | null) ?? []);
    }
    void run();
    return () => { alive = false; };
  }, [supabase, reload]);

  useEffect(() => {
    if (!selected || !allowed) return;
    let active = true;
    supabase.rpc("admin_dispute_messages", { p_gig_id: selected }).then(({ data }) => { if (active) setMessages({ gigId: selected, rows: (data as Message[] | null) ?? [] }); });
    return () => { active = false; };
  }, [supabase, selected, allowed]);

  async function close(gigId: string) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      const { error: closeError } = await supabase.rpc("admin_close_dispute", { p_gig_id: gigId, p_outcome: outcome, p_reason: reason });
      if (closeError) throw closeError;
      setNotice("Dispute closed. Both members were notified."); setSelected(null); setReason("");
      setReload((value) => value + 1);
    } catch (failure) { setError(rpcActionError(failure, "Couldn't close the dispute.")); }
    finally { pending.current = false; setBusy(false); }
  }

  if (allowed === null) return <p className="text-neutral-500">Loading…</p>;
  if (!allowed) return <p role="alert" className="text-neutral-700">You don&apos;t have access to this page.</p>;
  const chosen = cases.find((item) => item.gig_id === selected) ?? null;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">Reported disputes</h1>
      {notice && <p role="status" className="text-sm text-brand-700">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {cases.length === 0 && <p className="text-neutral-500">No reported disputes are waiting for review.</p>}
      <ul className="space-y-2">
        {cases.map((item) => (
          <li key={item.gig_id} className="rounded-2xl border border-neutral-200 bg-white p-4">
            <button type="button" onClick={() => { setSelected(item.gig_id); setError(null); setNotice(null); }} className="w-full text-left">
              <div className="font-medium">{item.title}</div>
              <div className="text-sm text-neutral-500">Poster @{item.poster_username ?? "?"} · Helper @{item.helper_username ?? "?"} · Reported by @{item.reporter_username ?? "?"}</div>
            </button>
          </li>
        ))}
      </ul>
      {chosen && (
        <section aria-label="Review dispute" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="font-semibold">{chosen.title}</h2>
          <p className="text-sm text-neutral-700"><strong>Report:</strong> {chosen.report_reason}</p>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-neutral-500">Chat history</h3>
            {!messages || messages.gigId !== chosen.gig_id || messages.rows.length === 0 ? <p className="text-sm text-neutral-500">No messages.</p>
              : <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl bg-neutral-50 p-3 text-sm">
                  {messages.rows.map((message) => <li key={message.id}><span className="font-medium">@{message.sender_username ?? "?"}:</span> {message.body}</li>)}
                </ul>}
          </div>
          <label className="block text-sm font-medium">Outcome
            <select value={outcome} onChange={(event) => setOutcome(event.target.value)} className="mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2">
              {CLOSURE_OUTCOMES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Closure reason (required, shown to both members)
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={MAX_DISPUTE_TEXT} rows={3} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
          </label>
          <p className="text-xs text-neutral-500">Closing a dispute does not record a payment, a refund or a finding of fault.</p>
          <button type="button" disabled={busy || !reason.trim()} onClick={() => void close(chosen.gig_id)}
            className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">{busy ? "Closing…" : "Close dispute"}</button>
        </section>
      )}
    </div>
  );
}

export default function AdminDisputes() {
  return <AuthGuard><Suspense fallback={<p>Loading…</p>}><AdminDisputesInner /></Suspense></AuthGuard>;
}
