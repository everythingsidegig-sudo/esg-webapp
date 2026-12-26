-- ESG-OPS-001 v2.1 sections 5.2, 5.3 and 6.2: write actions.
--   * Posting restriction (Allowed / Restricted): a restricted member can save drafts but cannot publish or send a
--     gig to a helper. Checked in the database at the moment of publishing, so no screen, retry or old app can skip it.
--     It does NOT touch existing gigs, browsing, offers, chats or accepted gigs.
--   * Suspension: a suspended member cannot publish gigs, send offers or send messages. Their existing gigs are not
--     changed (hide a gig separately). Administrators cannot be suspended here.
--   * Hide from discovery: a hidden gig disappears from browse and search for everyone except the people on it, and
--     gets no new offers. Nothing is deleted; participants keep full access.
-- Each action needs a written reason, is checked against the state the administrator saw (a stale screen is refused),
-- records who did it in an append-only history, writes the admin audit log, and sends the affected member an in-app
-- notice. Email is not sent: the app has no email delivery record yet. A failed notice cannot undo the action: it is
-- written in the same step, and there is nothing outside the database that can fail.
-- The dashboard "Suspended" figure now counts real suspensions.
-- NOT here: edit profile fields, cancel / force-close a gig, and eligible account deletion.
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

alter table public.profiles add column posting_restricted_at timestamptz;
alter table public.profiles add column suspended_at timestamptz;
alter table public.gigs add column hidden_at timestamptz;

create table public.admin_action_events (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  target_type text not null check (target_type in ('user', 'gig')),
  target_user_id uuid references public.profiles(id) on delete set null,
  target_gig_id uuid references public.gigs(id) on delete set null,
  action text not null check (action in ('restrict_posting', 'restore_posting', 'suspend', 'reactivate', 'hide_gig', 'unhide_gig')),
  reason text not null check (char_length(reason) between 5 and 1000),
  created_at timestamptz not null default now()
);
create index on public.admin_action_events (target_user_id, created_at desc);
create index on public.admin_action_events (target_gig_id, created_at desc);
alter table public.admin_action_events enable row level security;
revoke all on public.admin_action_events from anon, authenticated;
create trigger trg_admin_action_events_append_only before update or delete on public.admin_action_events
  for each row execute function esg_private.refuse_audit_change();
create trigger trg_admin_action_events_no_truncate before truncate on public.admin_action_events
  for each statement execute function esg_private.refuse_audit_change();

-- ---------------------------------------------------------------------------
-- Enforcement, in the database
-- ---------------------------------------------------------------------------
create function esg_private.enforce_poster_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_restricted timestamptz;
  v_suspended timestamptz;
begin
  -- Only the moment a gig becomes public or is sent to a helper. Drafts and every later step are untouched.
  if new.status::text not in ('active', 'saved_non_public') then return new; end if;
  if tg_op = 'UPDATE' and old.status = new.status then return new; end if;
  -- A helper accepting a request the poster sent earlier is not new posting.
  if tg_op = 'UPDATE' and old.status::text = 'saved_non_public' and new.selected_provider_id is not null then return new; end if;
  select p.posting_restricted_at, p.suspended_at into v_restricted, v_suspended from public.profiles p where p.id = new.poster_id;
  if v_suspended is not null then
    raise exception 'Your account is suspended. Please contact ESG support.' using errcode = 'P0001';
  end if;
  if v_restricted is not null then
    raise exception 'Posting is paused on your account. You can save drafts. Please contact ESG support.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function esg_private.enforce_poster_rules() from public, anon, authenticated;
create trigger trg_enforce_poster_rules before insert or update of status on public.gigs
  for each row execute function esg_private.enforce_poster_rules();

create function esg_private.enforce_claim_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.provider_id and p.suspended_at is not null) then
    raise exception 'Your account is suspended. Please contact ESG support.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.gigs g where g.id = new.gig_id and g.hidden_at is not null) then
    raise exception 'This gig is no longer available.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function esg_private.enforce_claim_rules() from public, anon, authenticated;
create trigger trg_enforce_claim_rules before insert on public.claims
  for each row execute function esg_private.enforce_claim_rules();

create function esg_private.enforce_chat_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.sender_id and p.suspended_at is not null) then
    raise exception 'Your account is suspended. Please contact ESG support.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function esg_private.enforce_chat_rules() from public, anon, authenticated;
create trigger trg_enforce_chat_rules before insert on public.chat_messages
  for each row execute function esg_private.enforce_chat_rules();

-- Hidden gigs leave browse and search (same rules as before, plus "not hidden"). People on the gig still see it
-- through the participants policy.
drop policy gigs_select on public.gigs;
create policy gigs_select on public.gigs for select to anon using (
  status = 'active' and selected_provider_id is null and requested_helper_id is null and hidden_at is null
);
drop policy gigs_select_discovery on public.gigs;
create policy gigs_select_discovery on public.gigs for select to authenticated using (
  status = 'active' and selected_provider_id is null and requested_helper_id is null and hidden_at is null
  and not esg_private.is_blocked(auth.uid(), poster_id)
);

-- ---------------------------------------------------------------------------
-- Administrator commands
-- ---------------------------------------------------------------------------
create function public.admin_user_controls(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object(
      'posting_restricted_at', p.posting_restricted_at, 'suspended_at', p.suspended_at,
      'is_admin', exists (select 1 from public.esg_admins a where a.user_id = p.id),
      'open_gigs', (select pg_catalog.count(*) from public.gigs g
                    where (g.poster_id = p.id or g.selected_provider_id = p.id)
                      and g.status::text in ('active', 'in_progress', 'awaiting_payment', 'disputed')),
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('action', e.action, 'reason', e.reason,
          'admin', (select x.username from public.profiles x where x.id = e.admin_id), 'created_at', e.created_at) order by e.created_at desc, e.id desc)
        from public.admin_action_events e where e.target_user_id = p.id), '[]'::jsonb))
    into v_result
  from public.profiles p where p.id = p_user_id;
  if v_result is null then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

create function public.admin_gig_controls(p_gig_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform esg_private.require_admin();
  select pg_catalog.jsonb_build_object('hidden_at', g.hidden_at,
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

create function public.admin_set_posting_restriction(p_user_id uuid, p_restricted boolean, p_was_restricted boolean, p_reason text)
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
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (p_user_id, null, case when p_restricted then 'posting_restricted' else 'posting_restored' end,
            case when p_restricted then 'Notice from ESG: Posting is paused on your account. You can still save drafts, browse and help on gigs. Reason: ' || v_reason
                 else 'Notice from ESG: Posting is restored on your account.' end);
  perform esg_private.admin_log(case when p_restricted then 'posting_restrict' else 'posting_restore' end, 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

create function public.admin_set_suspension(p_user_id uuid, p_suspended boolean, p_was_suspended boolean, p_reason text)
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
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (p_user_id, null, case when p_suspended then 'account_suspended' else 'account_reactivated' end,
            case when p_suspended then 'Notice from ESG: Your account is suspended. You cannot post gigs, send offers or send messages. Reason: ' || v_reason
                 else 'Notice from ESG: Your account is active again.' end);
  perform esg_private.admin_log(case when p_suspended then 'user_suspend' else 'user_reactivate' end, 'user', p_user_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

create function public.admin_set_gig_hidden(p_gig_id uuid, p_hidden boolean, p_was_hidden boolean, p_reason text)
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
  insert into public.notifications (recipient_id, gig_id, type, message)
    values (v_gig.poster_id, p_gig_id, case when p_hidden then 'gig_hidden' else 'gig_unhidden' end,
            case when p_hidden then 'Notice from ESG: Your gig "' || v_gig.title || '" was removed from browse and search. Reason: ' || v_reason
                 else 'Notice from ESG: Your gig "' || v_gig.title || '" is visible in browse and search again.' end);
  perform esg_private.admin_log(case when p_hidden then 'gig_hide' else 'gig_unhide' end, 'gig', p_gig_id::text,
    pg_catalog.jsonb_build_object('reason', v_reason));
end;
$$;

revoke execute on function
  public.admin_user_controls(uuid), public.admin_gig_controls(uuid),
  public.admin_set_posting_restriction(uuid, boolean, boolean, text),
  public.admin_set_suspension(uuid, boolean, boolean, text),
  public.admin_set_gig_hidden(uuid, boolean, boolean, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_user_controls(uuid), public.admin_gig_controls(uuid),
  public.admin_set_posting_restriction(uuid, boolean, boolean, text),
  public.admin_set_suspension(uuid, boolean, boolean, text),
  public.admin_set_gig_hidden(uuid, boolean, boolean, text)
  to authenticated;

-- Dashboard: the Suspended figure is now real (same function as migration 50, one line changed).
create or replace function public.admin_dashboard(p_period text default '7d', p_from date default null, p_to date default null,
  p_market text default 'all')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  v_users jsonb;
  v_gigs jsonb;
  v_flow jsonb;
  v_trend jsonb;
  v_finance jsonb;
begin
  perform esg_private.require_admin();
  select * into w from esg_private.admin_period(p_period, p_from, p_to, p_market);

  select pg_catalog.jsonb_build_object(
    'registered_total', (select pg_catalog.count(*) from public.profiles p
       where p_market = 'all' or esg_private.gig_market(p.public_lat, p.public_lng) = p_market),
    'new_in_period', (select pg_catalog.count(*) from public.profiles p
       where p.created_at >= w.start_at and p.created_at < w.stop_at
         and (p_market = 'all' or esg_private.gig_market(p.public_lat, p.public_lng) = p_market)),
    'active_in_period', (select pg_catalog.count(distinct a.user_id) from (
         select g.poster_id as user_id from public.gigs g where g.created_at >= w.start_at and g.created_at < w.stop_at
         union all select c.provider_id from public.claims c where c.created_at >= w.start_at and c.created_at < w.stop_at
         union all select m.sender_id from public.chat_messages m where m.created_at >= w.start_at and m.created_at < w.stop_at
       ) a join public.profiles p on p.id = a.user_id
       where p_market = 'all' or esg_private.gig_market(p.public_lat, p.public_lng) = p_market),
    'suspended', (select pg_catalog.count(*) from public.profiles p
       where p.suspended_at is not null and (p_market = 'all' or esg_private.gig_market(p.public_lat, p.public_lng) = p_market)))
  into v_users;

  select pg_catalog.jsonb_build_object(
    'posted', pg_catalog.count(*),
    'posted_public', pg_catalog.count(*) filter (where g.status <> 'saved_non_public' and g.requested_helper_id is null),
    'posted_direct', pg_catalog.count(*) filter (where g.status = 'saved_non_public' or g.requested_helper_id is not null),
    'fixed_price', pg_catalog.count(*) filter (where g.price_type = 'fixed'),
    'negotiable', pg_catalog.count(*) filter (where g.price_type = 'negotiable'),
    'by_status', coalesce((
      select pg_catalog.jsonb_object_agg(t.status, t.n) from (
        select h.status::text as status, pg_catalog.count(*) as n
        from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) h group by h.status) t), '{}'::jsonb)
  ) into v_gigs
  from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g;

  select pg_catalog.jsonb_build_object(
    'active_now', (select pg_catalog.count(*) from public.gigs g
       where g.status = 'active' and (p_market = 'all' or esg_private.gig_market(g.lat, g.lng) = p_market)),
    'in_progress_now', (select pg_catalog.count(*) from public.gigs g
       where g.status in ('in_progress', 'awaiting_payment') and (p_market = 'all' or esg_private.gig_market(g.lat, g.lng) = p_market)),
    'claims_in_period', (select pg_catalog.count(*) from public.claims c join public.gigs g on g.id = c.gig_id
       where c.created_at >= w.start_at and c.created_at < w.stop_at
         and (p_market = 'all' or esg_private.gig_market(g.lat, g.lng) = p_market)),
    'disputes_opened_in_period', (select pg_catalog.count(*) from public.disputes d join public.gigs g on g.id = d.gig_id
       where d.created_at >= w.start_at and d.created_at < w.stop_at
         and (p_market = 'all' or esg_private.gig_market(g.lat, g.lng) = p_market)),
    'cohort_claimed', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
       where exists (select 1 from public.claims c where c.gig_id = g.id)),
    'cohort_claims', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
       join public.claims c on c.gig_id = g.id),
    'cohort_matched_now', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
       where g.selected_provider_id is not null),
    -- Approximate: a helper who left clears the selection, but leaves a withdrawn / removed timestamp behind.
    'cohort_ever_matched', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
       where g.selected_provider_id is not null or g.helper_removed_at is not null or g.helper_withdrawn_at is not null),
    'cohort_with_dispute', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
       where exists (select 1 from public.disputes d where d.gig_id = g.id)),
    'first_claim_seconds_median', (select pg_catalog.percentile_cont(0.5) within group (order by t.secs) from (
         select extract(epoch from (pg_catalog.min(c.created_at) - g.created_at)) as secs
         from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g join public.claims c on c.gig_id = g.id
         group by g.id, g.created_at) t),
    'first_claim_seconds_average', (select pg_catalog.avg(t.secs) from (
         select extract(epoch from (pg_catalog.min(c.created_at) - g.created_at)) as secs
         from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g join public.claims c on c.gig_id = g.id
         group by g.id, g.created_at) t)
  ) into v_flow;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date', d.day, 'gigs', coalesce(g.n, 0), 'claims', coalesce(c.n, 0))
    order by d.day), '[]'::jsonb) into v_trend
  from (select x::date as day from pg_catalog.generate_series(w.start_date::timestamp, w.end_date::timestamp, interval '1 day') x) d
  left join (select (cg.created_at at time zone w.tz)::date as day, pg_catalog.count(*) as n
             from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) cg group by 1) g on g.day = d.day
  left join (select (cl.created_at at time zone w.tz)::date as day, pg_catalog.count(*) as n
             from public.claims cl join public.gigs gg on gg.id = cl.gig_id
             where cl.created_at >= w.start_at and cl.created_at < w.stop_at
               and (p_market = 'all' or esg_private.gig_market(gg.lat, gg.lng) = p_market)
             group by 1) c on c.day = d.day;

  -- Value of the gigs posted in the period, per market. Never summed across currencies. Self-reported payments are
  -- unverified; a gig with no report is not a zero payment, so reports are counted separately.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f) order by f.market), '[]'::jsonb) into v_finance from (
    select esg_private.gig_market(g.lat, g.lng) as market,
           case esg_private.gig_market(g.lat, g.lng) when 'edmonton' then 'CAD' when 'bay_area' then 'USD' else null end as currency,
           pg_catalog.count(*) as posted,
           pg_catalog.sum(g.amount) as posted_total,
           pg_catalog.count(*) filter (where g.selected_provider_id is not null and g.agreed_amount is not null) as agreed,
           pg_catalog.sum(g.agreed_amount) filter (where g.selected_provider_id is not null) as agreed_total,
           pg_catalog.count(g.amount_paid) as paid_reports,
           pg_catalog.sum(g.amount_paid) as paid_total,
           pg_catalog.count(g.amount_received) as received_reports,
           pg_catalog.sum(g.amount_received) as received_total
    from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
    group by 1, 2) f;

  perform esg_private.admin_log('dashboard_view', 'dashboard', null,
    pg_catalog.jsonb_build_object('period', p_period, 'market', p_market, 'from', w.start_date, 'to', w.end_date));

  return pg_catalog.jsonb_build_object(
    'basis', pg_catalog.jsonb_build_object('timezone', w.tz, 'from', w.start_date, 'to', w.end_date,
      'stop_exclusive', w.stop_at, 'market', p_market, 'as_of', pg_catalog.now()),
    'users', v_users, 'gigs', v_gigs, 'flow', v_flow, 'trend', v_trend, 'finance', v_finance);
end;
$$;
revoke execute on function public.admin_dashboard(text, date, date, text) from public, anon, authenticated;
grant execute on function public.admin_dashboard(text, date, date, text) to authenticated;

commit;
