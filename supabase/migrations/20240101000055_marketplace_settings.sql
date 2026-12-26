-- ESG-OPS-001 v2.1 section 13: marketplace settings (limited MVP). The only editable setting is service availability:
-- turning NEW selection and posting on or off for an already approved catalog category or service.
--   * Nothing is deleted or renamed: gigs, claims and selections that already exist keep their service. Only the
--     "enabled" flag changes, and posting (create_gig) and saved-service selection already check it in the database.
--   * Every change needs a written reason, is checked against the value the administrator saw, is recorded with its
--     effective time in an append-only history, and is written to the admin audit log.
--   * Rollback is a new, recorded change that restores the earlier value. It is refused if a later change exists.
--   * An administrator can only turn ON something that an administrator turned off. A category or service that was
--     retired or left non-bookable by the catalog itself (for example one that needs a licence or verification) can not
--     be switched on from here.
-- Not editable here, on purpose (spec section 13): notification templates (the app's notices are fixed text, so there
-- is nothing stored to edit yet), the launch markets (shown read-only), a global posting pause (not in the MVP) and any
-- secret, fee, security or lifecycle rule.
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

create table public.admin_setting_changes (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  setting text not null check (setting in ('category', 'service')),
  target_id text not null,
  old_enabled boolean not null,
  new_enabled boolean not null,
  reason text not null check (char_length(reason) between 5 and 1000),
  effective_at timestamptz not null default now(),
  rollback_of bigint references public.admin_setting_changes(id),
  check (old_enabled <> new_enabled)
);
create index on public.admin_setting_changes (setting, target_id, id desc);
create unique index on public.admin_setting_changes (rollback_of) where rollback_of is not null;
alter table public.admin_setting_changes enable row level security;
revoke all on public.admin_setting_changes from anon, authenticated;
create trigger trg_admin_setting_changes_append_only before update or delete on public.admin_setting_changes
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_setting_changes_no_truncate before truncate on public.admin_setting_changes
  for each statement execute function esg_private.refuse_audit_change();

create function public.admin_marketplace_settings() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
    'categories', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'name', c.name, 'enabled', c.enabled,
        'gigs', (select pg_catalog.count(*) from public.gigs g where g.service_type = c.name),
        'can_enable', not c.enabled and exists (select 1 from public.admin_setting_changes h where h.setting = 'category' and h.target_id = c.id and not h.new_enabled),
        'services', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', s.id, 'name', s.name, 'enabled', s.enabled, 'requires_verification', s.requires_verification,
            'can_enable', not s.enabled and not s.requires_verification
                          and exists (select 1 from public.admin_setting_changes h where h.setting = 'service' and h.target_id = s.id and not h.new_enabled)
          ) order by s.sort_order) from public.services s where s.category_id = c.id), '[]'::jsonb)
      ) order by c.sort_order) from public.service_categories c), '[]'::jsonb),
    'changes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'setting', h.setting, 'target_id', h.target_id,
        'target_name', coalesce((select c.name from public.service_categories c where h.setting = 'category' and c.id = h.target_id),
                                (select s.name from public.services s where h.setting = 'service' and s.id = h.target_id), h.target_id),
        'old_enabled', h.old_enabled, 'new_enabled', h.new_enabled, 'reason', h.reason, 'effective_at', h.effective_at, 'rollback_of', h.rollback_of,
        'admin', (select p.username from public.profiles p where p.id = h.admin_id),
        'can_rollback', not exists (select 1 from public.admin_setting_changes r where r.rollback_of = h.id)
                        and h.id = (select max(x.id) from public.admin_setting_changes x where x.setting = h.setting and x.target_id = h.target_id)
      ) order by h.id desc) from (select * from public.admin_setting_changes order by id desc limit 50) h), '[]'::jsonb))
    into v_result;
  perform esg_private.admin_log('settings_view', 'settings', null);
  return v_result;
end;
$$;

create function public.admin_set_service_enabled(p_setting text, p_target_id text, p_enabled boolean, p_was_enabled boolean, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_current boolean;
  v_requires_verification boolean := false;
begin
  v_admin := esg_private.require_admin();
  if p_setting is null or p_setting not in ('category', 'service') or p_target_id is null or p_enabled is null or p_was_enabled is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  if p_setting = 'category' then
    select c.enabled into v_current from public.service_categories c where c.id = p_target_id for update;
  else
    select s.enabled, s.requires_verification into v_current, v_requires_verification from public.services s where s.id = p_target_id for update;
  end if;
  if v_current is null then
    raise exception 'Service not found' using errcode = 'P0002';
  end if;
  if v_current is distinct from p_was_enabled then
    raise exception 'This service was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if p_enabled = v_current then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  if p_enabled then
    if v_requires_verification then
      raise exception 'This service needs verification and cannot be switched on here.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.admin_setting_changes h where h.setting = p_setting and h.target_id = p_target_id and not h.new_enabled) then
      raise exception 'Only a service an administrator switched off can be switched back on here.' using errcode = 'P0001';
    end if;
  end if;
  if p_setting = 'category' then
    update public.service_categories set enabled = p_enabled where id = p_target_id;
  else
    update public.services set enabled = p_enabled where id = p_target_id;
  end if;
  insert into public.admin_setting_changes (admin_id, setting, target_id, old_enabled, new_enabled, reason)
    values (v_admin, p_setting, p_target_id, v_current, p_enabled, v_reason);
  perform esg_private.admin_log('setting_change', 'settings', p_setting || ':' || p_target_id,
    pg_catalog.jsonb_build_object('enabled', p_enabled, 'reason', v_reason));
end;
$$;

create function public.admin_rollback_setting_change(p_change_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_change public.admin_setting_changes;
  v_current boolean;
begin
  v_admin := esg_private.require_admin();
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_change from public.admin_setting_changes where id = p_change_id;
  if not found then
    raise exception 'Change not found' using errcode = 'P0002';
  end if;
  if v_change.setting = 'category' then
    select c.enabled into v_current from public.service_categories c where c.id = v_change.target_id for update;
  else
    select s.enabled into v_current from public.services s where s.id = v_change.target_id for update;
  end if;
  if exists (select 1 from public.admin_setting_changes r where r.rollback_of = v_change.id) then
    raise exception 'This change was already undone.' using errcode = 'P0001';
  end if;
  if v_current is distinct from v_change.new_enabled
     or v_change.id <> (select max(x.id) from public.admin_setting_changes x where x.setting = v_change.setting and x.target_id = v_change.target_id) then
    raise exception 'A later change exists for this service. Undo that one first.' using errcode = 'P0001';
  end if;
  if v_change.setting = 'category' then
    update public.service_categories set enabled = v_change.old_enabled where id = v_change.target_id;
  else
    update public.services set enabled = v_change.old_enabled where id = v_change.target_id;
  end if;
  insert into public.admin_setting_changes (admin_id, setting, target_id, old_enabled, new_enabled, reason, rollback_of)
    values (v_admin, v_change.setting, v_change.target_id, v_change.new_enabled, v_change.old_enabled, v_reason, v_change.id);
  perform esg_private.admin_log('setting_rollback', 'settings', v_change.setting || ':' || v_change.target_id,
    pg_catalog.jsonb_build_object('undid_change', v_change.id, 'reason', v_reason));
end;
$$;

revoke execute on function
  public.admin_marketplace_settings(),
  public.admin_set_service_enabled(text, text, boolean, boolean, text),
  public.admin_rollback_setting_change(bigint, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_marketplace_settings(),
  public.admin_set_service_enabled(text, text, boolean, boolean, text),
  public.admin_rollback_setting_change(bigint, text)
  to authenticated;

commit;
