import { CATALOG } from "./service-catalog.ts";

// Gig categories are the active categories of the service catalog (ESG-DEF-015), shared by posting,
// browsing and helper search. Gigs posted before the switch keep their old category name as a label.
export const SERVICE_TYPES: readonly string[] = CATALOG.map((category) => category.name);

export const categoryIdFor = (name: string): string | null => CATALOG.find((category) => category.name === name)?.id ?? null;

// Categories an administrator has turned off (ESG-OPS-001 marketplace settings). The database refuses a new gig in one
// anyway; this only keeps it out of the Post a Gig choices. A failed lookup shows every category, as before.
export async function loadDisabledCategoryIds(supabase: { from: (table: string) => any }): Promise<Set<string>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { data, error } = await supabase.from("service_categories").select("id").eq("enabled", false);
  if (error) throw error;
  return new Set(((data as { id: string }[] | null) ?? []).map((row) => row.id));
}

// Per-category wording for the specialization picker; categories without an entry get a generic question.
export const SPECIALIZATION_PROMPTS: Record<string, string> = {};
