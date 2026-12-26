-- ESG-OPS-001 v2.1 section 11: notifications. Two things the app can honestly support today:
--   1. Visibility: administrators can see the in-app notifications that were sent (who, what, when, read or not).
--   2. Notices: an administrator can send an operational notice to a defined audience of AFFECTED people (one member,
--      or the people on one gig) after previewing exactly who will get it. Every notice is recorded and audited.
--
-- Deliberately NOT here:
--   * Email delivery states, attempts, retries and template editing: the app does not record email sends yet, so
--     there is nothing true to show. The page says so instead of inventing statuses.
--   * An all-member broadcast: the spec keeps it off until the audience policy is approved. There is no function for it.
--
-- A notice is idempotent: the sender supplies the notice id, and sending the same id again returns the first result
-- without creating a second set of notifications. The audience is checked against the preview the admin saw.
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

create table public.admin_announcements (
  id uuid primary key,
  admin_id uuid not null references public.profiles(id),
  audience_type text not null check (audience_type in ('user', 'gig')),
  target_user_id uuid references public.profiles(id) on delete set null,
  target_gig_id uuid references public.gigs(id) on delete set null,
  message text not null check (char_length(message) between 1 and 500),
  recipient_count integer not null check (recipient_count between 1 and 50),
  created_at timestamptz not null default now()
);
alter table public.admin_announcements enable row level security;
revoke all on public.admin_announcements from anon, authenticated;
create trigger trg_admin_announcements_append_only before update or delete on public.admin_announcements
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_announcements_no_truncate before truncate on public.admin_announcements
  for each statement execute function esg_private.refuse_audit_change();

alter table public.notifications add column announcement_id uuid references public.admin_announcements(id);
create index on public.notifications (announcement_id) where announcement_id is not null;
create index on public.notifications (created_at desc);

-- Who an audience is: one member, or everyone involved with one gig (poster, chosen helper, requested helper,
-- and anyone who sent an offer). Only members who still exist.
create function esg_private.announcement_audience(p_type text, p_target uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where p_type = 'user' and p.id = p_target
  union
  select p.id from public.profiles p
  where p_type = 'gig' and p.id in (
    select g.poster_id from public.gigs g where g.id = p_target
    union select g.selected_provider_id from public.gigs g where g.id = p_target
    union select g.requested_helper_id from public.gigs g where g.id = p_target
    union select c.provider_id from public.claims c where c.gig_id = p_target);
$$;
revoke execute on function esg_private.announcement_audience(text, uuid) from public, anon, authenticated;

-- Preview: exactly who would receive a notice. Sends nothing.
create function public.admin_announcement_audience(p_audience_type text, p_target_id uuid)
returns table (user_id uuid, username text, role text)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  if p_audience_type is null or p_audience_type not in ('user', 'gig') then
    raise exception 'Choose who the notice is for.' using errcode = '22023';
  end if;
  if p_target_id is null then
    raise exception 'Enter the member or gig ID.' using errcode = '22023';
  end if;
  perform esg_private.admin_log('announcement_preview', p_audience_type, p_target_id::text);
  return query
  select p.id, p.username,
         case when p_audience_type = 'user' then 'the member'
              when g.poster_id = p.id then 'posted the gig'
              when g.selected_provider_id = p.id then 'chosen helper'
              when g.requested_helper_id = p.id then 'asked to help'
              else 'sent an offer' end
  from esg_private.announcement_audience(p_audience_type, p_target_id) a
  join public.profiles p on p.id = a
  left join public.gigs g on p_audience_type = 'gig' and g.id = p_target_id
  order by p.username;
end;
$$;

create function public.admin_send_announcement(p_id uuid, p_audience_type text, p_target_id uuid, p_message text, p_expected_count integer)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_message text := pg_catalog.btrim(coalesce(p_message, ''));
  v_count integer;
  v_inserted integer;
  v_existing integer;
begin
  v_admin := esg_private.require_admin();
  if p_id is null then
    raise exception 'Missing notice id.' using errcode = '22023';
  end if;
  -- The same notice sent twice (a double tap, a retry) is one notice.
  select a.recipient_count into v_existing from public.admin_announcements a where a.id = p_id;
  if found then
    return v_existing;
  end if;
  if p_audience_type is null or p_audience_type not in ('user', 'gig') then
    raise exception 'Choose who the notice is for.' using errcode = '22023';
  end if;
  if p_target_id is null then
    raise exception 'Enter the member or gig ID.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_message) < 1 or pg_catalog.char_length(v_message) > 500 then
    raise exception 'Write the notice (1 to 500 characters).' using errcode = '22023';
  end if;

  select pg_catalog.count(*) into v_count from esg_private.announcement_audience(p_audience_type, p_target_id);
  if v_count = 0 then
    raise exception 'No one would receive this notice. Check the ID.' using errcode = '22023';
  end if;
  if v_count > 50 then
    raise exception 'That is more than 50 people. Notices to larger groups are not enabled.' using errcode = '22023';
  end if;
  if p_expected_count is distinct from v_count then
    raise exception 'The audience changed since you previewed it. Preview it again.' using errcode = '22023';
  end if;

  insert into public.admin_announcements (id, admin_id, audience_type, target_user_id, target_gig_id, message, recipient_count)
  values (p_id, v_admin, p_audience_type,
          case when p_audience_type = 'user' then p_target_id end,
          case when p_audience_type = 'gig' then p_target_id end,
          v_message, v_count)
  on conflict (id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    select a.recipient_count into v_existing from public.admin_announcements a where a.id = p_id;
    return v_existing;
  end if;

  insert into public.notifications (recipient_id, gig_id, type, message, announcement_id)
  select a, case when p_audience_type = 'gig' then p_target_id end, 'admin_announcement', 'Notice from ESG: ' || v_message, p_id
  from esg_private.announcement_audience(p_audience_type, p_target_id) a;

  perform esg_private.admin_log('announcement_send', p_audience_type, p_target_id::text,
    pg_catalog.jsonb_build_object('announcement_id', p_id, 'recipients', v_count));
  return v_count;
end;
$$;

-- The in-app notifications that were sent, newest first.
create function public.admin_notifications(p_source text default null, p_read text default null, p_query text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, recipient_id uuid, recipient_username text, type text, message text, gig_id uuid, announcement_id uuid,
  read boolean, created_at timestamptz, total_count bigint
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
  select n.id, n.recipient_id, p.username, n.type, n.message, n.gig_id, n.announcement_id, n.read, n.created_at,
         pg_catalog.count(*) over ()
  from public.notifications n
  left join public.profiles p on p.id = n.recipient_id
  where (nullif(p_source, '') is null
         or (p_source = 'admin' and n.type in ('admin_announcement', 'safety_report_closed'))
         or (p_source = 'gig' and n.type not in ('admin_announcement', 'safety_report_closed')))
    and (nullif(p_read, '') is null or (p_read = 'unread' and not n.read) or (p_read = 'read' and n.read))
    and (v_query is null or p.username ilike '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by n.created_at desc, n.id
  limit p_limit offset p_offset;
end;
$$;

revoke execute on function
  public.admin_announcement_audience(text, uuid),
  public.admin_send_announcement(uuid, text, uuid, text, integer),
  public.admin_notifications(text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.admin_announcement_audience(text, uuid),
  public.admin_send_announcement(uuid, text, uuid, text, integer),
  public.admin_notifications(text, text, text, integer, integer)
  to authenticated;

commit;
