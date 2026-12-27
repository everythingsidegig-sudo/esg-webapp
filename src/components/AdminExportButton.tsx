"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { buildCsv, exportFileName, type CsvCell } from "@/lib/csv";

export type ExportData = { meta: [string, CsvCell][]; headers: string[]; rows: CsvCell[][]; truncated?: boolean; error?: string | null };

// One CSV export. `collect` gathers exactly what the screen's filters match (or hands over what the screen holds); the
// export is then recorded on the server (who, what filters, how many rows), which also re-checks that the caller is an
// administrator. Only if that succeeds is the file produced, and it carries the server's as-of time.
export default function AdminExportButton({ kind, label, fileBase, filters, collect }: {
  kind: string; label: string; fileBase: string; filters: Record<string, unknown>; collect: () => Promise<ExportData>;
}) {
  const supabase = createClient();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function run() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setMessage(null);
    try {
      const data = await collect();
      if (data.error) { setMessage({ text: data.error, ok: false }); return; }
      const { data: asOf, error } = await supabase.rpc("admin_log_export", { p_kind: kind, p_filters: filters, p_rows: data.rows.length, p_truncated: data.truncated === true });
      if (error || typeof asOf !== "string") { setMessage({ text: adminError(error), ok: false }); return; }
      const meta: [string, CsvCell][] = [...data.meta, ["Data as of (UTC)", asOf], ["Rows", data.rows.length], ...(data.truncated ? [["Note", "Only the first rows are included. Narrow the filters to export the rest."] as [string, CsvCell]] : [])];
      const blob = new Blob([buildCsv(meta, data.headers, data.rows)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = exportFileName(fileBase, asOf);
      document.body.appendChild(link); link.click(); link.remove();
      URL.revokeObjectURL(url);
      setMessage({ text: `Exported ${data.rows.length} row${data.rows.length === 1 ? "" : "s"}${data.truncated ? " (the first part; narrow the filters for the rest)" : ""}.`, ok: true });
    } catch {
      setMessage({ text: adminError(null), ok: false });
    } finally { pending.current = false; setBusy(false); }
  }

  return (
    <div className="space-y-1">
      <button type="button" disabled={busy} onClick={() => void run()} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 text-sm font-medium text-brand-700 disabled:opacity-60">{busy ? "Preparing…" : label}</button>
      <p className="text-xs text-neutral-500">Includes the readable ID and the UUID. Leaves out email, phone and addresses. The export is recorded in the audit log.</p>
      {message && <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-brand-700" : "text-red-600"}`}>{message.text}</p>}
    </div>
  );
}
