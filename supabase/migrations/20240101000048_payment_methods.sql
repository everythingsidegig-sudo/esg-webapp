-- ESG-PAY-001 v0.4: payment methods (everything except Pay through ESG processing, which waits for a
-- payment provider and is shown as "Coming soon").
--   * A gig offers one or more of six methods, chosen on the Post a Gig form, required to publish or find
--     helpers (a draft may have none), locked once published.
--   * A claim, or a helper's answer to a direct request, selects exactly one offered method.
--   * Negotiation can propose a method together with a price; the accepted agreement stores the final
--     method with the final price (gigs.agreed_payment_method, set when a helper is selected and when a
--     proposal is accepted). Every proposal keeps its method, proposer, response and time.
--   * Gigs posted before this have no methods and keep working without one.
-- No row is deleted or rewritten. Run as postgres, right when the matching app version is deployed: the
-- new create_gig() refuses a publish with no method.
begin;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Apply this migration as postgres or another trusted BYPASSRLS migration role';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.gigs add column payment_methods text[] not null default '{}'::text[];
alter table public.gigs add constraint gigs_payment_methods_valid check (
  payment_methods <@ array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']::text[]
  and pg_catalog.cardinality(payment_methods) <= 6);
alter table public.gigs add column agreed_payment_method text;
alter table public.gigs add constraint gigs_agreed_payment_method_valid check (
  agreed_payment_method is null or agreed_payment_method = any(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']));

alter table public.claims add column payment_method text;
alter table public.claims add constraint claims_payment_method_valid check (
  payment_method is null or payment_method = any(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']));
alter table public.direct_requests add column payment_method text;
alter table public.direct_requests add constraint direct_requests_payment_method_valid check (
  payment_method is null or payment_method = any(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']));

alter table public.price_proposals add column payment_method text;
alter table public.price_proposals add column from_payment_method text;
alter table public.price_proposals add constraint price_proposals_payment_method_valid check (
  (payment_method is null or payment_method = any(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']))
  and (from_payment_method is null or from_payment_method = any(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg'])));
-- A proposal changes the price, the method, or both.
alter table public.price_proposals drop constraint price_proposals_changes_price;
alter table public.price_proposals add constraint price_proposals_changes_something check (
  amount <> from_amount or payment_method is distinct from from_payment_method);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- The offered list as the database stores it: known methods only, no duplicates, in a fixed order.
create or replace function esg_private.clean_payment_methods(p_methods text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare v_clean text[];
begin
  if p_methods is null then return array[]::text[]; end if;
  if exists (select 1 from pg_catalog.unnest(p_methods) as m
             where m is null or m <> all(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg'])) then
    raise exception 'Choose payment methods from the list.' using errcode='22023'; end if;
  select coalesce(pg_catalog.array_agg(k order by o), array[]::text[]) into v_clean
  from pg_catalog.unnest(array['cash','zelle','interac_e_transfer','cash_app','paypal','pay_through_esg']) with ordinality as t(k, o)
  where k = any(p_methods);
  return v_clean;
end;
$$;

-- A method someone picks for themselves. Pay through ESG cannot be picked until a payment provider is
-- in place, and a gig that lists methods only accepts one of them (older gigs list none).
create or replace function esg_private.assert_pickable_method(p_gig public.gigs, p_method text) returns text
language plpgsql stable set search_path = '' as $$
begin
  if pg_catalog.cardinality(p_gig.payment_methods) = 0 then
    return null;
  end if;
  if p_method is null then
    raise exception 'Choose a payment method.' using errcode='22023'; end if;
  if p_method = 'pay_through_esg' then
    raise exception 'Pay through ESG is coming soon. Choose another payment method.' using errcode='22023'; end if;
  if p_method <> all(p_gig.payment_methods) then
    raise exception 'Choose one of the payment methods this gig offers.' using errcode='22023'; end if;
  return p_method;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. create_gig(): the offered methods (new last argument). The old signature is dropped so a call can
--    never be ambiguous between the two.
-- ---------------------------------------------------------------------------
drop function public.create_gig(uuid,text,text,text,numeric,text,timestamptz,text,double precision,double precision,text,boolean,uuid[],text,uuid,boolean);
create function public.create_gig(p_request_id uuid,p_service_type text,p_title text,
  p_description text,p_amount numeric,p_price_type text,p_scheduled_at timestamptz,
  p_location_text text,p_lat double precision,p_lng double precision,
  p_photo_url text default null,p_publish boolean default true,p_tag_ids uuid[] default '{}'::uuid[],
  p_private_address text default null,p_requested_helper_id uuid default null,p_find_helpers boolean default false,
  p_payment_methods text[] default '{}'::text[])
returns public.gigs language plpgsql security definer set search_path = '' as $$
declare v_gig public.gigs; v_tag_ids uuid[]; v_address text; v_name text; v_methods text[];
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
  v_methods := esg_private.clean_payment_methods(p_payment_methods);
  -- A draft may be saved without a method; anything that goes to helpers needs at least one.
  if (p_publish or p_find_helpers) and pg_catalog.cardinality(v_methods) = 0 then
    raise exception 'Choose at least one payment method.' using errcode='22023'; end if;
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
    amount,price_type,scheduled_at,location_text,lat,lng,photo_url,status,requested_helper_id,payment_methods)
  values(auth.uid(),p_request_id,p_service_type,pg_catalog.btrim(p_title),pg_catalog.btrim(p_description),
    p_amount,p_price_type::public.price_type,p_scheduled_at,pg_catalog.btrim(p_location_text),
    pg_catalog.round(p_lat::numeric,2)::double precision,pg_catalog.round(p_lng::numeric,2)::double precision,
    p_photo_url,
    case when p_find_helpers then 'saved_non_public'::public.gig_status
         when p_publish then 'active'::public.gig_status
         else 'draft'::public.gig_status end,
    p_requested_helper_id,v_methods)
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


revoke execute on function public.create_gig(uuid,text,text,text,numeric,text,timestamptz,text,double precision,double precision,text,boolean,uuid[],text,uuid,boolean,text[])
  from public, anon, authenticated;
grant execute on function public.create_gig(uuid,text,text,text,numeric,text,timestamptz,text,double precision,double precision,text,boolean,uuid[],text,uuid,boolean,text[])
  to authenticated;

-- ---------------------------------------------------------------------------
-- 4. publish_gig(): a draft saved without a method needs one chosen now. Once published the list is fixed.
-- ---------------------------------------------------------------------------
drop function public.publish_gig(uuid);
create function public.publish_gig(p_gig_id uuid, p_payment_methods text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs;
  v_name text;
  v_methods text[];
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_gig from public.gigs where id = p_gig_id for update;
  if v_gig is null or v_gig.poster_id is distinct from auth.uid() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'draft' then
    raise exception 'Gig is not a draft';
  end if;
  v_methods := case when p_payment_methods is null then v_gig.payment_methods else esg_private.clean_payment_methods(p_payment_methods) end;
  if pg_catalog.cardinality(v_methods) = 0 then
    raise exception 'Choose at least one payment method.' using errcode = '22023';
  end if;
  if v_gig.requested_helper_id is not null then
    perform esg_private.assert_requestable_helper(v_gig.requested_helper_id, v_gig.poster_id, v_gig.service_type);
  end if;
  update public.gigs set status = 'active', payment_methods = v_methods where id = p_gig_id;
  if v_gig.requested_helper_id is not null then
    select username into v_name from public.public_profiles where id = auth.uid();
    perform public.notify(v_gig.requested_helper_id, p_gig_id, 'gig_request',
      '@' || coalesce(v_name, 'Someone') || ' sent you a request: "' || v_gig.title || '".');
  end if;
end;
$$;
revoke execute on function public.publish_gig(uuid, text[]) from public, anon, authenticated;
grant execute on function public.publish_gig(uuid, text[]) to authenticated;

-- The offered list cannot change after publication, by any path.
create or replace function esg_private.lock_payment_methods() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' and new.payment_methods is distinct from old.payment_methods then
    raise exception 'The payment methods cannot be changed after a gig is published.' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger trg_lock_payment_methods before update of payment_methods on public.gigs
for each row execute function esg_private.lock_payment_methods();

-- ---------------------------------------------------------------------------
-- 5. create_claim(): exactly one offered method (new last argument).
-- ---------------------------------------------------------------------------
drop function public.create_claim(uuid, numeric, text);
create function public.create_claim(p_gig_id uuid, p_offer_amount numeric default null, p_message text default null, p_payment_method text default null)
returns public.claims language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs;
  v_claim public.claims;
  v_amount numeric;
  v_message text;
  v_method text;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found then
    raise exception 'Gig not found';
  end if;
  if v_gig.poster_id is not distinct from auth.uid() then
    raise exception 'You cannot claim your own gig';
  end if;

  select * into v_claim from public.claims
  where gig_id = p_gig_id and provider_id = auth.uid();
  if found then
    return v_claim;
  end if;

  if v_gig.status <> 'active' or v_gig.selected_provider_id is not null or esg_private.is_blocked(auth.uid(), v_gig.poster_id) then
    raise exception 'Gig is not open for claims';
  end if;
  if v_gig.requested_helper_id is not null then
    if v_gig.requested_helper_id is distinct from auth.uid() then
      raise exception 'Gig is not open for claims';
    end if;
    if v_gig.price_type <> 'negotiable' then
      raise exception 'This request has a fixed price. Accept or decline it instead of making an offer.';
    end if;
  end if;

  v_amount := coalesce(p_offer_amount, v_gig.amount);
  if not (v_amount > 0 and v_amount <= 9999999999.99) or v_amount <> pg_catalog.round(v_amount, 2) then
    raise exception 'Enter a positive offer with at most two decimal places.' using errcode = '22023';
  end if;
  v_message := nullif(pg_catalog.btrim(p_message), '');
  if v_message is not null and pg_catalog.char_length(v_message) > 500 then
    raise exception 'Keep your message to 500 characters or fewer.' using errcode = '22023';
  end if;
  -- A claim only records the method; it never authorizes or holds any money.
  v_method := esg_private.assert_pickable_method(v_gig, p_payment_method);

  insert into public.claims (gig_id, provider_id, state, offer_amount, message, payment_method)
  values (p_gig_id, auth.uid(), 'pending', v_amount, v_message, v_method)
  on conflict (gig_id, provider_id) do nothing
  returning * into v_claim;
  if not found then
    select * into v_claim from public.claims
    where gig_id = p_gig_id and provider_id = auth.uid();
    return v_claim;
  end if;

  select username into v_name from public.public_profiles where id = auth.uid();
  perform public.notify(v_gig.poster_id, p_gig_id, 'claim_received',
    '@' || coalesce(v_name, 'A helper') || ' sent an offer for "' || v_gig.title || '".');
  return v_claim;
end;
$$;
revoke execute on function public.create_claim(uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.create_claim(uuid, numeric, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. accept_gig_request(): the requested helper accepts and picks the method.
-- ---------------------------------------------------------------------------
drop function public.accept_gig_request(uuid);
create function public.accept_gig_request(p_gig_id uuid, p_payment_method text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs;
  v_claim public.claims;
  v_has_claim boolean;
  v_method text;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or v_gig.requested_helper_id is distinct from auth.uid() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'active' or v_gig.selected_provider_id is not null then
    raise exception 'This request is no longer open.';
  end if;
  if esg_private.account_unavailable(v_gig.poster_id) then
    raise exception 'This request is no longer available.';
  end if;

  select * into v_claim from public.claims
  where gig_id = p_gig_id and provider_id = auth.uid() for update;
  v_has_claim := found;
  if v_has_claim and v_claim.state <> 'pending' then
    raise exception 'This request is no longer open.';
  end if;

  perform esg_private.assert_requestable_helper(auth.uid(), v_gig.poster_id, v_gig.service_type);
  v_method := esg_private.assert_pickable_method(v_gig, p_payment_method);

  if v_has_claim then
    update public.claims set state = 'selected', offer_amount = v_gig.amount, message = null, payment_method = v_method where id = v_claim.id;
  else
    insert into public.claims (gig_id, provider_id, state, offer_amount, payment_method)
    values (p_gig_id, auth.uid(), 'selected', v_gig.amount, v_method);
  end if;
  update public.gigs set selected_provider_id = auth.uid(), agreed_amount = v_gig.amount where id = p_gig_id;

  select username into v_name from public.public_profiles where id = auth.uid();
  perform public.notify(v_gig.poster_id, p_gig_id, 'request_accepted',
    '@' || coalesce(v_name, 'The helper') || ' accepted your request "' || v_gig.title || '".');
end;
$$;
revoke execute on function public.accept_gig_request(uuid, text) from public, anon, authenticated;
grant execute on function public.accept_gig_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. respond_direct_request(): a helper who is interested picks the method.
-- ---------------------------------------------------------------------------
drop function public.respond_direct_request(uuid, boolean);
create function public.respond_direct_request(p_request_id uuid, p_interested boolean, p_payment_method text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.direct_requests;
  v_gig public.gigs;
  v_method text;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_row from public.direct_requests where id = p_request_id for update;
  if not found or v_row.provider_id is distinct from auth.uid() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_row.state <> 'pending' then
    raise exception 'This request has already been answered.';
  end if;

  select * into v_gig from public.gigs where id = v_row.gig_id;
  if p_interested then
    v_method := esg_private.assert_pickable_method(v_gig, p_payment_method);
  end if;
  update public.direct_requests set state = (case when p_interested then 'interested' else 'declined' end)::public.direct_request_state,
    payment_method = v_method
  where id = p_request_id;

  select username into v_name from public.public_profiles where id = auth.uid();
  if p_interested then
    perform public.notify(v_row.poster_id, v_row.gig_id, 'direct_request_interested',
      '@' || coalesce(v_name, 'A helper') || ' is interested in "' || v_gig.title || '".');
  else
    perform public.notify(v_row.poster_id, v_row.gig_id, 'direct_request_declined',
      '@' || coalesce(v_name, 'A helper') || ' declined "' || v_gig.title || '".');
  end if;
end;
$$;
revoke execute on function public.respond_direct_request(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.respond_direct_request(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The agreed method is set in the same statement that selects the helper, from what that helper chose,
--    so every way of selecting one (accepting an offer, accepting a request, accepting an interested
--    helper) stores method and price together without each function having to know.
-- ---------------------------------------------------------------------------
create or replace function esg_private.set_agreed_payment_method() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.selected_provider_id is not null and new.selected_provider_id is distinct from old.selected_provider_id then
    new.agreed_payment_method := coalesce(
      (select c.payment_method from public.claims c where c.gig_id = new.id and c.provider_id = new.selected_provider_id),
      (select d.payment_method from public.direct_requests d where d.gig_id = new.id and d.provider_id = new.selected_provider_id
         and d.payment_method is not null order by d.created_at desc limit 1));
  end if;
  return new;
end;
$$;
create trigger trg_set_agreed_payment_method before update of selected_provider_id on public.gigs
for each row execute function esg_private.set_agreed_payment_method();

-- ---------------------------------------------------------------------------
-- 9. Negotiation: a proposal may change the method as well as (or instead of) the price.
-- ---------------------------------------------------------------------------
drop function public.propose_price(uuid, numeric);
create function public.propose_price(p_gig_id uuid, p_amount numeric, p_payment_method text default null) returns public.price_proposals
language plpgsql security definer set search_path = '' as $$
declare
  c_max_rounds constant smallint := 3;
  v_gig public.gigs;
  v_pending public.price_proposals;
  v_has_pending boolean;
  v_round smallint;
  v_current numeric(12,2);
  v_current_method text;
  v_method text;
  v_row public.price_proposals;
  v_other uuid;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or (v_gig.poster_id is distinct from auth.uid() and v_gig.selected_provider_id is distinct from auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'active' or v_gig.selected_provider_id is null or v_gig.start_requested_at is not null then
    raise exception 'The price can only be changed before the helper starts.';
  end if;
  if p_amount is null or not (p_amount > 0 and p_amount <= 9999999999.99) or p_amount <> pg_catalog.round(p_amount, 2) then
    raise exception 'Enter a positive amount with at most two decimal places.' using errcode = '22023';
  end if;
  v_current := coalesce(v_gig.agreed_amount, v_gig.amount);
  v_current_method := v_gig.agreed_payment_method;
  -- Any available method may be proposed, not only the ones first offered. Pay through ESG waits for a provider.
  if p_payment_method is not null and p_payment_method not in ('cash','zelle','interac_e_transfer','cash_app','paypal') then
    raise exception 'Choose one of the available payment methods.' using errcode = '22023';
  end if;
  v_method := coalesce(p_payment_method, v_current_method);
  if p_amount = v_current and v_method is not distinct from v_current_method then
    raise exception 'That is already the agreed price and payment method.' using errcode = '22023';
  end if;
  if exists (select 1 from public.price_proposals where gig_id = p_gig_id and state = 'accepted') then
    raise exception 'A new price was already agreed for this gig.';
  end if;

  select * into v_pending from public.price_proposals where gig_id = p_gig_id and state = 'pending' for update;
  v_has_pending := found;
  if v_has_pending and v_pending.proposer_id = auth.uid() then
    raise exception 'You already have a proposal waiting for a reply. Withdraw it first.';
  end if;

  select pg_catalog.count(*) + 1 into v_round from public.price_proposals where gig_id = p_gig_id;
  if v_round > c_max_rounds then
    raise exception 'The price has already been proposed three times.';
  end if;

  if v_has_pending then
    update public.price_proposals set state = 'declined', responded_at = pg_catalog.now() where id = v_pending.id;
  end if;

  insert into public.price_proposals (gig_id, proposer_id, round, from_amount, amount, from_payment_method, payment_method)
  values (p_gig_id, auth.uid(), v_round, v_current, p_amount, v_current_method, v_method)
  returning * into v_row;

  v_other := case when auth.uid() = v_gig.poster_id then v_gig.selected_provider_id else v_gig.poster_id end;
  select username into v_name from public.public_profiles where id = auth.uid();
  perform public.notify(v_other, p_gig_id, 'price_proposed',
    '@' || coalesce(v_name, 'Someone') || ' proposed new terms for "' || v_gig.title || '". Open the chat to reply.');
  return v_row;
end;
$$;

create or replace function public.respond_price_proposal(p_proposal_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_prop public.price_proposals;
  v_gig public.gigs;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_accept is null then
    raise exception 'Choose accept or decline.' using errcode = '22023';
  end if;

  select * into v_prop from public.price_proposals where id = p_proposal_id;
  if not found then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_gig from public.gigs where id = v_prop.gig_id for update;
  if not found
     or (v_gig.poster_id is distinct from auth.uid() and v_gig.selected_provider_id is distinct from auth.uid())
     or v_prop.proposer_id = auth.uid() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_prop from public.price_proposals where id = p_proposal_id for update;
  if v_prop.state <> 'pending' then
    raise exception 'This proposal is no longer open.';
  end if;
  if v_gig.status <> 'active' or v_gig.selected_provider_id is null or v_gig.start_requested_at is not null then
    raise exception 'The price can no longer be changed.';
  end if;

  select username into v_name from public.public_profiles where id = auth.uid();
  if p_accept then
    update public.price_proposals set state = 'accepted', responded_at = pg_catalog.now() where id = v_prop.id;
    -- Price and method are agreed together.
    update public.gigs set agreed_amount = v_prop.amount, agreed_payment_method = coalesce(v_prop.payment_method, agreed_payment_method)
    where id = v_gig.id;
    perform public.notify(v_prop.proposer_id, v_gig.id, 'price_accepted',
      '@' || coalesce(v_name, 'Someone') || ' accepted your terms for "' || v_gig.title || '".');
  else
    update public.price_proposals set state = 'declined', responded_at = pg_catalog.now() where id = v_prop.id;
    perform public.notify(v_prop.proposer_id, v_gig.id, 'price_declined',
      '@' || coalesce(v_name, 'Someone') || ' declined your terms for "' || v_gig.title || '".');
  end if;
end;
$$;
revoke execute on function public.propose_price(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.propose_price(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. find_helpers_for_gig(): a draft saved without a method needs one chosen now, like publish_gig().
-- ---------------------------------------------------------------------------
drop function public.find_helpers_for_gig(uuid);
create function public.find_helpers_for_gig(p_gig_id uuid, p_payment_methods text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs;
  v_methods text[];
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or v_gig.poster_id is distinct from auth.uid() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'draft' or v_gig.selected_provider_id is not null then
    raise exception 'Gig is not a draft';
  end if;
  if v_gig.requested_helper_id is not null then
    raise exception 'A private request is sent to its helper, not searched for.' using errcode = '22023';
  end if;
  if v_gig.scheduled_at is null or not pg_catalog.isfinite(v_gig.scheduled_at) or v_gig.scheduled_at <= pg_catalog.now() then
    raise exception 'Pick a future date/time before finding helpers.' using errcode = '22023';
  end if;
  v_methods := case when p_payment_methods is null then v_gig.payment_methods else esg_private.clean_payment_methods(p_payment_methods) end;
  if pg_catalog.cardinality(v_methods) = 0 then
    raise exception 'Choose at least one payment method.' using errcode = '22023';
  end if;

  update public.gigs set status = 'saved_non_public', payment_methods = v_methods where id = p_gig_id;
end;
$$;
revoke execute on function public.find_helpers_for_gig(uuid, text[]) from public, anon, authenticated;
grant execute on function public.find_helpers_for_gig(uuid, text[]) to authenticated;

commit;
