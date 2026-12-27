"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import AdminPager from "@/components/AdminPager";
import AdminExportButton from "@/components/AdminExportButton";
import { collectPages } from "@/lib/csv";
import StatusBadge from "@/components/StatusBadge";
import { createClient } from "@/lib/supabase/client";
import { SERVICE_TYPES } from "@/lib/services";
import { ADMIN_GIG_STATUSES, PAGE_SIZE, adminError, type AdminGigRow } from "@/lib/admin";
import { formatMoney } from "@/lib/money";

// ESG-OPS-001 6.1: find gigs by ID, title, status or category. Results are paginated.
export default function AdminGigs() {
  const supabase = createClient();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [service, setService] = useState("");
  const [applied, setApplied] = useState({ text: "", status: "", service: "" });
  const [rows, setRows] = useState<AdminGigRow[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  async function run(filters: typeof applied, at: number) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    const { data, error: failure } = await supabase.rpc("admin_search_gigs", {
      p_query: filters.text, p_status: filters.status || null, p_service: filters.service || null, p_limit: PAGE_SIZE, p_offset: at });
    pending.current = false; setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setRows((data as AdminGigRow[] | null) ?? []);
    setApplied(filters); setOffset(at);
  }

  const total = rows?.[0]?.total_count ?? 0;
  // The export reads the same search, with the filters of the results on screen, 100 at a time.
  async function collectGigs() {
    const result = await collectPages<AdminGigRow>(async (at) => {
      const { data, error: failure } = await supabase.rpc("admin_search_gigs", { p_query: applied.text, p_status: applied.status || null, p_service: applied.service || null, p_limit: 100, p_offset: at });
      const page = (data as AdminGigRow[] | null) ?? [];
      return { rows: page, total: page[0]?.total_count ?? 0, error: failure ? adminError(failure) : null };
    }, 100);
    return {
      error: result.error, truncated: result.truncated,
      meta: [["Report", "Gigs"], ["Search", applied.text], ["Status", applied.status || "any"], ["Category", applied.service || "any"], ["Dates", "UTC"], ["Money", "As entered on the gig (no currency conversion)"], ["Matching gigs", result.total]] as [string, string | number][],
      headers: ["ESG Gig ID", "Gig UUID", "Title", "Category", "Status", "Amount", "Agreed amount", "Posted (UTC)", "Poster UUID", "Poster", "Helper UUID", "Helper"],
      rows: result.rows.map((row) => [row.gig_reference ?? "", row.id, row.title, row.service_type, row.status, row.amount, row.agreed_amount, row.created_at, row.poster_id, row.poster_username, row.helper_id, row.helper_username]),
    };
  }
  const field = "min-h-11 rounded-xl border border-neutral-300 bg-white px-3";
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Gigs</h1>
      <form onSubmit={(event) => { event.preventDefault(); void run({ text: text.trim(), status, service }, 0); }} className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <label className="sr-only" htmlFor="gig-search">Search gigs</label>
        <input id="gig-search" value={text} onChange={(event) => setText(event.target.value)} maxLength={200} placeholder="ESG-GIG number, ID or title" className={field} />
        <label className="sr-only" htmlFor="gig-status">Status</label>
        <select id="gig-status" value={status} onChange={(event) => setStatus(event.target.value)} className={field}>
          <option value="">Any status</option>
          {ADMIN_GIG_STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
        </select>
        <label className="sr-only" htmlFor="gig-category">Category</label>
        <select id="gig-category" value={service} onChange={(event) => setService(event.target.value)} className={field}>
          <option value="">Any category</option>
          {SERVICE_TYPES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-brand-600 px-5 font-semibold text-white disabled:opacity-60">{busy ? "Searching…" : "Search"}</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows && !error && (
        rows.length === 0 ? <p className="text-sm text-neutral-500">No gigs match.</p> : <>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/admin/gigs/${row.id}`} className="block rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm hover:border-brand-300">
                  <span className="flex items-start justify-between gap-2"><span className="font-semibold">{row.title}</span><StatusBadge status={row.status} /></span>
                  {row.gig_reference && <span className="block text-xs text-neutral-500">{row.gig_reference}</span>}
                  <span className="block text-sm text-neutral-600">{row.service_type} · {formatMoney(row.agreed_amount ?? row.amount)}</span>
                  <span className="block text-xs text-neutral-500">Posted by @{row.poster_username ?? "?"}{row.helper_username ? ` · helper @${row.helper_username}` : ""} · {new Date(row.created_at).toLocaleDateString()}</span>
                </Link>
              </li>
            ))}
          </ul>
          <AdminExportButton kind="gigs" label="Export these results (CSV)" fileBase="esg-gigs" filters={{ query: applied.text, status: applied.status, service: applied.service }} collect={collectGigs} />
            <AdminPager offset={offset} shown={rows.length} total={total} pageSize={PAGE_SIZE} busy={busy} onPage={(next) => void run(applied, next)} />
        </>
      )}
    </div>
  );
}
