"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import { PROFILE_FIELDS, profileFieldProblem, type ProfileFieldKey } from "@/lib/admin-profile";

type Fields = {
  phone: string | null; skills_other_text: string | null; services_other_text: string | null; has_photo: boolean;
  skills_has_other: boolean; services_has_other: boolean;
  history: { field: string; before: string; after: string; reason: string; admin: string | null; created_at: string }[];
};

// ESG-OPS-001 5.2: edit only approved profile fields, with a reason; the history keeps redacted before and after values.
export default function AdminProfileEdit({ userId }: { userId: string }) {
  const supabase = createClient();
  const pending = useRef(false);
  const [fields, setFields] = useState<Fields | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [field, setField] = useState<ProfileFieldKey>("phone");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_profile_fields", { p_user_id: userId }).then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setFields(data as Fields); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, userId, reload]);

  if (error && !fields) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!fields) return null;
  const was = field === "photo_url" ? (fields.has_photo ? "photo" : null) : fields[field];
  const available = field === "skills_other_text" ? fields.skills_has_other : field === "services_other_text" ? fields.services_has_other : true;

  async function save() {
    if (pending.current) return;
    const problem = profileFieldProblem(field, value, reason);
    if (problem) { setError(problem); return; }
    if (!window.confirm(`Change ${PROFILE_FIELDS[field].label.toLowerCase()}? The member is told, and this is recorded.`)) return;
    pending.current = true; setBusy(true); setError(null); setSaved(false);
    const { error: failure } = await supabase.rpc("admin_edit_profile_field", {
      p_user_id: userId, p_field: field, p_new_value: field === "photo_url" ? null : value.trim() || null, p_was_value: was, p_reason: reason.trim(),
    });
    pending.current = false; setBusy(false);
    if (failure) { setError(adminError(failure)); return; }
    setValue(""); setReason(""); setSaved(true); setReload((count) => count + 1);
  }

  const box = "w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  return (
    <section aria-label="Edit profile" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="text-lg font-semibold">Edit profile</h2>
      <p className="text-xs text-neutral-500">Only these fields can be changed. Username and email are identity and are not editable here. Opening this section was recorded in the audit log.</p>
      <label className="block text-sm font-medium">Field
        <select value={field} onChange={(event) => { setField(event.target.value as ProfileFieldKey); setValue(""); setError(null); setSaved(false); }} className={`${box} mt-1`}>
          {(Object.keys(PROFILE_FIELDS) as ProfileFieldKey[]).map((key) => <option key={key} value={key}>{PROFILE_FIELDS[key].label}</option>)}
        </select>
      </label>
      {field === "photo_url"
        ? <p className="text-sm">{fields.has_photo ? "The member has a profile photo. Removing it clears the photo." : "The member has no profile photo."}</p>
        : !available ? <p className="text-sm text-neutral-600">This member has not chosen Other there, so there is no text to edit.</p>
        : <>
            <p className="text-sm"><strong>Now:</strong> {was ?? "empty"}</p>
            <label className="block text-sm font-medium">New value
              <input value={value} onChange={(event) => { setValue(event.target.value); setError(null); }} maxLength={PROFILE_FIELDS[field].max} className={`${box} mt-1`} />
            </label>
          </>}
      {(field === "photo_url" ? fields.has_photo : available) && <>
        <label className="block text-sm font-medium">Reason
          <textarea rows={2} maxLength={1000} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} className={`${box} mt-1`} />
        </label>
        <button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">{field === "photo_url" ? "Remove photo" : "Save change"}</button>
      </>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {saved && <p role="status" className="text-sm text-brand-700">Saved. The member was told.</p>}
      {fields.history.length > 0 && (
        <ul aria-label="Edit history" className="space-y-1 border-t border-neutral-100 pt-3 text-sm">
          {fields.history.map((item, index) => (
            <li key={index}><strong>{PROFILE_FIELDS[item.field as ProfileFieldKey]?.label ?? item.field}</strong>: {item.before} → {item.after} by @{item.admin ?? "removed admin"} <span className="text-xs text-neutral-400">{new Date(item.created_at).toLocaleString()}</span><br /><span className="text-neutral-600">{item.reason}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}
