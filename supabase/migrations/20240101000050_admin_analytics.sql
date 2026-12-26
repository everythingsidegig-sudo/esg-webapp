-- ESG-OPS-001 v2.1, sections 14-17: the Admin Portal dashboard and service-category analytics. Read-only.
--
-- What is measured, and how, is limited by what the database records today. Where the spec asks for something
-- that is not recorded, the function returns null and the page says "Not available yet" rather than guessing:
--   * Gigs carry no publish, completion or cancellation timestamp, so gig outcomes are POSTING-COHORT counts:
--     the gigs posted in the period, grouped by the status they have NOW. Event-in-period counts (completed or
--     cancelled during the period) are not possible yet.
--   * "Posted" = created in the period and not a draft (created_at stands in for the publish time).
--   * Market comes from the gig's saved work coordinates: Edmonton and Bay Area are approximate bounding boxes
--     (esg_private.gig_market); a gig with no coordinates is 'unlocated', one outside both boxes is 'other'.
--   * Gigs store the parent category only (service_type), not the child service, so child bars are not possible.
--     A gig whose category is not an enabled catalog category lands in Unclassified/Legacy, never lost.
--   * No suspension feature exists yet, so suspended users are null. Closed - Policy Violation does not exist.
-- Every function checks the caller is an administrator first and logs that the dashboard was opened.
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

-- Approximate launch-market boxes from saved coordinates.
create or replace function esg_private.gig_market(p_lat double precision, p_lng double precision) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_lat is null or p_lng is null then 'unlocated'
    when p_lat between 53.20 and 53.85 and p_lng between -114.10 and -113.05 then 'edmonton'
    when p_lat between 36.85 and 38.60 and p_lng between -123.20 and -121.15 then 'bay_area'
    else 'other'
  end;
$$;

-- The reporting window: inclusive dates in the market's time zone, returned as [start_at, stop_at).
create or replace function esg_private.admin_period(p_period text, p_from date, p_to date, p_market text)
returns table (tz text, start_date date, end_date date, start_at timestamptz, stop_at timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  v_tz text;
  v_today date;
  v_from date;
  v_to date;
begin
  if p_market is null or p_market not in ('all', 'edmonton', 'bay_area') then
    raise exception 'Choose All markets, Edmonton or Bay Area.' using errcode = '22023';
  end if;
  -- All markets is reported on Edmonton time; the page states this.
  v_tz := case when p_market = 'bay_area' then 'America/Los_Angeles' else 'America/Edmonton' end;
  v_today := (pg_catalog.now() at time zone v_tz)::date;
  if p_period = 'today' then v_from := v_today; v_to := v_today;
  elsif p_period = '7d' then v_from := v_today - 6; v_to := v_today;
  elsif p_period = '30d' then v_from := v_today - 29; v_to := v_today;
  elsif p_period = 'custom' then
    if p_from is null or p_to is null or p_to < p_from then
      raise exception 'Choose a start date and an end date that is not before it.' using errcode = '22023';
    end if;
    if p_to - p_from > 365 then
      raise exception 'Choose a period of one year or less.' using errcode = '22023';
    end if;
    v_from := p_from; v_to := p_to;
  else
    raise exception 'Choose Today, Last 7 days, Last 30 days or custom dates.' using errcode = '22023';
  end if;
  return query select v_tz, v_from, v_to, (v_from::timestamp at time zone v_tz), ((v_to + 1)::timestamp at time zone v_tz);
end;
$$;

-- Gigs posted in the window (posting cohort), for the chosen market.
create or replace function esg_private.cohort_gigs(p_start timestamptz, p_stop timestamptz, p_market text)
returns setof public.gigs
language sql stable set search_path = '' as $$
  select g.* from public.gigs g
  where g.created_at >= p_start and g.created_at < p_stop and g.status <> 'draft'
    and (p_market = 'all' or esg_private.gig_market(g.lat, g.lng) = p_market);
$$;

-- ---------------------------------------------------------------------------
-- Does a gig count for the chosen category measure? (posting cohort, by the status it has now)
create or replace function esg_private.gig_matches_metric(p_gig public.gigs, p_metric text) returns boolean
language sql stable set search_path = '' as $$
  select case p_metric
    when 'posted' then true
    when 'active' then p_gig.status = 'active'
    when 'claimed' then exists (select 1 from public.claims c where c.gig_id = p_gig.id)
    when 'completed' then p_gig.status = 'completed'
    when 'cancelled' then p_gig.status = 'cancelled'
    else p_gig.status in ('disputed', 'dispute_settled', 'dispute_admin_closed')
         or exists (select 1 from public.disputes d where d.gig_id = p_gig.id)
  end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------
create function public.admin_dashboard(p_period text default '7d', p_from date default null, p_to date default null,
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
    'suspended', null)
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

-- ---------------------------------------------------------------------------
-- Gigs per parent category for one metric (posting cohort, current status). Parent totals plus an explicit
-- Unclassified/Legacy bucket add up to the cohort total.
-- ---------------------------------------------------------------------------
create function public.admin_category_analytics(p_period text default '7d', p_from date default null, p_to date default null,
  p_market text default 'all', p_metric text default 'posted')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w record;
  v_rows jsonb;
  v_unclassified bigint;
  v_total bigint;
begin
  perform esg_private.require_admin();
  if p_metric is null or p_metric not in ('posted', 'active', 'claimed', 'completed', 'cancelled', 'disputed') then
    raise exception 'Choose a supported measure.' using errcode = '22023';
  end if;
  select * into w from esg_private.admin_period(p_period, p_from, p_to, p_market);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name,
      'count', (select pg_catalog.count(*) from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
                where g.service_type = c.name and esg_private.gig_matches_metric(g, p_metric))) order by c.sort_order), '[]'::jsonb)
    into v_rows from public.service_categories c where c.enabled;
  select pg_catalog.count(*) into v_unclassified from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
    where esg_private.gig_matches_metric(g, p_metric)
      and not exists (select 1 from public.service_categories c where c.enabled and c.name = g.service_type);
  select pg_catalog.count(*) into v_total from esg_private.cohort_gigs(w.start_at, w.stop_at, p_market) g
    where esg_private.gig_matches_metric(g, p_metric);

  perform esg_private.admin_log('category_analytics_view', 'dashboard', null,
    pg_catalog.jsonb_build_object('period', p_period, 'market', p_market, 'metric', p_metric));

  return pg_catalog.jsonb_build_object(
    'basis', pg_catalog.jsonb_build_object('timezone', w.tz, 'from', w.start_date, 'to', w.end_date, 'market', p_market, 'as_of', pg_catalog.now()),
    'metric', p_metric, 'categories', v_rows, 'unclassified', v_unclassified, 'total', v_total);
end;
$$;

revoke execute on function
  public.admin_dashboard(text, date, date, text),
  public.admin_category_analytics(text, date, date, text, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_dashboard(text, date, date, text),
  public.admin_category_analytics(text, date, date, text, text)
  to authenticated;

commit;
