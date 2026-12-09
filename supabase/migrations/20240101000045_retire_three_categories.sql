-- ESG-DEF-015: retire Senior & Adult Assistance (c10), Agricultural, Rural & Recreational Services (c22) and
-- Cooking, Baking & Food Services (c23), leaving the 20 active categories.
--
-- Nothing is deleted: the rows and their ids stay (ids are never reused) and are only switched off. Every place that
-- reads the catalog already honours `enabled`: save_service_selections() rejects them, find_providers_by_service()
-- and get_public_offered_services() ignore them, and the selection screens no longer list them.
-- Members who had picked services there are brought up to date by the sync from migration 0044: their selections are
-- archived and flagged "retired" for review (no approved replacement exists), never reassigned. Bumping the catalog
-- version makes the bulk run pick every member up:   select public.sync_all_service_selections(1000);
-- Safe to run again. To undo, set enabled = true on the same rows and restore from service_selection_archive.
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

update public.service_categories set enabled = false where id in ('c10', 'c22', 'c23');
update public.services set enabled = false where category_id in ('c10', 'c22', 'c23');
update public.subservices set enabled = false
  where service_id in (select id from public.services where category_id in ('c10', 'c22', 'c23'));
update public.service_catalog_meta set version = version + 1, updated_at = pg_catalog.now();

commit;
