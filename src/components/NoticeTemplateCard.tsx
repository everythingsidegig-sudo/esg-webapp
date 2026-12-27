"use client";

import { useRef, useState } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { renderNotice, templateProblem, type NoticeTemplate } from "@/lib/notice-templates";

// ESG-OPS-001 13: edit the approved operational notices, with a preview, a reason, a version history and rollback.
export default function NoticeTemplateCard({ template, onChanged }: { template: NoticeTemplate; onChanged: () => void }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [body, setBody] = useState(template.body);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = templateProblem(template, body);
  const changed = body.trim() !== template.body;

  async function save() {
    if (pending.current) return;
    if (problem) { setError(problem); return; }
    if (reason.trim().length < 5) { setError("Write the reason."); return; }
    if (!window.confirm(`Change the "${template.label}" notice? New notices use the new text at once.`)) return;
    pending.current = true; setBusy(true); setError(null); setSaved(false);
    const { error: failure } = await supabase.rpc("admin_save_notice_template", { p_key: template.key, p_body: body.trim(), p_expected_version: template.version, p_reason: reason.trim() });
    pending.current = false; setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setReason(""); setSaved(true); onChanged();
  }

  return (
    <li className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
      <h2 className="text-lg font-semibold">{template.label} <span className="text-xs font-normal text-neutral-400">version {template.version}</span></h2>
      <label className="block font-medium">Text
        <textarea rows={3} maxLength={500} value={body} onChange={(event) => { setBody(event.target.value); setError(null); setSaved(false); }} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
      </label>
      <p className="text-xs text-neutral-500">Placeholders: {template.allowed.length ? template.allowed.map((name) => `{${name}}`).join(" ") : "none"}{template.required.length ? ` (must keep ${template.required.map((name) => `{${name}}`).join(" ")})` : ""}</p>
      <p aria-label="Preview" className="rounded-xl bg-neutral-50 p-3 text-neutral-700"><span className="block text-xs font-medium text-neutral-400">Preview with an example</span>{renderNotice(body.trim(), template.sample)}</p>
      {changed && <>
        <label className="block font-medium">Reason for the change
          <textarea rows={2} maxLength={1000} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
        </label>
        {problem && <p className="text-xs text-red-600">{problem}</p>}
        <button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">Save new version</button>
      </>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {saved && <p role="status" className="text-brand-700">Saved as a new version.</p>}
      <details>
        <summary className="cursor-pointer text-xs font-medium text-neutral-600">History ({template.history.length})</summary>
        <ul aria-label="Version history" className="mt-2 space-y-2">
          {template.history.map((item) => (
            <li key={item.version} className="space-y-1 border-t border-neutral-100 pt-2">
              <p><strong>Version {item.version}</strong>{item.rollback_of ? ` (rolled back to version ${item.rollback_of})` : ""} · {item.admin ? `@${item.admin}` : "system"} <span className="text-xs text-neutral-400">{new Date(item.effective_at).toLocaleString()}</span></p>
              <p className="text-neutral-700">{item.body}</p>
              <p className="text-xs text-neutral-500">{item.reason}</p>
              {item.version !== template.version && (
                <AdminReasonAction label={`Roll back to version ${item.version}`} confirmText={`Make version ${item.version} the current text again? It is saved as a new version.`}
                  run={async (why) => {
                    const { error: failure } = await supabase.rpc("admin_rollback_notice_template", { p_key: template.key, p_to_version: item.version, p_expected_version: template.version, p_reason: why });
                    if (failure) return adminError(failure);
                    onChanged();
                    return null;
                  }} />
              )}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
