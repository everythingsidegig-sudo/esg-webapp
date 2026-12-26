"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { rpcActionError } from "@/lib/journey";
import { stateLabel } from "@/lib/assisted";

type Info = { state: string; version: number; expires_at: string } | null;

// Shown to the owner of a draft that ESG support prepared. They can post it with the normal button, approve it for
// ESG to post, or send it back. Approval belongs to the version they are looking at.
export default function AssistedDraftNotice({ gigId }: { gigId: string }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [info, setInfo] = useState<Info | undefined>(undefined);
  const [reload, setReload] = useState(0);
  const [comment, setComment] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    supabase.rpc("my_assisted_draft", { p_gig_id: gigId }).then(({ data }) => { if (alive) setInfo((data as Info) ?? null); });
    return () => { alive = false; };
  }, [supabase, gigId, reload]);

  async function act(call: () => PromiseLike<{ error: unknown }>) {
    if (pending.current || !info) return;
    pending.current = true; setBusy(true); setError(null);
    const { error: failure } = await call();
    pending.current = false; setBusy(false);
    if (failure) { setError(rpcActionError(failure)); setReload((value) => value + 1); return; }
    setAsking(false); setComment(""); setReload((value) => value + 1);
  }

  if (!info || info.state === "published") return null;
  return (
    <section aria-label="Prepared by ESG support" className="space-y-2 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm">
      <h2 className="font-semibold">ESG support prepared this gig for you</h2>
      <p>{stateLabel(info.state)}. Nothing is posted until you decide.</p>
      {info.state === "pending" && <>
        <p className="text-neutral-600">Read the details below. You can post it yourself, ask ESG to post it as it is, or send it back for changes. It expires on {new Date(info.expires_at).toLocaleDateString()} if you do nothing.</p>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void act(() => supabase.rpc("authorize_assisted_publish", { p_gig_id: gigId, p_version: info.version }))}
          className="min-h-11 w-full rounded-xl border border-brand-600 bg-white font-medium text-brand-700 disabled:opacity-60">Approve, and let ESG post it</button>
        {!asking ? <button type="button" onClick={() => setAsking(true)} className="touch-link block text-sm font-medium text-neutral-600">Send back for changes</button> : (
          <div className="space-y-2">
            <label className="block font-medium">What should change? (optional)
              <textarea rows={2} maxLength={500} value={comment} onChange={(event) => setComment(event.target.value)} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
            </label>
            <button type="button" disabled={busy} onClick={() => void act(() => supabase.rpc("reject_assisted_draft", { p_gig_id: gigId, p_version: info.version, p_comment: comment.trim() || null }))}
              className="min-h-11 w-full rounded-xl bg-neutral-900 font-medium text-white disabled:opacity-60">Send it back</button>
          </div>
        )}
      </>}
      {info.state === "authorized" && <p className="text-neutral-600">You approved this. ESG will post it. You can still post it yourself.</p>}
      {info.state === "rejected" && <p className="text-neutral-600">You sent it back. ESG support will revise it and ask you again.</p>}
      {info.state === "expired" && <p className="text-neutral-600">It expired and cannot be posted.</p>}
    </section>
  );
}
