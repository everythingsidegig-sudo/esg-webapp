"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import AdminPager from "@/components/AdminPager";
import AdminExportButton from "@/components/AdminExportButton";
import { collectPages } from "@/lib/csv";
import { createClient } from "@/lib/supabase/client";
import { PAGE_SIZE, adminError, type AdminUserRow } from "@/lib/admin";

// ESG-OPS-001 5.1: find a user by ID, username or email. Results are paginated.
export default function AdminUsers() {
  const supabase = createClient();
  const [text, setText] = useState("");
  const [searched, setSearched] = useState("");
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  async function run(query: string, at: number) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    const { data, error: failure } = await supabase.rpc("admin_search_users", { p_query: query, p_limit: PAGE_SIZE, p_offset: at });
    pending.current = false; setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setRows((data as AdminUserRow[] | null) ?? []);
    setSearched(query); setOffset(at);
  }

  const total = rows?.[0]?.total_count ?? 0;
  // The export reads the same search, with the filters of the results on screen, 100 at a time.
  async function collectUsers() {
    const result = await collectPages<AdminUserRow>(async (at) => {
      const { data, error: failure } = await supabase.rpc("admin_search_users", { p_query: searched, p_limit: 100, p_offset: at });
      const page = (data as AdminUserRow[] | null) ?? [];
      return { rows: page, total: page[0]?.total_count ?? 0, error: failure ? adminError(failure) : null };
    }, 100);
    return {
      error: result.error, truncated: result.truncated,
      meta: [["Report", "Users"], ["Search", searched], ["Dates", "UTC"], ["Matching users", result.total]] as [string, string | number][],
      headers: ["ESG User ID", "User UUID", "Username", "Registered (UTC)", "Setup finished", "Gigs posted", "Gigs helped"],
      rows: result.rows.map((row) => [row.user_reference ?? "", row.id, row.username, row.created_at, row.onboarding_completed_at ? "yes" : "no", row.gigs_posted, row.gigs_helped]),
    };
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Users</h1>
      <form onSubmit={(event) => { event.preventDefault(); void run(text.trim(), 0); }} className="flex gap-2">
        <label className="sr-only" htmlFor="user-search">Search users</label>
        <input id="user-search" value={text} onChange={(event) => setText(event.target.value)} maxLength={200}
          placeholder="Username, email, ESG-USR number or ID" className="min-h-11 flex-1 rounded-xl border border-neutral-300 px-3" />
        <button type="submit" disabled={busy || text.trim().length < 2} className="min-h-11 rounded-xl bg-brand-600 px-5 font-semibold text-white disabled:opacity-60">{busy ? "Searching…" : "Search"}</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows && !error && (
        rows.length === 0
          ? <p className="text-sm text-neutral-500">No users match &ldquo;{searched}&rdquo;.</p>
          : <>
            <ul className="space-y-2">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link href={`/admin/users/${row.id}`} className="block rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm hover:border-brand-300">
                    <span className="font-semibold">@{row.username}</span>{row.user_reference && <span className="ml-2 text-xs text-neutral-500">{row.user_reference}</span>}
                    <span className="block text-sm text-neutral-600">{row.email ?? "No email"}</span>
                    <span className="block text-xs text-neutral-500">Joined {new Date(row.created_at).toLocaleDateString()} · {row.gigs_posted} posted · {row.gigs_helped} helped{row.onboarding_completed_at ? "" : " · setup not finished"}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <AdminExportButton kind="users" label="Export these results (CSV)" fileBase="esg-users" filters={{ query: searched }} collect={collectUsers} />
            <AdminPager offset={offset} shown={rows.length} total={total} pageSize={PAGE_SIZE} busy={busy} onPage={(next) => void run(searched, next)} />
          </>
      )}
    </div>
  );
}
