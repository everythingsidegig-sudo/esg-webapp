"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import AdminPager from "@/components/AdminPager";
import { createClient } from "@/lib/supabase/client";
import { PAGE_SIZE, adminError } from "@/lib/admin";
import { STATES, stateLabel } from "@/lib/assisted";

type Row = { gig_id: string; gig_reference?: string | null; poster_reference?: string | null; title: string; poster_username: string | null; state: string; version: number; pending_since: string; created_by_username: string | null; total_count: number };

// ESG-OPS-001 section 9: drafts prepared for members.
export default function AdminAssisted() {
  const supabase = createClient();
  const [state, setState] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: Row[]; error: string | null } | null>(null);
  const key = JSON.stringify([state, offset]);
  const current = result && result.key === key ? result : null;

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_assisted_drafts", { p_state: state || null, p_limit: PAGE_SIZE, p_offset: offset })
      .then(({ data, error }) => { if (alive) setResult({ key, rows: (data as Row[] | null) ?? [], error: error ? adminError(error) : null }); });
    return () => { alive = false; };
  }, [supabase, state, offset, key]);

  const rows = current?.rows ?? [];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-extrabold">Assisted posting</h1>
        <Link href="/admin/assisted/new" className="flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white">Prepare a draft</Link>
      </div>
      <p className="text-xs text-neutral-500">Private drafts prepared for a member. Nothing is public until the member posts it or approves it and an administrator posts it.</p>
      <label className="block text-sm font-medium">Show
        <select value={state} onChange={(event) => { setState(event.target.value); setOffset(0); }} className="ml-2 min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-sm">
          {STATES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      {!current && <p className="text-neutral-500">Loading…</p>}
      {current?.error && <p role="alert" className="text-sm text-red-600">{current.error}</p>}
      {current && !current.error && (rows.length === 0 ? <p className="text-sm text-neutral-500">No drafts.</p> : <>
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.gig_id}>
              <Link href={`/admin/assisted/${row.gig_id}`} className="block rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm hover:border-brand-300">
                <span className="block font-semibold">{row.title}{row.gig_reference && <span className="ml-2 text-xs font-normal text-neutral-500">{row.gig_reference}</span>}</span>
                <span className="block text-sm text-neutral-600">For @{row.poster_username ?? "removed member"}{row.poster_reference ? ` (${row.poster_reference})` : ""} · {stateLabel(row.state)} · version {row.version}</span>
                <span className="block text-xs text-neutral-500">Prepared by @{row.created_by_username ?? "removed admin"} · waiting since {new Date(row.pending_since).toLocaleDateString()}</span>
              </Link>
            </li>
          ))}
        </ul>
        <AdminPager offset={offset} shown={rows.length} total={rows[0]?.total_count ?? 0} pageSize={PAGE_SIZE} busy={!current} onPage={setOffset} />
      </>)}
    </div>
  );
}
