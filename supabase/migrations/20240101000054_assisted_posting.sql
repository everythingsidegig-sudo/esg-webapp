-- ESG-OPS-001 v2.1 section 9: admin-assisted posting.
--
-- An administrator can prepare a PRIVATE DRAFT on behalf of an existing member who cannot do it themselves. The member
-- stays the owner (poster_id is the member; the administrator is recorded separately). Nothing is public until:
--   * the member publishes it themselves, or
--   * the member authorizes ESG to publish (in the app), or support records a verified authorization (phone, email,
--     support ticket, in person) with a reference, and an administrator then publishes it.
-- Authorization belongs to ONE version of the draft. Any change by the administrator makes a new version, withdraws the
-- authorization and asks the member to review again. An unanswered notice is never consent.
--
-- The publish gate runs in the database every time: right version, authorization for that version, not expired,
-- member exists and finished setup, member not restricted or suspended (triggers from migration 53 also apply),
-- service still available, a future date, at least one payment method. An administrator cannot publish for a member
-- who is restricted, whatever the path.
--
-- Timing: pending drafts get ONE reminder after 7 days and expire after 30 days; expired drafts can never be
-- published (checked from the clock at publish time, so it does not depend on a job). The reminder and expiry notices
-- are sent by a function that runs hourly if the pg_cron extension is enabled in your Supabase project, and is also run
-- whenever an administrator opens the assisted-drafts list or a member opens their draft.
--
-- Not here: email (the app has no email delivery record yet, so notices are in-app), map coordinates and a private
-- address on assisted drafts (the member can add them by reposting), and tags.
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

create table public.assisted_drafts (
  gig_id uuid primary key references public.gigs(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  version integer not null default 1,
  state text not null default 'pending' check (state in ('pending', 'authorized', 'rejected', 'expired', 'published')),
  pending_since timestamptz not null default now(),
  reminder_sent_at timestamptz,
  authorized_at timestamptz,
  authorized_version integer,
  authorization_method text check (authorization_method is null or authorization_method in ('poster_in_app', 'phone', 'email', 'support_ticket', 'in_person')),
  authorization_reference text,
  authorization_recorded_by uuid references public.profiles(id),
  published_at timestamptz,
  published_by_admin uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (state <> 'authorized' or (authorized_version is not null and authorization_method is not null))
);
create index on public.assisted_drafts (state, pending_since);
alter table public.assisted_drafts enable row level security;
revoke all on public.assisted_drafts from anon, authenticated;

create table public.assisted_draft_events (
  id bigint generated always as identity primary key,
  gig_id uuid not null references public.gigs(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  event text not null check (char_length(event) between 1 and 40),
  version integer,
  note text check (note is null or char_length(note) <= 2000),
  created_at timestamptz not null default now()
);
create index on public.assisted_draft_events (gig_id, created_at);
alter table public.assisted_draft_events enable row level security;
revoke all on public.assisted_draft_events from anon, authenticated;
create trigger trg_assisted_draft_events_append_only before update or delete on public.assisted_draft_events
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_assisted_draft_events_no_truncate before truncate on public.assisted_draft_events
  for each statement execute function esg_private.refuse_audit_change();

-- ---------------------------------------------------------------------------
-- Time rules (one place)
-- ---------------------------------------------------------------------------
create function esg_private.assisted_effective_state(p_state text, p_pending_since timestamptz) returns text
language sql stable set search_path = '' as $$
  select case when p_state in ('pending', 'authorized') and p_pending_since <= pg_catalog.now() - interval '30 days' then 'expired' else p_state end;
$$;

-- Reminders and expiry. Safe to run any number of times: each event happens once.
create function esg_private.process_assisted_drafts() returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select d.gig_id, g.poster_id, g.title from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
           where d.state = 'pending' and d.reminder_sent_at is null and d.pending_since <= pg_catalog.now() - interval '7 days'
             and d.pending_since > pg_catalog.now() - interval '30 days' for update of d skip locked loop
    update public.assisted_drafts set reminder_sent_at = pg_catalog.now() where gig_id = r.gig_id;
    insert into public.assisted_draft_events (gig_id, event) values (r.gig_id, 'reminder_sent');
    insert into public.notifications (recipient_id, gig_id, type, message)
      values (r.poster_id, r.gig_id, 'assisted_draft_reminder', 'Reminder from ESG: please review the gig prepared for you, "' || r.title || '". It will expire if it is not reviewed.');
  end loop;
  for r in select d.gig_id, g.poster_id, g.title from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
           where d.state in ('pending', 'authorized') and d.pending_since <= pg_catalog.now() - interval '30 days' for update of d skip locked loop
    update public.assisted_drafts set state = 'expired' where gig_id = r.gig_id;
    insert into public.assisted_draft_events (gig_id, event) values (r.gig_id, 'expired');
    insert into public.notifications (recipient_id, gig_id, type, message)
      values (r.poster_id, r.gig_id, 'assisted_draft_expired', 'Notice from ESG: the gig prepared for you, "' || r.title || '", expired and was not posted.');
  end loop;
end;
$$;
revoke execute on function esg_private.process_assisted_drafts() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('esg-assisted-drafts', '17 * * * *', 'select esg_private.process_assisted_drafts()');
  else
    raise notice 'pg_cron is not enabled: reminders and expiry notices are sent when an administrator or the member opens the draft. Enable pg_cron and re-run the cron.schedule line for hourly processing.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Database rules on the gig itself
-- ---------------------------------------------------------------------------
-- A rejected or expired assisted draft cannot be published or sent to helpers, by anyone, until it is revised.
create function esg_private.enforce_assisted_publish() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v public.assisted_drafts;
begin
  if new.status::text not in ('active', 'saved_non_public') or old.status::text <> 'draft' then return new; end if;
  select * into v from public.assisted_drafts where gig_id = new.id;
  if not found or v.state = 'published' then return new; end if;
  if esg_private.assisted_effective_state(v.state, v.pending_since) = 'expired' then
    raise exception 'This draft expired and cannot be posted.' using errcode = 'P0001';
  end if;
  if v.state = 'rejected' then
    raise exception 'This draft was sent back for changes and cannot be posted yet.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function esg_private.enforce_assisted_publish() from public, anon, authenticated;
create trigger trg_enforce_assisted_publish before update of status on public.gigs
  for each row execute function esg_private.enforce_assisted_publish();

-- When the draft goes live (by the member or by an administrator), record who and when.
create function esg_private.mark_assisted_published() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := nullif(pg_catalog.current_setting('esg.assisted_admin', true), '')::uuid;
begin
  if new.status::text not in ('active', 'saved_non_public') or old.status::text <> 'draft' then return new; end if;
  update public.assisted_drafts set state = 'published', published_at = pg_catalog.now(), published_by_admin = v_admin
    where gig_id = new.id and state in ('pending', 'authorized');
  if found then
    insert into public.assisted_draft_events (gig_id, actor_id, event, version)
      select new.id, coalesce(v_admin, new.poster_id), case when v_admin is null then 'published_by_poster' else 'published_by_admin' end, d.version
      from public.assisted_drafts d where d.gig_id = new.id;
  end if;
  return new;
end;
$$;
revoke execute on function esg_private.mark_assisted_published() from public, anon, authenticated;
create trigger trg_mark_assisted_published after update of status on public.gigs
  for each row execute function esg_private.mark_assisted_published();

-- ---------------------------------------------------------------------------
-- Administrator commands
-- ---------------------------------------------------------------------------
create function esg_private.assisted_fields_problem(p_service_type text, p_title text, p_description text, p_amount numeric,
  p_price_type text, p_location_text text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.service_categories c where c.name = p_service_type and c.enabled) then
    return 'Choose a service that is currently available.'; end if;
  if p_title is null or pg_catalog.length(pg_catalog.btrim(p_title)) not between 1 and 120 then
    return 'Enter a title of 1-120 characters.'; end if;
  if p_description is null or pg_catalog.length(pg_catalog.btrim(p_description)) not between 1 and 100 then
    return 'Enter a description of 1-100 characters.'; end if;
  if p_amount is null or not (p_amount > 0 and p_amount <= 9999999999.99) or p_amount <> pg_catalog.round(p_amount, 2) then
    return 'Enter a positive amount with at most two decimal places.'; end if;
  if p_price_type is null or p_price_type not in ('fixed', 'negotiable') then
    return 'Choose fixed or negotiable pricing.'; end if;
  if p_location_text is null or pg_catalog.length(pg_catalog.btrim(p_location_text)) not between 1 and 200 then
    return 'Enter a general area of 1-200 characters.'; end if;
  return null;
end;
$$;
revoke execute on function esg_private.assisted_fields_problem(text, text, text, numeric, text, text) from public, anon, authenticated;

create function public.admin_create_assisted_draft(p_request_id uuid, p_poster_id uuid, p_service_type text, p_title text,
  p_description text, p_amount numeric, p_price_type text, p_scheduled_at timestamptz, p_location_text text,
  p_payment_methods text[], p_verification text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_problem text;
  v_gig public.gigs;
  v_verification text := pg_catalog.btrim(coalesce(p_verification, ''));
begin
  v_admin := esg_private.require_admin();
  if p_request_id is null then
    raise exception 'Missing request id.' using errcode = '22023';
  end if;
  select * into v_gig from public.gigs where poster_id = p_poster_id and creation_request_id = p_request_id;
  if found then
    return v_gig.id;
  end if;
  if pg_catalog.char_length(v_verification) < 5 or pg_catalog.char_length(v_verification) > 1000 then
    raise exception 'Write how you verified who is asking and that this suits them (5 to 1000 characters).' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_poster_id and p.onboarding_completed_at is not null) then
    raise exception 'That member has not finished setting up their profile, so a gig cannot be prepared for them.' using errcode = 'P0001';
  end if;
  v_problem := esg_private.assisted_fields_problem(p_service_type, p_title, p_description, p_amount, p_price_type, p_location_text);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if p_scheduled_at is not null and (not pg_catalog.isfinite(p_scheduled_at) or p_scheduled_at <= pg_catalog.now()) then
    raise exception 'Pick a future date and time.' using errcode = '22023';
  end if;
  insert into public.gigs (poster_id, creation_request_id, service_type, title, description, amount, price_type, scheduled_at,
    location_text, status, payment_methods)
  values (p_poster_id, p_request_id, p_service_type, pg_catalog.btrim(p_title), pg_catalog.btrim(p_description), p_amount,
    p_price_type::public.price_type, p_scheduled_at, pg_catalog.btrim(p_location_text), 'draft'::public.gig_status,
    esg_private.clean_payment_methods(coalesce(p_payment_methods, '{}'::text[])))
  returning * into v_gig;
  insert into public.assisted_drafts (gig_id, created_by) values (v_gig.id, v_admin);
  insert into public.assisted_draft_events (gig_id, actor_id, event, version, note) values (v_gig.id, v_admin, 'created', 1, v_verification);
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (p_poster_id, v_gig.id, 'assisted_draft_ready', 'ESG support prepared a gig for you: "' || v_gig.title || '". Open it to review. Nothing is posted until you approve it.');
  perform esg_private.admin_log('assisted_draft_create', 'gig', v_gig.id::text, pg_catalog.jsonb_build_object('poster_id', p_poster_id));
  return v_gig.id;
end;
$$;

create function public.admin_update_assisted_draft(p_gig_id uuid, p_expected_version integer, p_service_type text, p_title text,
  p_description text, p_amount numeric, p_price_type text, p_scheduled_at timestamptz, p_location_text text,
  p_payment_methods text[], p_note text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_d public.assisted_drafts;
  v_gig public.gigs;
  v_problem text;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
begin
  v_admin := esg_private.require_admin();
  select * into v_d from public.assisted_drafts where gig_id = p_gig_id for update;
  if not found then
    raise exception 'Draft not found' using errcode = 'P0002';
  end if;
  if v_d.version is distinct from p_expected_version then
    raise exception 'This draft was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if esg_private.assisted_effective_state(v_d.state, v_d.pending_since) in ('expired', 'published') then
    raise exception 'This draft is closed and cannot be edited.' using errcode = 'P0001';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if v_gig.status::text <> 'draft' then
    raise exception 'This gig is no longer a draft.' using errcode = 'P0001';
  end if;
  v_problem := esg_private.assisted_fields_problem(p_service_type, p_title, p_description, p_amount, p_price_type, p_location_text);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if p_scheduled_at is not null and (not pg_catalog.isfinite(p_scheduled_at) or p_scheduled_at <= pg_catalog.now()) then
    raise exception 'Pick a future date and time.' using errcode = '22023';
  end if;
  update public.gigs set service_type = p_service_type, title = pg_catalog.btrim(p_title), description = pg_catalog.btrim(p_description),
    amount = p_amount, price_type = p_price_type::public.price_type, scheduled_at = p_scheduled_at,
    location_text = pg_catalog.btrim(p_location_text), payment_methods = esg_private.clean_payment_methods(coalesce(p_payment_methods, '{}'::text[]))
    where id = p_gig_id;
  -- A new version: any earlier approval no longer applies, and the member reviews again from today.
  update public.assisted_drafts set version = version + 1, state = 'pending', pending_since = pg_catalog.now(), reminder_sent_at = null,
    authorized_at = null, authorized_version = null, authorization_method = null, authorization_reference = null, authorization_recorded_by = null
    where gig_id = p_gig_id;
  insert into public.assisted_draft_events (gig_id, actor_id, event, version, note) values (p_gig_id, v_admin, 'revised', v_d.version + 1, v_note);
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (v_gig.poster_id, p_gig_id, 'assisted_draft_ready', 'ESG support updated the gig prepared for you: "' || pg_catalog.btrim(p_title) || '". Please review it again. Nothing is posted until you approve it.');
  perform esg_private.admin_log('assisted_draft_update', 'gig', p_gig_id::text, pg_catalog.jsonb_build_object('version', v_d.version + 1));
  return v_d.version + 1;
end;
$$;

-- Support has verified the member's approval outside the app. Tied to the version the administrator was looking at.
create function public.admin_record_authorization(p_gig_id uuid, p_expected_version integer, p_method text, p_reference text, p_verified boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid;
  v_d public.assisted_drafts;
  v_reference text := pg_catalog.btrim(coalesce(p_reference, ''));
begin
  v_admin := esg_private.require_admin();
  if p_method is null or p_method not in ('phone', 'email', 'support_ticket', 'in_person') then
    raise exception 'Choose how the member approved.' using errcode = '22023';
  end if;
  if p_verified is distinct from true then
    raise exception 'Confirm that you verified who approved it.' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reference) < 5 or pg_catalog.char_length(v_reference) > 500 then
    raise exception 'Write the reference for this approval (a ticket number, or the date and what was said).' using errcode = '22023';
  end if;
  select * into v_d from public.assisted_drafts where gig_id = p_gig_id for update;
  if not found then
    raise exception 'Draft not found' using errcode = 'P0002';
  end if;
  if v_d.version is distinct from p_expected_version then
    raise exception 'This draft was changed by someone else. Reload and try again.' using errcode = 'P0001';
  end if;
  if esg_private.assisted_effective_state(v_d.state, v_d.pending_since) <> 'pending' then
    raise exception 'Only a draft waiting for review can be approved.' using errcode = 'P0001';
  end if;
  update public.assisted_drafts set state = 'authorized', authorized_at = pg_catalog.now(), authorized_version = v_d.version,
    authorization_method = p_method, authorization_reference = v_reference, authorization_recorded_by = v_admin where gig_id = p_gig_id;
  insert into public.assisted_draft_events (gig_id, actor_id, event, version, note)
    values (p_gig_id, v_admin, 'authorization_recorded', v_d.version, p_method || ': ' || v_reference);
  perform esg_private.admin_log('assisted_draft_authorization', 'gig', p_gig_id::text, pg_catalog.jsonb_build_object('method', p_method, 'version', v_d.version));
end;
$$;

create function public.admin_publish_assisted_draft(p_gig_id uuid, p_expected_version integer)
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
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (v_gig.poster_id, p_gig_id, 'assisted_draft_published', 'Notice from ESG: your gig "' || v_gig.title || '" was posted, as you approved.');
  perform esg_private.admin_log('assisted_draft_publish', 'gig', p_gig_id::text, pg_catalog.jsonb_build_object('version', v_d.version, 'method', v_d.authorization_method));
end;
$$;

create function public.admin_assisted_drafts(p_state text default null, p_limit integer default 25, p_offset integer default 0)
returns table (gig_id uuid, title text, poster_id uuid, poster_username text, state text, version integer, pending_since timestamptz,
  created_by_username text, total_count bigint)
language plpgsql security definer set search_path = '' as $$
begin
  perform esg_private.require_admin();
  perform esg_private.process_assisted_drafts();
  p_limit := least(greatest(coalesce(p_limit, 25), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  perform esg_private.admin_log('assisted_drafts_list', 'gig', null, pg_catalog.jsonb_build_object('state', nullif(p_state, '')));
  return query
  select d.gig_id, g.title, g.poster_id, pp.username, esg_private.assisted_effective_state(d.state, d.pending_since), d.version,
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

create function public.admin_assisted_draft(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  perform esg_private.process_assisted_drafts();
  select pg_catalog.jsonb_build_object(
      'gig_id', g.id, 'status', g.status, 'service_type', g.service_type, 'title', g.title, 'description', g.description,
      'amount', g.amount, 'price_type', g.price_type, 'scheduled_at', g.scheduled_at, 'location_text', g.location_text,
      'payment_methods', g.payment_methods, 'poster', pg_catalog.jsonb_build_object('id', g.poster_id, 'username', pp.username),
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

-- ---------------------------------------------------------------------------
-- The member
-- ---------------------------------------------------------------------------
create function public.my_assisted_draft(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform esg_private.process_assisted_drafts();
  select pg_catalog.jsonb_build_object('state', esg_private.assisted_effective_state(d.state, d.pending_since), 'version', d.version,
      'expires_at', d.pending_since + interval '30 days')
    into v_result
  from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
  where d.gig_id = p_gig_id and g.poster_id = auth.uid();
  return v_result;
end;
$$;

create function public.authorize_assisted_publish(p_gig_id uuid, p_version integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d public.assisted_drafts;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select d.* into v_d from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
    where d.gig_id = p_gig_id and g.poster_id = auth.uid() for update of d;
  if not found then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_d.version is distinct from p_version then
    raise exception 'ESG support changed this draft. Please read it again before approving.' using errcode = 'P0001';
  end if;
  if esg_private.assisted_effective_state(v_d.state, v_d.pending_since) <> 'pending' then
    raise exception 'This draft is not waiting for your approval.' using errcode = 'P0001';
  end if;
  update public.assisted_drafts set state = 'authorized', authorized_at = pg_catalog.now(), authorized_version = v_d.version,
    authorization_method = 'poster_in_app', authorization_reference = 'Approved in the app', authorization_recorded_by = null where gig_id = p_gig_id;
  insert into public.assisted_draft_events (gig_id, actor_id, event, version, note) values (p_gig_id, auth.uid(), 'authorized_by_poster', v_d.version, null);
end;
$$;

create function public.reject_assisted_draft(p_gig_id uuid, p_version integer, p_comment text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d public.assisted_drafts;
  v_comment text := nullif(pg_catalog.btrim(coalesce(p_comment, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if v_comment is not null and pg_catalog.char_length(v_comment) > 500 then
    raise exception 'Keep your comment to 500 characters.' using errcode = 'P0001';
  end if;
  select d.* into v_d from public.assisted_drafts d join public.gigs g on g.id = d.gig_id
    where d.gig_id = p_gig_id and g.poster_id = auth.uid() for update of d;
  if not found then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_d.version is distinct from p_version then
    raise exception 'ESG support changed this draft. Please read it again.' using errcode = 'P0001';
  end if;
  if esg_private.assisted_effective_state(v_d.state, v_d.pending_since) not in ('pending', 'authorized') then
    raise exception 'This draft can no longer be changed.' using errcode = 'P0001';
  end if;
  update public.assisted_drafts set state = 'rejected', authorized_at = null, authorized_version = null, authorization_method = null,
    authorization_reference = null, authorization_recorded_by = null where gig_id = p_gig_id;
  insert into public.assisted_draft_events (gig_id, actor_id, event, version, note) values (p_gig_id, auth.uid(), 'rejected_by_poster', v_d.version, v_comment);
end;
$$;

revoke execute on function
  public.admin_create_assisted_draft(uuid, uuid, text, text, text, numeric, text, timestamptz, text, text[], text),
  public.admin_update_assisted_draft(uuid, integer, text, text, text, numeric, text, timestamptz, text, text[], text),
  public.admin_record_authorization(uuid, integer, text, text, boolean),
  public.admin_publish_assisted_draft(uuid, integer),
  public.admin_assisted_drafts(text, integer, integer),
  public.admin_assisted_draft(uuid),
  public.my_assisted_draft(uuid),
  public.authorize_assisted_publish(uuid, integer),
  public.reject_assisted_draft(uuid, integer, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_create_assisted_draft(uuid, uuid, text, text, text, numeric, text, timestamptz, text, text[], text),
  public.admin_update_assisted_draft(uuid, integer, text, text, text, numeric, text, timestamptz, text, text[], text),
  public.admin_record_authorization(uuid, integer, text, text, boolean),
  public.admin_publish_assisted_draft(uuid, integer),
  public.admin_assisted_drafts(text, integer, integer),
  public.admin_assisted_draft(uuid),
  public.my_assisted_draft(uuid),
  public.authorize_assisted_publish(uuid, integer),
  public.reject_assisted_draft(uuid, integer, text)
  to authenticated;

commit;
