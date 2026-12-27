-- ESG-OPS-001 v2.1 sections 11.2 and 11.3: event-specific notifications and their recovery.
--
-- 11.3 lists, per business event, how a missed notice is recovered:
--   assisted draft created      -> verified manual resend of the same draft event
--   day-7 pending reminder      -> one reminder event only (so it can NOT be resent)
--   day-30 expiry               -> the draft stays expired; the notice may be resent
--   posting restriction/restore -> resend the notice only; never repeat the restriction change
--   significant gig intervention-> retry the notice without repeating the intervention
-- 11.2: a manual resend is allowed only after verifying the underlying event and the intended recipient, creates a
-- traceable new delivery attempt, and does not repeat the business action.
--
-- Here: one admin function, admin_resend_notice. It re-checks that the event is still true (a restriction notice is
-- only resent while the member is still restricted, and so on), sends the SAME text (same template version) again as
-- a new in-app notification linked to the original, and never touches the member, gig or draft. At most 3 resends per
-- event. The caller supplies the id of the new notification, so a double tap or a retry sends it once.
--
-- Not here: dispute-closure notices (the app has no in-app dispute closure notice to resend yet) and email delivery
-- (the app does not record email sends, so there is no email attempt to retry or to claim).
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

alter table public.notifications add column resend_of uuid references public.notifications(id) on delete set null;
create index on public.notifications (resend_of) where resend_of is not null;

-- Who resent it and why. Kept apart from notifications because members can read their own notifications and must not
-- see which administrator acted.
create table public.admin_notice_resends (
  notification_id uuid primary key references public.notifications(id) on delete cascade,
  admin_id uuid not null references public.profiles(id),
  reason text not null check (char_length(reason) between 5 and 1000),
  created_at timestamptz not null default now()
);
alter table public.admin_notice_resends enable row level security;
revoke all on public.admin_notice_resends from anon, authenticated;

-- Which kinds of notice may be resent. The day-7 reminder is deliberately absent: one reminder event only.
create function esg_private.resendable_notice_type(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('assisted_draft_ready', 'assisted_draft_expired', 'posting_restricted', 'posting_restored',
                    'account_suspended', 'account_reactivated', 'gig_hidden', 'gig_unhidden', 'gig_cancelled_by_admin');
$$;
revoke execute on function esg_private.resendable_notice_type(text) from public, anon, authenticated;

-- Is the event behind this notice still true? Returns null when it is, otherwise a sentence saying why not.
create function esg_private.notice_event_problem(p_notice public.notifications) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user public.profiles;
  v_gig public.gigs;
  v_state text;
begin
  if not esg_private.resendable_notice_type(p_notice.type) then
    return 'This kind of notice is sent once and cannot be resent.';
  end if;
  if p_notice.recipient_id is null then
    return 'The member who received it no longer exists.';
  end if;
  select * into v_user from public.profiles where id = p_notice.recipient_id;
  if not found then
    return 'The member who received it no longer exists.';
  end if;
  if p_notice.type in ('posting_restricted', 'posting_restored', 'account_suspended', 'account_reactivated') then
    if p_notice.type = 'posting_restricted' and v_user.posting_restricted_at is null then return 'Posting is no longer restricted for this member.'; end if;
    if p_notice.type = 'posting_restored' and v_user.posting_restricted_at is not null then return 'Posting is restricted again for this member.'; end if;
    if p_notice.type = 'account_suspended' and v_user.suspended_at is null then return 'This member is no longer suspended.'; end if;
    if p_notice.type = 'account_reactivated' and v_user.suspended_at is not null then return 'This member is suspended again.'; end if;
  else
    if p_notice.gig_id is null then
      return 'The gig is no longer linked to this notice.';
    end if;
    select * into v_gig from public.gigs where id = p_notice.gig_id;
    if not found then
      return 'The gig no longer exists.';
    end if;
    if p_notice.type = 'gig_hidden' and v_gig.hidden_at is null then return 'This gig is no longer hidden.'; end if;
    if p_notice.type = 'gig_unhidden' and v_gig.hidden_at is not null then return 'This gig is hidden again.'; end if;
    if p_notice.type = 'gig_cancelled_by_admin' and v_gig.status::text <> 'cancelled' then return 'This gig is no longer cancelled.'; end if;
    if p_notice.type in ('assisted_draft_ready', 'assisted_draft_expired') then
      select d.state into v_state from public.assisted_drafts d where d.gig_id = p_notice.gig_id;
      if v_state is null then return 'The draft no longer exists.'; end if;
      if p_notice.type = 'assisted_draft_ready' and v_state <> 'pending' then return 'This draft is no longer waiting for the poster to review it.'; end if;
      if p_notice.type = 'assisted_draft_expired' and v_state <> 'expired' then return 'This draft has not expired.'; end if;
    end if;
    if v_gig.poster_id is distinct from p_notice.recipient_id and p_notice.type in ('assisted_draft_ready', 'assisted_draft_expired', 'gig_hidden', 'gig_unhidden') then
      return 'The gig now belongs to someone else.';
    end if;
  end if;
  -- A newer notice of the same kind for the same member and gig replaces this one; resend that one instead.
  if exists (
    select 1 from public.notifications n
    where n.recipient_id = p_notice.recipient_id and n.type = p_notice.type and n.resend_of is null
      and n.gig_id is not distinct from p_notice.gig_id
      and (n.created_at, n.id) > (p_notice.created_at, p_notice.id)
  ) then
    return 'A newer notice of this kind was sent after this one. Resend that one instead.';
  end if;
  return null;
end;
$$;
revoke execute on function esg_private.notice_event_problem(public.notifications) from public, anon, authenticated;

create function public.admin_resend_notice(p_attempt_id uuid, p_notification_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_first public.notifications;
  v_root public.notifications;
  v_existing uuid;
  v_attempts integer;
  v_problem text;
begin
  v_admin := esg_private.require_admin();
  if p_attempt_id is null or p_notification_id is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  -- The same attempt sent twice (a double tap, a retry) is one attempt.
  select n.id into v_existing from public.notifications n where n.id = p_attempt_id;
  if found then
    if exists (select 1 from public.notifications n where n.id = p_attempt_id and n.resend_of is not null) then
      return v_existing;
    end if;
    raise exception 'Reload and try again.' using errcode = 'P0001';
  end if;
  select * into v_first from public.notifications where id = p_notification_id;
  if not found then
    raise exception 'Notice not found' using errcode = 'P0002';
  end if;
  -- Every resend points at the original notice, which is also the event id.
  select * into v_root from public.notifications where id = coalesce(v_first.resend_of, v_first.id) for update;
  if not found then
    raise exception 'The original notice no longer exists.' using errcode = 'P0001';
  end if;
  v_problem := esg_private.notice_event_problem(v_root);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  select pg_catalog.count(*) into v_attempts from public.notifications n where n.resend_of = v_root.id;
  if v_attempts >= 3 then
    raise exception 'This notice was already resent 3 times.' using errcode = 'P0001';
  end if;
  insert into public.notifications (id, recipient_id, gig_id, type, message, template_key, template_version, resend_of)
    values (p_attempt_id, v_root.recipient_id, v_root.gig_id, v_root.type, v_root.message, v_root.template_key, v_root.template_version, v_root.id);
  insert into public.admin_notice_resends (notification_id, admin_id, reason) values (p_attempt_id, v_admin, v_reason);
  perform esg_private.admin_log('notice_resend', 'notification', v_root.id::text,
    pg_catalog.jsonb_build_object('reason', v_reason, 'attempt', v_attempts + 2, 'new_notification', p_attempt_id, 'type', v_root.type));
  return p_attempt_id;
end;
$$;

drop function public.admin_notifications(text, text, text, integer, integer);

create function public.admin_notifications(p_source text default null, p_read text default null, p_query text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, recipient_id uuid, recipient_reference text, recipient_username text, type text, message text, gig_id uuid, gig_reference text, announcement_id uuid,
  read boolean, created_at timestamptz, template_key text, template_version integer,
  event_id uuid, attempts integer, is_resend boolean, resent_by_username text, can_resend boolean, total_count bigint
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
         pg_catalog.count(*) over ()
  from public.notifications n
  left join public.profiles p on p.id = n.recipient_id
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

revoke execute on function public.admin_resend_notice(uuid, uuid, text), public.admin_notifications(text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_resend_notice(uuid, uuid, text), public.admin_notifications(text, text, text, integer, integer)
  to authenticated;

commit;
