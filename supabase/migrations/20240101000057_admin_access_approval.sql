-- ESG-OPS-001 v2.1 section 3.2: adding a new administrator.
--   1. A signed-in member asks for admin access, with a reason.
--   2. EVERY current administrator must independently approve it while signed in as themselves (and at least two
--      must: with only one administrator, nothing can be approved). One rejection denies the request. No emergency
--      override, no approval by link, no self-approval.
--   3. Only after that approval does the applicant set up an authenticator app (TOTP) and enter a code. Admin access
--      is granted by the applicant's own call, and only when their current sign-in is multi-factor verified (the
--      session says "aal2") AND they have a verified authenticator on their account.
--   4. Each step is written to an append-only record and to the admin audit log.
-- The two existing administrators keep their current sign-in (spec 3.1: a stated exception).
-- Nothing here removes an administrator, so the "last active administrator" cannot be removed by this feature.
-- Notices to the administrators are in-app; the app has no email delivery record yet.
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

create table public.admin_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'cancelled', 'activated')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  mfa_verified_at timestamptz,
  activated_at timestamptz
);
create unique index admin_access_one_open on public.admin_access_requests (user_id) where status in ('pending', 'approved');
alter table public.admin_access_requests enable row level security;
revoke all on public.admin_access_requests from anon, authenticated;

create table public.admin_access_decisions (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.admin_access_requests(id) on delete cascade,
  admin_id uuid not null references public.profiles(id),
  decision text not null check (decision in ('approve', 'reject')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (request_id, admin_id)
);
alter table public.admin_access_decisions enable row level security;
revoke all on public.admin_access_decisions from anon, authenticated;
create trigger trg_admin_access_decisions_append_only before update or delete on public.admin_access_decisions
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_access_decisions_no_truncate before truncate on public.admin_access_decisions
  for each statement execute function esg_private.refuse_audit_change();

-- How many approvals a request needs right now: every current administrator, and never fewer than two.
create function esg_private.admin_approvals_needed() returns integer
language sql stable security definer set search_path = '' as $$
  select greatest(2, (select pg_catalog.count(*)::integer from public.esg_admins));
$$;
revoke execute on function esg_private.admin_approvals_needed() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The applicant
-- ---------------------------------------------------------------------------
create function public.request_admin_access(p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_profile public.profiles;
  v_id uuid;
  v_name text;
begin
  if v_me is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 500 then
    raise exception 'Say why you need admin access (5 to 500 characters).' using errcode = 'P0001';
  end if;
  select * into v_profile from public.profiles where id = v_me;
  if not found or v_profile.onboarding_completed_at is null then
    raise exception 'Finish setting up your profile first.' using errcode = 'P0001';
  end if;
  if v_profile.suspended_at is not null then
    raise exception 'Your account is suspended.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.esg_admins where user_id = v_me) then
    raise exception 'You are already an administrator.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admin_access_requests r where r.user_id = v_me and r.status in ('pending', 'approved')) then
    raise exception 'You already have a request in progress.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admin_access_requests r where r.user_id = v_me and r.status = 'denied' and r.decided_at > pg_catalog.now() - interval '7 days') then
    raise exception 'Your last request was declined. You can ask again after 7 days.' using errcode = 'P0001';
  end if;
  insert into public.admin_access_requests (user_id, reason) values (v_me, v_reason) returning id into v_id;
  v_name := v_profile.username;
  insert into public.notifications (recipient_id, gig_id, type, message)
    select a.user_id, null, 'admin_access_requested', '@' || coalesce(v_name, 'A member') || ' asked for admin access. Open Admin > Admins to approve or decline.'
    from public.esg_admins a;
  return v_id;
end;
$$;

create function public.my_admin_access() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_result jsonb;
begin
  if v_me is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select pg_catalog.jsonb_build_object('id', r.id, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at, 'decided_at', r.decided_at,
      'approvals', (select pg_catalog.count(*) from public.admin_access_decisions d where d.request_id = r.id and d.decision = 'approve'),
      'needed', esg_private.admin_approvals_needed(),
      'is_admin', exists (select 1 from public.esg_admins a where a.user_id = v_me))
    into v_result
  from public.admin_access_requests r where r.user_id = v_me order by r.created_at desc limit 1;
  return coalesce(v_result, pg_catalog.jsonb_build_object('status', 'none', 'is_admin', exists (select 1 from public.esg_admins a where a.user_id = v_me)));
end;
$$;

create function public.cancel_admin_access_request() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.admin_access_requests set status = 'cancelled', decided_at = pg_catalog.now()
    where user_id = auth.uid() and status in ('pending', 'approved');
end;
$$;

-- Admin access is granted here, by the applicant's own call, and only with a multi-factor verified sign-in.
create function public.activate_admin_access() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_request public.admin_access_requests;
  v_name text;
begin
  if v_me is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_request from public.admin_access_requests where user_id = v_me and status = 'approved' for update;
  if not found then
    raise exception 'No approved request was found.' using errcode = 'P0001';
  end if;
  if (select pg_catalog.count(distinct d.admin_id) from public.admin_access_decisions d
        join public.esg_admins a on a.user_id = d.admin_id
        where d.request_id = v_request.id and d.decision = 'approve') < 2 then
    raise exception 'The approvals are not complete.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_me and f.factor_type::text = 'totp' and f.status::text = 'verified') then
    raise exception 'Set up an authenticator app first.' using errcode = 'P0001';
  end if;
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'Enter a code from your authenticator app to continue.' using errcode = 'P0001';
  end if;
  insert into public.esg_admins (user_id) values (v_me) on conflict do nothing;
  update public.admin_access_requests set status = 'activated', mfa_verified_at = pg_catalog.now(), activated_at = pg_catalog.now() where id = v_request.id;
  select username into v_name from public.profiles where id = v_me;
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, detail)
    values (v_me, 'admin_access_activated', 'admin_request', v_request.id::text, pg_catalog.jsonb_build_object('mfa', true));
  insert into public.notifications (recipient_id, gig_id, type, message)
    select a.user_id, null, 'admin_access_granted', '@' || coalesce(v_name, 'A member') || ' is now an administrator.' from public.esg_admins a where a.user_id <> v_me;
end;
$$;

-- ---------------------------------------------------------------------------
-- The administrators
-- ---------------------------------------------------------------------------
create function public.admin_access_requests_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
begin
  v_admin := esg_private.require_admin();
  perform esg_private.admin_log('admin_requests_view', 'admin_request', null);
  return pg_catalog.jsonb_build_object(
    'needed', esg_private.admin_approvals_needed(),
    'admins', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', a.user_id, 'username', p.username, 'since', a.created_at) order by a.created_at)
                        from public.esg_admins a join public.profiles p on p.id = a.user_id), '[]'::jsonb),
    'requests', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at, 'decided_at', r.decided_at,
        'applicant', pg_catalog.jsonb_build_object('id', r.user_id, 'username', ap.username),
        'my_decision', (select d.decision from public.admin_access_decisions d where d.request_id = r.id and d.admin_id = v_admin),
        'decisions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('admin', x.username, 'decision', d.decision, 'note', d.note, 'created_at', d.created_at) order by d.created_at)
                               from public.admin_access_decisions d join public.profiles x on x.id = d.admin_id where d.request_id = r.id), '[]'::jsonb)
      ) order by r.created_at desc)
      from (select * from public.admin_access_requests order by created_at desc limit 50) r join public.profiles ap on ap.id = r.user_id), '[]'::jsonb));
end;
$$;

create function public.admin_decide_access_request(p_request_id uuid, p_approve boolean, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_request public.admin_access_requests;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_approvals integer;
  v_status text;
begin
  v_admin := esg_private.require_admin();
  if p_approve is null then
    raise exception 'Choose approve or decline.' using errcode = '22023';
  end if;
  if v_note is not null and pg_catalog.char_length(v_note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = '22023';
  end if;
  if not p_approve and v_note is null then
    raise exception 'Write why you are declining.' using errcode = '22023';
  end if;
  select * into v_request from public.admin_access_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_request.user_id = v_admin then
    raise exception 'You cannot decide your own request.' using errcode = 'P0001';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request is no longer waiting for a decision.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admin_access_decisions d where d.request_id = p_request_id and d.admin_id = v_admin) then
    raise exception 'You already decided this request.' using errcode = 'P0001';
  end if;
  insert into public.admin_access_decisions (request_id, admin_id, decision, note)
    values (p_request_id, v_admin, case when p_approve then 'approve' else 'reject' end, v_note);
  v_status := 'pending';
  if not p_approve then
    update public.admin_access_requests set status = 'denied', decided_at = pg_catalog.now() where id = p_request_id;
    v_status := 'denied';
    insert into public.notifications (recipient_id, gig_id, type, message)
      values (v_request.user_id, null, 'admin_access_denied', 'Notice from ESG: your request for admin access was declined.');
  else
    select pg_catalog.count(distinct d.admin_id) into v_approvals from public.admin_access_decisions d
      join public.esg_admins a on a.user_id = d.admin_id where d.request_id = p_request_id and d.decision = 'approve';
    if v_approvals >= esg_private.admin_approvals_needed() then
      update public.admin_access_requests set status = 'approved', decided_at = pg_catalog.now() where id = p_request_id;
      v_status := 'approved';
      insert into public.notifications (recipient_id, gig_id, type, message)
        values (v_request.user_id, null, 'admin_access_approved', 'Notice from ESG: your admin access request was approved. Open Admin access to set up your authenticator app and finish.');
    end if;
  end if;
  perform esg_private.admin_log('admin_access_decision', 'admin_request', p_request_id::text,
    pg_catalog.jsonb_build_object('decision', case when p_approve then 'approve' else 'reject' end, 'result', v_status));
  return v_status;
end;
$$;

revoke execute on function
  public.request_admin_access(text), public.my_admin_access(), public.cancel_admin_access_request(), public.activate_admin_access(),
  public.admin_access_requests_list(), public.admin_decide_access_request(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function
  public.request_admin_access(text), public.my_admin_access(), public.cancel_admin_access_request(), public.activate_admin_access(),
  public.admin_access_requests_list(), public.admin_decide_access_request(uuid, boolean, text)
  to authenticated;

commit;
