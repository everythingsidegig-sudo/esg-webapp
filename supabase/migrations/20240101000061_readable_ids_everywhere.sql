-- ESG-OPS-001 v2.1 section 4, continued (migration 58 added the references): show ESG-USR / ESG-GIG next to members and
-- gigs in the other admin lists, and let an administrator type a reference where an ID was asked for.
--   * Safety reports, assisted drafts, sent notifications (also searchable by a member's reference) and the audit log
--     gain a reference column / field. Same functions as before with the extra values; nothing else changes.
--   * admin_resolve_reference(kind, text): turns a UUID or an ESG-USR / ESG-GIG reference (any case, leading zeros
--     optional) into the UUID, for administrators only, so pages that need a UUID (notices) can accept either.
-- Members still never see these references.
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

drop function public.admin_safety_reports(text, text, text, integer, integer);
drop function public.admin_assisted_drafts(text, integer, integer);
drop function public.admin_notifications(text, text, text, integer, integer);
drop function public.admin_audit_events(integer, integer);

create function public.admin_resolve_reference(p_kind text, p_text text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_text text := pg_catalog.btrim(coalesce(p_text, ''));
  v_id uuid;
begin
  perform esg_private.require_admin();
  if p_kind is null or p_kind not in ('user', 'gig') then
    raise exception 'Unknown kind.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_text) > 80 then
    raise exception 'That is too long.' using errcode = '22023';
  end if;
  begin v_id := v_text::uuid; exception when invalid_text_representation then v_id := null; end;
  if v_id is null then
    v_id := esg_private.resolve_reference(p_kind, v_text);
  end if;
  return v_id;
end;
$$;

create function public.admin_safety_reports(p_status text default null, p_priority text default null, p_type text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, target_type text, reason text, priority text, status text, outcome text, created_at timestamptz, updated_at timestamptz,
  reporter_username text, target_label text, target_reference text, total_count bigint, open_count bigint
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
         coalesce((select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = r.target_user_id), (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = r.target_gig_id)),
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

create or replace function public.admin_safety_report(p_id uuid) returns jsonb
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
      'target_user', case when r.target_user_id is null then null else pg_catalog.jsonb_build_object('id', r.target_user_id, 'username', tp.username, 'reference', (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = r.target_user_id)) end,
      'target_gig', case when r.target_gig_id is null then null else pg_catalog.jsonb_build_object('id', r.target_gig_id, 'title', g.title, 'status', g.status, 'reference', (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = r.target_gig_id)) end,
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

create function public.admin_assisted_drafts(p_state text default null, p_limit integer default 25, p_offset integer default 0)
returns table (gig_id uuid, gig_reference text, title text, poster_id uuid, poster_reference text, poster_username text, state text, version integer, pending_since timestamptz,
  created_by_username text, total_count bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  perform esg_private.process_assisted_drafts();
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  perform esg_private.admin_log('assisted_drafts_list', 'gig', null, pg_catalog.jsonb_build_object('state', nullif(p_state, '')));
  return query
  select d.gig_id, (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = d.gig_id), g.title, g.poster_id, (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = g.poster_id), pp.username, esg_private.assisted_effective_state(d.state, d.pending_since), d.version,
         d.pending_since, ap.username, pg_catalog.count(*) over ()
  from public.assisted_drafts d
  join public.gigs g on g.id = d.gig_id
  left join public.profiles pp on pp.id = g.poster_id
  left join public.profiles ap on ap.id = d.created_by
  where nullif(p_state, '') is null or esg_private.assisted_effective_state(d.state, d.pending_since) = p_state
  order by d.created_at desc, d.gig_id
  limit p_limit offset p_offset;
end;
$$;

create or replace function public.admin_assisted_draft(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  perform esg_private.process_assisted_drafts();
  select pg_catalog.jsonb_build_object(
      'gig_id', g.id, 'gig_reference', (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = g.id), 'status', g.status, 'service_type', g.service_type, 'title', g.title, 'description', g.description,
      'amount', g.amount, 'price_type', g.price_type, 'scheduled_at', g.scheduled_at, 'location_text', g.location_text,
      'payment_methods', g.payment_methods, 'poster', pg_catalog.jsonb_build_object('id', g.poster_id, 'username', pp.username, 'reference', (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = g.poster_id)),
      'state', esg_private.assisted_effective_state(d.state, d.pending_since), 'version', d.version, 'pending_since', d.pending_since,
      'expires_at', d.pending_since + interval '30 days', 'authorization_method', d.authorization_method,
      'authorization_reference', d.authorization_reference, 'authorized_at', d.authorized_at, 'authorized_version', d.authorized_version,
      'published_at', d.published_at, 'created_by', (select p.username from public.profiles p where p.id = d.created_by),
      'published_by_admin', (select p.username from public.profiles p where p.id = d.published_by_admin),
      'poster_restricted', pp.posting_restricted_at is not null or pp.suspended_at is not null,
      'events', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('event', e.event, 'version', e.version, 'note', e.note,
          'actor', (select p.username from public.profiles p where p.id = e.actor_id), 'created_at', e.created_at) order by e.created_at, e.id)
        from public.assisted_draft_events e where e.gig_id = d.gig_id), '[]'::jsonb))
    into v_result
  from public.assisted_drafts d join public.gigs g on g.id = d.gig_id left join public.profiles pp on pp.id = g.poster_id
  where d.gig_id = p_gig_id;
  if v_result is null then
    raise exception 'Draft not found' using errcode = 'P0002';
  end if;
  perform esg_private.admin_log('assisted_draft_view', 'gig', p_gig_id::text);
  return v_result;
end;
$$;

create function public.admin_notifications(p_source text default null, p_read text default null, p_query text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, recipient_id uuid, recipient_reference text, recipient_username text, type text, message text, gig_id uuid, gig_reference text, announcement_id uuid,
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
  select n.id, n.recipient_id, (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = n.recipient_id), p.username, n.type, n.message, n.gig_id, (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = n.gig_id), n.announcement_id, n.read, n.created_at,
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

create function public.admin_audit_events(p_limit integer default 50, p_offset integer default 0)
returns table (id bigint, admin_id uuid, admin_username text, action text, target_type text, target_id text,
  detail jsonb, created_at timestamptz, total_count bigint, target_reference text)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  return query
  select l.id, l.admin_id, p.username, l.action, l.target_type, l.target_id, l.detail, l.created_at, pg_catalog.count(*) over (),
         (select r.reference from public.admin_references r where r.kind = l.target_type
            and l.target_type in ('user', 'gig') and l.target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            and r.entity_id = case when l.target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then l.target_id::uuid end)
  from public.admin_audit_log l join public.profiles p on p.id = l.admin_id
  order by l.created_at desc, l.id desc
  limit p_limit offset p_offset;
end;
$$;

revoke execute on function
  public.admin_resolve_reference(text, text),
  public.admin_safety_reports(text, text, text, integer, integer), public.admin_safety_report(uuid),
  public.admin_assisted_drafts(text, integer, integer), public.admin_assisted_draft(uuid),
  public.admin_notifications(text, text, text, integer, integer), public.admin_audit_events(integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.admin_resolve_reference(text, text),
  public.admin_safety_reports(text, text, text, integer, integer), public.admin_safety_report(uuid),
  public.admin_assisted_drafts(text, integer, integer), public.admin_assisted_draft(uuid),
  public.admin_notifications(text, text, text, integer, integer), public.admin_audit_events(integer, integer)
  to authenticated;

commit;
