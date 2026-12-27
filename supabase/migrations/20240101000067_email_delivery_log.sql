-- ESG-OPS-001 v2.1 sections 11.1, 11.2 and 11.3: email delivery that is recorded and honest.
--
-- Until now an event notice (assisted draft ready / reminder / expired, posting restricted or restored, suspension,
-- gig hidden or cancelled by ESG, dispute closure) reached members in the app only, and the Notifications page said
-- it could not show email status because nothing was recorded. This adds the record, and a sender that uses it.
--
--   * Every such notification now also gets one row in notification_emails, queued by a trigger. A failure to queue
--     never undoes the notification or the business action (11.2).
--   * A server route (not this file) sends queued rows through the email provider and reports each attempt back.
--     States are queued, sending, sent, failed, skipped. "sent" means the provider accepted the message. It does not
--     mean the member received or read it, and the page says so (11.2).
--   * Automatic retries stop after 3 attempts. An administrator may retry a failed email after the event is verified
--     again, with a reason, up to 6 attempts in all; the in-app notice and the business action are never repeated.
--   * Attempts are kept one by one (when, outcome, a short error code, never provider text or the member's address).
--   * The sender functions can only be run with the service role key; members and administrators cannot call them.
--   * Marketing is out of scope: only operational notices about the member's own account or gig are emailed.
begin;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_roles
    where rolname = current_user and (rolsuper or rolbypassrls)
  ) then
    raise exception 'Apply this migration as postgres or another trusted BYPASSRLS migration role';
  end if;
end;
$$;

create table public.notification_emails (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts between 0 and 6),
  last_error text check (last_error is null or last_error ~ '^[a-z0-9_]{1,60}$'),
  provider_ref text check (provider_ref is null or char_length(provider_ref) <= 100),
  queued_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  sent_at timestamptz,
  updated_at timestamptz not null default now()
);
create index on public.notification_emails (status, queued_at);
create table public.notification_email_attempts (
  id bigint generated always as identity primary key,
  email_id uuid not null references public.notification_emails(id) on delete cascade,
  attempted_at timestamptz not null default now(),
  outcome text not null check (outcome in ('sent', 'failed')),
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,60}$')
);
alter table public.notification_emails enable row level security;
alter table public.notification_email_attempts enable row level security;
revoke all on public.notification_emails, public.notification_email_attempts from anon, authenticated;

-- Which notices are also emailed. Nearby new-gig alerts are not: they are push + in-app under ESG-FS-NOT-001.
create function esg_private.emailable_notice_type(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('assisted_draft_ready', 'assisted_draft_reminder', 'assisted_draft_expired', 'posting_restricted',
                    'posting_restored', 'account_suspended', 'account_reactivated', 'gig_hidden', 'gig_unhidden',
                    'gig_cancelled_by_admin', 'dispute_closed');
$$;
revoke execute on function esg_private.emailable_notice_type(text) from public, anon, authenticated;

create function esg_private.queue_notification_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not esg_private.emailable_notice_type(new.type) then
    return null;
  end if;
  insert into public.notification_emails (notification_id, recipient_id) values (new.id, new.recipient_id)
    on conflict (notification_id) do nothing;
  return null;
exception when others then
  raise warning 'Email for notification % could not be queued: %', new.id, sqlerrm;
  return null;
end;
$$;
revoke execute on function esg_private.queue_notification_email() from public, anon, authenticated;
create trigger trg_queue_notification_email after insert on public.notifications
  for each row execute function esg_private.queue_notification_email();

-- The sender takes a batch. A row is leased as "sending" so two runs never send the same email; a lease that was
-- never finished is picked up again after 15 minutes. Failed rows are retried automatically up to 3 attempts, 10
-- minutes apart. Rows an administrator re-queued are taken at once.
create function public.claim_notification_emails(p_limit integer default 20)
returns table (email_id uuid, recipient_id uuid, notification_id uuid, type text, message text, attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  p_limit := least(greatest(coalesce(p_limit, 20), 1), 50);
  return query
  with due as (
    select e.id from public.notification_emails e
    where e.status = 'queued'
       or (e.status = 'failed' and e.attempts < 3 and e.last_attempt_at <= pg_catalog.now() - interval '10 minutes')
       or (e.status = 'sending' and e.last_attempt_at <= pg_catalog.now() - interval '15 minutes')
    order by e.queued_at
    limit p_limit
    for update skip locked
  ), leased as (
    update public.notification_emails e set status = 'sending', last_attempt_at = pg_catalog.now(), updated_at = pg_catalog.now()
    from due where e.id = due.id
    returning e.id, e.recipient_id, e.notification_id, e.attempts
  )
  select l.id, l.recipient_id, l.notification_id, n.type, n.message, l.attempts
  from leased l join public.notifications n on n.id = l.notification_id;
end;
$$;

create function public.record_notification_email_attempt(p_email_id uuid, p_outcome text, p_error text, p_provider_ref text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.notification_emails;
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'skipped') then
    raise exception 'Unknown outcome.' using errcode = '22023';
  end if;
  select * into v_row from public.notification_emails where id = p_email_id for update;
  -- Only a leased row can be recorded, so a late or repeated report changes nothing.
  if not found or v_row.status <> 'sending' then
    return;
  end if;
  if p_outcome = 'skipped' then
    update public.notification_emails set status = 'skipped', last_error = pg_catalog.left(coalesce(p_error, 'skipped'), 60), updated_at = pg_catalog.now() where id = p_email_id;
    return;
  end if;
  insert into public.notification_email_attempts (email_id, outcome, error_code) values (p_email_id, p_outcome, case when p_outcome = 'failed' then pg_catalog.left(coalesce(p_error, 'send_error'), 60) end);
  update public.notification_emails set
    status = p_outcome, attempts = v_row.attempts + 1, updated_at = pg_catalog.now(),
    sent_at = case when p_outcome = 'sent' then pg_catalog.now() else sent_at end,
    last_error = case when p_outcome = 'failed' then pg_catalog.left(coalesce(p_error, 'send_error'), 60) else null end,
    provider_ref = case when p_outcome = 'sent' then pg_catalog.left(p_provider_ref, 100) else provider_ref end
  where id = p_email_id;
end;
$$;

-- An administrator re-queues a FAILED email. The event is verified again first (the reminder only while the draft
-- is still waiting), a reason is recorded, and nothing but the email is repeated.
create function public.admin_retry_email(p_notification_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_email public.notification_emails;
  v_note public.notifications;
  v_root public.notifications;
  v_problem text;
  v_state text;
begin
  v_admin := esg_private.require_admin();
  if p_notification_id is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_email from public.notification_emails where notification_id = p_notification_id for update;
  if not found then
    raise exception 'There is no email for this notice.' using errcode = 'P0002';
  end if;
  if v_email.status <> 'failed' then
    raise exception 'Only an email that failed can be retried. This one is %.', v_email.status using errcode = 'P0001';
  end if;
  if v_email.attempts >= 6 then
    raise exception 'This email was already tried 6 times.' using errcode = 'P0001';
  end if;
  select * into v_note from public.notifications where id = p_notification_id;
  select * into v_root from public.notifications where id = coalesce(v_note.resend_of, v_note.id);
  if v_root.type = 'assisted_draft_reminder' then
    select d.state into v_state from public.assisted_drafts d where d.gig_id = v_root.gig_id;
    v_problem := case when v_state is distinct from 'pending' then 'This draft is no longer waiting for the poster to review it.' end;
  else
    v_problem := esg_private.notice_event_problem(v_root);
  end if;
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  update public.notification_emails set status = 'queued', updated_at = pg_catalog.now() where id = v_email.id;
  perform esg_private.admin_log('email_retry', 'notification', p_notification_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason, 'attempts_so_far', v_email.attempts, 'type', v_note.type));
end;
$$;

drop function public.admin_notifications(text, text, text, integer, integer);

create function public.admin_notifications(p_source text default null, p_read text default null, p_query text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, recipient_id uuid, recipient_reference text, recipient_username text, type text, message text, gig_id uuid, gig_reference text, announcement_id uuid,
  read boolean, created_at timestamptz, template_key text, template_version integer,
  event_id uuid, attempts integer, is_resend boolean, resent_by_username text, can_resend boolean,
  email_status text, email_attempts integer, email_error text, email_updated_at timestamptz, can_retry_email boolean, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_query text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
begin
  perform esg_private.require_admin();
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  if v_query is not null and pg_catalog.char_length(v_query) < 2 then
    raise exception 'Type at least 2 characters to search.' using errcode = '22023';
  end if;
  perform esg_private.admin_log('notifications_list', 'notification', null,
    pg_catalog.jsonb_build_object('source', nullif(p_source, ''), 'read', nullif(p_read, ''), 'query', v_query));
  return query
  select n.id, n.recipient_id, (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = n.recipient_id), p.username, n.type, n.message, n.gig_id, (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = n.gig_id), n.announcement_id, n.read, n.created_at, n.template_key, n.template_version,
         coalesce(n.resend_of, n.id),
         1 + (select pg_catalog.count(*)::integer from public.notifications x where x.resend_of = coalesce(n.resend_of, n.id)),
         n.resend_of is not null,
         (select a.username from public.admin_notice_resends r join public.profiles a on a.id = r.admin_id where r.notification_id = n.id),
         n.resend_of is null and esg_private.resendable_notice_type(n.type),
         e.status, e.attempts, e.last_error, e.updated_at, (e.status = 'failed' and e.attempts < 6),
         pg_catalog.count(*) over ()
  from public.notifications n
  left join public.profiles p on p.id = n.recipient_id
  left join public.notification_emails e on e.notification_id = n.id
  where (nullif(p_source, '') is null
         or (p_source = 'admin' and n.type in ('admin_announcement', 'safety_report_closed'))
         or (p_source = 'gig' and n.type not in ('admin_announcement', 'safety_report_closed')))
    and (nullif(p_read, '') is null or (p_read = 'unread' and not n.read) or (p_read = 'read' and n.read))
    and (v_query is null
         or exists (select 1 from public.admin_references x where x.kind = 'user' and x.entity_id = n.recipient_id and x.reference ilike '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%')
         or p.username ilike '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by n.created_at desc, n.id
  limit p_limit offset p_offset;
end;
$$;

revoke execute on function public.claim_notification_emails(integer), public.record_notification_email_attempt(uuid, text, text, text),
  public.admin_retry_email(uuid, text), public.admin_notifications(text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_notification_emails(integer), public.record_notification_email_attempt(uuid, text, text, text)
  to service_role;
grant execute on function public.admin_retry_email(uuid, text), public.admin_notifications(text, text, text, integer, integer)
  to authenticated;

commit;
