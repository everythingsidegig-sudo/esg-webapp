"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import AdminPager from "@/components/AdminPager";
import { createClient } from "@/lib/supabase/client";
import { PAGE_SIZE, adminError } from "@/lib/admin";
import { PRIORITIES, REPORT_STATUSES, TARGET_LABEL, outcomeLabel, priorityLabel, reasonLabel, statusLabel } from "@/lib/safety";

type Row = {
  id: string; target_type: string; reason: string; priority: string; status: string; outcome: string | null; created_at: string; updated_at: string;
  reporter_username: string | null; target_label: string; target_reference?: string | null; total_count: number; open_count: number;
};
const TONE: Record<string, string> = { urgent: "bg-red-100 text-red-800", high: "bg-orange-100 text-orange-800", normal: "bg-neutral-100 text-neutral-700", low: "bg-neutral-50 text-neutral-500" };

// ESG-OPS-001 section 12: the queue of reports, most urgent open ones first.
export default function AdminSafety() {
  const supabase = createClient();
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [type, setType] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: Row[]; error: string | null } | null>(null);
  const key = JSON.stringify([status, priority, type, offset]);
  const current = result && result.key === key ? result : null;
  const loading = !current;

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_safety_reports", { p_status: status || null, p_priority: priority || null, p_type: type || null, p_limit: PAGE_SIZE, p_offset: offset })
      .then(({ data, error }) => {
        if (!alive) return;
        setResult({ key, rows: (data as Row[] | null) ?? [], error: error ? adminError(error) : null });
      });
    return () => { alive = false; };
  }, [supabase, status, priority, type, offset, key]);

  const change = (setter: (value: string) => void) => (event: React.ChangeEvent<HTMLSelectElement>) => { setter(event.target.value); setOffset(0); };
  const field = "min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-sm";
  const rows = current?.rows ?? [];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Safety reports</h1>
      {rows[0] && <p role="status" className="text-sm text-neutral-600">{rows[0].open_count} not yet closed</p>}
      <div className="flex flex-wrap gap-3">
        <label className="text-sm font-medium">Status
          <select value={status} onChange={change(setStatus)} className={`${field} mt-1 block`}>
            <option value="">All</option>{REPORT_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">Priority
          <select value={priority} onChange={change(setPriority)} className={`${field} mt-1 block`}>
            <option value="">Any</option>{PRIORITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">About
          <select value={type} onChange={change(setType)} className={`${field} mt-1 block`}>
            <option value="">Anything</option><option value="user">A member</option><option value="gig">A gig</option><option value="dispute">A dispute</option>
          </select>
        </label>
      </div>
      {loading && <p className="text-neutral-500">Loading…</p>}
      {current?.error && <p role="alert" className="text-sm text-red-600">{current.error}</p>}
      {current && !current.error && (rows.length === 0 ? <p className="text-sm text-neutral-500">No reports match.</p> : <>
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/admin/safety/${row.id}`} className="block rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm hover:border-brand-300">
                <span className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{TARGET_LABEL[row.target_type] ?? row.target_type}: {row.target_label}{row.target_reference && <span className="ml-2 text-xs font-normal text-neutral-500">{row.target_reference}</span>}</span>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[row.priority] ?? TONE.normal}`}>{priorityLabel(row.priority)}</span>
                </span>
                <span className="block text-sm text-neutral-600">{reasonLabel(row.reason)}</span>
                <span className="block text-xs text-neutral-500">
                  {statusLabel(row.status)}{row.outcome ? ` · ${outcomeLabel(row.outcome)}` : ""} · reported by {row.reporter_username ? `@${row.reporter_username}` : "a removed member"} · {new Date(row.created_at).toLocaleString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <AdminPager offset={offset} shown={rows.length} total={rows[0]?.total_count ?? 0} pageSize={PAGE_SIZE} busy={loading} onPage={setOffset} />
      </>)}
    </div>
  );
}
