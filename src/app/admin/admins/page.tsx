"use client";

import { useEffect, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import AdminRemoval from "@/components/AdminRemoval";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { requestLabel } from "@/lib/admin-access";

type Decision = { admin: string; decision: string; note: string | null; created_at: string };
type Request = { id: string; status: string; reason: string; created_at: string; decided_at: string | null; applicant: { id: string; username: string }; my_decision: string | null; decisions: Decision[] };
type Data = { needed: number; admins: { id: string; username: string; since: string }[]; requests: Request[] };

// ESG-OPS-001 3.2: a new administrator needs approval from every current administrator, each signed in as themselves.
export default function AdminAdmins() {
  const supabase = createClient();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_access_requests_list").then(({ data: result, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setData(result as Data); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, reload]);

  async function decide(id: string, approve: boolean, note: string | null) {
    const { data: result, error: failure } = await supabase.rpc("admin_decide_access_request", { p_request_id: id, p_approve: approve, p_note: note });
    if (failure) return adminError(failure);
    setNotice(result === "approved" ? "Approved by everyone needed. The applicant can now set up their security." : result === "denied" ? "Declined." : "Your approval is recorded. Waiting for the other administrator.");
    setReload((value) => value + 1);
    return null;
  }

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-neutral-500">Loading…</p>;
  const approvalsOf = (request: Request) => request.decisions.filter((item) => item.decision === "approve").length;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">Administrators</h1>
      <p className="text-xs text-neutral-500">Opening this page was recorded in the audit log. A new administrator needs approval from every current administrator (at least {data.needed}), each signed in as themselves, and then must set up an authenticator app. One decline ends the request. There is no override.</p>
      {notice && <p role="status" className="text-sm text-brand-700">{notice}</p>}
      <section aria-label="Current administrators" className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
        <h2 className="text-lg font-semibold">Current administrators</h2>
        <ul>{data.admins.map((admin) => <li key={admin.id}>@{admin.username} <span className="text-xs text-neutral-400">since {new Date(admin.since).toLocaleDateString()}</span></li>)}</ul>
        {data.admins.length < 2 && <p className="text-xs text-red-700">Only one administrator exists, so no request can be approved. The second administrator has to be added directly in the database.</p>}
      </section>
      <AdminRemoval admins={data.admins} />
      <section aria-label="Requests" className="space-y-2">
        <h2 className="text-lg font-semibold">Requests</h2>
        {data.requests.length === 0 && <p className="text-sm text-neutral-500">No requests.</p>}
        <ul className="space-y-2">
          {data.requests.map((request) => (
            <li key={request.id} className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-3 text-sm">
              <p><strong>@{request.applicant.username}</strong> · {requestLabel(request.status)} · {approvalsOf(request)} of {data.needed} approvals</p>
              <p className="whitespace-pre-wrap text-neutral-700">{request.reason}</p>
              <p className="text-xs text-neutral-400">Asked {new Date(request.created_at).toLocaleString()}</p>
              {request.decisions.map((item, index) => <p key={index} className="text-xs text-neutral-600">@{item.admin} {item.decision === "approve" ? "approved" : "declined"}{item.note ? `: ${item.note}` : ""}</p>)}
              {request.status === "pending" && request.my_decision === null && (
                <div className="space-y-2 pt-1">
                  <button type="button" onClick={() => { if (window.confirm(`Approve admin access for @${request.applicant.username}? They will still need to set up an authenticator app.`)) void decide(request.id, true, null).then((failure) => failure && setError(failure)); }}
                    className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white">Approve</button>
                  <AdminReasonAction danger label="Decline" confirmText={`Decline admin access for @${request.applicant.username}? This ends the request.`} run={(reason) => decide(request.id, false, reason)} />
                </div>
              )}
              {request.status === "pending" && request.my_decision === "approve" && <p className="text-xs text-brand-700">You approved. Waiting for the other administrator.</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
