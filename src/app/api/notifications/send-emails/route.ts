import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailSubject, emailText, failureCode } from "@/lib/email-delivery";

// ESG-OPS-001 11.2 / 11.3: sends the queued event emails and records every attempt.
//
// Who may call it: a scheduler that sends CRON_SECRET as a bearer token, or a signed-in ESG administrator (the
// "Send waiting emails now" button). Nobody else gets anything. Members cannot choose who is emailed or what is
// said: the recipient and text come from the notification the database already saved. A missing provider key
// leaves the queue untouched and says so, instead of marking emails as failed or sent.
// "Sent" only means the provider accepted the message.
type Claimed = { email_id: string; recipient_id: string; notification_id: string; type: string; message: string; attempts: number };
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const digest = (value: string) => createHash("sha256").update(value).digest();

async function run(request: Request, fromButton: boolean) {
  const secret = process.env.CRON_SECRET;
  const bearer = request.headers.get("authorization") ?? "";
  const scheduled = Boolean(secret) && timingSafeEqual(digest(bearer), digest(`Bearer ${secret}`));
  if (!scheduled) {
    if (!fromButton) return reply({ error: "Not allowed." }, 401);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return reply({ error: "Invalid request." }, 403);
    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return reply({ error: "Authentication required." }, 401);
    const { data: isAdmin, error: adminError } = await supabase.rpc("is_esg_admin");
    if (adminError || !isAdmin) return reply({ error: "Not allowed." }, 403);
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.error("[notifications/send-emails] RESEND_API_KEY is not set; the email queue was left as it is");
    return reply({ ok: true, configured: false, sent: 0, failed: 0, skipped: 0 });
  }
  let admin;
  try { admin = createAdminClient(); } catch { return reply({ ok: true, configured: false, sent: 0, failed: 0, skipped: 0 }); }

  const { data, error } = await admin.rpc("claim_notification_emails", { p_limit: 20 });
  if (error) return reply({ error: "Couldn't read the email queue." }, 500);
  const link = new URL(request.url).origin;
  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const row of (data as Claimed[] | null) ?? []) {
    const record = (outcome: "sent" | "failed" | "skipped", code: string | null, ref: string | null) =>
      admin.rpc("record_notification_email_attempt", { p_email_id: row.email_id, p_outcome: outcome, p_error: code, p_provider_ref: ref });
    try {
      const { data: found } = await admin.auth.admin.getUserById(row.recipient_id);
      const to = found?.user?.email;
      if (!to) { await record("skipped", "no_email_address", null); counts.skipped += 1; continue; }
      let status: number | null = null; let timedOut = false; let ref: string | null = null;
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          // One key per email and attempt number: a repeated call for the same attempt cannot send twice.
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `esg-email-${row.email_id}-${row.attempts}` },
          body: JSON.stringify({ from: process.env.ESG_EMAIL_FROM ?? "ESG <onboarding@resend.dev>", to: [to], subject: emailSubject(row.type), text: emailText(row.message, link) }),
          signal: AbortSignal.timeout(10000),
        });
        status = response.status;
        if (response.ok) { const body = (await response.json().catch(() => null)) as { id?: unknown } | null; ref = typeof body?.id === "string" ? body.id : null; }
      } catch (failure) { timedOut = failure instanceof Error && failure.name === "TimeoutError"; }
      if (status !== null && status >= 200 && status < 300) { await record("sent", null, ref); counts.sent += 1; }
      else { await record("failed", failureCode(status, timedOut), null); counts.failed += 1; }
    } catch {
      try { await record("failed", "send_error", null); } catch { /* the lease expires and the email is picked up again */ }
      counts.failed += 1;
    }
  }
  return reply({ ok: true, configured: true, ...counts });
}

export async function POST(request: Request) { return run(request, true); }
export async function GET(request: Request) { return run(request, false); }
