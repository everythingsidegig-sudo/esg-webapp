-- ESG-OPS-001 v2.1 section 3.1: the final active administrator is protected from deletion, suspension, deactivation
-- and role revocation, and (AT-22) an attempt to remove the last one is blocked with a clear message.
--   * The database refuses to delete the last row of esg_admins, however it is reached (a removal, or the member's
--     account being deleted). This is a trigger, so it holds for every path, not only the screens.
--   * Step down: an administrator can give up their OWN admin role at once, with a reason, unless they are the last.
--   * Remove someone else: no single administrator can remove another. A removal request must be approved by EVERY
--     administrator other than the person it is about, and by at least two of them (so with only two administrators
--     the only path is stepping down). One decline ends it. The person it is about cannot vote, and is told.
--   * Everything is recorded in an append-only table and the audit log; the people involved get in-app notices.
-- The spec does not define this process; the rules above are the conservative reading of "equal authority".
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

create function esg_private.protect_last_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select pg_catalog.count(*) from public.esg_admins) <= 1 then
    raise exception 'The last administrator cannot be removed.' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
revoke execute on function esg_private.protect_last_admin() from public, anon, authenticated;
create trigger trg_protect_last_admin before delete on public.esg_admins
  for each row execute function esg_private.protect_last_admin();

create table public.admin_removal_requests (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.profiles(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  reason text not null check (char_length(reason) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending', 'executed', 'denied', 'void')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index admin_removal_one_open on public.admin_removal_requests (target_id) where status = 'pending';
alter table public.admin_removal_requests enable row level security;
revoke all on public.admin_removal_requests from anon, authenticated;

create table public.admin_removal_decisions (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.admin_removal_requests(id) on delete cascade,
  admin_id uuid not null references public.profiles(id),
  decision text not null check (decision in ('approve', 'reject')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (request_id, admin_id)
);
alter table public.admin_removal_decisions enable row level security;
revoke all on public.admin_removal_decisions from anon, authenticated;
create trigger trg_admin_removal_decisions_append_only before update or delete on public.admin_removal_decisions
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_removal_decisions_no_truncate before truncate on public.admin_removal_decisions
  for each statement execute function esg_private.refuse_audit_change();

-- Removes the role, closes any open removal request about that person, tells the other administrators.
create function esg_private.remove_admin_role(p_user_id uuid, p_actor uuid, p_how text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  delete from public.esg_admins where user_id = p_user_id;
  update public.admin_removal_requests set status = case when status = 'pending' then 'void' else status end, decided_at = coalesce(decided_at, pg_catalog.now())
    where target_id = p_user_id and status = 'pending';
  select username into v_name from public.profiles where id = p_user_id;
  insert into public.notifications (recipient_id, gig_id, type, message)
    select a.user_id, null, 'admin_removed', '@' || coalesce(v_name, 'An administrator') || ' is no longer an administrator (' || p_how || ').' from public.esg_admins a;
  perform esg_private.admin_log('admin_removed', 'user', p_user_id::text, pg_catalog.jsonb_build_object('how', p_how, 'reason', p_reason, 'by', p_actor));
end;
$$;
revoke execute on function esg_private.remove_admin_role(uuid, uuid, text, text) from public, anon, authenticated;

create function public.admin_step_down(p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  v_admin := esg_private.require_admin();
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  perform 1 from public.esg_admins for update;
  if (select pg_catalog.count(*) from public.esg_admins) <= 1 then
    raise exception 'You are the last administrator, so you cannot step down. Add another administrator first.' using errcode = 'P0001';
  end if;
  perform esg_private.remove_admin_role(v_admin, v_admin, 'stepped down', v_reason);
end;
$$;

create function public.admin_request_admin_removal(p_target_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_id uuid;
  v_name text;
begin
  v_admin := esg_private.require_admin();
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  if p_target_id is null or p_target_id = v_admin then
    raise exception 'Use "Step down" to give up your own access.' using errcode = '22023';
  end if;
  perform 1 from public.esg_admins for update;
  if not exists (select 1 from public.esg_admins where user_id = p_target_id) then
    raise exception 'That person is not an administrator.' using errcode = 'P0002';
  end if;
  if (select pg_catalog.count(*) from public.esg_admins a where a.user_id <> p_target_id) < 2 then
    raise exception 'Removing someone needs approval from at least two other administrators. With fewer, the person has to step down themselves.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admin_removal_requests r where r.target_id = p_target_id and r.status = 'pending') then
    raise exception 'A removal request for this person is already open.' using errcode = 'P0001';
  end if;
  insert into public.admin_removal_requests (target_id, requested_by, reason) values (p_target_id, v_admin, v_reason) returning id into v_id;
  insert into public.admin_removal_decisions (request_id, admin_id, decision, note) values (v_id, v_admin, 'approve', null);
  select username into v_name from public.profiles where id = p_target_id;
  insert into public.notifications (recipient_id, gig_id, type, message)
    select a.user_id, null, 'admin_removal_requested',
      case when a.user_id = p_target_id then 'Notice from ESG: a request to remove your administrator access was opened. Reason: ' || v_reason
           else '@' || coalesce(v_name, 'An administrator') || ' may be removed as administrator. Open Admin > Admins to approve or decline.' end
    from public.esg_admins a where a.user_id <> v_admin;
  perform esg_private.admin_log('admin_removal_requested', 'user', p_target_id::text, pg_catalog.jsonb_build_object('request', v_id, 'reason', v_reason));
  return v_id;
end;
$$;

create function public.admin_decide_removal(p_request_id uuid, p_approve boolean, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_request public.admin_removal_requests;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_approvals integer;
  v_others integer;
  v_status text := 'pending';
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
  perform 1 from public.esg_admins for update;
  select * into v_request from public.admin_removal_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_request.target_id = v_admin then
    raise exception 'You cannot decide a request about yourself.' using errcode = 'P0001';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request is no longer waiting for a decision.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.admin_removal_decisions d where d.request_id = p_request_id and d.admin_id = v_admin) then
    raise exception 'You already decided this request.' using errcode = 'P0001';
  end if;
  insert into public.admin_removal_decisions (request_id, admin_id, decision, note)
    values (p_request_id, v_admin, case when p_approve then 'approve' else 'reject' end, v_note);
  if not p_approve then
    update public.admin_removal_requests set status = 'denied', decided_at = pg_catalog.now() where id = p_request_id;
    v_status := 'denied';
    insert into public.notifications (recipient_id, gig_id, type, message)
      values (v_request.target_id, null, 'admin_removal_denied', 'Notice from ESG: the request to remove your administrator access was declined.');
  else
    select pg_catalog.count(distinct d.admin_id) into v_approvals from public.admin_removal_decisions d
      join public.esg_admins a on a.user_id = d.admin_id where d.request_id = p_request_id and d.decision = 'approve' and a.user_id <> v_request.target_id;
    select pg_catalog.count(*) into v_others from public.esg_admins a where a.user_id <> v_request.target_id;
    if v_others >= 2 and v_approvals >= v_others then
      update public.admin_removal_requests set status = 'executed', decided_at = pg_catalog.now() where id = p_request_id;
      perform esg_private.remove_admin_role(v_request.target_id, v_admin, 'removed by approval', v_request.reason);
      v_status := 'executed';
    end if;
  end if;
  perform esg_private.admin_log('admin_removal_decision', 'user', v_request.target_id::text,
    pg_catalog.jsonb_build_object('request', p_request_id, 'decision', case when p_approve then 'approve' else 'reject' end, 'result', v_status));
  return v_status;
end;
$$;

create function public.admin_removal_requests_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
begin
  v_admin := esg_private.require_admin();
  return pg_catalog.jsonb_build_object('me', v_admin, 'requests', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'status', r.status, 'reason', r.reason, 'created_at', r.created_at,
      'target', pg_catalog.jsonb_build_object('id', r.target_id, 'username', tp.username),
      'requested_by', rp.username,
      'my_decision', (select d.decision from public.admin_removal_decisions d where d.request_id = r.id and d.admin_id = v_admin),
      'decisions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('admin', x.username, 'decision', d.decision, 'note', d.note) order by d.created_at)
                             from public.admin_removal_decisions d join public.profiles x on x.id = d.admin_id where d.request_id = r.id), '[]'::jsonb)
    ) order by r.created_at desc)
    from (select * from public.admin_removal_requests order by created_at desc limit 20) r
    join public.profiles tp on tp.id = r.target_id join public.profiles rp on rp.id = r.requested_by), '[]'::jsonb));
end;
$$;

revoke execute on function
  public.admin_step_down(text), public.admin_request_admin_removal(uuid, text),
  public.admin_decide_removal(uuid, boolean, text), public.admin_removal_requests_list()
  from public, anon, authenticated;
grant execute on function
  public.admin_step_down(text), public.admin_request_admin_removal(uuid, text),
  public.admin_decide_removal(uuid, boolean, text), public.admin_removal_requests_list()
  to authenticated;

commit;
