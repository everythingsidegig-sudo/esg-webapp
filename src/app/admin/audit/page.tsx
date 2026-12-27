"use client";

import { useEffect, useState } from "react";
import AdminPager from "@/components/AdminPager";
import AdminRefusedAttempts from "@/components/AdminRefusedAttempts";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

type Event = { id: number; admin_id: string; admin_username: string; action: string; target_type: string | null; target_id: string | null; target_reference?: string | null; detail: Record<string, unknown>; created_at: string; total_count: number };
const PAGE = 50;
const ACTIONS: Record<string, string> = {
  user_search: "Searched users", user_view: "Opened a user", gig_search: "Searched gigs", gig_view: "Opened a gig", user_gigs_search: "Listed a user's gigs", export: "Exported a CSV", refused_attempts_view: "Opened the refused attempts", notice_resend: "Resent a notice", email_retry: "Retried an email",
};

// ESG-OPS-001 section 18: what each administrator did, newest first. Read-only; the database refuses any change to it.
export default function AdminAudit() {
  const supabase = createClient();
  const [rows, setRows] = useState<Event[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_audit_events", { p_limit: PAGE, p_offset: offset }).then(({ data, error: failure }) => {
      if (!alive) return;
      setBusy(false);
      if (failure) setError(adminError(failure)); else { setError(null); setRows((data as Event[] | null) ?? []); }
    });
    return () => { alive = false; };
  }, [supabase, offset]);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Audit log</h1>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows && !error && (rows.length === 0 ? <p className="text-sm text-neutral-500">Nothing recorded yet.</p> : <>
        <ul className="space-y-1.5">
          {rows.map((event) => (
            <li key={event.id} className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
              <p><strong>@{event.admin_username}</strong> {ACTIONS[event.action] ?? event.action}{event.target_id ? ` · ${event.target_type} ${event.target_reference ?? event.target_id}` : ""}</p>
              {Object.keys(event.detail ?? {}).length > 0 && <p className="break-words text-xs text-neutral-500">{JSON.stringify(event.detail)}</p>}
              <p className="text-xs text-neutral-400">{new Date(event.created_at).toLocaleString()}</p>
            </li>
          ))}
        </ul>
        <AdminPager offset={offset} shown={rows.length} total={rows[0]?.total_count ?? 0} pageSize={PAGE} busy={busy} onPage={(next) => { setBusy(true); setOffset(next); }} />
      </>)}
      <AdminRefusedAttempts />
    </div>
  );
}
