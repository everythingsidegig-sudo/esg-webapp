"use client";

import { useRef, useState } from "react";

export const MIN_ACTION_REASON = 5;

// One administrator command that needs a written reason: a button opens the reason box, the command runs once,
// and a refusal from the server is shown without losing what was typed. `run` returns an error text or null.
export default function AdminReasonAction({ label, hint, danger = false, confirmText, run }: {
  label: string; hint?: string; danger?: boolean; confirmText?: string; run: (reason: string) => Promise<string | null>;
}) {
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (pending.current) return;
    const text = reason.trim();
    if (text.length < MIN_ACTION_REASON) { setError("Write the reason."); return; }
    if (!window.confirm(confirmText ?? `${label}? The member or gig owner is told, and this is recorded.`)) return;
    pending.current = true; setBusy(true); setError(null);
    const failure = await run(text);
    pending.current = false; setBusy(false);
    if (failure) { setError(failure); return; }
    setOpen(false); setReason("");
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`min-h-11 rounded-xl border px-4 text-sm font-medium ${danger ? "border-red-300 text-red-700" : "border-brand-600 text-brand-700"} bg-white`}>{label}</button>;
  return (
    <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
      {hint && <p className="text-xs text-neutral-600">{hint}</p>}
      <label className="block text-sm font-medium">Reason (required)
        <textarea rows={2} maxLength={1000} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }}
          className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm" />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void submit()} className={`min-h-11 flex-1 rounded-xl font-semibold text-white disabled:opacity-60 ${danger ? "bg-red-700" : "bg-brand-600"}`}>{busy ? "Working…" : label}</button>
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white text-sm font-medium">Cancel</button>
      </div>
    </div>
  );
}
