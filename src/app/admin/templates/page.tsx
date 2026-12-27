"use client";

import { useEffect, useState } from "react";
import NoticeTemplateCard from "@/components/NoticeTemplateCard";
import { createClient } from "@/lib/supabase/client";
import { adminError } from "@/lib/admin";
import type { NoticeTemplate } from "@/lib/notice-templates";

export default function AdminTemplates() {
  const supabase = createClient();
  const [templates, setTemplates] = useState<NoticeTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.rpc("admin_notice_templates").then(({ data, error: failure }) => {
      if (!alive) return;
      if (failure) setError(adminError(failure)); else { setTemplates(data as NoticeTemplate[]); setError(null); }
    });
    return () => { alive = false; };
  }, [supabase, reload]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!templates) return <p className="text-neutral-500">Loading…</p>;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">Notice templates</h1>
      <p className="text-xs text-neutral-500">The wording of the notices members get when ESG acts on their account or gigs. A change applies to new notices at once; notices already sent keep the text they had. Opening this page was recorded in the audit log.</p>
      <ul className="space-y-3">{templates.map((template) => <NoticeTemplateCard key={`${template.key}-${template.version}`} template={template} onChanged={() => setReload((value) => value + 1)} />)}</ul>
    </div>
  );
}
