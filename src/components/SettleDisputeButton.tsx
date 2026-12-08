"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { notifyAdmin, type DisputeView } from "@/lib/disputes";
import { rpcActionError } from "@/lib/journey";

// ESG-FS-DISP-002 section 3: the settlement action sits right on the disputed gig's card in My Gigs for both
// participants, so nobody has to open the gig or the chat first. Asking needs one explicit confirmation.
export default function SettleDisputeButton({ gigId, view, onChanged }: { gigId: string; view: DisputeView; onChanged: () => void }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const { error: requestError } = await supabase.rpc("request_dispute_settlement", { p_gig_id: gigId });
      if (requestError) throw requestError;
      void notifyAdmin(gigId, "requested");
      setConfirming(false);
      onChanged();
    } catch (failure) {
      setError(rpcActionError(failure, "Couldn't send the settlement request. Please try again."));
    } finally { pending.current = false; setBusy(false); }
  }

  if (view.kind === "none") return null;
  return (
    <div className="space-y-2 border-t border-neutral-100 px-4 py-3">
      {view.kind === "settle" && !confirming && (
        <button type="button" onClick={() => setConfirming(true)}
          className="min-h-11 w-full rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">Settle Dispute &amp; Close</button>
      )}
      {view.kind === "settle" && confirming && (
        <div role="group" aria-label="Confirm settlement request" className="space-y-2 rounded-xl bg-neutral-50 p-3">
          <p className="text-sm text-neutral-700">Ask the other person to settle this dispute and close the gig? They&apos;ll be notified and can agree in the gig chat. Closing it is not a payment or an admission of fault.</p>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => { setConfirming(false); setError(null); }} className="min-h-11 flex-1 rounded-xl border border-neutral-300 bg-white text-sm font-medium text-neutral-700 disabled:opacity-60">Cancel</button>
            <button type="button" disabled={busy} onClick={() => void send()} className="min-h-11 flex-1 rounded-xl bg-brand-600 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Sending…" : "Send request"}</button>
          </div>
        </div>
      )}
      {view.kind === "requested_by_me" && (
        <div className="flex items-center justify-between gap-3">
          <span className="rounded-full bg-yellow-100 px-3 py-1 text-sm font-medium text-yellow-800">Settlement Requested</span>
          <Link href={`/gigs/${gigId}#messages`} className="touch-link text-sm font-medium text-brand-700">Open chat</Link>
        </div>
      )}
      {view.kind === "requested_by_other" && (
        <Link href={`/gigs/${gigId}#messages`} className="flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">Settlement requested: review in chat</Link>
      )}
      {view.kind === "reported" && <span className="rounded-full bg-neutral-100 px-3 py-1 text-sm font-medium text-neutral-700">Reported to ESG</span>}
      {view.kind !== "settle" && error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
