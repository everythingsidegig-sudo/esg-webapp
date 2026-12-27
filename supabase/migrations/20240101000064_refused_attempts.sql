-- ESG-OPS-001 v2.1 (AT-15, AT-22 and the access tests): attempts the admin area REFUSED are recorded.
-- Why a separate path: a database function that refuses a call raises an error, and the error rolls back everything the
-- call tried to write, so a refusal cannot log itself from inside. The admin pages therefore report a refusal they
-- receive (a member opening the admin area, or an administrator's action refused as not allowed or out of date) through
-- log_refused_admin_attempt(), a separate call that is kept.
-- Limits you should know:
--   * It is reported by the page, so a person calling the database directly with their own token and never loading the
--     page is not recorded here. Supabase's API logs show those calls (retention depends on the plan).
--   * The caller can only ever write rows about THEMSELVES (the user id is taken from their login), the area, code and
--     message are validated and shortened, and a person can add at most 30 rows in 10 minutes. The log is append-only.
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

create table public.admin_refused_attempts (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  was_admin boolean not null,
  area text not null check (char_length(area) between 1 and 80),
  code text not null check (code in ('42501', 'P0001')),
  message text not null check (char_length(message) <= 200),
  created_at timestamptz not null default now()
);
create index on public.admin_refused_attempts (created_at desc);
create index on public.admin_refused_attempts (user_id, created_at desc);
alter table public.admin_refused_attempts enable row level security;
revoke all on public.admin_refused_attempts from anon, authenticated;
create trigger trg_admin_refused_attempts_append_only before update or delete on public.admin_refused_attempts
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_refused_attempts_no_truncate before truncate on public.admin_refused_attempts
  for each statement execute function esg_private.refuse_audit_change();

-- Returns true when the attempt was recorded. Anything malformed or over the limit is ignored quietly (no error, so
-- reporting a refusal can never break a page).
create function public.log_refused_admin_attempt(p_area text, p_code text, p_message text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_message text;
begin
  if v_me is null then
    return false;
  end if;
  if p_area is null or p_area !~ '^/[a-z0-9/:_-]{0,78}$' or p_code is null or p_code not in ('42501', 'P0001') then
    return false;
  end if;
  v_message := pg_catalog.left(pg_catalog.regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g'), 200);
  if (select pg_catalog.count(*) from public.admin_refused_attempts a
      where a.user_id = v_me and a.created_at > pg_catalog.now() - interval '10 minutes') >= 30 then
    return false;
  end if;
  insert into public.admin_refused_attempts (user_id, was_admin, area, code, message)
    values (v_me, exists (select 1 from public.esg_admins x where x.user_id = v_me), p_area, p_code, v_message);
  return true;
end;
$$;

create function public.admin_refused_attempts(p_limit integer default 50, p_offset integer default 0)
returns table (id bigint, user_id uuid, user_reference text, username text, was_admin boolean, area text, code text, message text,
  created_at timestamptz, total_count bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  perform esg_private.admin_log('refused_attempts_view', 'refused_attempt', null);
  return query
  select a.id, a.user_id, (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = a.user_id),
         p.username, a.was_admin, a.area, a.code, a.message, a.created_at, pg_catalog.count(*) over ()
  from public.admin_refused_attempts a
  left join public.profiles p on p.id = a.user_id
  order by a.created_at desc, a.id desc
  limit p_limit offset p_offset;
end;
$$;

revoke execute on function public.log_refused_admin_attempt(text, text, text), public.admin_refused_attempts(integer, integer) from public, anon, authenticated;
grant execute on function public.log_refused_admin_attempt(text, text, text), public.admin_refused_attempts(integer, integer) to authenticated;

commit;
