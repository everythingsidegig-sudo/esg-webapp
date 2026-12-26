"use client";

import { useEffect, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { actionLabel } from "@/lib/admin-actions";

type Controls = {
  posting_restricted_at: string | null; suspended_at: string | null; is_admin: boolean; open_gigs: number;
  history: { action: string; reason: string; admin: string | null; created_at: string }[];
};

// ESG-OPS-001 5.2 / 5.3: posting restriction and suspension. Each command carries the state this screen showed,
// so a change made by someone else in the meantime is refused instead of overwritten.
export default function AdminUserControls({ userId }: { userId: string }) {
  const supabase = createClient();
  const [controls, setControls] = useState<Controls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_user_controls", { p_user_id: userId }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setControls(data as Controls); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, userId, reload]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!controls) return null;
  const restricted = controls.posting_restricted_at !== null;
  const suspended = controls.suspended_at !== null;
  async function change(rpc: string, args: Record<string, unknown>) {
    const { error: failure } = await supabase.rpc(rpc, args);
    if (failure) return adminError(failure);
    setReload((value) => value + 1);
    return null;
  }
  return (
    <section aria-label="Account controls" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="text-lg font-semibold">Account controls</h2>
      <div className="space-y-2">
        <p className="text-sm"><strong>Posting:</strong> {restricted ? `Restricted since ${new Date(controls.posting_restricted_at as string).toLocaleString()}` : "Allowed"}</p>
        <p className="text-xs text-neutral-500">A restricted member can still save drafts, browse, send offers, chat and finish accepted gigs. They cannot publish or send a gig to a helper.</p>
        <AdminReasonAction label={restricted ? "Restore posting" : "Restrict posting"}
          run={(reason) => change("admin_set_posting_restriction", { p_user_id: userId, p_restricted: !restricted, p_was_restricted: restricted, p_reason: reason })} />
      </div>
      <div className="space-y-2 border-t border-neutral-100 pt-3">
        <p className="text-sm"><strong>Account:</strong> {suspended ? `Suspended since ${new Date(controls.suspended_at as string).toLocaleString()}` : "Active"}</p>
        {controls.is_admin ? <p className="text-xs text-neutral-500">Administrators cannot be suspended here.</p> : <>
          <p className="text-xs text-neutral-500">A suspended member cannot publish gigs, send offers or send messages. Their existing gigs are not changed. {controls.open_gigs} open or in-progress gig{controls.open_gigs === 1 ? "" : "s"} involve them.</p>
          <AdminReasonAction danger={!suspended} label={suspended ? "Reactivate account" : "Suspend account"}
            run={(reason) => change("admin_set_suspension", { p_user_id: userId, p_suspended: !suspended, p_was_suspended: suspended, p_reason: reason })} />
        </>}
      </div>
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
