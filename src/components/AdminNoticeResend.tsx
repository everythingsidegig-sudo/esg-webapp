"use client";

import { useRef } from "react";
import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

// ESG-OPS-001 11.2 / 11.3: resend one event notice. The server checks that the event is still true and sends the same
// text again as a new delivery attempt; the restriction, cancellation or draft itself is never repeated. The attempt id
// is made once per button, so a double tap or a retry after a dropped connection sends it once.
export default function AdminNoticeResend({ notificationId, onDone }: { notificationId: string; onDone: (message: string) => void }) {
  const supabase = createClient();
  const attempt = useRef<string | null>(null);
  return (
    <AdminReasonAction label="Resend this notice" hint="Sends the same notice to the member again. Nothing else is repeated."
      confirmText="Resend this notice to the member? The same text is sent again; no other change is made."
      run={async (reason) => {
        attempt.current ??= crypto.randomUUID();
        const { error } = await supabase.rpc("admin_resend_notice", { p_attempt_id: attempt.current, p_notification_id: notificationId, p_reason: reason });
        if (error) return adminError(error);
        attempt.current = null;
        onDone("Notice sent again.");
        return null;
      }} />
  );
}
