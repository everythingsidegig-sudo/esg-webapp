"use client";

import { useEffect, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { actionLabel } from "@/lib/admin-actions";

type Controls = { hidden_at: string | null; status?: string; can_cancel?: boolean; history: { action: string; reason: string; admin: string | null; created_at: string }[] };

// ESG-OPS-001 6.2: take a gig out of browse and search (and stop new offers) without deleting anything.
export default function AdminGigControls({ gigId }: { gigId: string }) {
  const supabase = createClient();
  const [controls, setControls] = useState<Controls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_gig_controls", { p_gig_id: gigId }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setControls(data as Controls); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, gigId, reload]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!controls) return null;
  const hidden = controls.hidden_at !== null;
  return (
    <section aria-label="Gig controls" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="text-lg font-semibold">Gig controls</h2>
      <p className="text-sm"><strong>Visibility:</strong> {hidden ? `Hidden from browse and search since ${new Date(controls.hidden_at as string).toLocaleString()}` : "Visible"}</p>
      <p className="text-xs text-neutral-500">Hiding removes the gig from browse and search and stops new offers. The poster and anyone already on the gig keep full access. Nothing is deleted.</p>
      <AdminReasonAction danger={!hidden} label={hidden ? "Show in browse again" : "Hide from browse and search"}
        run={async (reason) => {
          const { error: failure } = await supabase.rpc("admin_set_gig_hidden", { p_gig_id: gigId, p_hidden: !hidden, p_was_hidden: hidden, p_reason: reason });
          if (failure) return adminError(failure);
          setReload((value) => value + 1);
          return null;
        }} />
      {controls.can_cancel && (
        <div className="space-y-2 border-t border-neutral-100 pt-3">
          <p className="text-sm"><strong>Status:</strong> {controls.status?.replace(/_/g, " ")}</p>
          <p className="text-xs text-neutral-500">Cancelling ends the gig for everyone on it: pending offers are declined, and the poster, the helper and anyone with an offer are told. Chats and records are kept. Use it only for safety or operational reasons.</p>
          <AdminReasonAction danger label="Cancel this gig" confirmText="Cancel this gig? Everyone on it is told, and it cannot be reopened."
            run={async (reason) => {
              const { error: failure } = await supabase.rpc("admin_cancel_gig", { p_gig_id: gigId, p_was_status: controls.status, p_reason: reason });
              if (failure) return adminError(failure);
              setReload((value) => value + 1);
              return null;
            }} />
        </div>
      )}
      {controls.history.length > 0 && (
        <ul aria-label="Action history" className="space-y-1 border-t border-neutral-100 pt-3 text-sm">
          {controls.history.map((item, index) => (
            <li key={index}><strong>{actionLabel(item.action)}</strong> by @{item.admin ?? "removed admin"} <span className="text-xs text-neutral-400">{new Date(item.created_at).toLocaleString()}</span><br /><span className="text-neutral-600">{item.reason}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}
