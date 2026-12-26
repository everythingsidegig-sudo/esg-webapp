// A code can be used once. If the same code is sent twice (a double tap, a slow connection and a retry, the
// keyboard's "go" key), the first call signs the person in and the second one is told the code has expired.
// Before showing that error, check whether the person is in fact now signed in with the email they typed: if so
// the first call worked and they should simply carry on.
type SessionClient = { auth: { getSession: () => Promise<{ data: { session: { user?: { email?: string | null } | null } | null } }> } };

export async function signedInWithEmail(supabase: SessionClient, email: string): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    const current = data.session?.user?.email;
    return !!current && current.trim().toLowerCase() === email.trim().toLowerCase();
  } catch {
    return false;
  }
}
