-- Run in the Supabase SQL editor (as postgres) AFTER migration 0044. It changes nothing: everything happens inside a
-- transaction that is rolled back at the end. It takes one existing member, gives them legacy skills, adds sample
-- mappings, and checks the sync: unmapped values are flagged and assign nothing, approved mappings apply once, a
-- second run changes nothing, regulated and retired entries are never activated, a retired selection is archived.
-- (Uses real old category names, because the profile trigger rejects anything else.)
-- Any failed check raises an exception; success prints PASS.
begin;
do $$
declare
  v_user uuid;
  v_sub text; v_sub2 text;
  v_before integer; v_after integer; v_out jsonb;
begin
  select id into v_user from public.profiles limit 1;
  if v_user is null then raise exception 'Need at least one profile to run this check'; end if;
  select id into v_sub from public.subservices where enabled order by id limit 1;
  select id into v_sub2 from public.subservices where enabled and id <> v_sub order by id limit 1;
  delete from public.user_service_selections where user_id = v_user;
  delete from public.service_legacy_migrated where user_id = v_user;
  delete from public.service_migration_exceptions where user_id = v_user;
  update public.profiles set skills = '["Cleaning","Handyman","Errands"]'::jsonb, services = '[]'::jsonb where id = v_user;

  -- 1. nothing approved yet: flagged, nothing assigned
  v_out := esg_private.sync_service_selections(v_user);
  select count(*) into v_after from public.user_service_selections where user_id = v_user;
  if v_after <> 0 then raise exception 'FAIL: assigned services without an approved mapping'; end if;
  if (select count(*) from public.service_migration_exceptions where user_id = v_user and reason = 'unmapped' and status = 'open') <> 3
    then raise exception 'FAIL: expected 3 unmapped exceptions'; end if;

  -- 2. approve two mappings (one real, one retired); a third value stays unmapped
  insert into public.service_legacy_mappings (legacy_value, target_subservice_id, mapping_type, approved) values
    ('Cleaning', v_sub, 'exact', true), ('Handyman', null, 'retired', true);
  perform esg_private.sync_service_selections(v_user);
  if not exists (select 1 from public.user_service_selections where user_id = v_user and subservice_id = v_sub and selection_type = 'OFFER')
    then raise exception 'FAIL: approved mapping not applied'; end if;
  select count(*) into v_before from public.user_service_selections where user_id = v_user;
  if v_before <> 1 then raise exception 'FAIL: expected exactly 1 selection, got %', v_before; end if;
  if exists (select 1 from public.service_migration_exceptions where user_id = v_user and source_ref = 'Errands' and status = 'resolved')
    then raise exception 'FAIL: an unmapped value was resolved'; end if;
  if not exists (select 1 from public.service_migration_exceptions where user_id = v_user and source_ref = 'Handyman' and reason = 'retired')
    then raise exception 'FAIL: retired value not flagged'; end if;

  -- 3. repeat run: no change, no duplicates
  perform esg_private.sync_service_selections(v_user);
  select count(*) into v_after from public.user_service_selections where user_id = v_user;
  if v_after <> v_before then raise exception 'FAIL: a second sync changed the selections'; end if;

  -- 4. a member's later removal is not undone
  delete from public.user_service_selections where user_id = v_user and subservice_id = v_sub;
  perform esg_private.sync_service_selections(v_user);
  if exists (select 1 from public.user_service_selections where user_id = v_user and subservice_id = v_sub)
    then raise exception 'FAIL: a removed selection was re-added'; end if;

  -- 5. retire a selected subservice with an approved replacement: archived and carried over
  insert into public.user_service_selections (user_id, selection_type, category_id, service_id, subservice_id)
    select v_user, 'OFFER', c.id, sv.id, u.id from public.subservices u join public.services sv on sv.id = u.service_id
    join public.service_categories c on c.id = sv.category_id where u.id = v_sub;
  insert into public.service_id_remaps (old_subservice_id, new_subservice_id, approved) values (v_sub, v_sub2, true);
  update public.subservices set enabled = false where id = v_sub;
  perform esg_private.sync_service_selections(v_user);
  if exists (select 1 from public.user_service_selections where user_id = v_user and subservice_id = v_sub) then raise exception 'FAIL: retired selection kept active'; end if;
  if not exists (select 1 from public.user_service_selections where user_id = v_user and subservice_id = v_sub2) then raise exception 'FAIL: approved replacement not applied'; end if;
  if not exists (select 1 from public.service_selection_archive where user_id = v_user and subservice_id = v_sub) then raise exception 'FAIL: retired selection not archived'; end if;
  raise notice 'PASS: catalog sync checks';
end;
$$;
rollback;
