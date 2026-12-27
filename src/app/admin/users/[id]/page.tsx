"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import AdminPager from "@/components/AdminPager";
import AdminUserControls from "@/components/AdminUserControls";
import AdminProfileEdit from "@/components/AdminProfileEdit";
import StatusBadge from "@/components/StatusBadge";
import { createClient } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/money";
import AdminExportButton from "@/components/AdminExportButton";
import { collectPages } from "@/lib/csv";
import { adminError, isUuid, roleLines, type AdminUserRow, type UserGigRow } from "@/lib/admin";

type Detail = {
  id: string; user_reference: string | null; username: string; email: string | null; email_confirmed_at: string | null; last_sign_in_at: string | null; phone: string | null;
  created_at: string; onboarding_completed_at: string | null; terms_accepted_at: string | null; public_location_text: string | null;
  private_location_text: string | null; wom_count: number; lemon_count: number; money_made: number; is_admin: boolean;
  gigs_posted: number; gigs_helped: number; claims: number; requests_received: number;
};
const GIG_PAGE = 50;
const when = (value: string | null) => (value ? new Date(value).toLocaleString() : "—");

// ESG-OPS-001 5.1 and 7.1-7.3: one user's record, the gigs they are part of and why, and the same for two users.
function AdminUser({ id }: { id: string }) {
  const supabase = createClient();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [other, setOther] = useState<{ id: string; username: string } | null>(null);
  const [otherText, setOtherText] = useState("");
  const [choices, setChoices] = useState<AdminUserRow[]>([]);
  const [gigs, setGigs] = useState<UserGigRow[] | null>(null);
  const [gigOffset, setGigOffset] = useState(0);
  const [gigError, setGigError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_user_detail", { p_user_id: id }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else setDetail(data as Detail);
    });
    return () => { alive = false; };
  }, [supabase, id]);

  async function loadGigs(otherId: string | null, at: number) {
    setBusy(true); setGigError(null);
    const { data, error: failure } = await supabase.rpc("admin_user_gigs", { p_user_id: id, p_other_user_id: otherId, p_limit: GIG_PAGE, p_offset: at });
    setBusy(false);
    if (failure) { setGigError(adminError(failure)); return; }
    setGigs((data as UserGigRow[] | null) ?? []); setGigOffset(at);
  }

  async function findOther() {
    const query = otherText.trim();
    if (pending.current || query.length < 2) return;
    pending.current = true; setBusy(true); setGigError(null);
    const { data, error: failure } = await supabase.rpc("admin_search_users", { p_query: query, p_limit: 5, p_offset: 0 });
    pending.current = false; setBusy(false);
    if (failure) { setGigError(adminError(failure)); return; }
    const found = ((data as AdminUserRow[] | null) ?? []).filter((row) => row.id !== id);
    if (found.length === 0) { setChoices([]); setGigError(isUuid(query) ? "No other user has that ID." : `No other user matches "${query}".`); return; }
    if (found.length === 1) { pick(found[0]); return; }
    setChoices(found);
  }

  function pick(row: { id: string; username: string }) {
    setOther({ id: row.id, username: row.username }); setChoices([]); setOtherText("");
    void loadGigs(row.id, 0);
  }

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!detail) return <p className="text-neutral-500">Loading…</p>;
  const row = (label: string, value: string | number | null) => (
    <div className="flex justify-between gap-4 border-b border-neutral-100 py-1.5 text-sm"><dt className="text-neutral-500">{label}</dt><dd className="text-right font-medium">{value ?? "—"}</dd></div>
  );
  return (
    <div className="space-y-5">
      <Link href="/admin/users" className="touch-link text-sm font-medium text-brand-700">← Users</Link>
      <h1 className="text-2xl font-extrabold">@{detail.username}{detail.is_admin && <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-medium text-brand-800">Admin</span>}</h1>
      <p className="text-xs text-neutral-500">Opening this page was recorded in the audit log. {detail.user_reference ? `${detail.user_reference} · ` : ""}User ID {detail.id}</p>
      <Link href={`/admin/notifications?audience=user&id=${detail.id}`} className="touch-link text-sm font-medium text-brand-700">Send a notice</Link>
      <Link href={`/admin/assisted/new?poster=${detail.id}&name=${encodeURIComponent(detail.username)}`} className="touch-link text-sm font-medium text-brand-700">Prepare a draft gig for this member</Link>
      <AdminUserControls userId={detail.id} />
      <AdminProfileEdit userId={detail.id} />
      <dl className="rounded-2xl border border-neutral-200 bg-white p-4">
        {row("Email", detail.email)}
        {row("Email confirmed", when(detail.email_confirmed_at))}
        {row("Phone", detail.phone)}
        {row("Joined", when(detail.created_at))}
        {row("Last sign-in", when(detail.last_sign_in_at))}
        {row("Terms accepted", when(detail.terms_accepted_at))}
        {row("Setup finished", detail.onboarding_completed_at ? when(detail.onboarding_completed_at) : "Not yet")}
        {row("Public area", detail.public_location_text)}
        {row("Private location", detail.private_location_text)}
        {row("WOM / lemons", `${detail.wom_count} / ${detail.lemon_count}`)}
        {row("Gigs posted / helped", `${detail.gigs_posted} / ${detail.gigs_helped}`)}
        {row("Offers sent / requests received", `${detail.claims} / ${detail.requests_received}`)}
      </dl>

      <section aria-label="Gigs" className="space-y-3">
        <h2 className="text-lg font-semibold">Gigs involving @{detail.username}{other ? ` and @${other.username}` : ""}</h2>
        <form onSubmit={(event) => { event.preventDefault(); void findOther(); }} className="flex gap-2">
          <label className="sr-only" htmlFor="other-user">Second user</label>
          <input id="other-user" value={otherText} onChange={(event) => setOtherText(event.target.value)} maxLength={200}
            placeholder="Add a second user: username, email, ESG-USR number or ID" className="min-h-11 flex-1 rounded-xl border border-neutral-300 px-3" />
          <button type="submit" disabled={busy || otherText.trim().length < 2} className="min-h-11 rounded-xl border border-brand-600 bg-white px-4 font-medium text-brand-700 disabled:opacity-60">Find</button>
        </form>
        {choices.length > 0 && (
          <ul aria-label="Which user?" className="space-y-1">
            {choices.map((choice) => <li key={choice.id}><button type="button" onClick={() => pick(choice)} className="min-h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-left text-sm">@{choice.username} · {choice.email}</button></li>)}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {gigs === null && <button type="button" disabled={busy} onClick={() => void loadGigs(null, 0)} className="min-h-11 rounded-xl bg-brand-600 px-4 font-semibold text-white disabled:opacity-60">Show their gigs</button>}
          {other && <button type="button" disabled={busy} onClick={() => { setOther(null); void loadGigs(null, 0); }} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-medium">Remove @{other.username}</button>}
        </div>
        {gigError && <p role="alert" className="text-sm text-red-600">{gigError}</p>}
        {gigs && !gigError && (gigs.length === 0
          ? <p className="text-sm text-neutral-500">{other ? "No gig involves both users." : "This user is not part of any gig."}</p>
          : <>
            <ul className="space-y-2">
              {gigs.map((gig) => (
                <li key={gig.id} className="rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/admin/gigs/${gig.id}`} className="font-semibold text-brand-700 hover:underline">{gig.title}</Link>
                    <StatusBadge status={gig.status} />
                  </div>
                  <p className="text-sm text-neutral-600">{gig.service_type} · {formatMoney(gig.amount)} · {new Date(gig.created_at).toLocaleDateString()}</p>
                  <ul aria-label="Why this gig matched" className="mt-1 list-disc pl-5 text-sm text-neutral-700">{roleLines(gig.roles).map((line) => <li key={line}>{line}</li>)}</ul>
                  <p className="mt-1 text-xs text-neutral-500">Gig ID {gig.id}{gig.claim_ids.length > 0 ? ` · Claim ${gig.claim_ids.join(", ")}` : ""}{gig.dispute_id ? " · Has a dispute" : ""}</p>
                </li>
              ))}
            </ul>
            <AdminExportButton kind="user_gigs" label="Export these gigs (CSV)" fileBase="esg-user-gigs" filters={{ user: detail.user_reference ?? detail.id, other: other?.id ?? null }}
              collect={async () => {
                const result = await collectPages<UserGigRow>(async (at) => {
                  const { data, error: failure } = await supabase.rpc("admin_user_gigs", { p_user_id: id, p_other_user_id: other?.id ?? null, p_limit: 200, p_offset: at });
                  const page = (data as UserGigRow[] | null) ?? [];
                  return { rows: page, total: page[0]?.total_count ?? 0, error: failure ? adminError(failure) : null };
                }, 200);
                return {
                  error: result.error, truncated: result.truncated,
                  meta: [["Report", "Gigs of a user"], ["User", `@${detail.username} (${detail.user_reference ?? detail.id})`], ["Second user", other ? `@${other.username}` : "none"], ["Dates", "UTC"], ["Matching gigs", result.total]] as [string, string | number][],
                  headers: ["Gig UUID", "Title", "Category", "Status", "Amount", "Posted (UTC)", "Why it matched", "Claim IDs", "Dispute ID"],
                  rows: result.rows.map((gig) => [gig.id, gig.title, gig.service_type, gig.status, gig.amount, gig.created_at, roleLines(gig.roles).join("; "), gig.claim_ids.join(" "), gig.dispute_id]),
                };
              }} />
            <AdminPager offset={gigOffset} shown={gigs.length} total={gigs[0]?.total_count ?? 0} pageSize={GIG_PAGE} busy={busy} onPage={(next) => void loadGigs(other?.id ?? null, next)} />
          </>)}
      </section>
    </div>
  );
}

export default function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AdminUser id={id} />;
}
