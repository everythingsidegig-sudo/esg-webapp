import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

// ESG-FS-DISP-003/009: email the ESG administrator when a settlement is requested or a dispute is reported.
//
// The settlement request or report is already saved by the database function that the member called; this route
// only sends the notice, and is safe to call more than once (an email already sent for the same event is not
// sent again). The admin address is configuration (ESG_ADMIN_EMAIL), never part of the client. The email carries
// the gig ID, event, time and a secure link, and no chat content (DISP-003). A missing configuration or a failed
// send is recorded in the audit trail and never undoes the request.
const GIG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reply({ error: "Invalid request." }, 403);
  let body: { gigId?: unknown; event?: unknown };
  try { body = await request.json(); } catch { return reply({ error: "Invalid request." }, 400); }
  const gigId = typeof body.gigId === "string" ? body.gigId : "";
  const event = body.event === "requested" || body.event === "reported" ? body.event : null;
  if (!GIG_ID.test(gigId) || !event) return reply({ error: "Invalid request." }, 400);

  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return reply({ error: "Authentication required." }, 401);

  // Row-level security limits this read to the gig's own participants.
  const { data: settlement } = await supabase.from("dispute_settlements")
    .select("status,requested_by,requested_at,reported_by,reported_at").eq("gig_id", gigId).maybeSingle();
  const row = settlement as { status: string; requested_by: string | null; requested_at: string | null; reported_by: string | null; reported_at: string | null } | null;
  const valid = row && (event === "requested" ? row.requested_by === user.id : row.reported_by === user.id && row.status === "reported");
  if (!valid) return reply({ error: "Nothing to send." }, 404);

  let admin;
  try { admin = createAdminClient(); } catch { return reply({ ok: true, emailed: false }); }
  const record = (name: string) => admin.from("dispute_events").insert({ gig_id: gigId, actor_id: user.id, event: name, detail: event });

  const { data: already } = await admin.from("dispute_events").select("id").eq("gig_id", gigId).eq("event", "admin_emailed").eq("detail", event).limit(1);
  if (already && already.length > 0) return reply({ ok: true, emailed: true });

  const to = process.env.ESG_ADMIN_EMAIL;
  const key = process.env.RESEND_API_KEY;
  if (!to || !key) {
    await record("admin_email_not_configured");
    console.error("[disputes/notify-admin] email not configured", { adminEmailSet: Boolean(to), providerKeySet: Boolean(key) });
    return reply({ ok: true, emailed: false });
  }

  const at = (event === "requested" ? row.requested_at : row.reported_at) ?? new Date().toISOString();
  const link = `${new URL(request.url).origin}/admin/disputes?gig=${gigId}`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.ESG_EMAIL_FROM ?? "ESG <onboarding@resend.dev>",
        to: [to],
        subject: `ESG dispute ${event === "requested" ? "settlement requested" : "reported for review"}: gig ${gigId}`,
        text: [
          event === "requested" ? "A member asked to settle a disputed gig." : "A member reported an unresolved disputed gig and asked ESG to review it.",
          `Gig ID: ${gigId}`, `Requested by member ID: ${user.id}`, `Time: ${at}`, `Review: ${link}`,
        ].join("\n"),
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("send failed");
  } catch {
    await record("admin_email_failed");
    return reply({ ok: true, emailed: false });
  }
  await record("admin_emailed");
  await admin.from("dispute_settlements").update({ admin_emailed_at: new Date().toISOString() }).eq("gig_id", gigId);
  return reply({ ok: true, emailed: true });
}
