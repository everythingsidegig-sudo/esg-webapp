"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { MAX_DISPUTE_TEXT, disputeView, notifyAdmin } from "@/lib/disputes";
import { rpcActionError } from "@/lib/journey";
import type { DisputeSettlement, GigStatus } from "@/lib/database.types";
import SettleDisputeButton from "@/components/SettleDisputeButton";

type GigLike = { id: string; status: GigStatus; poster_id: string; selected_provider_id: string | null };

// ESG-FS-DISP-002: sits at the bottom of the gig chat. While the gig is disputed it carries the settlement
// request context, "Agree to Settle" for the person who was asked, and "Send Report" for an unresolved dispute;
// once closed it says how it ended. A closure never implies payment, so that is stated in plain words.
export default function DisputePanel({ gig, userId, settlement, onChanged }: {
  gig: GigLike; userId: string; settlement: DisputeSettlement | null; onChanged: () => void;
}) {
  const supabase = createClient();
  const pending = useRef(false);
  const [confirmingAgree, setConfirmingAgree] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => PromiseLike<{ error: unknown }>, fallback: string, after?: () => void) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const { error: failure } = await action();
      if (failure) throw failure;
      after?.();
      onChanged();
    } catch (failure) { setError(rpcActionError(failure, fallback)); }
    finally { pending.current = false; setBusy(false); }
  }

  if (gig.status === "dispute_settled") {
    return <p role="status" className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-800">
      <strong>Dispute Settled – Closed.</strong> Both of you agreed to settle. Closing a dispute doesn&apos;t change the payment status or decide who was at fault.</p>;
  }
  if (gig.status === "dispute_admin_closed") {
    return <p role="status" className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-800">
      <strong>Admin Closed.</strong> ESG reviewed this dispute and closed it{settlement?.closure_reason ? `: ${settlement.closure_reason}` : "."} Closing a dispute doesn&apos;t change the payment status or decide who was at fault.</p>;
  }
  if (gig.status !== "disputed") return null;

  const view = disputeView(gig, settlement, userId);
  return (
    <div className="space-y-3 rounded-xl border border-red-100 bg-red-50 p-3">
      <p className="text-sm text-red-900">This gig is under dispute. You can keep talking in the chat above to settle it.</p>

      {view.kind === "requested_by_other" && (
        <div className="space-y-2 rounded-xl bg-white p-3">
          <p className="text-sm text-neutral-800">The other person asked to settle this dispute and close the gig. Silence doesn&apos;t count as agreement.</p>
          {!confirmingAgree
            ? <button type="button" onClick={() => setConfirmingAgree(true)} className="min-h-11 w-full rounded-xl bg-brand-600 text-sm font-semibold text-white">Agree to Settle</button>
            : <div role="group" aria-label="Confirm settlement" className="space-y-2">
                <p className="text-sm text-neutral-700">Close this gig as settled? Neither of you can reopen it. This isn&apos;t a payment or an admission of fault.</p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => setConfirmingAgree(false)} className="min-h-11 flex-1 rounded-xl border border-neutral-300 text-sm font-medium disabled:opacity-60">Not yet</button>
                  <button type="button" disabled={busy} onClick={() => void run(() => supabase.rpc("agree_dispute_settlement", { p_gig_id: gig.id }), "Couldn't record your agreement. Please try again.")}
                    className="min-h-11 flex-1 rounded-xl bg-brand-600 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Closing…" : "Yes, settle and close"}</button>
                </div>
              </div>}
        </div>
      )}
      {view.kind === "requested_by_me" && <p role="status" className="text-sm text-neutral-800"><strong>Settlement Requested.</strong> Waiting for the other person to agree.</p>}
      {view.kind === "settle" && <div className="-mx-4 overflow-hidden rounded-xl bg-white"><SettleDisputeButton gigId={gig.id} view={view} onChanged={onChanged} /></div>}

      {view.kind === "reported"
        ? <p role="status" className="text-sm text-neutral-800"><strong>Reported to ESG.</strong> We&apos;ll review it and let you both know. You can still settle it between yourselves.</p>
        : !reporting
          ? <button type="button" onClick={() => setReporting(true)} className="min-h-11 w-full rounded-xl border border-red-300 bg-white text-sm font-semibold text-red-800">Send Report</button>
          : <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              void run(() => supabase.rpc("report_dispute", { p_gig_id: gig.id, p_reason: reason }), "Couldn't send the report. Please try again.",
                () => { void notifyAdmin(gig.id, "reported"); setReporting(false); setReason(""); });
            }}>
              <label className="block text-sm font-medium text-neutral-800">What went wrong?
                <textarea required maxLength={MAX_DISPUTE_TEXT} value={reason} onChange={(event) => setReason(event.target.value)} rows={4}
                  className="mt-1 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2" />
              </label>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => setReporting(false)} className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white text-sm font-medium disabled:opacity-60">Cancel</button>
                <button type="submit" disabled={busy || !reason.trim()} className="min-h-11 flex-1 rounded-xl bg-red-700 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Sending…" : "Send Report"}</button>
              </div>
            </form>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
