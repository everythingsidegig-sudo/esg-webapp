-- ESG-DEF-015: gigs and helper matching use the 20 active catalog categories.
--   * create_gig() accepts only an enabled catalog category (same function as 0037 otherwise).
--   * A helper can be asked for a current category only if they have an OFFER selection there; the old
--     profile skills no longer count. Gigs posted before this keep their old category name and rules, so
--     requests already in flight still work.
--   * Gig tags for the new categories are their services. Old tags stay for old gigs.
-- Needs 0045 and 0046 first. No gig, profile or tag is changed or deleted.
begin;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Apply this migration as postgres or another trusted BYPASSRLS migration role';
  end if;
end;
$$;

alter table public.tags drop constraint if exists tags_service_type_check;
alter table public.tags add constraint tags_service_type_check check (
  service_type = any(array[
    'Moving Help',
    'Cleaning',
    'Handyman',
    'Furniture Assembly',
    'Yard Work',
    'Delivery / Pickup',
    'Errands',
    'Auto Help',
    'Tech Help',
    'Pet Care',
    'Cooking / Catering',
    'Tutoring',
    'Event Help',
    'Other',
    'Home Cleaning & Housekeeping',
    'Furniture Assembly & Installation',
    'Handyman & Minor Repairs',
    'Moving, Lifting & Hauling',
    'Errands, Shopping & Local Delivery',
    'Lawn, Garden & Landscaping',
    'Snow, Ice & Seasonal Outdoor',
    'Pet Care & Animal Services',
    'Childcare & Family Assistance',
    'Personal Assistance & Home Organization',
    'Technology & Electronics',
    'Tutoring, Teaching & Coaching',
    'Events, Parties & Entertainment',
    'Automotive & Bicycle Services',
    'Plumbing, Electrical & HVAC',
    'Construction, Renovation & Skilled Trades',
    'Beauty, Wellness & Fitness',
    'Business, Office & Administrative',
    'Photography, Video & Creative Arts',
    'Travel, Vacation & Property Management'
  ])
);

insert into public.tags (service_type, name)
select c.name, s.name from public.services s
join public.service_categories c on c.id = s.category_id
where s.enabled and c.enabled
on conflict (service_type, name) do nothing;

create or replace function esg_private.assert_requestable_helper(p_helper uuid, p_poster uuid, p_service text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles;
  v_banned timestamptz;
  v_category text;
begin
  if p_helper is not distinct from p_poster then
    raise exception 'You cannot send a request to yourself.' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_helper;
  if not found or v_profile.onboarding_completed_at is null or v_profile.username ~ '^deleted[0-9a-f]{8}$' then
    raise exception 'That helper isn''t available for requests.' using errcode = '22023';
  end if;
  select u.banned_until into v_banned from auth.users u where u.id = p_helper;
  if v_banned is not null and v_banned > pg_catalog.now() then
    raise exception 'That helper isn''t available for requests.' using errcode = '22023';
  end if;
  select id into v_category from public.service_categories where name = p_service and enabled;
  if v_category is null then
    -- A gig from before the catalog categories.
    if not (v_profile.skills @> pg_catalog.jsonb_build_array(p_service)) then
      raise exception 'That helper doesn''t offer this category.' using errcode = '22023';
    end if;
  elsif not exists (
    select 1 from public.user_service_selections s
    join public.services sv on sv.id = s.service_id
    left join public.subservices u on u.id = s.subservice_id
    where s.user_id = p_helper and s.selection_type = 'OFFER' and s.category_id = v_category
      and sv.enabled and not sv.requires_verification and (s.is_custom or u.enabled)
  ) then
    raise exception 'That helper doesn''t offer this category.' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.create_gig(p_request_id uuid,p_service_type text,p_title text,
  p_description text,p_amount numeric,p_price_type text,p_scheduled_at timestamptz,
  p_location_text text,p_lat double precision,p_lng double precision,
  p_photo_url text default null,p_publish boolean default true,p_tag_ids uuid[] default '{}'::uuid[],
  p_private_address text default null,p_requested_helper_id uuid default null,p_find_helpers boolean default false)
returns public.gigs language plpgsql security definer set search_path = '' as $$
declare v_gig public.gigs; v_tag_ids uuid[]; v_address text; v_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_request_id is null then raise exception 'Missing creation request.' using errcode='22023'; end if;
  perform 1 from public.profiles where id=auth.uid() and onboarding_completed_at is not null for update;
  if not found then raise exception 'Finish your profile setup before posting.' using errcode='22023'; end if;
  select * into v_gig from public.gigs where poster_id=auth.uid() and creation_request_id=p_request_id;
  if found then return v_gig; end if;
  if not exists (select 1 from public.service_categories c where c.name = p_service_type and c.enabled) then
    raise exception 'Choose a valid service type.' using errcode='22023'; end if;
  if p_title is null or pg_catalog.length(pg_catalog.btrim(p_title)) not between 1 and 120 then
    raise exception 'Enter a title of 1–120 characters.' using errcode='22023'; end if;
  if p_description is null or pg_catalog.length(pg_catalog.btrim(p_description)) not between 1 and 100 then
    raise exception 'Enter a description of 1–100 characters.' using errcode='22023'; end if;
  if p_amount is null or not (p_amount>0 and p_amount<=9999999999.99) or p_amount<>pg_catalog.round(p_amount,2) then
    raise exception 'Enter a positive amount with at most two decimal places.' using errcode='22023'; end if;
  if p_price_type is null or p_price_type not in ('fixed', 'negotiable') then
    raise exception 'Choose fixed or negotiable pricing.' using errcode='22023'; end if;
  if p_publish is null or p_find_helpers is null or ((p_publish or p_find_helpers) and p_scheduled_at is null)
    or (p_scheduled_at is not null and (not pg_catalog.isfinite(p_scheduled_at) or p_scheduled_at<=pg_catalog.now())) then
    raise exception 'Pick a future date/time before posting.' using errcode='22023'; end if;
  if p_location_text is null or pg_catalog.length(pg_catalog.btrim(p_location_text)) not between 1 and 200 then
    raise exception 'Enter a general area of 1–200 characters.' using errcode='22023'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and
    (not (p_lat between -90 and 90) or not (p_lng between -180 and 180))) then
    raise exception 'Invalid location coordinates.' using errcode='22023'; end if;
  if p_photo_url is not null and (pg_catalog.length(p_photo_url)>2048 or p_photo_url !~ '^https?://') then
    raise exception 'Invalid photo URL.' using errcode='22023'; end if;
  v_address := nullif(pg_catalog.btrim(p_private_address), '');
  if v_address is not null and pg_catalog.length(v_address) > 300 then
    raise exception 'Enter a private address of at most 300 characters.' using errcode='22023'; end if;
  v_tag_ids := coalesce(
    (select pg_catalog.array_agg(distinct picked) from pg_catalog.unnest(p_tag_ids) as picked),
    array[]::uuid[]
  );
  if pg_catalog.array_length(v_tag_ids,1) > 8 then
    raise exception 'Choose at most 8 tags.' using errcode='22023'; end if;
  if exists (
    select 1 from pg_catalog.unnest(v_tag_ids) as picked
    where not exists (select 1 from public.tags tg where tg.id = picked and tg.service_type = p_service_type)
  ) then
    raise exception 'Choose tags that exist and match the selected category.' using errcode='22023'; end if;
  if p_requested_helper_id is not null then
    perform esg_private.assert_requestable_helper(p_requested_helper_id, auth.uid(), p_service_type);
  end if;
  insert into public.gigs(poster_id,creation_request_id,service_type,title,description,
    amount,price_type,scheduled_at,location_text,lat,lng,photo_url,status,requested_helper_id)
  values(auth.uid(),p_request_id,p_service_type,pg_catalog.btrim(p_title),pg_catalog.btrim(p_description),
    p_amount,p_price_type::public.price_type,p_scheduled_at,pg_catalog.btrim(p_location_text),
    pg_catalog.round(p_lat::numeric,2)::double precision,pg_catalog.round(p_lng::numeric,2)::double precision,
    p_photo_url,
    case when p_find_helpers then 'saved_non_public'::public.gig_status
         when p_publish then 'active'::public.gig_status
         else 'draft'::public.gig_status end,
    p_requested_helper_id)
  returning * into v_gig;
  insert into public.gig_tags (gig_id, tag_id)
  select v_gig.id, picked from pg_catalog.unnest(v_tag_ids) as picked
  on conflict do nothing;
  if v_address is not null then
    insert into public.gig_private_locations (gig_id, address_text) values (v_gig.id, v_address);
  end if;
  if p_requested_helper_id is not null and v_gig.status = 'active' then
    select username into v_name from public.public_profiles where id = auth.uid();
    perform public.notify(p_requested_helper_id, v_gig.id, 'gig_request',
      '@' || coalesce(v_name, 'Someone') || ' sent you a request: "' || v_gig.title || '".');
  end if;
  return v_gig;
end;
$$;

commit;
