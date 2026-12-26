-- ESG-OPS-001 v2.1 section 12: safety reports. Members report a user, a gig or a dispute; administrators review
-- them, keep private notes, change priority, and close them with an outcome and a reason.
--
--   * Every report has its own id, a reason, a priority, a review state and a frozen snapshot of what was
--     reported, taken when it was submitted (so later edits or deletions cannot change the evidence).
--   * safety_report_events is the incident trail: append-only, UPDATE / DELETE / TRUNCATE are refused.
--   * Reading a gig's messages as evidence needs a written purpose and is logged in the admin audit log.
--   * Concurrent edits are caught: a change made on an out-of-date copy of a report is refused, never overwritten.
--   * A risk-style priority is only a suggestion for a person; nothing here penalises anyone automatically.
--
-- NOT in this migration (separate, later work): suspending a user, hiding a gig, and the notices those need.
-- Closing a report with the outcome "action taken" only RECORDS that something was done; it does not do it.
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

create table public.safety_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles(id) on delete set null,
  target_type text not null check (target_type in ('user', 'gig', 'dispute')),
  target_user_id uuid references public.profiles(id) on delete set null,
  target_gig_id uuid references public.gigs(id) on delete set null,
  reason text not null check (reason in ('harassment', 'unsafe_behavior', 'fraud_scam', 'inappropriate_content', 'no_show', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'in_review', 'closed')),
  outcome text check (outcome is null or outcome in ('no_action', 'warning_noted', 'action_taken', 'unfounded')),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((target_type = 'user' and target_user_id is not null)
      or (target_type in ('gig', 'dispute') and target_gig_id is not null)),
  check ((status = 'closed') = (outcome is not null and closed_at is not null))
);
create index on public.safety_reports (status, priority, created_at desc);
create index on public.safety_reports (target_user_id);
create index on public.safety_reports (target_gig_id);
create index on public.safety_reports (reporter_id, created_at desc);

create table public.safety_report_events (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.safety_reports(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  event text not null check (char_length(event) between 1 and 40),
  note text check (note is null or char_length(note) <= 2000),
  created_at timestamptz not null default now()
);
create index on public.safety_report_events (report_id, created_at);

alter table public.safety_reports enable row level security;
alter table public.safety_report_events enable row level security;
revoke all on public.safety_reports, public.safety_report_events from anon, authenticated;

create trigger trg_safety_report_events_append_only before update or delete on public.safety_report_events
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_safety_report_events_no_truncate before truncate on public.safety_report_events
  for each statement execute function esg_private.refuse_audit_change();

-- ---------------------------------------------------------------------------
-- A member reports a user, a gig or a dispute.
-- ---------------------------------------------------------------------------
create function public.submit_safety_report(p_target_type text, p_target_id uuid, p_reason text, p_details text default '')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_details text := pg_catalog.btrim(coalesce(p_details, ''));
  v_gig public.gigs;
  v_user public.profiles;
  v_priority text;
  v_snapshot jsonb;
  v_id uuid;
  v_involved boolean;
begin
  if v_me is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_target_type is null or p_target_type not in ('user', 'gig', 'dispute') then
    raise exception 'Choose what you are reporting.' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('harassment', 'unsafe_behavior', 'fraud_scam', 'inappropriate_content', 'no_show', 'other') then
    raise exception 'Choose a reason.' using errcode = 'P0001';
  end if;
  if pg_catalog.char_length(v_details) > 1000 then
    raise exception 'Keep the details to 1000 characters.' using errcode = 'P0001';
  end if;
  if p_reason = 'other' and pg_catalog.char_length(v_details) < 5 then
    raise exception 'Tell us a little about what happened.' using errcode = 'P0001';
  end if;

  -- At most 10 reports a day per member, so the queue cannot be flooded.
  if (select pg_catalog.count(*) from public.safety_reports r
        where r.reporter_id = v_me and r.created_at > pg_catalog.now() - interval '24 hours') >= 10 then
    raise exception 'You have sent several reports today. Please wait before sending another.' using errcode = 'P0001';
  end if;

  if p_target_type = 'user' then
    if p_target_id = v_me then
      raise exception 'You cannot report yourself.' using errcode = 'P0001';
    end if;
    select * into v_user from public.profiles where id = p_target_id;
    if not found then
      raise exception 'We could not find that member.' using errcode = 'P0001';
    end if;
    v_snapshot := pg_catalog.jsonb_build_object('username', v_user.username, 'member_since', v_user.created_at);
  else
    select * into v_gig from public.gigs where id = p_target_id;
    if not found then
      raise exception 'We could not find that gig.' using errcode = 'P0001';
    end if;
    v_involved := v_gig.poster_id = v_me or v_gig.selected_provider_id = v_me or v_gig.requested_helper_id = v_me
      or exists (select 1 from public.claims c where c.gig_id = v_gig.id and c.provider_id = v_me);
    -- A gig can be reported by someone it involves, or by anyone who can see it in the public list.
    if not v_involved and not (v_gig.status = 'active' and v_gig.requested_helper_id is null) then
      raise exception 'We could not find that gig.' using errcode = 'P0001';
    end if;
    if v_gig.poster_id = v_me and p_target_type = 'gig' then
      raise exception 'You cannot report your own gig.' using errcode = 'P0001';
    end if;
    if p_target_type = 'dispute' and (not v_involved or not exists (select 1 from public.disputes d where d.gig_id = v_gig.id)) then
      raise exception 'We could not find that dispute.' using errcode = 'P0001';
    end if;
    v_snapshot := pg_catalog.jsonb_build_object('title', v_gig.title, 'description', v_gig.description, 'status', v_gig.status,
      'service_type', v_gig.service_type, 'location_text', v_gig.location_text, 'poster_id', v_gig.poster_id,
      'poster_username', (select p.username from public.profiles p where p.id = v_gig.poster_id));
  end if;

  if exists (select 1 from public.safety_reports r
      where r.reporter_id = v_me and r.status <> 'closed' and r.reason = p_reason and r.target_type = p_target_type
        and r.target_user_id is not distinct from (case when p_target_type = 'user' then p_target_id end)
        and r.target_gig_id is not distinct from (case when p_target_type <> 'user' then p_target_id end)) then
    raise exception 'You have already reported this. We are looking into it.' using errcode = 'P0001';
  end if;

  -- A suggestion for the reviewer only: safety reasons are looked at first. A person can change it.
  v_priority := case when p_reason in ('harassment', 'unsafe_behavior') then 'high' else 'normal' end;

  insert into public.safety_reports (reporter_id, target_type, target_user_id, target_gig_id, reason, details, priority, snapshot)
  values (v_me, p_target_type,
          case when p_target_type = 'user' then p_target_id end,
          case when p_target_type <> 'user' then p_target_id end,
          p_reason, v_details, v_priority, v_snapshot)
  returning id into v_id;
  insert into public.safety_report_events (report_id, actor_id, event, note) values (v_id, v_me, 'submitted', null);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrators
-- ---------------------------------------------------------------------------
create function public.admin_safety_reports(p_status text default null, p_priority text default null, p_type text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, target_type text, reason text, priority text, status text, outcome text, created_at timestamptz, updated_at timestamptz,
  reporter_username text, target_label text, total_count bigint, open_count bigint
)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  return query
  select r.id, r.target_type, r.reason, r.priority, r.status, r.outcome, r.created_at, r.updated_at,
         rp.username,
         case when r.target_type = 'user' then '@' || coalesce(tp.username, r.snapshot ->> 'username', 'deleted member')
              else coalesce(g.title, r.snapshot ->> 'title', 'deleted gig') end,
         pg_catalog.count(*) over (),
         (select pg_catalog.count(*) from public.safety_reports x where x.status <> 'closed')
  from public.safety_reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles tp on tp.id = r.target_user_id
  left join public.gigs g on g.id = r.target_gig_id
  where (nullif(p_status, '') is null or r.status = p_status)
    and (nullif(p_priority, '') is null or r.priority = p_priority)
    and (nullif(p_type, '') is null or r.target_type = p_type)
  order by (r.status = 'closed'),
           case r.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
           r.created_at
  limit p_limit offset p_offset;
  perform esg_private.admin_log('safety_reports_list', 'safety_report', null,
    pg_catalog.jsonb_build_object('status', nullif(p_status, ''), 'priority', nullif(p_priority, ''), 'type', nullif(p_type, '')));
end;
$$;

create function public.admin_safety_report(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'id', r.id, 'target_type', r.target_type, 'reason', r.reason, 'details', r.details, 'priority', r.priority,
      'status', r.status, 'outcome', r.outcome, 'created_at', r.created_at, 'updated_at', r.updated_at, 'closed_at', r.closed_at,
      'snapshot', r.snapshot,
      'reporter', case when r.reporter_id is null then null else pg_catalog.jsonb_build_object('id', r.reporter_id, 'username', rp.username) end,
      'target_user', case when r.target_user_id is null then null else pg_catalog.jsonb_build_object('id', r.target_user_id, 'username', tp.username) end,
      'target_gig', case when r.target_gig_id is null then null else pg_catalog.jsonb_build_object('id', r.target_gig_id, 'title', g.title, 'status', g.status) end,
      'closed_by', (select p.username from public.profiles p where p.id = r.closed_by),
      'events', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', e.id, 'event', e.event, 'note', e.note,
          'actor', (select p.username from public.profiles p where p.id = e.actor_id), 'created_at', e.created_at) order by e.created_at, e.id)
        from public.safety_report_events e where e.report_id = r.id), '[]'::jsonb))
    into v_result
  from public.safety_reports r
  left join public.profiles rp on rp.id = r.reporter_id
  left join public.profiles tp on tp.id = r.target_user_id
  left join public.gigs g on g.id = r.target_gig_id
  where r.id = p_id;
  if v_result is null then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  perform esg_private.admin_log('safety_report_view', 'safety_report', p_id::text);
  return v_result;
end;
$$;

-- Change priority / review state and/or add a private note. A copy of the report older than the stored one is refused.
create function public.admin_safety_update(p_id uuid, p_expected_updated_at timestamptz, p_priority text default null,
  p_status text default null, p_note text default null)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_report public.safety_reports;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_now timestamptz := pg_catalog.now();
begin
  v_admin := esg_private.require_admin();
  if p_priority is not null and p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'Choose a priority.' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('open', 'in_review') then
    raise exception 'Close a report with an outcome and a reason instead.' using errcode = '22023';
  end if;
  if p_priority is null and p_status is null and v_note is null then
    raise exception 'Change something or add a note.' using errcode = '22023';
  end if;
  if v_note is not null and pg_catalog.char_length(v_note) > 2000 then
    raise exception 'Keep the note to 2000 characters.' using errcode = '22023';
  end if;

  select * into v_report from public.safety_reports where id = p_id for update;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  if v_report.updated_at is distinct from p_expected_updated_at then
    raise exception 'This report was changed by someone else. Reload it and try again.' using errcode = 'P0001';
  end if;
  if v_report.status = 'closed' then
    raise exception 'This report is closed.' using errcode = 'P0001';
  end if;

  if p_priority is not null and p_priority <> v_report.priority then
    insert into public.safety_report_events (report_id, actor_id, event, note)
      values (p_id, v_admin, 'priority_changed', v_report.priority || ' to ' || p_priority);
  end if;
  if p_status is not null and p_status <> v_report.status then
    insert into public.safety_report_events (report_id, actor_id, event, note)
      values (p_id, v_admin, 'status_changed', v_report.status || ' to ' || p_status);
  end if;
  if v_note is not null then
    insert into public.safety_report_events (report_id, actor_id, event, note) values (p_id, v_admin, 'note', v_note);
  end if;
  update public.safety_reports set priority = coalesce(p_priority, priority), status = coalesce(p_status, status), updated_at = v_now
    where id = p_id;
  perform esg_private.admin_log('safety_report_update', 'safety_report', p_id::text,
    pg_catalog.jsonb_build_object('priority', p_priority, 'status', p_status, 'note_added', v_note is not null));
  return v_now;
end;
$$;

-- Close with an outcome and a written reason. The reporter gets a short thank-you, never the outcome or the reason.
create function public.admin_safety_close(p_id uuid, p_expected_updated_at timestamptz, p_outcome text, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_report public.safety_reports;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_now timestamptz := pg_catalog.now();
begin
  v_admin := esg_private.require_admin();
  if p_outcome is null or p_outcome not in ('no_action', 'warning_noted', 'action_taken', 'unfounded') then
    raise exception 'Choose an outcome.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 2000 then
    raise exception 'Write the reason for closing (5 to 2000 characters).' using errcode = '22023';
  end if;

  select * into v_report from public.safety_reports where id = p_id for update;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  if v_report.updated_at is distinct from p_expected_updated_at then
    raise exception 'This report was changed by someone else. Reload it and try again.' using errcode = 'P0001';
  end if;
  if v_report.status = 'closed' then
    raise exception 'This report is already closed.' using errcode = 'P0001';
  end if;

  update public.safety_reports set status = 'closed', outcome = p_outcome, closed_by = v_admin, closed_at = v_now, updated_at = v_now
    where id = p_id;
  insert into public.safety_report_events (report_id, actor_id, event, note) values (p_id, v_admin, 'closed:' || p_outcome, v_reason);
  perform esg_private.admin_log('safety_report_close', 'safety_report', p_id::text, pg_catalog.jsonb_build_object('outcome', p_outcome));
  if v_report.reporter_id is not null then
    insert into public.notifications (recipient_id, gig_id, type, message)
    values (v_report.reporter_id, null, 'safety_report_closed', 'Thank you for your report. We have reviewed it.');
  end if;
end;
$$;

-- The messages on a reported gig, for a written purpose. Every look is logged.
create function public.admin_safety_evidence(p_id uuid, p_purpose text)
returns table (id uuid, sender_username text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_purpose text := pg_catalog.btrim(coalesce(p_purpose, ''));
  v_gig uuid;
begin
  perform esg_private.require_admin();
  if pg_catalog.char_length(v_purpose) < 10 or pg_catalog.char_length(v_purpose) > 500 then
    raise exception 'Write why you need to read these messages (10 to 500 characters).' using errcode = '22023';
  end if;
  select r.target_gig_id into v_gig from public.safety_reports r where r.id = p_id;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  if v_gig is null then
    raise exception 'This report is about a member, so there is no gig chat to read.' using errcode = '22023';
  end if;
  perform esg_private.admin_log('safety_evidence_view', 'safety_report', p_id::text,
    pg_catalog.jsonb_build_object('gig_id', v_gig, 'purpose', v_purpose));
  insert into public.safety_report_events (report_id, actor_id, event, note) values (p_id, auth.uid(), 'evidence_viewed', v_purpose);
  return query
  select m.id, p.username, m.body, m.created_at
  from public.chat_messages m join public.profiles p on p.id = m.sender_id
  where m.gig_id = v_gig order by m.created_at;
end;
$$;

revoke execute on function public.submit_safety_report(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.submit_safety_report(text, uuid, text, text) to authenticated;
revoke execute on function
  public.admin_safety_reports(text, text, text, integer, integer),
  public.admin_safety_report(uuid),
  public.admin_safety_update(uuid, timestamptz, text, text, text),
  public.admin_safety_close(uuid, timestamptz, text, text),
  public.admin_safety_evidence(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_safety_reports(text, text, text, integer, integer),
  public.admin_safety_report(uuid),
  public.admin_safety_update(uuid, timestamptz, text, text, text),
  public.admin_safety_close(uuid, timestamptz, text, text),
  public.admin_safety_evidence(uuid, text)
  to authenticated;

commit;
