// Notification templates (ESG-OPS-001 11, 13): the same checks the database makes, so a mistake shows before saving.
export type NoticeTemplate = {
  key: string; label: string; prefix: string; allowed: string[]; required: string[]; sample: Record<string, string>; version: number; body: string;
  history: { version: number; body: string; reason: string; rollback_of: number | null; effective_at: string; admin: string | null }[];
};

// Same order as the database: "reason" is filled in last.
export function renderNotice(body: string, vars: Record<string, string>): string {
  let text = body;
  for (const key of Object.keys(vars).sort((a, b) => Number(a === "reason") - Number(b === "reason") || a.localeCompare(b))) text = text.split(`{${key}}`).join(vars[key] ?? "");
  return text;
}

export function templateProblem(template: Pick<NoticeTemplate, "prefix" | "allowed" | "required">, body: string): string | null {
  const text = body.trim();
  if (text.length < 10 || text.length > 500) return "Keep the text between 10 and 500 characters.";
  if (!text.startsWith(template.prefix)) return `The text must start with "${template.prefix}".`;
  for (const match of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!template.allowed.includes(match[1])) return `The placeholder {${match[1]}} cannot be used here. Allowed: ${template.allowed.length ? template.allowed.join(", ") : "none"}.`;
  }
  for (const name of template.required) if (!text.includes(`{${name}}`)) return `The text must keep {${name}}.`;
  return null;
}
