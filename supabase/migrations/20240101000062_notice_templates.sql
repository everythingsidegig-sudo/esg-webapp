-- ESG-OPS-001 v2.1 sections 11.1 and 13 (AT-56): notification templates.
--   * The wording of the operational notices members get from ESG (posting restricted / restored, suspended /
--     reactivated, gig hidden / shown / cancelled, profile edited, assisted draft posted / reminder / expired) moves out
--     of the functions into versioned templates. Each template lists the placeholders it may use ({reason}, {title}...)
--     and which of them it must keep, so an edit cannot drop the reason or invent a variable.
--   * Editing needs a written reason and creates a NEW version (the old ones are kept, append-only); rolling back
--     creates another new version with the old text. The change is effective at once and the time is recorded. Admin
--     announcements (free text typed per notice) are not templates and are unchanged.
--   * Every notice now remembers which template and version produced it (shown in Admin > Notifications).
--   * A notice that cannot be built (a template is missing) is skipped with a warning instead of undoing the business
--     action (spec 11.2: a notification failure does not roll back a committed action).
-- Not templated: the "Thank you for your report" notice, and the notices about admin access and removal (admins only).
-- The seeded wording is the same text the functions used before.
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

alter table public.notifications add column template_key text;
alter table public.notifications add column template_version integer;

create table public.notice_templates (
  key text primary key check (key ~ '^[a-z_]{3,60}$'),
  label text not null,
  prefix text not null,
  allowed text[] not null default '{}',
  required text[] not null default '{}',
  sample jsonb not null default '{}'::jsonb,
  current_version integer not null default 1
);
create table public.notice_template_versions (
  key text not null references public.notice_templates(key),
  version integer not null,
  body text not null check (char_length(body) between 10 and 500),
  reason text not null check (char_length(reason) between 5 and 1000),
  admin_id uuid references public.profiles(id) on delete set null,
  rollback_of integer,
  effective_at timestamptz not null default now(),
  primary key (key, version)
);
alter table public.notice_templates enable row level security;
alter table public.notice_template_versions enable row level security;
revoke all on public.notice_templates, public.notice_template_versions from anon, authenticated;
create trigger trg_notice_template_versions_append_only before update or delete on public.notice_template_versions
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_notice_template_versions_no_truncate before truncate on public.notice_template_versions
  for each statement execute function esg_private.refuse_audit_change();

insert into public.notice_templates (key, label, prefix, allowed, required, sample) values
  ('posting_restricted', 'Posting restricted', 'Notice from ESG: ', '{reason}', '{reason}', '{"reason": "Repeated reports of misleading prices"}'),
  ('posting_restored', 'Posting restored', 'Notice from ESG: ', '{}', '{}', '{}'),
  ('account_suspended', 'Account suspended', 'Notice from ESG: ', '{reason}', '{reason}', '{"reason": "Unsafe behaviour reported by several members"}'),
  ('account_reactivated', 'Account reactivated', 'Notice from ESG: ', '{}', '{}', '{}'),
  ('gig_hidden', 'Gig hidden from browse', 'Notice from ESG: ', '{title,reason}', '{title,reason}', '{"title": "Help moving a sofa", "reason": "Unsafe meeting place"}'),
  ('gig_unhidden', 'Gig shown in browse again', 'Notice from ESG: ', '{title}', '{title}', '{"title": "Help moving a sofa"}'),
  ('gig_cancelled_by_admin', 'Gig cancelled by ESG', 'Notice from ESG: ', '{title,reason}', '{title,reason}', '{"title": "Help moving a sofa", "reason": "Unsafe meeting place"}'),
  ('profile_edited', 'Profile edited by support', 'Notice from ESG: ', '{field,action,reason}', '{field,action,reason}', '{"field": "phone number", "action": "updated", "reason": "You asked us to correct it"}'),
  ('assisted_draft_published', 'Assisted gig posted', 'Notice from ESG: ', '{title}', '{title}', '{"title": "Help moving a sofa"}'),
  ('assisted_draft_reminder', 'Assisted gig reminder', 'Reminder from ESG: ', '{title}', '{title}', '{"title": "Help moving a sofa"}'),
  ('assisted_draft_expired', 'Assisted gig expired', 'Notice from ESG: ', '{title}', '{title}', '{"title": "Help moving a sofa"}');

insert into public.notice_template_versions (key, version, body, reason) values
  ('posting_restricted', 1, 'Notice from ESG: Posting is paused on your account. You can still save drafts, browse and help on gigs. Reason: {reason}', 'Original wording'),
  ('posting_restored', 1, 'Notice from ESG: Posting is restored on your account.', 'Original wording'),
  ('account_suspended', 1, 'Notice from ESG: Your account is suspended. You cannot post gigs, send offers or send messages. Reason: {reason}', 'Original wording'),
  ('account_reactivated', 1, 'Notice from ESG: Your account is active again.', 'Original wording'),
  ('gig_hidden', 1, 'Notice from ESG: Your gig "{title}" was removed from browse and search. Reason: {reason}', 'Original wording'),
  ('gig_unhidden', 1, 'Notice from ESG: Your gig "{title}" is visible in browse and search again.', 'Original wording'),
  ('gig_cancelled_by_admin', 1, 'Notice from ESG: the gig "{title}" was cancelled by ESG. Reason: {reason}', 'Original wording'),
  ('profile_edited', 1, 'Notice from ESG: your {field} was {action} by support. Reason: {reason}', 'Original wording'),
  ('assisted_draft_published', 1, 'Notice from ESG: your gig "{title}" was posted, as you approved.', 'Original wording'),
  ('assisted_draft_reminder', 1, 'Reminder from ESG: please review the gig prepared for you, "{title}". It will expire if it is not reviewed.', 'Original wording'),
  ('assisted_draft_expired', 1, 'Notice from ESG: the gig prepared for you, "{title}", expired and was not posted.', 'Original wording');

-- Fills the placeholders of the current version. A value is inserted as plain text; "reason" goes last so text typed by
-- an administrator can never be mistaken for another placeholder.
create function esg_private.render_notice(p_body text, p_vars jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_text text := p_body;
  v_key text;
begin
  for v_key in select k from pg_catalog.jsonb_object_keys(coalesce(p_vars, '{}'::jsonb)) k order by (k = 'reason'), k loop
    v_text := pg_catalog.replace(v_text, '{' || v_key || '}', coalesce(p_vars ->> v_key, ''));
  end loop;
  return v_text;
end;
$$;
revoke execute on function esg_private.render_notice(text, jsonb) from public, anon, authenticated;

create function esg_private.notify_template(p_recipient uuid, p_gig uuid, p_key text, p_vars jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_version public.notice_template_versions;
begin
  select v.* into v_version from public.notice_templates t
    join public.notice_template_versions v on v.key = t.key and v.version = t.current_version where t.key = p_key;
  if not found then
    raise warning 'Notice template % is missing; no notice was sent', p_key;
    return;
  end if;
  insert into public.notifications (recipient_id, gig_id, type, message, template_key, template_version)
    values (p_recipient, p_gig, p_key, esg_private.render_notice(v_version.body, p_vars), p_key, v_version.version);
exception when others then
  raise warning 'Notice % could not be sent: %', p_key, sqlerrm;
end;
$$;
revoke execute on function esg_private.notify_template(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- Templates with their current text, a rendered sample and the version history.
create function public.admin_notice_templates() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  perform esg_private.admin_log('notice_templates_view', 'notice_template', null);
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', t.key, 'label', t.label, 'prefix', t.prefix, 'allowed', t.allowed, 'required', t.required, 'sample', t.sample,
      'version', t.current_version,
      'body', (select v.body from public.notice_template_versions v where v.key = t.key and v.version = t.current_version),
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('version', v.version, 'body', v.body, 'reason', v.reason,
          'rollback_of', v.rollback_of, 'effective_at', v.effective_at, 'admin', (select p.username from public.profiles p where p.id = v.admin_id))
          order by v.version desc) from public.notice_template_versions v where v.key = t.key), '[]'::jsonb))
    order by t.label) from public.notice_templates t), '[]'::jsonb);
end;
$$;

-- Checks a proposed text against the template's rules; raises a readable message.
create function esg_private.check_notice_body(p_key text, p_body text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_template public.notice_templates;
  v_name text;
begin
  select * into v_template from public.notice_templates where key = p_key;
  if not found then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if pg_catalog.char_length(p_body) < 10 or pg_catalog.char_length(p_body) > 500 then
    raise exception 'Keep the text between 10 and 500 characters.' using errcode = '22023';
  end if;
  if pg_catalog.left(p_body, pg_catalog.char_length(v_template.prefix)) <> v_template.prefix then
    raise exception 'The text must start with "%".', v_template.prefix using errcode = '22023';
  end if;
  for v_name in select m[1] from pg_catalog.regexp_matches(p_body, '\{([^{}]*)\}', 'g') as m loop
    if not (v_name = any(v_template.allowed)) then
      raise exception 'The placeholder {%} cannot be used here. Allowed: %.', v_name,
        coalesce(nullif(pg_catalog.array_to_string(v_template.allowed, ', '), ''), 'none') using errcode = '22023';
    end if;
  end loop;
  foreach v_name in array v_template.required loop
    if pg_catalog.position('{' || v_name || '}' in p_body) = 0 then
      raise exception 'The text must keep {%}.', v_name using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke execute on function esg_private.check_notice_body(text, text) from public, anon, authenticated;

create function public.admin_save_notice_template(p_key text, p_body text, p_expected_version integer, p_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_template public.notice_templates;
  v_new integer;
begin
  v_admin := esg_private.require_admin();
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_template from public.notice_templates where key = p_key for update;
  if not found then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if v_template.current_version is distinct from p_expected_version then
    raise exception 'This template was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  perform esg_private.check_notice_body(p_key, v_body);
  if v_body = (select v.body from public.notice_template_versions v where v.key = p_key and v.version = v_template.current_version) then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  v_new := v_template.current_version + 1;
  insert into public.notice_template_versions (key, version, body, reason, admin_id) values (p_key, v_new, v_body, v_reason, v_admin);
  update public.notice_templates set current_version = v_new where key = p_key;
  perform esg_private.admin_log('notice_template_edit', 'notice_template', p_key,
    pg_catalog.jsonb_build_object('version', v_new, 'reason', v_reason));
  return v_new;
end;
$$;

create function public.admin_rollback_notice_template(p_key text, p_to_version integer, p_expected_version integer, p_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_template public.notice_templates;
  v_old public.notice_template_versions;
  v_new integer;
begin
  v_admin := esg_private.require_admin();
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_template from public.notice_templates where key = p_key for update;
  if not found then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  if v_template.current_version is distinct from p_expected_version then
    raise exception 'This template was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  select * into v_old from public.notice_template_versions where key = p_key and version = p_to_version;
  if not found or p_to_version = v_template.current_version then
    raise exception 'Choose an earlier version.' using errcode = '22023';
  end if;
  perform esg_private.check_notice_body(p_key, v_old.body);
  v_new := v_template.current_version + 1;
  insert into public.notice_template_versions (key, version, body, reason, admin_id, rollback_of) values (p_key, v_new, v_old.body, v_reason, v_admin, p_to_version);
  update public.notice_templates set current_version = v_new where key = p_key;
  perform esg_private.admin_log('notice_template_rollback', 'notice_template', p_key,
    pg_catalog.jsonb_build_object('version', v_new, 'to', p_to_version, 'reason', v_reason));
  return v_new;
end;
$$;

-- The functions that send these notices now use the templates (same logic as before otherwise).
create or replace function public.admin_set_posting_restriction(p_user_id uuid, p_restricted boolean, p_was_restricted boolean, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_user public.profiles;
begin
  v_admin := esg_private.require_admin();
  if p_restricted is null or p_was_restricted is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if (v_user.posting_restricted_at is not null) is distinct from p_was_restricted then
    raise exception 'This member was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if p_restricted = p_was_restricted then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  update public.profiles set posting_restricted_at = case when p_restricted then pg_catalog.now() end where id = p_user_id;
  insert into public.admin_action_events (admin_id, target_type, target_user_id, action, reason)
    values (v_admin, 'user', p_user_id, case when p_restricted then 'restrict_posting' else 'restore_posting' end, v_reason);
  perform esg_private.notify_template(p_user_id, null, case when p_restricted then 'posting_restricted' else 'posting_restored' end,
    pg_catalog.jsonb_build_object('reason', v_reason));
  perform esg_private.admin_log(case when p_restricted then 'posting_restrict' else 'posting_restore' end, 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

create or replace function public.admin_set_suspension(p_user_id uuid, p_suspended boolean, p_was_suspended boolean, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_user public.profiles;
begin
  v_admin := esg_private.require_admin();
  if p_suspended is null or p_was_suspended is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  if p_user_id = v_admin then
    raise exception 'You cannot suspend your own account.' using errcode = 'P0001';
  end if;
  if p_suspended and exists (select 1 from public.esg_admins a where a.user_id = p_user_id) then
    raise exception 'An administrator cannot be suspended here.' using errcode = 'P0001';
  end if;
  select * into v_user from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if (v_user.suspended_at is not null) is distinct from p_was_suspended then
    raise exception 'This member was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if p_suspended = p_was_suspended then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  update public.profiles set suspended_at = case when p_suspended then pg_catalog.now() end where id = p_user_id;
  insert into public.admin_action_events (admin_id, target_type, target_user_id, action, reason)
    values (v_admin, 'user', p_user_id, case when p_suspended then 'suspend' else 'reactivate' end, v_reason);
  perform esg_private.notify_template(p_user_id, null, case when p_suspended then 'account_suspended' else 'account_reactivated' end,
    pg_catalog.jsonb_build_object('reason', v_reason));
  perform esg_private.admin_log(case when p_suspended then 'user_suspend' else 'user_reactivate' end, 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

create or replace function public.admin_set_gig_hidden(p_gig_id uuid, p_hidden boolean, p_was_hidden boolean, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_gig public.gigs;
begin
  v_admin := esg_private.require_admin();
  if p_hidden is null or p_was_hidden is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found then
    raise exception 'Gig not found' using errcode = 'P0002';
  end if;
  if (v_gig.hidden_at is not null) is distinct from p_was_hidden then
    raise exception 'This gig was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if p_hidden = p_was_hidden then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  update public.gigs set hidden_at = case when p_hidden then pg_catalog.now() end where id = p_gig_id;
  insert into public.admin_action_events (admin_id, target_type, target_gig_id, action, reason)
    values (v_admin, 'gig', p_gig_id, case when p_hidden then 'hide_gig' else 'unhide_gig' end, v_reason);
  perform esg_private.notify_template(v_gig.poster_id, p_gig_id, case when p_hidden then 'gig_hidden' else 'gig_unhidden' end,
    pg_catalog.jsonb_build_object('title', v_gig.title, 'reason', v_reason));
  perform esg_private.admin_log(case when p_hidden then 'gig_hide' else 'gig_unhide' end, 'gig', p_gig_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

create or replace function public.admin_edit_profile_field(p_user_id uuid, p_field text, p_new_value text, p_was_value text, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_new text := nullif(pg_catalog.btrim(coalesce(p_new_value, '')), '');
  v_was text := nullif(pg_catalog.btrim(coalesce(p_was_value, '')), '');
  v_profile public.profiles;
  v_current text;
  v_label text;
begin
  v_admin := esg_private.require_admin();
  if p_field is null or p_field not in ('phone', 'skills_other_text', 'services_other_text', 'photo_url') then
    raise exception 'That field cannot be edited here.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  v_current := case p_field when 'phone' then v_profile.phone when 'skills_other_text' then v_profile.skills_other_text
                            when 'services_other_text' then v_profile.services_other_text else v_profile.photo_url end;
  -- the photo's address is never shown to the screen, so for the photo "was" only says whether one existed
  if p_field = 'photo_url' then
    if (v_current is not null) is distinct from (v_was is not null) then
      raise exception 'This profile was changed by someone else. Reload and try again.' using errcode = 'P0001';
    end if;
    if v_new is not null then
      raise exception 'A photo can only be removed here.' using errcode = '22023';
    end if;
  elsif v_current is distinct from v_was then
    raise exception 'This profile was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if v_new is not distinct from v_current then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  if p_field = 'phone' and v_new is not null and v_new !~ '^[0-9]{10}$' then
    raise exception 'Enter a 10-digit phone number.' using errcode = '22023';
  end if;
  if p_field in ('skills_other_text', 'services_other_text') then
    if v_new is null then
      raise exception 'The Other text cannot be empty while Other is chosen. Ask the member to change their choices.' using errcode = '22023';
    end if;
    if pg_catalog.char_length(v_new) > 200 then
      raise exception 'Keep it to 200 characters.' using errcode = '22023';
    end if;
    if (p_field = 'skills_other_text' and not (v_profile.skills ? 'Other'))
       or (p_field = 'services_other_text' and not (v_profile.services ? 'Other')) then
      raise exception 'That member has not chosen Other there.' using errcode = '22023';
    end if;
  end if;

  if p_field = 'phone' then update public.profiles set phone = v_new where id = p_user_id;
  elsif p_field = 'skills_other_text' then update public.profiles set skills_other_text = v_new where id = p_user_id;
  elsif p_field = 'services_other_text' then update public.profiles set services_other_text = v_new where id = p_user_id;
  else update public.profiles set photo_url = null where id = p_user_id;
  end if;

  insert into public.admin_profile_edits (admin_id, user_id, field, before_redacted, after_redacted, reason)
    values (v_admin, p_user_id, p_field, esg_private.redact_profile_value(p_field, v_current), esg_private.redact_profile_value(p_field, v_new), v_reason);
  v_label := case p_field when 'phone' then 'phone number' when 'skills_other_text' then 'Other skill text'
                          when 'services_other_text' then 'Other service text' else 'profile photo' end;
  perform esg_private.notify_template(p_user_id, null, 'profile_edited',
    pg_catalog.jsonb_build_object('field', v_label, 'action', case when v_new is null then 'removed' else 'updated' end, 'reason', v_reason));
  perform esg_private.admin_log('profile_edit', 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('field', p_field, 'before', esg_private.redact_profile_value(p_field, v_current),
      'after', esg_private.redact_profile_value(p_field, v_new), 'reason', v_reason));
end;
$$;

create or replace function public.admin_cancel_gig(p_gig_id uuid, p_was_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_gig public.gigs;
  v_people uuid[];
  v_person uuid;
begin
  v_admin := esg_private.require_admin();
  if p_was_status is null then
    raise exception 'Missing details.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 5 or pg_catalog.char_length(v_reason) > 1000 then
    raise exception 'Write the reason (5 to 1000 characters).' using errcode = '22023';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found then
    raise exception 'Gig not found' using errcode = 'P0002';
  end if;
  if v_gig.status::text is distinct from p_was_status then
    raise exception 'This gig was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.disputes d where d.gig_id = p_gig_id) then
    raise exception 'This gig has a dispute. Resolve it from the dispute.' using errcode = 'P0001';
  end if;
  if v_gig.status::text not in ('saved_non_public', 'active', 'in_progress', 'awaiting_payment') then
    raise exception 'A gig that is % cannot be cancelled here.', replace(v_gig.status::text, '_', ' ') using errcode = 'P0001';
  end if;

  -- Collected before the offers are declined, so the people who had one pending are still told.
  select coalesce(pg_catalog.array_agg(distinct t.u), '{}') into v_people from (
    select v_gig.poster_id as u
    union all select v_gig.selected_provider_id
    union all select v_gig.requested_helper_id
    union all select c.provider_id from public.claims c where c.gig_id = p_gig_id and c.state = 'pending'
  ) t where t.u is not null;

  update public.gigs set status = 'cancelled' where id = p_gig_id;
  update public.claims set state = 'rejected' where gig_id = p_gig_id and state = 'pending';
  insert into public.admin_action_events (admin_id, target_type, target_gig_id, action, reason)
    values (v_admin, 'gig', p_gig_id, 'cancel_gig', v_reason);
  foreach v_person in array v_people loop
    perform esg_private.notify_template(v_person, p_gig_id, 'gig_cancelled_by_admin',
      pg_catalog.jsonb_build_object('title', v_gig.title, 'reason', v_reason));
  end loop;
  perform esg_private.admin_log('gig_cancel', 'gig', p_gig_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason, 'was_status', v_gig.status::text));
end;
$$;

create or replace function public.admin_publish_assisted_draft(p_gig_id uuid, p_expected_version integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_d public.assisted_drafts;
  v_gig public.gigs;
  v_profile public.profiles;
begin
  v_admin := esg_private.require_admin();
  select * into v_d from public.assisted_drafts where gig_id = p_gig_id for update;
  if not found then
    raise exception 'Draft not found' using errcode = 'P0002';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if v_d.version is distinct from p_expected_version then
    raise exception 'This draft was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if esg_private.assisted_effective_state(v_d.state, v_d.pending_since) = 'expired' then
    raise exception 'This draft expired and cannot be posted.' using errcode = 'P0001';
  end if;
  if v_d.state <> 'authorized' or v_d.authorized_version is distinct from v_d.version or v_d.authorization_method is null then
    raise exception 'The member has not approved this version of the draft.' using errcode = 'P0001';
  end if;
  if v_gig.status::text <> 'draft' then
    raise exception 'This gig is no longer a draft.' using errcode = 'P0001';
  end if;
  select * into v_profile from public.profiles where id = v_gig.poster_id;
  if not found or v_profile.onboarding_completed_at is null then
    raise exception 'The member has not finished setting up their profile.' using errcode = 'P0001';
  end if;
  if v_profile.suspended_at is not null then
    raise exception 'The member''s account is suspended, so this cannot be posted.' using errcode = 'P0001';
  end if;
  if v_profile.posting_restricted_at is not null then
    raise exception 'Posting is restricted for this member, so an administrator cannot post for them.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.service_categories c where c.name = v_gig.service_type and c.enabled) then
    raise exception 'This service is no longer available.' using errcode = 'P0001';
  end if;
  if v_gig.scheduled_at is null or v_gig.scheduled_at <= pg_catalog.now() then
    raise exception 'The date has passed or is missing. Revise the draft with a future date, which needs approval again.' using errcode = 'P0001';
  end if;
  if pg_catalog.cardinality(v_gig.payment_methods) = 0 then
    raise exception 'Choose at least one payment method. This needs approval again.' using errcode = 'P0001';
  end if;
  perform pg_catalog.set_config('esg.assisted_admin', v_admin::text, true);
  update public.gigs set status = 'active' where id = p_gig_id;
  perform pg_catalog.set_config('esg.assisted_admin', '', true);
  perform esg_private.notify_template(v_gig.poster_id, p_gig_id, 'assisted_draft_published', pg_catalog.jsonb_build_object('title', v_gig.title));
  perform esg_private.admin_log('assisted_draft_publish', 'gig', p_gig_id::text, pg_catalog.jsonb_build_object('version', v_d.version, 'method', v_d.authorization_method));
end;
$$;

create or replace function esg_private.process_assisted_drafts() returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select d.gig_id, g.poster_id, g.title from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
           where d.state = 'pending' and d.reminder_sent_at is null and d.pending_since <= pg_catalog.now() - interval '7 days'
             and d.pending_since > pg_catalog.now() - interval '30 days' for update of d skip locked loop
    update public.assisted_drafts set reminder_sent_at = pg_catalog.now() where gig_id = r.gig_id;
    insert into public.assisted_draft_events (gig_id, event) values (r.gig_id, 'reminder_sent');
    perform esg_private.notify_template(r.poster_id, r.gig_id, 'assisted_draft_reminder', pg_catalog.jsonb_build_object('title', r.title));
  end loop;
  for r in select d.gig_id, g.poster_id, g.title from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
           where d.state in ('pending', 'authorized') and d.pending_since <= pg_catalog.now() - interval '30 days' for update of d skip locked loop
    update public.assisted_drafts set state = 'expired' where gig_id = r.gig_id;
    insert into public.assisted_draft_events (gig_id, event) values (r.gig_id, 'expired');
    perform esg_private.notify_template(r.poster_id, r.gig_id, 'assisted_draft_expired', pg_catalog.jsonb_build_object('title', r.title));
  end loop;
end;
$$;

drop function public.admin_notifications(text, text, text, integer, integer);

create function public.admin_notifications(p_source text default null, p_read text default null, p_query text default null,
  p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, recipient_id uuid, recipient_reference text, recipient_username text, type text, message text, gig_id uuid, gig_reference text, announcement_id uuid,
  read boolean, created_at timestamptz, template_key text, template_version integer, total_count bigint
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
  select n.id, n.recipient_id, (select r.reference from public.admin_references r where r.kind = 'user' and r.entity_id = n.recipient_id), p.username, n.type, n.message, n.gig_id, (select r.reference from public.admin_references r where r.kind = 'gig' and r.entity_id = n.gig_id), n.announcement_id, n.read, n.created_at, n.template_key, n.template_version,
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

revoke execute on function
  public.admin_notice_templates(), public.admin_save_notice_template(text, text, integer, text),
  public.admin_rollback_notice_template(text, integer, integer, text), public.admin_notifications(text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function
  public.admin_notice_templates(), public.admin_save_notice_template(text, text, integer, text),
  public.admin_rollback_notice_template(text, integer, integer, text), public.admin_notifications(text, text, text, integer, integer)
  to authenticated;

commit;
