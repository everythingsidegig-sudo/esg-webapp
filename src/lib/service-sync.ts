// ESG-FS-SVC-002: bring the member's saved services up to the current catalog (the database does the work, safely
// and repeatably). Best effort: if it cannot run (offline, not yet deployed) the member simply sees what is saved.
export async function syncMyServiceSelections(supabase: { rpc: (name: "sync_my_service_selections") => PromiseLike<unknown> }): Promise<void> {
  try { await supabase.rpc("sync_my_service_selections"); } catch { /* the saved selections still load */ }
}
