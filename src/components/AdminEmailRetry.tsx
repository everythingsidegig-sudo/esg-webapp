"use client";

import AdminReasonAction from "@/components/AdminReasonAction";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";

// ESG-OPS-001 11.2: retry a FAILED email. The server verifies the event again and queues only the email; the notice in
// the app and the business action are not repeated.
export default function AdminEmailRetry({ notificationId, onDone }: { notificationId: string; onDone: (message: string) => void }) {
  const supabase = createClient();
  return (
    <AdminReasonAction label="Retry the email" hint="Tries to email this notice again. Nothing else is repeated."
      confirmText="Retry sending this email? Only the email is tried again."
      run={async (reason) => {
        const { error } = await supabase.rpc("admin_retry_email", { p_notification_id: notificationId, p_reason: reason });
        if (error) return adminError(error);
        onDone("The email is queued to be sent again.");
        return null;
      }} />
  );
}
