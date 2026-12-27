"use client";

import { useEffect, useState } from "react";
import AdminPager from "@/components/AdminPager";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

type Row = { id: number; user_reference: string | null; username: string | null; was_admin: boolean; area: string; code: string; message: string; created_at: string; total_count: number };
const PAGE = 25;

// Attempts the admin area refused: a member opening it, or an administrator's action refused as not allowed or out of date.
export default function AdminRefusedAttempts() {
  const supabase = createClient();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_refused_attempts", { p_limit: PAGE, p_offset: offset }).then(({ data, error: failure }) => {
      if (!alive) return;
      setBusy(false);
      if (failure) setError(adminError(failure)); else { setError(null); setRows((data as Row[] | null) ?? []); }
    });
    return () => { alive = false; };
  }, [supabase, offset]);

  return (
    <section aria-label="Refused attempts" className="space-y-2">
      <h2 className="text-lg font-semibold">Refused attempts</h2>
      <p className="text-xs text-neutral-500">Reported by the pages when a request was refused. A person who calls the database directly without opening a page is not listed here; Supabase&apos;s API logs show those calls.</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows && !error && (rows.length === 0 ? <p className="text-sm text-neutral-500">No refused attempts recorded.</p> : <>
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.id} className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
              <p><strong>{row.username ? `@${row.username}` : "removed member"}</strong>{row.user_reference ? ` (${row.user_reference})` : ""} · {row.was_admin ? "administrator" : "not an administrator"} · {row.code === "42501" ? "not allowed" : "refused (not permitted or out of date)"}</p>
              <p className="text-xs text-neutral-600">{row.area} · {row.message}</p>
              <p className="text-xs text-neutral-400">{new Date(row.created_at).toLocaleString()}</p>
            </li>
          ))}
        </ul>
        <AdminPager offset={offset} shown={rows.length} total={rows[0]?.total_count ?? 0} pageSize={PAGE} busy={busy} onPage={(next) => { setBusy(true); setOffset(next); }} />
      </>)}
    </section>
  );
}
