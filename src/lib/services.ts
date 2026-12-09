import { CATALOG } from "./service-catalog.ts";

// Gig categories are the active categories of the service catalog (ESG-DEF-015), shared by posting,
// browsing and helper search. Gigs posted before the switch keep their old category name as a label.
export const SERVICE_TYPES: readonly string[] = CATALOG.map((category) => category.name);

export const categoryIdFor = (name: string): string | null => CATALOG.find((category) => category.name === name)?.id ?? null;

// Per-category wording for the specialization picker; categories without an entry get a generic question.
export const SPECIALIZATION_PROMPTS: Record<string, string> = {};
