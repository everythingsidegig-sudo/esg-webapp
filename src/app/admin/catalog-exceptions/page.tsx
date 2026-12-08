"use client";

import { useEffect, useRef, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import { createClient } from "@/lib/supabase/client";
import { rpcActionError } from "@/lib/journey";

type Item = { id: number; username: string | null; selection_type: string; source_ref: string; reason: string; detail: string | null; created_at: string };
const REASON: Record<string, string> = { unmapped: "No approved mapping", retired: "Retired", target_disabled: "Destination not active", regulated: "Needs verification" };

// ESG-FS-SVC-002: services that could not be mapped automatically and are waiting for a person to decide. Nothing
// here activates a service for a member; resolving an item only records that it was looked at.
function CatalogExceptionsInner() {
  const supabase = createClient();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const pending = useRef(false);

  useEffect(() => {
    let alive = true;
    async function run() {
      const { data: isAdmin } = await supabase.rpc("is_esg_admin");
      if (!alive) return;
      if (!isAdmin) { setAllowed(false); return; }
      setAllowed(true);
      const { data, error: loadError } = await supabase.rpc("admin_service_exceptions");
      if (!alive) return;
      if (loadError) { setError("Couldn't load the review list."); return; }
      setItems((data as Item[] | null) ?? []);
    }
    void run();
    return () => { alive = false; };
  }, [supabase, reload]);

  async function resolve(id: number, status: "resolved" | "dismissed") {
    if (pending.current) return;
    pending.current = true; setError(null);
    const { error: failure } = await supabase.rpc("admin_resolve_service_exception", { p_id: id, p_status: status, p_note: "" });
    pending.current = false;
    if (failure) { setError(rpcActionError(failure, "Couldn't update that item.")); return; }
    setReload((value) => value + 1);
  }

  if (allowed === null) return <p className="text-neutral-500">Loading…</p>;
  if (!allowed) return <p role="alert" className="text-neutral-700">You don&apos;t have access to this page.</p>;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">Services needing review</h1>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {items.length === 0 && <p className="text-neutral-500">Nothing is waiting for review.</p>}
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-2xl border border-neutral-200 bg-white p-4">
            <div className="font-medium">{item.source_ref} <span className="text-sm font-normal text-neutral-500">· {item.selection_type === "OFFER" ? "offered" : "needed"} by @{item.username ?? "?"}</span></div>
            <div className="text-sm text-neutral-600">{REASON[item.reason] ?? item.reason}{item.detail ? `: ${item.detail}` : ""}</div>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => void resolve(item.id, "resolved")} className="min-h-11 flex-1 rounded-xl bg-brand-600 text-sm font-medium text-white">Mark resolved</button>
              <button type="button" onClick={() => void resolve(item.id, "dismissed")} className="min-h-11 flex-1 rounded-xl border border-neutral-300 text-sm font-medium">Dismiss</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function CatalogExceptions() { return <AuthGuard><CatalogExceptionsInner /></AuthGuard>; }
