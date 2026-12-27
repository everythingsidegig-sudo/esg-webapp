// CSV export for the Admin Portal (ESG-OPS-001 7.4, 19). Spreadsheet programs run a cell that starts with = + - @ as a
// formula, and the data here includes text members typed (usernames, gig titles), so such cells are defanged.
export type CsvCell = string | number | boolean | null | undefined;
export const MAX_EXPORT_ROWS = 5000;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && !(typeof value === "number" && Number.isFinite(value))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const csvRow = (cells: CsvCell[]): string => cells.map(csvCell).join(",");

// A few lines saying what the file is (report, filters, date basis, time zone, as-of time), a blank line, then the table.
export function buildCsv(meta: [string, CsvCell][], headers: string[], rows: CsvCell[][]): string {
  const lines = [...meta.map(([key, value]) => csvRow([key, value])), "", csvRow(headers), ...rows.map(csvRow)];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// Reads a screen's pages one after another up to a cap, so an export holds exactly what the screen's filters match.
export async function collectPages<T>(fetchPage: (offset: number) => Promise<{ rows: T[]; total: number; error: string | null }>, pageSize: number, cap = MAX_EXPORT_ROWS):
  Promise<{ rows: T[]; total: number; truncated: boolean; error: string | null }> {
  const rows: T[] = [];
  let total = 0;
  for (let offset = 0; offset < cap; offset += pageSize) {
    const page = await fetchPage(offset);
    if (page.error) return { rows: [], total: 0, truncated: false, error: page.error };
    total = page.total;
    rows.push(...page.rows);
    if (page.rows.length < pageSize || rows.length >= total) break;
  }
  const truncated = total > rows.length || rows.length > cap;
  return { rows: rows.slice(0, cap), total, truncated, error: null };
}

export function exportFileName(base: string, asOf: string): string {
  return `${base}-${asOf.slice(0, 10)}.csv`;
}
