"use client";

import { useEffect, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

type Removal = {
  id: string; status: string; reason: string; created_at: string; target: { id: string; username: string }; requested_by: string;
  my_decision: string | null; decisions: { admin: string; decision: string; note: string | null }[];
};
type Data = { me: string; requests: Removal[] };

// ESG-OPS-001 3.1: an administrator may step down; removing someone else needs every other administrator (and at least
// two). The last administrator can never be removed: the database refuses it.
export default function AdminRemoval({ admins }: { admins: { id: string; username: string }[] }) {
  const supabase = createClient();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_removal_requests_list").then(({ data: result, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setData(result as Data); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, reload]);

  async function call(rpc: string, args: Record<string, unknown>, done: (result: unknown) => string) {
    const { data: result, error: failure } = await supabase.rpc(rpc, args);
    if (failure) return adminError(failure);
    setNotice(done(result)); setReload((value) => value + 1);
    return null;
  }

  if (error && !data) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return null;
  const open = data.requests.filter((request) => request.status === "pending");
  const past = data.requests.filter((request) => request.status !== "pending");
  const label = (status: string) => ({ executed: "Removed", denied: "Declined", void: "Closed" }[status] ?? status);
  return (
    <section aria-label="Remove an administrator" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
      <h2 className="text-lg font-semibold">Remove an administrator</h2>
      <p className="text-xs text-neutral-500">You can step down yourself. Removing someone else needs approval from every other administrator, and at least two. The last administrator can never be removed.</p>
      {notice && <p role="status" className="text-brand-700">{notice}</p>}
      <ul className="space-y-2">
        {admins.map((admin) => (
          <li key={admin.id} className="space-y-1">
            <span>@{admin.username}{admin.id === data.me ? " (you)" : ""}</span>
            {admin.id === data.me
              ? <AdminReasonAction danger label="Step down as administrator" confirmText="Give up your admin access? You will lose it at once."
                  run={(reason) => call("admin_step_down", { p_reason: reason }, () => "You are no longer an administrator.")} />
              : !open.some((request) => request.target.id === admin.id) && <AdminReasonAction danger label={`Ask to remove @${admin.username}`} confirmText={`Ask the other administrators to remove @${admin.username}?`}
                  run={(reason) => call("admin_request_admin_removal", { p_target_id: admin.id, p_reason: reason }, () => "Removal requested. The other administrators were told.")} />}
          </li>
        ))}
      </ul>
      {open.length > 0 && <h3 className="font-semibold">Open removal requests</h3>}
      <ul className="space-y-2">
        {open.map((request) => (
          <li key={request.id} className="space-y-1 rounded-xl bg-neutral-50 p-3">
            <p><strong>@{request.target.username}</strong> · asked by @{request.requested_by}</p>
            <p className="whitespace-pre-wrap text-neutral-700">{request.reason}</p>
            {request.decisions.map((item, index) => <p key={index} className="text-xs text-neutral-600">@{item.admin} {item.decision === "approve" ? "approved" : "declined"}{item.note ? `: ${item.note}` : ""}</p>)}
            {request.target.id !== data.me && request.my_decision === null && (
              <div className="space-y-2 pt-1">
                <button type="button" className="min-h-11 w-full rounded-xl bg-red-600 font-semibold text-white"
                  onClick={() => { if (window.confirm(`Approve removing @${request.target.username} as administrator?`)) void call("admin_decide_removal", { p_request_id: request.id, p_approve: true, p_note: null }, (result) => result === "executed" ? "Removed." : "Your approval is recorded.").then((failure) => failure && setError(failure)); }}>Approve removal</button>
                <AdminReasonAction label="Decline" run={(reason) => call("admin_decide_removal", { p_request_id: request.id, p_approve: false, p_note: reason }, () => "Declined.")} />
              </div>
            )}
            {request.target.id === data.me && <p className="text-xs text-neutral-500">This request is about you. You cannot vote on it.</p>}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {past.length > 0 && <ul aria-label="Past removal requests" className="space-y-1 border-t border-neutral-100 pt-2 text-xs text-neutral-600">
        {past.map((request) => <li key={request.id}>@{request.target.username}: {label(request.status)} · {new Date(request.created_at).toLocaleDateString()}</li>)}
      </ul>}
    </section>
  );
}
