"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { rpcActionError } from "@/lib/journey";
import { MAX_REPORT_DETAILS, REPORT_REASONS, reportProblem } from "@/lib/safety";

// "Report" on a member's profile or on a gig: a reason and optional details go to ESG's safety team. The
// reporter is told it was received, nothing more; what happens next is for the team to decide.
export default function ReportButton({ targetType, targetId, label = "Report" }: { targetType: "user" | "gig"; targetId: string; label?: string }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    const problem = reportProblem(reason, details);
    if (problem) { setError(problem); return; }
    pending.current = true; setBusy(true); setError(null);
    const { error: failure } = await supabase.rpc("submit_safety_report", {
      p_target_type: targetType, p_target_id: targetId, p_reason: reason, p_details: details.trim(),
    });
    pending.current = false; setBusy(false);
    if (failure) { setError(rpcActionError(failure, "Couldn't send your report. Check your connection and try again.")); return; }
    setSent(true); setOpen(false); setReason(""); setDetails("");
  }

  if (sent) return <p role="status" className="text-sm text-neutral-600">Thank you. Your report was sent to the ESG safety team.</p>;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="touch-link text-sm font-medium text-neutral-600 hover:text-neutral-900">{label}</button>;
  return (
    <form aria-label="Report" onSubmit={submit} className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
      <p className="text-sm font-medium">What is the problem?</p>
      <div role="radiogroup" aria-label="Reason" className="space-y-1">
        {REPORT_REASONS.map((item) => (
          <label key={item.value} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="report-reason" checked={reason === item.value} onChange={() => { setReason(item.value); setError(null); }} />
            {item.label}
          </label>
        ))}
      </div>
      <label className="block text-sm">Details (optional)
        <textarea rows={3} maxLength={MAX_REPORT_DETAILS} value={details} onChange={(event) => setDetails(event.target.value)}
          className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
      </label>
      <p className="text-xs text-neutral-500">If someone is in danger, call your local emergency number first. Reports are read by ESG staff, not answered right away.</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="min-h-11 flex-1 rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">{busy ? "Sending…" : "Send report"}</button>
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white font-medium text-neutral-700 disabled:opacity-60">Cancel</button>
      </div>
    </form>
  );
}
