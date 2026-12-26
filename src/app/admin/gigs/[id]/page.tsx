"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import AdminGigControls from "@/components/AdminGigControls";
import StatusBadge from "@/components/StatusBadge";
import { createClient } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/money";
import { adminError } from "@/lib/admin";
import { paymentMethodLabel, paymentMethodsLabel } from "@/lib/payment-methods";
import type { GigStatus } from "@/lib/database.types";

type Detail = {
  id: string; gig_reference: string | null; title: string; description: string; service_type: string; status: GigStatus; amount: number; agreed_amount: number | null;
  price_type: string; payment_methods: string[]; agreed_payment_method: string | null; scheduled_at: string | null; location_text: string | null;
  created_at: string; poster: { id: string; username: string }; helper: { id: string; username: string } | null; requested_helper_id: string | null;
  claims: { id: string; provider_id: string; username: string; state: string; offer_amount: number; payment_method: string | null; created_at: string }[];
  dispute: { id: string; status: string; settlement_status: string | null } | null;
};

// ESG-OPS-001 6.1: one gig with the people on it, every claim (with the claim's own ID) and any dispute.
function AdminGig({ id }: { id: string }) {
  const supabase = createClient();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_gig_detail", { p_gig_id: id }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else setDetail(data as Detail);
    });
    return () => { alive = false; };
  }, [supabase, id]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!detail) return <p className="text-neutral-500">Loading…</p>;
  const person = (who: { id: string; username: string }) => <Link href={`/admin/users/${who.id}`} className="font-medium text-brand-700 hover:underline">@{who.username}</Link>;
  return (
    <div className="space-y-5">
      <Link href="/admin/gigs" className="touch-link text-sm font-medium text-brand-700">← Gigs</Link>
      <div className="flex items-start justify-between gap-2"><h1 className="text-2xl font-extrabold">{detail.title}</h1><StatusBadge status={detail.status} /></div>
      <p className="text-xs text-neutral-500">Opening this page was recorded in the audit log. {detail.gig_reference ? `${detail.gig_reference} · ` : ""}Gig ID {detail.id}</p>
      <Link href={`/admin/notifications?audience=gig&id=${detail.id}`} className="touch-link text-sm font-medium text-brand-700">Send a notice to the people on this gig</Link>
      <AdminGigControls gigId={detail.id} />
      <section className="space-y-1 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
        <p className="whitespace-pre-wrap text-neutral-700">{detail.description}</p>
        <p className="pt-2">{detail.service_type} · {detail.price_type === "negotiable" ? "Negotiable" : "Fixed price"} · budget {formatMoney(detail.amount)}
          {detail.agreed_amount != null && <> · agreed <strong>{formatMoney(detail.agreed_amount)}{detail.agreed_payment_method ? ` (${paymentMethodLabel(detail.agreed_payment_method)})` : ""}</strong></>}</p>
        <p>Payment methods offered: {paymentMethodsLabel(detail.payment_methods) || "none listed"}</p>
        <p>When: {detail.scheduled_at ? new Date(detail.scheduled_at).toLocaleString() : "Flexible"} · Where: {detail.location_text ?? "—"}</p>
        <p>Posted by {person(detail.poster)}{detail.helper ? <> · Helper {person(detail.helper)}</> : null} · {new Date(detail.created_at).toLocaleString()}</p>
        {detail.dispute && <p>Dispute: {detail.dispute.settlement_status ?? detail.dispute.status} · <Link href={`/admin/disputes?gig=${detail.id}`} className="font-medium text-brand-700 hover:underline">Open in Disputes</Link></p>}
      </section>
      <section aria-label="Claims" className="space-y-2">
        <h2 className="text-lg font-semibold">Offers ({detail.claims.length})</h2>
        {detail.claims.length === 0 ? <p className="text-sm text-neutral-500">No offers.</p> : (
          <ul className="space-y-2">
            {detail.claims.map((claim) => (
              <li key={claim.id} className="rounded-2xl border border-neutral-200 bg-white p-3 text-sm">
                <p>{person({ id: claim.provider_id, username: claim.username })} · {claim.state} · <strong>{formatMoney(claim.offer_amount)}</strong>{claim.payment_method ? ` · ${paymentMethodLabel(claim.payment_method)}` : ""}</p>
                <p className="text-xs text-neutral-500">Claim ID {claim.id} · {new Date(claim.created_at).toLocaleString()}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function AdminGigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AdminGig id={id} />;
}
