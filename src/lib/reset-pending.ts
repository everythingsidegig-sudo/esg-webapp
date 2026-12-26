// A forgot-password code signs the person in; choosing a new password is what finishes the reset. This remembers
// that a reset is unfinished, so leaving the reset page (or coming back later) signs them out instead of
// leaving them in with the old password unchanged.
export const RESET_PATH = "/auth/reset-password";
const KEY = "esg-reset-pending";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const browserStore = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

export function markResetPending(store: Store | null = browserStore()) { try { store?.setItem(KEY, "1"); } catch { /* storage blocked */ } }
export function clearResetPending(store: Store | null = browserStore()) { try { store?.removeItem(KEY); } catch { /* storage blocked */ } }
export function resetPending(store: Store | null = browserStore()) { try { return store?.getItem(KEY) === "1"; } catch { return false; } }

// Anywhere except the reset page, an unfinished reset ends with a sign-out. If the sign-out fails (offline), the
// marker stays so the next page tries again.
export async function endUnfinishedReset(
  supabase: { auth: { signOut: () => Promise<{ error: unknown }> } }, pathname: string | null, store: Store | null = browserStore(),
): Promise<boolean> {
  if (pathname === RESET_PATH || !resetPending(store)) return false;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) return false;
  } catch { return false; }
  clearResetPending(store);
  return true;
}
