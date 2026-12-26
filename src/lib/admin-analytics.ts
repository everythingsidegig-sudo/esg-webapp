// Dashboard maths and wording for the Admin Portal (ESG-OPS-001 sections 14-17). The database does the counting;
// this only turns counts into the displayed figures, so the rules (N/A for a zero denominator, one decimal,
// readable times) live in one place.

export type Basis = { timezone: string; from: string; to: string; market: string; as_of: string; stop_exclusive?: string };
export type FinanceRow = {
  market: string; currency: string | null; posted: number; posted_total: number | null; agreed: number; agreed_total: number | null;
  paid_reports: number; paid_total: number | null; received_reports: number; received_total: number | null;
};
export type Dashboard = {
  basis: Basis;
  users: { registered_total: number; new_in_period: number; active_in_period: number; suspended: number | null };
  gigs: { posted: number; posted_public: number; posted_direct: number; fixed_price: number; negotiable: number; by_status: Record<string, number> };
  flow: {
    active_now: number; in_progress_now: number; claims_in_period: number; disputes_opened_in_period: number; cohort_claimed: number; cohort_claims: number;
    cohort_matched_now: number; cohort_ever_matched: number; cohort_with_dispute: number; first_claim_seconds_median: number | null; first_claim_seconds_average: number | null;
  };
  trend: { date: string; gigs: number; claims: number }[];
  finance: FinanceRow[];
};
export type CategoryAnalytics = {
  basis: Basis; metric: string; categories: { id: string; name: string; count: number }[]; unclassified: number; total: number;
};

export const PERIODS = [
  { value: "today", label: "Today" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "custom", label: "Custom dates" },
] as const;
export const MARKETS = [
  { value: "all", label: "All markets" }, { value: "edmonton", label: "Edmonton" }, { value: "bay_area", label: "Bay Area" },
] as const;
export const MARKET_LABEL: Record<string, string> = { edmonton: "Edmonton", bay_area: "Bay Area", other: "Outside both markets", unlocated: "No location saved" };

// Every measure says what it counts (spec 14.2, 15): all of these are posting cohorts by the status a gig has now.
export const METRICS = [
  { value: "posted", label: "Posted" }, { value: "active", label: "Active" }, { value: "claimed", label: "Claimed" },
  { value: "completed", label: "Completed" }, { value: "cancelled", label: "Cancelled" }, { value: "disputed", label: "Disputed" },
] as const;
export const METRIC_BASIS = "Posting cohort: gigs posted in the period, counted by the status they have now.";

export function percent(numerator: number, denominator: number): string {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return "N/A";
  return `${(Math.round((numerator / denominator) * 1000) / 10).toFixed(1)}%`;
}

export function average(total: number, count: number): string {
  if (count <= 0) return "N/A";
  return (Math.round((total / count) * 10) / 10).toFixed(1);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "N/A";
  if (seconds < 90) return `${Math.round(seconds)} sec`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172800) return `${(Math.round((seconds / 3600) * 10) / 10).toString()} hours`;
  return `${(Math.round((seconds / 86400) * 10) / 10).toString()} days`;
}

// Final outcomes only: Completed out of Completed + Cancelled. Disputed and still-open gigs are left out.
export function completionRate(byStatus: Record<string, number>): string {
  const completed = byStatus.completed ?? 0;
  const cancelled = byStatus.cancelled ?? 0;
  return percent(completed, completed + cancelled);
}

export function barWidth(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.max(2, Math.round((count / max) * 100));
}

export type CategorySort = "order" | "count";
export function visibleCategories(rows: CategoryAnalytics["categories"], showZero: boolean, sort: CategorySort) {
  const kept = showZero ? [...rows] : rows.filter((row) => row.count > 0);
  return sort === "count" ? kept.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) : kept;
}

// Money is shown per currency and never added across markets (spec 16). A gig outside both markets has no currency.
export function moneyText(value: number | null | undefined, currency: string | null): string {
  if (value == null) return "—";
  const amount = value.toLocaleString("en-CA", { maximumFractionDigits: 2 });
  return currency ? `${amount} ${currency}` : amount;
}

export function periodSummary(basis: Basis): string {
  const range = basis.from === basis.to ? basis.from : `${basis.from} to ${basis.to}`;
  return `${range} (dates inclusive, ${basis.timezone.replace("_", " ")} time). As of ${new Date(basis.as_of).toLocaleString()}.`;
}
