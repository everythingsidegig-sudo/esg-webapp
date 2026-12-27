"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import AssistedDraftForm from "@/components/AssistedDraftForm";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { formatMoney } from "@/lib/money";
import { paymentMethodsLabel } from "@/lib/payment-methods";
import { AUTH_METHODS, eventLabel, isoToLocal, localToIso, methodLabel, stateLabel } from "@/lib/assisted";

type Detail = {
  gig_id: string; gig_reference?: string | null; status: string; service_type: string; title: string; description: string; amount: number; price_type: string;
  scheduled_at: string | null; location_text: string | null; payment_methods: string[]; poster: { id: string; username: string; reference?: string | null };
  state: string; version: number; pending_since: string; expires_at: string; authorization_method: string | null; authorization_reference: string | null;
  authorized_at: string | null; authorized_version: number | null; published_at: string | null; created_by: string | null; published_by_admin: string | null;
  poster_restricted: boolean; events: { event: string; version: number | null; note: string | null; actor: string | null; created_at: string }[];
};

// ESG-OPS-001 9.2: one assisted draft: what the member will see, where approval stands, and the gate to post it.
function AdminAssistedDraft({ id }: { id: string }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_assisted_draft", { p_gig_id: id }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setDetail(data as Detail); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, id, reload]);

  async function act(message: string, call: () => PromiseLike<{ error: unknown }>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    const { error: failure } = await call();
    pending.current = false; setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setNotice(message); setReload((value) => value + 1);
  }

  if (!detail) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <p className="text-neutral-500">Loading…</p>;
  const open = detail.state === "pending" || detail.state === "authorized" || detail.state === "rejected";
  const field = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-5">
      <Link href="/admin/assisted" className="touch-link text-sm font-medium text-brand-700">← Assisted posting</Link>
      <h1 className="text-2xl font-extrabold">{detail.title}</h1>
      <p className="text-xs text-neutral-500">Opening this page was recorded in the audit log. {detail.gig_reference ? `${detail.gig_reference} · ` : ""}Gig ID {detail.gig_id}</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {notice && <p role="status" className="text-sm text-brand-700">{notice}</p>}

      <section aria-label="Status" className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
        <p>For <Link href={`/admin/users/${detail.poster.id}`} className="font-medium text-brand-700 hover:underline">@{detail.poster.username}</Link>{detail.poster.reference ? ` (${detail.poster.reference})` : ""} · prepared by @{detail.created_by ?? "removed admin"}</p>
        <p><strong>{stateLabel(detail.state)}</strong> · version {detail.version}</p>
        {(detail.state === "pending" || detail.state === "authorized") && <p className="text-neutral-600">Expires {new Date(detail.expires_at).toLocaleDateString()} if not posted.</p>}
        {detail.authorization_method && <p>Approval: {methodLabel(detail.authorization_method)}{detail.authorization_reference ? ` · ${detail.authorization_reference}` : ""}{detail.authorized_version !== null ? ` · version ${detail.authorized_version}` : ""}</p>}
        {detail.published_at && <p>Posted {new Date(detail.published_at).toLocaleString()}{detail.published_by_admin ? ` by @${detail.published_by_admin}` : " by the member"}</p>}
        {detail.poster_restricted && detail.state !== "published" && <p className="text-red-700">Posting is restricted or the account is suspended, so this cannot be posted.</p>}
      </section>

      <section aria-label="Gig" className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
        <p className="font-medium">{detail.service_type}</p>
        <p className="text-neutral-700">{detail.description}</p>
        <p>{formatMoney(detail.amount)} · {detail.price_type === "fixed" ? "Fixed" : "Negotiable"} · {paymentMethodsLabel(detail.payment_methods) || "No payment method yet"}</p>
        <p>{detail.scheduled_at ? new Date(detail.scheduled_at).toLocaleString() : "No date yet"} · {detail.location_text}</p>
        {open && !editing && <button type="button" onClick={() => setEditing(true)} className="mt-2 min-h-11 rounded-xl border border-brand-600 bg-white px-4 text-sm font-medium text-brand-700">Revise the draft</button>}
      </section>

      {open && editing && (
        <section aria-label="Revise" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="text-lg font-semibold">Revise the draft</h2>
          <p className="text-xs text-neutral-500">Any change makes a new version. An earlier approval no longer applies and the member is asked to review again.</p>
          <AssistedDraftForm initial={{ serviceType: detail.service_type, title: detail.title, description: detail.description, amount: String(detail.amount), priceType: detail.price_type,
              scheduledAt: isoToLocal(detail.scheduled_at), location: detail.location_text ?? "", methods: detail.payment_methods }}
            submitLabel="Save as a new version" extra={{ label: "What changed and why", help: "Kept in the record.", minLength: 5 }}
            onSubmit={async (values, note) => {
              const { error: failure } = await supabase.rpc("admin_update_assisted_draft", {
                p_gig_id: id, p_expected_version: detail.version, p_service_type: values.serviceType, p_title: values.title, p_description: values.description,
                p_amount: Number(values.amount), p_price_type: values.priceType, p_scheduled_at: localToIso(values.scheduledAt), p_location_text: values.location,
                p_payment_methods: values.methods, p_note: note });
              if (failure) return adminError(failure);
              setEditing(false); setNotice("Saved as a new version. The member was asked to review it."); setReload((value) => value + 1);
              return null;
            }} />
        </section>
      )}

      {detail.state === "pending" && (
        <section aria-label="Record approval" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="text-lg font-semibold">Record the member&rsquo;s approval</h2>
          <p className="text-xs text-neutral-500">Only if the member cannot post it themselves and has clearly approved version {detail.version} through support. Silence is not approval. The member can also approve it in the app.</p>
          <label className="block text-sm font-medium">How did they approve?
            <select value={method} onChange={(event) => setMethod(event.target.value)} className={field}>
              <option value="">Choose…</option>{AUTH_METHODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Reference<input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={500} placeholder="Ticket number, or the date and what they said" className={field} /></label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} />I verified this is the member and they approved this version</label>
          <button type="button" disabled={busy} onClick={() => void act("Approval recorded.", () => supabase.rpc("admin_record_authorization", { p_gig_id: id, p_expected_version: detail.version, p_method: method, p_reference: reference, p_verified: verified }))}
            className="min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white disabled:opacity-60">Record approval</button>
        </section>
      )}

      {detail.state === "authorized" && (
        <section aria-label="Post" className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="text-lg font-semibold">Post the gig</h2>
          <p className="text-xs text-neutral-500">Posts version {detail.version} for the member, exactly as approved. It checks the approval, the date, the service and the member&rsquo;s posting status again.</p>
          <button type="button" disabled={busy} onClick={() => { if (window.confirm("Post this gig publicly for the member?")) void act("Posted.", () => supabase.rpc("admin_publish_assisted_draft", { p_gig_id: id, p_expected_version: detail.version })); }}
            className="min-h-11 w-full rounded-xl bg-neutral-900 font-semibold text-white disabled:opacity-60">Post for the member</button>
        </section>
      )}

      <section aria-label="Trail" className="space-y-1">
        <h2 className="text-lg font-semibold">Trail</h2>
        <ul className="space-y-1.5">
          {detail.events.map((event, index) => (
            <li key={index} className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
              <p><strong>{eventLabel(event.event)}</strong>{event.version ? ` · v${event.version}` : ""}{event.actor ? ` · @${event.actor}` : ""} <span className="text-xs text-neutral-400">{new Date(event.created_at).toLocaleString()}</span></p>
              {event.note && <p className="whitespace-pre-wrap text-neutral-700">{event.note}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AdminAssistedDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AdminAssistedDraft id={id} />;
}
