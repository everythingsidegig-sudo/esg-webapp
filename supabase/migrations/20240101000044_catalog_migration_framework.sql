-- ESG-FS-SVC-002 v1.3 / ESG-DEF-014 / ESG-DEF-015: automatic, non-destructive migration of existing members'
-- saved services to the current catalog, and ongoing synchronization when the catalog changes.
--
-- THIS MIGRATION CONTAINS NO MAPPING DATA. The approved 20-category catalog and the approved legacy-to-new mapping
-- matrix are product decisions that are not in the repository yet. Until rows are inserted into
-- service_legacy_mappings / service_id_remaps (with approved = true), the sync flags every legacy value for review
-- and assigns nothing: it never guesses (spec section 7).
--
-- How it works (esg_private.sync_service_selections, one transaction per member, so an interrupted run rolls back
-- and a retry is safe):
--   1. Legacy values (the member's old profile skills = OFFER, services = NEED) are looked up in
--      service_legacy_mappings. Only APPROVED rows count. A value with approved destinations that are active and
--      not regulated becomes ordinary selections; a retired, disabled, regulated or unmapped one is recorded in
--      service_migration_exceptions and activates nothing. The old profile values are never changed or deleted.
--      Each value is migrated once (service_legacy_migrated), so a member's later edits are never overwritten.
--   2. Selections that point at catalog entries that have since been disabled are archived
--      (service_selection_archive), moved to approved replacements in service_id_remaps when there are any, and
--      otherwise flagged. New services are never added to anyone: only selections that already exist are carried.
--   3. A second run changes nothing (idempotent): inserts are ON CONFLICT DO NOTHING, exceptions are unique.
-- Matching already ignores disabled and verification-required services (find_providers_by_service, migration 0040),
-- so retired entries stop matching the moment their enabled flag is switched off; this migration also hides them
-- from the public profile.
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

-- The catalog version members were last synchronized against. Bump it (update ... set version = version + 1) after
-- publishing a catalog change; members are brought up to date the next time they open the app, or in bulk.
create table public.service_catalog_meta (
  id boolean primary key default true check (id),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
insert into public.service_catalog_meta default values;

-- Approved destinations for an old (13-category) value. Several rows for one value = a split; a row with a null
-- destination = the value is retired. Nothing applies until approved = true.
create table public.service_legacy_mappings (
  id bigint generated always as identity primary key,
  legacy_value text not null,
  target_subservice_id text references public.subservices(id),
  mapping_type text not null check (mapping_type in ('exact', 'renamed', 'regrouped', 'merged', 'split', 'retired')),
  approved boolean not null default false,
  approved_by text,
  approved_at timestamptz,
  note text,
  check ((mapping_type = 'retired') = (target_subservice_id is null))
);
create unique index service_legacy_mappings_uq on public.service_legacy_mappings (legacy_value, coalesce(target_subservice_id, ''));

-- Approved replacements for current-format subservice ids that are renamed, moved, merged or retired.
create table public.service_id_remaps (
  old_subservice_id text not null,
  new_subservice_id text not null references public.subservices(id),
  approved boolean not null default false,
  approved_by text,
  approved_at timestamptz,
  note text,
  primary key (old_subservice_id, new_subservice_id)
);

create table public.service_legacy_migrated (
  user_id uuid not null references public.profiles(id) on delete cascade,
  selection_type public.service_selection_type not null,
  legacy_value text not null,
  outcome text not null check (outcome in ('mapped', 'flagged')),
  migrated_at timestamptz not null default now(),
  primary key (user_id, selection_type, legacy_value)
);

create table public.service_selection_archive (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  selection_type public.service_selection_type not null,
  category_id text,
  service_id text,
  subservice_id text,
  is_custom boolean not null,
  custom_text text,
  reason text not null,
  archived_at timestamptz not null default now()
);

create table public.service_migration_exceptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  selection_type public.service_selection_type not null,
  source_ref text not null,
  reason text not null check (reason in ('unmapped', 'retired', 'target_disabled', 'regulated')),
  detail text,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (user_id, selection_type, source_ref, reason)
);

create table public.service_sync_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  catalog_version integer not null,
  synced_at timestamptz not null default now()
);

alter table public.service_catalog_meta enable row level security;
alter table public.service_legacy_mappings enable row level security;
alter table public.service_id_remaps enable row level security;
alter table public.service_legacy_migrated enable row level security;
alter table public.service_selection_archive enable row level security;
alter table public.service_migration_exceptions enable row level security;
alter table public.service_sync_state enable row level security;
revoke all on public.service_catalog_meta, public.service_legacy_mappings, public.service_id_remaps,
  public.service_legacy_migrated, public.service_selection_archive, public.service_migration_exceptions,
  public.service_sync_state from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal: record a review item once.
-- ---------------------------------------------------------------------------
create function esg_private.flag_service_exception(p_user uuid, p_type public.service_selection_type, p_ref text, p_reason text, p_detail text)
returns void language sql security definer set search_path = '' as $$
  insert into public.service_migration_exceptions (user_id, selection_type, source_ref, reason, detail)
  values (p_user, p_type, p_ref, p_reason, p_detail)
  on conflict (user_id, selection_type, source_ref, reason) do nothing;
$$;

-- ---------------------------------------------------------------------------
-- Internal: bring one member's selections up to date. Returns a small summary.
-- ---------------------------------------------------------------------------
create function esg_private.sync_service_selections(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  m record;
  t record;
  v_version integer;
  v_mapped integer := 0;
  v_flagged integer := 0;
  v_remapped integer := 0;
  v_here integer;
  v_flagged_here integer;
  v_has_approved boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text, 0));
  select version into v_version from public.service_catalog_meta;

  -- 1. Legacy profile values -> approved current services.
  for r in
    select 'OFFER'::public.service_selection_type as branch, s.value as legacy_value
      from public.profiles p cross join lateral pg_catalog.jsonb_array_elements_text(p.skills) as s(value) where p.id = p_user
    union all
    select 'NEED'::public.service_selection_type, s.value
      from public.profiles p cross join lateral pg_catalog.jsonb_array_elements_text(p.services) as s(value) where p.id = p_user
  loop
    continue when exists (select 1 from public.service_legacy_migrated l
      where l.user_id = p_user and l.selection_type = r.branch and l.legacy_value = r.legacy_value);

    select exists (select 1 from public.service_legacy_mappings g where g.legacy_value = r.legacy_value and g.approved) into v_has_approved;
    if not v_has_approved then
      -- No approved destination: never guess. Stays open (and is looked at again on every sync) until one exists.
      perform esg_private.flag_service_exception(p_user, r.branch, r.legacy_value, 'unmapped', 'No approved mapping for this value.');
      v_flagged := v_flagged + 1;
      continue;
    end if;

    v_here := 0; v_flagged_here := 0;
    for m in select * from public.service_legacy_mappings g where g.legacy_value = r.legacy_value and g.approved loop
      if m.target_subservice_id is null then
        perform esg_private.flag_service_exception(p_user, r.branch, r.legacy_value, 'retired', 'Approved as retired: no equivalent in the current catalog.');
        v_flagged_here := v_flagged_here + 1;
        continue;
      end if;
      select u.id as sub_id, sv.id as service_id, c.id as category_id,
             (u.enabled and sv.enabled and c.enabled) as active, sv.requires_verification as regulated
        into t
        from public.subservices u
        join public.services sv on sv.id = u.service_id
        join public.service_categories c on c.id = sv.category_id
        where u.id = m.target_subservice_id;
      if not found or not t.active then
        perform esg_private.flag_service_exception(p_user, r.branch, r.legacy_value, 'target_disabled', 'Approved destination ' || m.target_subservice_id || ' is not active.');
        v_flagged_here := v_flagged_here + 1;
      elsif t.regulated then
        perform esg_private.flag_service_exception(p_user, r.branch, r.legacy_value, 'regulated', 'Approved destination ' || m.target_subservice_id || ' needs verification and is not activated.');
        v_flagged_here := v_flagged_here + 1;
      else
        insert into public.user_service_selections (user_id, selection_type, category_id, service_id, subservice_id)
          values (p_user, r.branch, t.category_id, t.service_id, t.sub_id) on conflict do nothing;
        v_here := v_here + 1;
      end if;
    end loop;

    if v_here > 0 then
      insert into public.service_selection_revisions (user_id, selection_type, revision) values (p_user, r.branch, 1)
        on conflict (user_id, selection_type) do update set revision = public.service_selection_revisions.revision + 1, updated_at = pg_catalog.now();
    end if;
    insert into public.service_legacy_migrated (user_id, selection_type, legacy_value, outcome)
      values (p_user, r.branch, r.legacy_value, case when v_here > 0 then 'mapped' else 'flagged' end) on conflict do nothing;
    -- It now has an approved answer, so an earlier "unmapped" flag is settled.
    update public.service_migration_exceptions set status = 'resolved', resolved_at = pg_catalog.now()
      where user_id = p_user and selection_type = r.branch and source_ref = r.legacy_value and reason = 'unmapped' and status = 'open';
    v_mapped := v_mapped + v_here; v_flagged := v_flagged + v_flagged_here;
  end loop;

  -- 2. Existing selections whose catalog entry has since been disabled: archive, carry to approved replacements,
  --    otherwise flag. (Matching and the public profile already ignore disabled entries.)
  for r in
    select s.id, s.selection_type, s.category_id, s.service_id, s.subservice_id, s.is_custom, s.custom_text
      from public.user_service_selections s
      join public.services sv on sv.id = s.service_id
      join public.service_categories c on c.id = s.category_id
      left join public.subservices u on u.id = s.subservice_id
      where s.user_id = p_user and not (sv.enabled and c.enabled and (s.is_custom or u.enabled))
      for update of s
  loop
    insert into public.service_selection_archive (user_id, selection_type, category_id, service_id, subservice_id, is_custom, custom_text, reason)
      values (p_user, r.selection_type, r.category_id, r.service_id, r.subservice_id, r.is_custom, r.custom_text, 'catalog_retired');
    v_here := 0;
    if not r.is_custom then
      for m in select * from public.service_id_remaps x where x.old_subservice_id = r.subservice_id and x.approved loop
        select u.id as sub_id, sv.id as service_id, c.id as category_id,
               (u.enabled and sv.enabled and c.enabled) as active, sv.requires_verification as regulated
          into t
          from public.subservices u
          join public.services sv on sv.id = u.service_id
          join public.service_categories c on c.id = sv.category_id
          where u.id = m.new_subservice_id;
        if found and t.active and not t.regulated then
          insert into public.user_service_selections (user_id, selection_type, category_id, service_id, subservice_id)
            values (p_user, r.selection_type, t.category_id, t.service_id, t.sub_id) on conflict do nothing;
          v_here := v_here + 1;
        end if;
      end loop;
    end if;
    delete from public.user_service_selections where id = r.id;
    if v_here > 0 then
      v_remapped := v_remapped + v_here;
    else
      perform esg_private.flag_service_exception(p_user, r.selection_type, coalesce(r.subservice_id, r.service_id), 'retired',
        case when r.is_custom then 'A custom "Other" entry sat under a retired service; it is kept in the archive.'
             else 'No approved replacement for a retired service.' end);
      v_flagged := v_flagged + 1;
    end if;
    insert into public.service_selection_revisions (user_id, selection_type, revision) values (p_user, r.selection_type, 1)
      on conflict (user_id, selection_type) do update set revision = public.service_selection_revisions.revision + 1, updated_at = pg_catalog.now();
  end loop;

  insert into public.service_sync_state (user_id, catalog_version) values (p_user, v_version)
    on conflict (user_id) do update set catalog_version = excluded.catalog_version, synced_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('mapped', v_mapped, 'remapped', v_remapped, 'flagged', v_flagged, 'catalog_version', v_version);
end;
$$;

-- A member brings their own selections up to date (called when they open their services / profile).
create function public.sync_my_service_selections() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  return esg_private.sync_service_selections(auth.uid());
end;
$$;

-- Bulk run for the service role / postgres: members who have not been synchronized to the current catalog version.
create function public.sync_all_service_selections(p_limit integer default 200) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_count integer := 0;
begin
  for v_user in
    select p.id from public.profiles p
    left join public.service_sync_state s on s.user_id = p.id
    where s.user_id is null or s.catalog_version < (select version from public.service_catalog_meta)
    order by p.id limit greatest(least(p_limit, 1000), 1)
  loop
    perform esg_private.sync_service_selections(v_user);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Review items for administrators.
create function public.admin_service_exceptions()
returns table (id bigint, username text, selection_type text, source_ref text, reason text, detail text, created_at timestamptz)
language plpgsql security definer stable set search_path = '' as $$
begin
  if not public.is_esg_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select e.id, p.username, e.selection_type::text, e.source_ref, e.reason, e.detail, e.created_at
    from public.service_migration_exceptions e left join public.profiles p on p.id = e.user_id
    where e.status = 'open' order by e.created_at limit 500;
end;
$$;

create function public.admin_resolve_service_exception(p_id bigint, p_status text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_esg_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('resolved', 'dismissed') then raise exception 'Choose resolved or dismissed.' using errcode = '22023'; end if;
  update public.service_migration_exceptions set status = p_status, note = left(pg_catalog.btrim(coalesce(p_note, '')), 500), resolved_at = pg_catalog.now()
    where id = p_id and status = 'open';
end;
$$;

revoke all on function esg_private.flag_service_exception(uuid, public.service_selection_type, text, text, text),
  esg_private.sync_service_selections(uuid), public.sync_my_service_selections(), public.sync_all_service_selections(integer),
  public.admin_service_exceptions(), public.admin_resolve_service_exception(bigint, text, text) from public, anon, authenticated;
grant execute on function public.sync_my_service_selections(), public.admin_service_exceptions(),
  public.admin_resolve_service_exception(bigint, text, text) to authenticated;
grant execute on function public.sync_all_service_selections(integer) to service_role;

-- Retired or disabled entries no longer appear on a member's public profile.
create or replace function public.get_public_offered_services(p_profile_id uuid)
returns table(category_id text, service_id text, subservice_id text, custom_text text)
language sql security definer set search_path = '' stable as $$
  select s.category_id, s.service_id, s.subservice_id, s.custom_text
  from public.user_service_selections s
  join public.services sv on sv.id = s.service_id
  join public.service_categories c on c.id = s.category_id
  left join public.subservices u on u.id = s.subservice_id
  where s.user_id = p_profile_id and s.selection_type = 'OFFER'
    and sv.enabled and c.enabled and (s.is_custom or u.enabled)
    and not esg_private.account_unavailable(s.user_id)
  order by s.category_id, s.service_id, s.subservice_id nulls last;
$$;

commit;
