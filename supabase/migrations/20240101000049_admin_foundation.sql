-- ESG-OPS-001 v2.1, first slice: the Admin Portal's audit trail and its read-only user / gig search.
--
--   * admin_audit_log: append-only record of what each administrator looked at (UPDATE and DELETE are refused).
--   * Every function below is SECURITY DEFINER and independently checks the caller's esg_admins row on the server
--     (spec 2.2); an ordinary user token is refused with 42501 and learns nothing.
--   * Searches and views of private data (email, phone, precise location, a user's gig relationships) are logged
--     with the acting administrator's own id (spec 2.2, 3.1).
--   * Nothing here changes a user, a gig or a dispute. Edits, suspension, closure and the other write actions are
--     separate, later migrations.
--
-- Not in this migration: readable User / Gig IDs (spec section 4) and a log entry for REFUSED attempts (a refused
-- call raises, which rolls back anything it tried to write, so that needs a different mechanism).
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

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create table public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  action text not null check (char_length(action) between 1 and 80),
  target_type text check (target_type is null or char_length(target_type) <= 40),
  target_id text check (target_id is null or char_length(target_id) <= 80),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.admin_audit_log (created_at desc);
create index on public.admin_audit_log (admin_id, created_at desc);
create index on public.admin_audit_log (target_type, target_id);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;

create or replace function esg_private.refuse_audit_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The audit log cannot be changed.' using errcode = '42501';
end;
$$;
create trigger trg_admin_audit_log_append_only before update or delete on public.admin_audit_log
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_audit_log_no_truncate before truncate on public.admin_audit_log
  for each statement execute function esg_private.refuse_audit_change();

-- The caller must be an administrator. Returns their id.
create or replace function esg_private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.esg_admins where user_id = auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create or replace function esg_private.admin_log(p_action text, p_target_type text, p_target_id text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, detail)
  values (auth.uid(), p_action, p_target_type, p_target_id, coalesce(p_detail, '{}'::jsonb));
$$;

-- "%" and "_" typed by an administrator are text, not wildcards.
create or replace function esg_private.like_escape(p_text text) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_text, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- ---------------------------------------------------------------------------
-- User search: by UUID, username or email. Paginated; total_count is the full match count.
-- ---------------------------------------------------------------------------
create function public.admin_search_users(p_query text, p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, username text, email text, created_at timestamptz, onboarding_completed_at timestamptz,
  gigs_posted bigint, gigs_helped bigint, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_like text;
  v_uuid uuid;
begin
  perform esg_private.require_admin();
  if pg_catalog.char_length(v_query) < 2 or pg_catalog.char_length(v_query) > 200 then
    raise exception 'Type at least 2 characters to search.' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  v_like := '%' || esg_private.like_escape(v_query) || '%';
  begin v_uuid := v_query::uuid; exception when invalid_text_representation then v_uuid := null; end;

  return query
  select p.id, p.username, u.email::text, p.created_at, p.onboarding_completed_at,
         (select pg_catalog.count(*) from public.gigs g where g.poster_id = p.id),
         (select pg_catalog.count(*) from public.gigs g where g.selected_provider_id = p.id),
         pg_catalog.count(*) over ()
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = v_uuid or p.username ilike v_like or u.email ilike v_like
  order by (p.id = v_uuid) desc, p.username
  limit p_limit offset p_offset;

  perform esg_private.admin_log('user_search', 'user', null, pg_catalog.jsonb_build_object('query', v_query));
end;
$$;

-- ---------------------------------------------------------------------------
-- One user's record, including the private fields support needs (logged).
-- ---------------------------------------------------------------------------
create function public.admin_user_detail(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'id', p.id, 'username', p.username, 'email', u.email, 'email_confirmed_at', u.email_confirmed_at,
      'last_sign_in_at', u.last_sign_in_at, 'phone', p.phone, 'created_at', p.created_at,
      'onboarding_completed_at', p.onboarding_completed_at, 'terms_accepted_at', p.terms_accepted_at,
      'public_location_text', p.public_location_text, 'private_location_text', p.private_location_text,
      'wom_count', p.wom_count, 'lemon_count', p.lemon_count, 'money_made', p.money_made,
      'is_admin', exists (select 1 from public.esg_admins a where a.user_id = p.id),
      'gigs_posted', (select pg_catalog.count(*) from public.gigs g where g.poster_id = p.id),
      'gigs_helped', (select pg_catalog.count(*) from public.gigs g where g.selected_provider_id = p.id),
      'claims', (select pg_catalog.count(*) from public.claims c where c.provider_id = p.id),
      'requests_received', (select pg_catalog.count(*) from public.direct_requests d where d.provider_id = p.id))
    into v_result
  from public.profiles p join auth.users u on u.id = p.id
  where p.id = p_user_id;
  if v_result is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  perform esg_private.admin_log('user_view', 'user', p_user_id::text);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gig search: by gig UUID, title, status or category. Paginated.
-- ---------------------------------------------------------------------------
create function public.admin_search_gigs(p_query text default null, p_status text default null, p_service text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, title text, service_type text, status text, amount numeric, agreed_amount numeric, created_at timestamptz,
  poster_id uuid, poster_username text, helper_id uuid, helper_username text, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_like text;
  v_uuid uuid;
begin
  perform esg_private.require_admin();
  if pg_catalog.char_length(v_query) > 200 then
    raise exception 'That search is too long.' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  v_like := '%' || esg_private.like_escape(v_query) || '%';
  begin v_uuid := nullif(v_query, '')::uuid; exception when invalid_text_representation then v_uuid := null; end;

  return query
  select g.id, g.title, g.service_type, g.status::text, g.amount, g.agreed_amount, g.created_at,
         g.poster_id, pp.username, g.selected_provider_id, hp.username, pg_catalog.count(*) over ()
  from public.gigs g
  join public.profiles pp on pp.id = g.poster_id
  left join public.profiles hp on hp.id = g.selected_provider_id
  where (v_query = '' or g.id = v_uuid or g.title ilike v_like)
    and (nullif(p_status, '') is null or g.status::text = p_status)
    and (nullif(p_service, '') is null or g.service_type = p_service)
  order by g.created_at desc
  limit p_limit offset p_offset;

  perform esg_private.admin_log('gig_search', 'gig', null,
    pg_catalog.jsonb_build_object('query', v_query, 'status', nullif(p_status, ''), 'service', nullif(p_service, '')));
end;
$$;

-- ---------------------------------------------------------------------------
-- One gig with its claims and any dispute (logged).
-- ---------------------------------------------------------------------------
create function public.admin_gig_detail(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'id', g.id, 'title', g.title, 'description', g.description, 'service_type', g.service_type, 'status', g.status,
      'amount', g.amount, 'agreed_amount', g.agreed_amount, 'price_type', g.price_type,
      'payment_methods', g.payment_methods, 'agreed_payment_method', g.agreed_payment_method,
      'scheduled_at', g.scheduled_at, 'location_text', g.location_text, 'created_at', g.created_at,
      'poster', pg_catalog.jsonb_build_object('id', g.poster_id, 'username', pp.username),
      'helper', case when g.selected_provider_id is null then null
        else pg_catalog.jsonb_build_object('id', g.selected_provider_id, 'username', hp.username) end,
      'requested_helper_id', g.requested_helper_id,
      'claims', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', c.id, 'provider_id', c.provider_id, 'username', cp.username, 'state', c.state,
          'offer_amount', c.offer_amount, 'payment_method', c.payment_method, 'created_at', c.created_at)
          order by c.created_at)
        from public.claims c join public.profiles cp on cp.id = c.provider_id where c.gig_id = g.id), '[]'::jsonb),
      'dispute', (select pg_catalog.jsonb_build_object('id', d.id, 'status', d.status, 'settlement_status', s.status)
        from public.disputes d left join public.dispute_settlements s on s.gig_id = d.gig_id where d.gig_id = g.id))
    into v_result
  from public.gigs g
  join public.profiles pp on pp.id = g.poster_id
  left join public.profiles hp on hp.id = g.selected_provider_id
  where g.id = p_gig_id;
  if v_result is null then
    raise exception 'Gig not found' using errcode = 'P0002';
  end if;
  perform esg_private.admin_log('gig_view', 'gig', p_gig_id::text);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gigs involving one or two users, each with WHY it matched (spec 7.1-7.3).
--   p_other_user_id null : every gig the user is part of.
--   p_other_user_id set  : only gigs both users are part of, each in a role of its own.
-- A role is one of: poster, helper (selected), claimant (made an offer), requested_helper (was sent the gig).
-- One row per gig, however many roles match; claim ids ride along so the claim can be opened from the result.
-- ---------------------------------------------------------------------------
create function public.admin_user_gigs(p_user_id uuid, p_other_user_id uuid default null,
  p_limit integer default 50, p_offset integer default 0)
returns table (
  id uuid, title text, service_type text, status text, amount numeric, created_at timestamptz,
  roles jsonb, claim_ids uuid[], dispute_id uuid, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  if p_other_user_id is not null and p_other_user_id = p_user_id then
    raise exception 'Choose two different users.' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  p_offset := greatest(coalesce(p_offset, 0), 0);

  return query
  with gig_roles as (
    select g.id as gig_id, g.poster_id as user_id, 'poster'::text as role from public.gigs g
    union
    select g.id, g.selected_provider_id, 'helper' from public.gigs g where g.selected_provider_id is not null
    union
    select c.gig_id, c.provider_id, 'claimant' from public.claims c
    union
    select d.gig_id, d.provider_id, 'requested_helper' from public.direct_requests d
    union
    select g.id, g.requested_helper_id, 'requested_helper' from public.gigs g where g.requested_helper_id is not null
  ), wanted as (
    select r.gig_id, r.user_id, r.role from gig_roles r
    where r.user_id = p_user_id or r.user_id = p_other_user_id
  ), matched as (
    select w.gig_id,
           pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id', w.user_id, 'username', u.username, 'role', w.role)
             order by u.username, w.role) as roles
    from wanted w join public.profiles u on u.id = w.user_id
    group by w.gig_id
    having p_other_user_id is null or pg_catalog.count(distinct w.user_id) = 2
  )
  select g.id, g.title, g.service_type, g.status::text, g.amount, g.created_at, m.roles,
         coalesce((select pg_catalog.array_agg(c.id order by c.created_at) from public.claims c
                   where c.gig_id = g.id and (c.provider_id = p_user_id or c.provider_id = p_other_user_id)), '{}'::uuid[]),
         (select d.id from public.disputes d where d.gig_id = g.id),
         pg_catalog.count(*) over ()
  from matched m join public.gigs g on g.id = m.gig_id
  order by g.created_at desc
  limit p_limit offset p_offset;

  perform esg_private.admin_log('user_gigs_search', 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('other_user_id', p_other_user_id));
end;
$$;

-- The administrator's own recent activity and the audit log, newest first (read-only; spec section 18).
create function public.admin_audit_events(p_limit integer default 50, p_offset integer default 0)
returns table (id bigint, admin_id uuid, admin_username text, action text, target_type text, target_id text,
  detail jsonb, created_at timestamptz, total_count bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  return query
  select l.id, l.admin_id, p.username, l.action, l.target_type, l.target_id, l.detail, l.created_at, pg_catalog.count(*) over ()
  from public.admin_audit_log l join public.profiles p on p.id = l.admin_id
  order by l.created_at desc, l.id desc
  limit p_limit offset p_offset;
end;
$$;

revoke execute on function
  public.admin_search_users(text, integer, integer),
  public.admin_user_detail(uuid),
  public.admin_search_gigs(text, text, text, integer, integer),
  public.admin_gig_detail(uuid),
  public.admin_user_gigs(uuid, uuid, integer, integer),
  public.admin_audit_events(integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.admin_search_users(text, integer, integer),
  public.admin_user_detail(uuid),
  public.admin_search_gigs(text, text, text, integer, integer),
  public.admin_gig_detail(uuid),
  public.admin_user_gigs(uuid, uuid, integer, integer),
  public.admin_audit_events(integer, integer)
  to authenticated;

commit;
