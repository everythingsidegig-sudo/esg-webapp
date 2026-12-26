"use client";

import { useEffect, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

type Service = { id: string; name: string; enabled: boolean; requires_verification: boolean; can_enable: boolean };
type Category = { id: string; name: string; enabled: boolean; gigs: number; can_enable: boolean; services: Service[] };
type Change = { id: number; setting: string; target_name: string; old_enabled: boolean; new_enabled: boolean; reason: string; effective_at: string; rollback_of: number | null; admin: string | null; can_rollback: boolean };
type Settings = { categories: Category[]; changes: Change[] };

// ESG-OPS-001 section 13: the few things an administrator may change. Service availability only; everything else is
// listed as read-only or not available, so it is clear what is deliberately not editable.
export default function AdminSettings() {
  const supabase = createClient();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_marketplace_settings").then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setSettings(data as Settings); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, reload]);

  async function run(call: PromiseLike<{ error: unknown }>) {
    const { error: failure } = await call;
    if (failure) return adminError(failure);
    setReload((value) => value + 1);
    return null;
  }
  const toggle = (setting: "category" | "service", id: string, enabled: boolean) => (reason: string) =>
    run(supabase.rpc("admin_set_service_enabled", { p_setting: setting, p_target_id: id, p_enabled: !enabled, p_was_enabled: enabled, p_reason: reason }));

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!settings) return <p className="text-neutral-500">Loading…</p>;
  const confirmText = (what: string) => `${what}? This is recorded, and new gigs and selections follow it right away. Existing gigs are not changed.`;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">Marketplace settings</h1>
      <p className="text-xs text-neutral-500">Opening this page was recorded in the audit log. Every change needs a reason, is recorded, and can be undone.</p>

      <section aria-label="Service availability" className="space-y-3">
        <h2 className="text-lg font-semibold">Service availability</h2>
        <p className="text-xs text-neutral-500">Turning a service off stops new gigs and new selections for it. Gigs that already exist keep their service, and history is kept. A service that is off for another reason (retired, or needs verification) cannot be switched on here.</p>
        <ul className="space-y-2">
          {settings.categories.map((category) => (
            <li key={category.id} className="rounded-2xl border border-neutral-200 bg-white p-3">
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2">
                  <span className="font-semibold">{category.name}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${category.enabled ? "bg-green-100 text-green-800" : "bg-neutral-200 text-neutral-700"}`}>{category.enabled ? "On" : "Off"}</span>
                </summary>
                <div className="space-y-2 pt-2">
                  <p className="text-xs text-neutral-500">{category.gigs} gig{category.gigs === 1 ? "" : "s"} so far.</p>
                  {(category.enabled || category.can_enable) ? (
                    <AdminReasonAction danger={category.enabled} label={category.enabled ? `Turn off ${category.name}` : `Turn on ${category.name}`}
                      confirmText={confirmText(category.enabled ? `Turn off ${category.name}` : `Turn on ${category.name}`)} run={toggle("category", category.id, category.enabled)} />
                  ) : <p className="text-xs text-neutral-500">Off in the catalog. It cannot be switched on here.</p>}
                  <ul className="space-y-1 border-t border-neutral-100 pt-2">
                    {category.services.map((service) => (
                      <li key={service.id} className="space-y-1 py-1 text-sm">
                        <p className="flex items-center justify-between gap-2"><span>{service.name}{service.requires_verification ? " (needs verification)" : ""}</span>
                          <span className="text-xs text-neutral-500">{service.enabled ? "On" : "Off"}</span></p>
                        {(service.enabled || service.can_enable) && (
                          <AdminReasonAction danger={service.enabled} label={service.enabled ? `Turn off ${service.name}` : `Turn on ${service.name}`}
                            confirmText={confirmText(service.enabled ? `Turn off ${service.name}` : `Turn on ${service.name}`)} run={toggle("service", service.id, service.enabled)} />
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Change history" className="space-y-2">
        <h2 className="text-lg font-semibold">Recent changes</h2>
        {settings.changes.length === 0 ? <p className="text-sm text-neutral-500">No changes yet.</p> : (
          <ul className="space-y-2">
            {settings.changes.map((change) => (
              <li key={change.id} className="space-y-1 rounded-xl border border-neutral-200 bg-white p-3 text-sm">
                <p><strong>{change.target_name}</strong> turned {change.new_enabled ? "on" : "off"}{change.rollback_of ? " (undo)" : ""} by @{change.admin ?? "removed admin"} <span className="text-xs text-neutral-400">{new Date(change.effective_at).toLocaleString()}</span></p>
                <p className="text-neutral-600">{change.reason}</p>
                {change.can_rollback && <AdminReasonAction label="Undo this change" confirmText="Undo this change? The earlier setting is restored and the undo is recorded."
                  run={(reason) => run(supabase.rpc("admin_rollback_setting_change", { p_change_id: change.id, p_reason: reason }))} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Not editable here" className="space-y-1 rounded-2xl border border-neutral-200 bg-neutral-50 p-4 text-sm">
        <h2 className="text-lg font-semibold">Not editable here</h2>
        <p><strong>Posting permission:</strong> set per member, on their page under Account controls.</p>
        <p><strong>Launch markets:</strong> Edmonton (Canadian dollars, Edmonton time) and the San Francisco Bay Area (US dollars, Pacific time) are both on. This is fixed.</p>
        <p><strong>Notification templates:</strong> not editable yet. The app&rsquo;s notices are fixed text; editing them needs the text stored in the database first.</p>
        <p><strong>Pausing all posting, fees, payments, security and lifecycle rules:</strong> not available to administrators.</p>
      </section>
    </div>
  );
}
