-- ESG-OPS-001 v2.1 sections 5.2 and 6.2.
--   * Edit a member's profile, but only a short approved list of fields: phone, the "Other" skill text, the "Other"
--     service text, and removing the profile photo. Username and email are identity (not editable here: they follow
--     the supported verification flow). Every edit needs a written reason, is checked against the value the screen
--     showed (refused if someone changed it meanwhile), is recorded with REDACTED before/after values in an
--     append-only table and the audit log, and the member gets an in-app notice.
--   * Cancel or force-close a gig that is open or underway (saved for a helper, active, in progress, awaiting
--     payment) through the status change only: nothing is deleted, claims and chats stay. Refused for finished,
--     already cancelled and disputed gigs (a dispute has its own resolution path). Pending offers are declined; the
--     poster, the selected helper, the requested helper and the people with a pending offer are told.
-- Reasons are 5 to 1000 characters.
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

create table public.admin_profile_edits (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  user_id uuid references public.profiles(id) on delete set null,
  field text not null check (field in ('phone', 'skills_other_text', 'services_other_text', 'photo_url')),
  before_redacted text not null,
  after_redacted text not null,
  reason text not null check (char_length(reason) between 5 and 1000),
  created_at timestamptz not null default now()
);
create index on public.admin_profile_edits (user_id, created_at desc);
alter table public.admin_profile_edits enable row level security;
revoke all on public.admin_profile_edits from anon, authenticated;
create trigger trg_admin_profile_edits_append_only before update or delete on public.admin_profile_edits
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_profile_edits_no_truncate before truncate on public.admin_profile_edits
  for each statement execute function esg_private.refuse_audit_change();

-- What the history may show of a value: the last two digits of a phone, the length of a text, whether a photo exists.
create function esg_private.redact_profile_value(p_field text, p_value text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_value is null then '[empty]'
    when p_field = 'phone' then '••••••••' || pg_catalog.right(p_value, 2)
    when p_field = 'photo_url' then '[photo]'
    else '[' || pg_catalog.char_length(p_value)::text || ' characters]'
  end;
$$;
revoke execute on function esg_private.redact_profile_value(text, text) from public, anon, authenticated;

-- The editable fields as they are now, and past edits (redacted). Opening it is logged: it shows private data.
create function public.admin_profile_fields(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'phone', p.phone, 'skills_other_text', p.skills_other_text, 'services_other_text', p.services_other_text,
      'has_photo', p.photo_url is not null,
      'skills_has_other', p.skills ? 'Other', 'services_has_other', p.services ? 'Other',
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('field', e.field, 'before', e.before_redacted, 'after', e.after_redacted,
          'reason', e.reason, 'admin', (select x.username from public.profiles x where x.id = e.admin_id), 'created_at', e.created_at)
          order by e.created_at desc, e.id desc)
        from public.admin_profile_edits e where e.user_id = p.id), '[]'::jsonb))
    into v_result
  from public.profiles p where p.id = p_user_id;
  if v_result is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  perform esg_private.admin_log('profile_fields_view', 'user', p_user_id::text);
  return v_result;
end;
$$;

-- p_was_value is the value the screen showed (null = empty); the edit is refused if it is not the stored one.
-- p_new_value null clears the field; for photo_url that is the only change allowed.
create function public.admin_edit_profile_field(p_user_id uuid, p_field text, p_new_value text, p_was_value text, p_reason text)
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
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (p_user_id, null, 'profile_edited', 'Notice from ESG: your ' || v_label || ' was ' || case when v_new is null then 'removed' else 'updated' end || ' by support. Reason: ' || v_reason);
  perform esg_private.admin_log('profile_edit', 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('field', p_field, 'before', esg_private.redact_profile_value(p_field, v_current),
      'after', esg_private.redact_profile_value(p_field, v_new), 'reason', v_reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- Cancel / force-close a gig
-- ---------------------------------------------------------------------------
alter table public.admin_action_events drop constraint admin_action_events_action_check;
alter table public.admin_action_events add constraint admin_action_events_action_check
  check (action in ('restrict_posting', 'restore_posting', 'suspend', 'reactivate', 'hide_gig', 'unhide_gig', 'cancel_gig'));

-- The gig controls now also say the status, so the screen knows whether cancelling is possible.
create or replace function public.admin_gig_controls(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object('hidden_at', g.hidden_at, 'status', g.status::text,
      'can_cancel', g.status::text in ('saved_non_public', 'active', 'in_progress', 'awaiting_payment')
                    and not exists (select 1 from public.disputes d where d.gig_id = g.id),
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('action', e.action, 'reason', e.reason,
          'admin', (select x.username from public.profiles x where x.id = e.admin_id), 'created_at', e.created_at) order by e.created_at desc, e.id desc)
        from public.admin_action_events e where e.target_gig_id = g.id), '[]'::jsonb))
    into v_result
  from public.gigs g where g.id = p_gig_id;
  if v_result is null then
    raise exception 'Gig not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

create function public.admin_cancel_gig(p_gig_id uuid, p_was_status text, p_reason text) returns void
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
    insert into public.notifications (recipient_id, gig_id, type, message)
      values (v_person, p_gig_id, 'gig_cancelled_by_admin',
        'Notice from ESG: the gig "' || v_gig.title || '" was cancelled by ESG. Reason: ' || v_reason);
  end loop;
  perform esg_private.admin_log('gig_cancel', 'gig', p_gig_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason, 'was_status', v_gig.status::text));
end;
$$;

revoke execute on function
  public.admin_profile_fields(uuid), public.admin_edit_profile_field(uuid, text, text, text, text),
  public.admin_gig_controls(uuid), public.admin_cancel_gig(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_profile_fields(uuid), public.admin_edit_profile_field(uuid, text, text, text, text),
  public.admin_gig_controls(uuid), public.admin_cancel_gig(uuid, text, text)
  to authenticated;

commit;
