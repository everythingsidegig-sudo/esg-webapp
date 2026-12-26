"use client";

import { barWidth, type CategoryAnalytics } from "@/lib/admin-analytics";

// Horizontal gig-count bars, one per parent category, scaled to the largest. Child services are not shown
// because gigs do not record one yet; an Unclassified/Legacy bar keeps the total reconciled.
export default function CategoryBars({ rows, unclassified, total }: {
  rows: CategoryAnalytics["categories"]; unclassified: number; total: number;
}) {
  const max = Math.max(1, unclassified, ...rows.map((row) => row.count));
  const line = (key: string, label: string, count: number, tone: string) => (
    <li key={key} className="grid grid-cols-[minmax(0,10rem)_1fr_3rem] items-center gap-2 text-sm">
      <span className="truncate" title={label}>{label}</span>
      <span aria-hidden="true" className="h-4 rounded-full bg-neutral-100">
        <span className={`block h-4 rounded-full ${tone}`} style={{ width: `${barWidth(count, max)}%` }} />
      </span>
      <span className="text-right font-semibold tabular-nums" aria-label={`${label}: ${count}`}>{count}</span>
    </li>
  );
  return (
    <ul aria-label="Gigs by category" className="space-y-1.5">
      {rows.map((row) => line(row.id, row.name, row.count, "bg-brand-600"))}
      {unclassified > 0 && line("unclassified", "Unclassified / Legacy", unclassified, "bg-neutral-400")}
      <li className="border-t border-neutral-200 pt-1 text-right text-xs text-neutral-500">Total {total}</li>
    </ul>
  );
}
