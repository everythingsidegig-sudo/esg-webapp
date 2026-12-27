// Refusals in the Admin Portal (ESG-OPS-001 audit rules). A refused database call rolls back whatever it tried to
// write, so it cannot log itself; the admin frame registers a reporter here and `adminError` hands it every refusal it
// formats (not allowed, or stale / not permitted). Reporting never throws and never blocks the page.
export type RefusalReporter = (area: string, code: string, message: string) => void;
let reporter: RefusalReporter | null = null;

export function setRefusalReporter(next: RefusalReporter | null): () => void {
  reporter = next;
  return () => { if (reporter === next) reporter = null; };
}

const UUID_PART = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// /admin/users/<uuid> -> /admin/users/:id, so the log groups attempts by page and holds no identifiers.
export function refusalArea(pathname: string): string {
  const path = pathname.replace(UUID_PART, ":id").toLowerCase().replace(/[^a-z0-9/:_-]/g, "");
  return path.startsWith("/") ? path.slice(0, 80) : "/";
}

const REPORTED = new Set(["42501", "P0001"]);
export function noteRefusal(error: unknown, pathname: string): void {
  const value = error as { code?: string; message?: string } | null;
  if (!reporter || !value?.code || !REPORTED.has(value.code)) return;
  try { reporter(refusalArea(pathname), value.code, typeof value.message === "string" ? value.message : ""); } catch { /* never breaks the page */ }
}
