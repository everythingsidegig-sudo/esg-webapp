-- ESG-OPS-001 v2.1 section 4: readable references for users and gigs, for administrators only.
--   * ESG-USR-000125 for a member, ESG-GIG-000142 for a gig: six digits at least, growing when needed.
--   * Made by the database (a sequence), when the member or gig is created. Immutable, never reused (a sequence only
--     goes forward, so a number lost to a failed insert is simply a gap). The UUID stays the real key; the reference
--     is an alias, not a secret or a way to sign in.
--   * Kept in its own table that members cannot read, so it never appears in ordinary screens or in `select *`.
--     The reference stays in the table even if the member or gig is later removed, so it cannot be handed out again.
--   * Existing members and gigs are numbered once, oldest first (created time, then id), by a loop that only touches
--     rows with no reference yet, so it can be run again after an interruption and never renumbers.
--   * Admin search accepts a UUID, a full reference, a partial one, or just ESG-GIG-142; the alias is resolved to the
--     UUID inside the function, after the administrator check.
-- Claims and disputes get no readable ID in the MVP.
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

create sequence esg_private.user_reference_seq as bigint minvalue 1 start 1 no cycle;
create sequence esg_private.gig_reference_seq as bigint minvalue 1 start 1 no cycle;
revoke all on sequence esg_private.user_reference_seq, esg_private.gig_reference_seq from public, anon, authenticated;

create table public.admin_references (
  kind text not null check (kind in ('user', 'gig')),
  entity_id uuid not null,
  reference text not null,
  created_at timestamptz not null default now(),
  primary key (kind, entity_id),
  unique (reference)
);
alter table public.admin_references enable row level security;
revoke all on public.admin_references from anon, authenticated;
create trigger trg_admin_references_immutable before update or delete on public.admin_references
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_references_no_truncate before truncate on public.admin_references
  for each statement execute function esg_private.refuse_audit_change();

-- ESG-USR-000125; past 999999 the number just gets longer.
create function esg_private.format_reference(p_kind text, p_number bigint) returns text
language sql immutable set search_path = '' as $$
  select 'ESG-' || case p_kind when 'user' then 'USR' else 'GIG' end || '-' ||
         case when p_number < 1000000 then pg_catalog.lpad(p_number::text, 6, '0') else p_number::text end;
$$;

create function esg_private.assign_user_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.admin_references (kind, entity_id, reference)
    values ('user', new.id, esg_private.format_reference('user', pg_catalog.nextval('esg_private.user_reference_seq')))
    on conflict do nothing;
  return null;
end;
$$;
create function esg_private.assign_gig_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.admin_references (kind, entity_id, reference)
    values ('gig', new.id, esg_private.format_reference('gig', pg_catalog.nextval('esg_private.gig_reference_seq')))
    on conflict do nothing;
  return null;
end;
$$;
revoke execute on function esg_private.assign_user_reference(), esg_private.assign_gig_reference() from public, anon, authenticated;
create trigger trg_assign_user_reference after insert on public.profiles for each row execute function esg_private.assign_user_reference();
create trigger trg_assign_gig_reference after insert on public.gigs for each row execute function esg_private.assign_gig_reference();

-- Numbers existing rows, oldest first. Safe to run again: only rows with no reference are touched.
do $$
declare
  r record;
  v_users integer := 0;
  v_gigs integer := 0;
begin
  for r in select p.id from public.profiles p
           where not exists (select 1 from public.admin_references x where x.kind = 'user' and x.entity_id = p.id)
           order by p.created_at, p.id loop
    insert into public.admin_references (kind, entity_id, reference)
      values ('user', r.id, esg_private.format_reference('user', pg_catalog.nextval('esg_private.user_reference_seq')));
    v_users := v_users + 1;
  end loop;
  for r in select g.id from public.gigs g
           where not exists (select 1 from public.admin_references x where x.kind = 'gig' and x.entity_id = g.id)
           order by g.created_at, g.id loop
    insert into public.admin_references (kind, entity_id, reference)
      values ('gig', r.id, esg_private.format_reference('gig', pg_catalog.nextval('esg_private.gig_reference_seq')));
    v_gigs := v_gigs + 1;
  end loop;
  raise notice 'Numbered % members and % gigs.', v_users, v_gigs;
end;
$$;

-- "ESG-GIG-142", "esg-gig-000142" or a bare UUID-free alias -> the UUID, or null.
create function esg_private.resolve_reference(p_kind text, p_text text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_match text[];
  v_id uuid;
begin
  v_match := pg_catalog.regexp_match(pg_catalog.btrim(coalesce(p_text, '')), case p_kind when 'user' then '^ESG-USR-0*([0-9]{1,18})$' else '^ESG-GIG-0*([0-9]{1,18})$' end, 'i');
  if v_match is null then return null; end if;
  select r.entity_id into v_id from public.admin_references r
    where r.kind = p_kind and r.reference = esg_private.format_reference(p_kind, v_match[1]::bigint);
  return v_id;
end;
$$;
revoke execute on function esg_private.resolve_reference(text, text) from public, anon, authenticated;

-- The search functions gain a reference column, so they are replaced.
drop function public.admin_search_users(text, integer, integer);
drop function public.admin_search_gigs(text, text, text, integer, integer);

create function public.admin_search_users(p_query text, p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, user_reference text, username text, email text, created_at timestamptz, onboarding_completed_at timestamptz,
  gigs_posted bigint, gigs_helped bigint, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_like text;
  v_uuid uuid;
  v_ref uuid;
begin
  perform esg_private.require_admin();
  if pg_catalog.char_length(v_query) < 2 or pg_catalog.char_length(v_query) > 200 then
    raise exception 'Type at least 2 characters to search.' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  v_like := '%' || esg_private.like_escape(v_query) || '%';
  begin v_uuid := v_query::uuid; exception when invalid_text_representation then v_uuid := null; end;
  v_ref := esg_private.resolve_reference('user', v_query);

  return query
  select p.id, r.reference, p.username, u.email::text, p.created_at, p.onboarding_completed_at,
         (select pg_catalog.count(*) from public.gigs g where g.poster_id = p.id),
         (select pg_catalog.count(*) from public.gigs g where g.selected_provider_id = p.id),
         pg_catalog.count(*) over ()
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.admin_references r on r.kind = 'user' and r.entity_id = p.id
  where p.id = v_uuid or p.id = v_ref or p.username ilike v_like or u.email ilike v_like or r.reference ilike v_like
  order by (p.id = v_uuid or p.id = v_ref) desc, p.username
  limit p_limit offset p_offset;

  perform esg_private.admin_log('user_search', 'user', null, pg_catalog.jsonb_build_object('query', v_query));
end;
$$;

create or replace function public.admin_user_detail(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'id', p.id, 'user_reference', (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = p.id), 'username', p.username, 'email', u.email, 'email_confirmed_at', u.email_confirmed_at,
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

create function public.admin_search_gigs(p_query text default null, p_status text default null, p_service text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, gig_reference text, title text, service_type text, status text, amount numeric, agreed_amount numeric, created_at timestamptz,
  poster_id uuid, poster_username text, helper_id uuid, helper_username text, total_count bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_query text := pg_catalog.btrim(coalesce(p_query, ''));
  v_like text;
  v_uuid uuid;
  v_ref uuid;
begin
  perform esg_private.require_admin();
  if pg_catalog.char_length(v_query) > 200 then
    raise exception 'That search is too long.' using errcode = '22023';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  v_like := '%' || esg_private.like_escape(v_query) || '%';
  begin v_uuid := nullif(v_query, '')::uuid; exception when invalid_text_representation then v_uuid := null; end;
  v_ref := esg_private.resolve_reference('gig', v_query);

  return query
  select g.id, r.reference, g.title, g.service_type, g.status::text, g.amount, g.agreed_amount, g.created_at,
         g.poster_id, pp.username, g.selected_provider_id, hp.username, pg_catalog.count(*) over ()
  from public.gigs g
  join public.profiles pp on pp.id = g.poster_id
  left join public.profiles hp on hp.id = g.selected_provider_id
  left join public.admin_references r on r.kind = 'gig' and r.entity_id = g.id
  where (v_query = '' or g.id = v_uuid or g.id = v_ref or g.title ilike v_like or r.reference ilike v_like)
    and (nullif(p_status, '') is null or g.status::text = p_status)
    and (nullif(p_service, '') is null or g.service_type = p_service)
  order by g.created_at desc
  limit p_limit offset p_offset;

  perform esg_private.admin_log('gig_search', 'gig', null,
    pg_catalog.jsonb_build_object('query', v_query, 'status', nullif(p_status, ''), 'service', nullif(p_service, '')));
end;
$$;

create or replace function public.admin_gig_detail(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'id', g.id, 'gig_reference', (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = g.id), 'title', g.title, 'description', g.description, 'service_type', g.service_type, 'status', g.status,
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

revoke execute on function
  public.admin_search_users(text, integer, integer),
  public.admin_user_detail(uuid),
  public.admin_search_gigs(text, text, text, integer, integer),
  public.admin_gig_detail(uuid)
  from public, anon, authenticated;
grant execute on function
  public.admin_search_users(text, integer, integer),
  public.admin_user_detail(uuid),
  public.admin_search_gigs(text, text, text, integer, integer),
  public.admin_gig_detail(uuid)
  to authenticated;

commit;
