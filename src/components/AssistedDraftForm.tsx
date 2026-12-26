"use client";

import { useRef, useState } from "react";
import { PAYMENT_METHODS, isAvailableMethod, toggleMethod } from "@/lib/payment-methods";
import { SERVICE_TYPES } from "@/lib/services";
import { draftProblem, type DraftValues } from "@/lib/assisted";

// The gig fields an administrator fills in for a member. `onSubmit` returns an error text, or null when it worked.
export default function AssistedDraftForm({ initial, submitLabel, extra, onSubmit }: {
  initial: DraftValues; submitLabel: string; extra?: { label: string; help: string; minLength: number };
  onSubmit: (values: DraftValues, note: string) => Promise<string | null>;
}) {
  const pending = useRef(false);
  const [values, setValues] = useState<DraftValues>(initial);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DraftValues>) => { setValues((current) => ({ ...current, ...patch })); setError(null); };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    const problem = draftProblem(values) ?? (extra && note.trim().length < extra.minLength ? `Write the ${extra.label.toLowerCase()}.` : null);
    if (problem) { setError(problem); return; }
    pending.current = true; setBusy(true); setError(null);
    const failure = await onSubmit({ ...values, title: values.title.trim(), description: values.description.trim(), location: values.location.trim() }, note.trim());
    pending.current = false; setBusy(false);
    if (failure) setError(failure);
  }

  const field = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm font-medium">Service
        <select value={values.serviceType} onChange={(event) => set({ serviceType: event.target.value })} className={field}>
          <option value="">Choose…</option>{SERVICE_TYPES.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium">Title<input value={values.title} maxLength={120} onChange={(event) => set({ title: event.target.value })} className={field} /></label>
      <label className="block text-sm font-medium">Description (up to 100 characters)<textarea rows={2} value={values.description} maxLength={100} onChange={(event) => set({ description: event.target.value })} className={field} /></label>
      <div className="flex gap-3">
        <label className="block flex-1 text-sm font-medium">Price<input inputMode="decimal" value={values.amount} onChange={(event) => set({ amount: event.target.value })} className={field} /></label>
        <label className="block flex-1 text-sm font-medium">Pricing
          <select value={values.priceType} onChange={(event) => set({ priceType: event.target.value })} className={field}><option value="fixed">Fixed</option><option value="negotiable">Negotiable</option></select>
        </label>
      </div>
      <label className="block text-sm font-medium">Date and time<input type="datetime-local" value={values.scheduledAt} onChange={(event) => set({ scheduledAt: event.target.value })} className={field} /></label>
      <label className="block text-sm font-medium">General area<input value={values.location} maxLength={200} onChange={(event) => set({ location: event.target.value })} className={field} /></label>
      <fieldset className="text-sm"><legend className="font-medium">Payment methods</legend>
        {PAYMENT_METHODS.filter((method) => isAvailableMethod(method.value)).map((method) => (
          <label key={method.value} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={values.methods.includes(method.value)} onChange={() => set({ methods: toggleMethod(values.methods, method.value) })} />{method.label}
          </label>
        ))}
      </fieldset>
      {extra && (
        <label className="block text-sm font-medium">{extra.label}
          <textarea rows={2} value={note} maxLength={1000} onChange={(event) => { setNote(event.target.value); setError(null); }} className={field} />
          <span className="text-xs font-normal text-neutral-500">{extra.help}</span>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : submitLabel}</button>
    </form>
  );
}
