"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AuthGuard from "@/components/AuthGuard";
import { createClient } from "@/lib/supabase/client";
import { rpcActionError } from "@/lib/journey";
import { accessReasonProblem, requestLabel, totpProblem } from "@/lib/admin-access";

type Access = { status: string; reason?: string; approvals?: number; needed?: number; is_admin: boolean };

// The applicant's side of ESG-OPS-001 3.2: ask for access, wait, then set up an authenticator app and finish.
function AdminAccess() {
  const supabase = createClient();
  const pending = useRef(false);
  const [access, setAccess] = useState<Access | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");

  useEffect(() => {
    let alive = true;
    supabase.rpc("my_admin_access").then(({ data }) => { if (alive) setAccess((data as Access) ?? { status: "none", is_admin: false }); });
    return () => { alive = false; };
  }, [supabase, reload]);

  // Once approved: reuse a verified authenticator, or start setting one up.
  useEffect(() => {
    if (access?.status !== "approved" || factorId) return;
    let alive = true;
    (async () => {
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const verified = factors?.totp?.[0];
      if (verified) { if (alive) setFactorId(verified.id); return; }
      for (const stale of factors?.all ?? []) if (stale.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: stale.id });
      const { data, error: failure } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `ESG admin ${Date.now()}` });
      if (!alive) return;
      if (failure || !data) { setError("Couldn't start the authenticator setup. Try again in a moment."); return; }
      setFactorId(data.id); setQr(data.totp.qr_code); setSecret(data.totp.secret);
    })();
    return () => { alive = false; };
  }, [supabase, access?.status, factorId]);

  async function run(work: () => Promise<string | null>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    const failure = await work();
    pending.current = false; setBusy(false);
    if (failure) setError(failure);
  }

  const request = () => run(async () => {
    const problem = accessReasonProblem(reason);
    if (problem) return problem;
    const { error: failure } = await supabase.rpc("request_admin_access", { p_reason: reason.trim() });
    if (failure) return rpcActionError(failure);
    setReason(""); setReload((value) => value + 1);
    return null;
  });
  const cancel = () => run(async () => {
    const { error: failure } = await supabase.rpc("cancel_admin_access_request");
    if (failure) return rpcActionError(failure);
    setReload((value) => value + 1);
    return null;
  });
  const finish = () => run(async () => {
    const problem = totpProblem(code);
    if (problem) return problem;
    if (!factorId) return "The authenticator setup is not ready yet.";
    const { error: verifyFailure } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (verifyFailure) return "That code didn't work. Check your authenticator app and try again.";
    const { error: failure } = await supabase.rpc("activate_admin_access");
    if (failure) return rpcActionError(failure);
    setCode(""); setReload((value) => value + 1);
    return null;
  });

  if (!access) return <p className="text-neutral-500">Loading…</p>;
  const field = "w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-extrabold">Admin access</h1>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {(access.is_admin || access.status === "activated") && <p className="text-sm">You are an administrator. <Link href="/admin" className="font-medium text-brand-700">Open the admin area</Link></p>}
      {!access.is_admin && (access.status === "none" || access.status === "denied" || access.status === "cancelled") && <>
        {access.status === "denied" && <p className="text-sm text-neutral-600">Your last request was declined. You can ask again after 7 days.</p>}
        <p className="text-sm text-neutral-600">Admin access needs approval from every current administrator, then an authenticator app on your account.</p>
        <label className="block text-sm font-medium">Why do you need admin access?
          <textarea rows={3} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} className={`${field} mt-1`} />
        </label>
        <button type="button" disabled={busy} onClick={() => void request()} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">Ask for admin access</button>
      </>}
      {access.status === "pending" && <>
        <p className="text-sm"><strong>{requestLabel("pending")}</strong>: {access.approvals ?? 0} of {access.needed ?? 2} administrators have approved.</p>
        <p className="text-sm text-neutral-600">You will get a notice here when it is decided. You have no admin access yet.</p>
        <button type="button" disabled={busy} onClick={() => void cancel()} className="min-h-11 w-full rounded-xl border border-neutral-300 bg-white font-medium disabled:opacity-60">Cancel the request</button>
      </>}
      {access.status === "approved" && !access.is_admin && <>
        <p className="text-sm"><strong>Approved.</strong> One last step: protect the account with an authenticator app. Admin access starts only after you enter a code.</p>
        {qr && <>
          <p className="text-sm">1. Scan this with an authenticator app (Google Authenticator, 1Password, Authy).</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Authenticator setup code" className="h-44 w-44 rounded-lg border border-neutral-200 bg-white p-2" />
          {secret && <p className="break-all text-xs text-neutral-500">Or type this key: {secret}</p>}
        </>}
        <label className="block text-sm font-medium">{qr ? "2. " : ""}6-digit code
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, "")); setError(null); }} className={`${field} mt-1`} />
        </label>
        <button type="button" disabled={busy || !factorId} onClick={() => void finish()} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">{busy ? "Checking…" : "Finish"}</button>
      </>}
    </div>
  );
}

export default function AdminAccessPage() {
  return <AuthGuard><AdminAccess /></AuthGuard>;
}
