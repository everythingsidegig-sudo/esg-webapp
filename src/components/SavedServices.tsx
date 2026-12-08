"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import { createClient } from "@/lib/supabase/client";
import { syncMyServiceSelections } from "@/lib/service-sync";
import { BRANCH_LABEL, BRANCHES, fromRows, summarize, type Branch, type SelectionRow, type SummaryCategory } from "@/lib/service-selection";

type StoredRow = SelectionRow & { selection_type: Branch };

// What the member has actually saved on the categorized services screen (the only services list):
// "Services to Make Money" and "Services I Need Help", read live from the database so My Profile
// never shows anything that was not saved there. Read-only and grouped: each category is a
// collapsed drill-down (ESG-DEF-013); changes are made only through the services screen. Both lists stay private to the member here; only
// the offered list reaches the public profile.
export default function SavedServices({ userId }: { userId: string }) {
  const [groups, setGroups] = useState<Record<Branch, SummaryCategory[]> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const supabase = createClient();
        await syncMyServiceSelections(supabase);
        const { data, error } = await supabase.from("user_service_selections")
          .select("subservice_id,service_id,is_custom,custom_text,selection_type").eq("user_id", userId);
        if (!active) return;
        if (error) { setFailed(true); return; }
        const rows = (data as StoredRow[] | null) ?? [];
        setGroups({
          OFFER: summarize(fromRows(rows.filter((row) => row.selection_type === "OFFER"))),
          NEED: summarize(fromRows(rows.filter((row) => row.selection_type === "NEED"))),
        });
      } catch { if (active) setFailed(true); }
    }
    void load();
    return () => { active = false; };
  }, [userId]);

  if (failed) return <p className="text-sm text-neutral-500">Couldn&apos;t load your saved services right now.</p>;
  if (!groups) return <p className="text-sm text-neutral-500">Loading your services…</p>;
  return (
    <div className="space-y-3">
      {BRANCHES.map((branch) => (
        <section key={branch} aria-label={BRANCH_LABEL[branch]} className="space-y-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-700">{BRANCH_LABEL[branch]}</h3>
          {groups[branch].length === 0
            ? <p className="text-sm text-neutral-500">None chosen yet.</p>
            : <div className="divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-neutral-200">
                {groups[branch].map(({ category, services }) => {
                  const total = services.reduce((sum, { subservices, other }) => sum + Math.max(subservices.length + (other ? 1 : 0), 1), 0);
                  return (
                    // Collapsed by default: a long list stays one tidy row per category until opened.
                    <details key={category.id} className="group bg-white">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-neutral-900 [&::-webkit-details-marker]:hidden">
                        <span>{category.name}</span>
                        <span className="flex items-center gap-2 text-xs font-normal text-neutral-500">
                          {total} selected
                          <Icon name="chevron" className="h-4 w-4 transition-transform group-open:rotate-90" />
                        </span>
                      </summary>
                      <ul className="space-y-1 bg-neutral-50 px-3 py-2">
                        {services.map(({ service, subservices, other }) => {
                          const detail = [...subservices.map((sub) => sub.name), ...(other ? [`Other: ${other}`] : [])];
                          return <li key={service.id} className="text-sm text-neutral-800">
                            <span className="font-medium">{service.name}</span>
                            {detail.length > 0 && <span className="text-neutral-500">: {detail.join(" · ")}</span>}
                          </li>;
                        })}
                      </ul>
                    </details>
                  );
                })}
              </div>}
        </section>
      ))}
    </div>
  );
}
