import type { createClient } from "@/lib/supabase/client";
import type { PublicProfile } from "@/lib/database.types";
import { CATALOG, SERVICE_BY_ID } from "@/lib/service-catalog";
import { categoryIdFor } from "@/lib/services";

// What a helper is eligible for comes from the "Services to Make Money" they selected, never from the
// old profile skills. Services that need verification are left out, as in the database.
type Client = ReturnType<typeof createClient>;

export async function offeredCategories(supabase: Client, profileId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc("get_public_offered_services", { p_profile_id: profileId });
  if (error) throw error;
  const offered = new Set(((data as { service_id?: unknown }[] | null) ?? []).flatMap((row) => {
    const found = typeof row.service_id === "string" ? SERVICE_BY_ID.get(row.service_id) : undefined;
    return found && !found.service.regulated ? [found.category.id] : [];
  }));
  return CATALOG.filter((category) => offered.has(category.id)).map((category) => category.name);
}

// The same profiles with `skills` replaced by the categories each one currently offers.
export async function withOfferedCategories<T extends PublicProfile>(supabase: Client, profiles: T[]): Promise<T[]> {
  return Promise.all(profiles.map(async (profile) => ({ ...profile, skills: await offeredCategories(supabase, profile.id).catch(() => []) })));
}

// Everyone offering something in this gig category. A category outside the catalog has no one.
export async function helpersInCategory(supabase: Client, category: string, excludeId?: string): Promise<PublicProfile[]> {
  const id = categoryIdFor(category);
  if (!id) return [];
  const { data, error } = await supabase.rpc("find_providers_by_service", { p_level: "category", p_id: id });
  if (error) throw error;
  const ids = ((data as { provider_id?: unknown }[] | null) ?? []).map((row) => row.provider_id)
    .filter((value): value is string => typeof value === "string" && value !== excludeId);
  if (ids.length === 0) return [];
  const { data: profiles, error: profileError } = await supabase.from("public_profiles").select("*").in("id", ids);
  if (profileError) throw profileError;
  return withOfferedCategories(supabase, (profiles as PublicProfile[] | null) ?? []);
}
