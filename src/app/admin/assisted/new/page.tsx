"use client";

import { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import AssistedDraftForm from "@/components/AssistedDraftForm";
import { createClient } from "@/lib/supabase/client";
import { adminError, type AdminUserRow } from "@/lib/admin";
import { EMPTY_DRAFT, localToIso } from "@/lib/assisted";

// ESG-OPS-001 9.1: pick the member, record how the request was verified, fill in the gig. It is created as a private draft.
function NewAssistedDraft() {
  const supabase = createClient();
  const router = useRouter();
  const params = useSearchParams();
  const requestId = useRef<string>(crypto.randomUUID());
  const [poster, setPoster] = useState<{ id: string; username: string } | null>(
    params.get("poster") ? { id: params.get("poster") as string, username: params.get("name") ?? "member" } : null);
  const [text, setText] = useState("");
  const [choices, setChoices] = useState<AdminUserRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function find() {
    setError(null);
    const { data, error: failure } = await supabase.rpc("admin_search_users", { p_query: text.trim(), p_limit: 5, p_offset: 0 });
    if (failure) { setError(adminError(failure)); return; }
    const rows = (data as AdminUserRow[] | null) ?? [];
    if (rows.length === 0) setError("No member found.");
    setChoices(rows);
  }

  return (
    <div className="space-y-4">
      <Link href="/admin/assisted" className="touch-link text-sm font-medium text-brand-700">← Assisted posting</Link>
      <h1 className="text-2xl font-extrabold">Prepare a draft for a member</h1>
      <p className="text-xs text-neutral-500">The member stays the owner. This is a private draft: it is not shown to helpers and sends no alerts. The member is told to review it.</p>
      {!poster ? (
        <form onSubmit={(event) => { event.preventDefault(); void find(); }} className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="poster-search">Member (username, email or ID)</label>
          <div className="flex gap-2">
            <input id="poster-search" value={text} onChange={(event) => setText(event.target.value)} className="min-h-11 flex-1 rounded-xl border border-neutral-300 px-3" />
            <button type="submit" disabled={text.trim().length < 2} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 font-medium text-brand-700 disabled:opacity-60">Find</button>
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <ul className="space-y-1">{choices.map((choice) => <li key={choice.id}><button type="button" onClick={() => setPoster({ id: choice.id, username: choice.username })} className="min-h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-left text-sm">@{choice.username} · {choice.email}</button></li>)}</ul>
        </form>
      ) : (
        <>
          <p className="text-sm">For <strong>@{poster.username}</strong> <button type="button" onClick={() => setPoster(null)} className="ml-2 text-xs font-medium text-brand-700">Change</button></p>
          <AssistedDraftForm initial={EMPTY_DRAFT} submitLabel="Create private draft"
            extra={{ label: "How you verified the request", help: "Who asked, how you confirmed it was them, and why this suits them. Kept in the record.", minLength: 5 }}
            onSubmit={async (values, note) => {
              const { data, error: failure } = await supabase.rpc("admin_create_assisted_draft", {
                p_request_id: requestId.current, p_poster_id: poster.id, p_service_type: values.serviceType, p_title: values.title,
                p_description: values.description, p_amount: Number(values.amount), p_price_type: values.priceType, p_scheduled_at: localToIso(values.scheduledAt),
                p_location_text: values.location, p_payment_methods: values.methods, p_verification: note });
              if (failure) return adminError(failure);
              router.push(`/admin/assisted/${data as string}`);
              return null;
            }} />
        </>
      )}
    </div>
  );
}

export default function NewAssistedDraftPage() {
  return <Suspense fallback={<p className="text-neutral-500">Loading…</p>}><NewAssistedDraft /></Suspense>;
}
