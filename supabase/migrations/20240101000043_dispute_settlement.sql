-- ESG-FS-DISP-002 v1.0: dispute settlement, escalation and gig closure.
--
--   Settle Dispute & Close (either party) -> counterparty notified, chat stays open
--   -> the other party explicitly agrees  => gig 'dispute_settled'      (Dispute Settled - Closed)
--   -> or either party sends a report     => an ESG admin reviews it
--   -> an admin closes it with a reason   => gig 'dispute_admin_closed' (Admin Closed)
--
-- Every change goes through the SECURITY DEFINER functions below, which lock the gig row so only one terminal
-- closure can ever succeed, and write an audit event for each step. Nothing here records or changes payment status:
-- closing a dispute is not a payment, a refund or a finding of fault (spec section 9).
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

-- ---------------------------------------------------------------------------
-- ESG administrators: managed only by migration / service role (no client policy).
--   insert into public.esg_admins (user_id) select id from public.profiles where username = '...';
-- ---------------------------------------------------------------------------
create table public.esg_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.esg_admins enable row level security;
revoke all on public.esg_admins from anon, authenticated;

create function public.is_esg_admin() returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (select 1 from public.esg_admins where user_id = auth.uid());
$$;
revoke all on function public.is_esg_admin() from public, anon;
grant execute on function public.is_esg_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- One settlement record per disputed gig, plus an append-only audit trail.
-- ---------------------------------------------------------------------------
create table public.dispute_settlements (
  gig_id uuid primary key references public.gigs(id) on delete cascade,
  status text not null default 'requested' check (status in ('requested', 'reported', 'settled', 'admin_closed')),
  requested_by uuid references public.profiles(id),
  requested_at timestamptz,
  agreed_by uuid references public.profiles(id),
  agreed_at timestamptz,
  reported_by uuid references public.profiles(id),
  reported_at timestamptz,
  report_reason text check (report_reason is null or char_length(report_reason) between 1 and 1000),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  closure_outcome text check (closure_outcome is null or closure_outcome in ('resolved', 'no_action', 'other')),
  closure_reason text check (closure_reason is null or char_length(closure_reason) between 1 and 1000),
  admin_emailed_at timestamptz
);

create table public.dispute_events (
  id bigint generated always as identity primary key,
  gig_id uuid not null references public.gigs(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  event text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index on public.dispute_events (gig_id, created_at);

alter table public.dispute_settlements enable row level security;
alter table public.dispute_events enable row level security;
revoke all on public.dispute_settlements, public.dispute_events from anon, authenticated;
grant select on public.dispute_settlements, public.dispute_events to authenticated;

create policy dispute_settlements_select on public.dispute_settlements for select using (
  public.is_esg_admin() or exists (
    select 1 from public.gigs g where g.id = dispute_settlements.gig_id
      and (g.poster_id = auth.uid() or g.selected_provider_id = auth.uid()))
);
create policy dispute_events_select on public.dispute_events for select using (
  public.is_esg_admin() or exists (
    select 1 from public.gigs g where g.id = dispute_events.gig_id
      and (g.poster_id = auth.uid() or g.selected_provider_id = auth.uid()))
);

-- The chat stays open while a gig is in dispute so the parties can talk it through.
drop policy if exists "chat_insert" on public.chat_messages;
create policy "chat_insert" on public.chat_messages for insert with check (
  sender_id = auth.uid()
  and exists (
    select 1 from public.gigs g where g.id = chat_messages.gig_id
    and g.status in ('active', 'in_progress', 'disputed')
    and (g.poster_id = auth.uid() or g.selected_provider_id = auth.uid())
    and g.selected_provider_id is not null
  )
);

-- ---------------------------------------------------------------------------
-- Request settlement (DISP-002/004/012). The requester's click, after the confirmation screen, is their consent.
-- ---------------------------------------------------------------------------
create function public.request_dispute_settlement(p_gig_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs%rowtype;
  v_row public.dispute_settlements%rowtype;
  v_other uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or (v_gig.poster_id <> auth.uid() and v_gig.selected_provider_id is distinct from auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'disputed' then raise exception 'This gig is not in dispute.' using errcode = 'P0001'; end if;

  select * into v_row from public.dispute_settlements where gig_id = p_gig_id for update;
  if found and v_row.requested_by is not null then
    raise exception 'A settlement request is already pending for this gig.' using errcode = 'P0001';
  end if;
  if found then
    update public.dispute_settlements set requested_by = auth.uid(), requested_at = pg_catalog.now() where gig_id = p_gig_id;
  else
    insert into public.dispute_settlements (gig_id, status, requested_by, requested_at)
      values (p_gig_id, 'requested', auth.uid(), pg_catalog.now());
  end if;
  insert into public.dispute_events (gig_id, actor_id, event) values (p_gig_id, auth.uid(), 'settlement_requested');

  v_other := case when v_gig.poster_id = auth.uid() then v_gig.selected_provider_id else v_gig.poster_id end;
  perform public.notify(v_other, p_gig_id, 'dispute_settlement_requested',
    'Settlement requested for "' || v_gig.title || '". Open the chat to agree or discuss.');
  insert into public.dispute_events (gig_id, actor_id, event, detail) values (p_gig_id, auth.uid(), 'counterparty_notified', v_other::text);
end;
$$;

-- ---------------------------------------------------------------------------
-- The other party agrees (DISP-006/007/013). Silence is never consent: only this explicit call closes it.
-- ---------------------------------------------------------------------------
create function public.agree_dispute_settlement(p_gig_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs%rowtype;
  v_row public.dispute_settlements%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or (v_gig.poster_id <> auth.uid() and v_gig.selected_provider_id is distinct from auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'disputed' then raise exception 'This dispute is already closed.' using errcode = 'P0001'; end if;
  select * into v_row from public.dispute_settlements where gig_id = p_gig_id for update;
  if not found or v_row.requested_by is null then raise exception 'There is no settlement request to agree to.' using errcode = 'P0001'; end if;
  if v_row.requested_by = auth.uid() then raise exception 'The other person has to agree to your settlement request.' using errcode = 'P0001'; end if;

  update public.dispute_settlements set status = 'settled', agreed_by = auth.uid(), agreed_at = pg_catalog.now(),
    closed_at = pg_catalog.now() where gig_id = p_gig_id;
  update public.gigs set status = 'dispute_settled' where id = p_gig_id;
  insert into public.dispute_events (gig_id, actor_id, event) values (p_gig_id, auth.uid(), 'settlement_agreed');
  insert into public.dispute_events (gig_id, actor_id, event) values (p_gig_id, auth.uid(), 'closed_mutually_settled');
  perform public.notify(v_gig.poster_id, p_gig_id, 'dispute_closed', '"' || v_gig.title || '" was closed: both of you agreed to settle the dispute.');
  perform public.notify(v_gig.selected_provider_id, p_gig_id, 'dispute_closed', '"' || v_gig.title || '" was closed: both of you agreed to settle the dispute.');
end;
$$;

-- ---------------------------------------------------------------------------
-- Send Report: escalate an unresolved dispute to ESG (DISP-008/009).
-- ---------------------------------------------------------------------------
create function public.report_dispute(p_gig_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs%rowtype;
  v_row public.dispute_settlements%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_other uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if char_length(v_reason) < 1 or char_length(v_reason) > 1000 then
    raise exception 'Describe the problem in 1-1000 characters.' using errcode = '22023';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found or (v_gig.poster_id <> auth.uid() and v_gig.selected_provider_id is distinct from auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_gig.status <> 'disputed' then raise exception 'This dispute is already closed.' using errcode = 'P0001'; end if;
  select * into v_row from public.dispute_settlements where gig_id = p_gig_id for update;
  if found and v_row.status = 'reported' then raise exception 'This dispute has already been reported to ESG.' using errcode = 'P0001'; end if;

  if found then
    update public.dispute_settlements set status = 'reported', reported_by = auth.uid(), reported_at = pg_catalog.now(), report_reason = v_reason
      where gig_id = p_gig_id;
  else
    insert into public.dispute_settlements (gig_id, status, reported_by, reported_at, report_reason)
      values (p_gig_id, 'reported', auth.uid(), pg_catalog.now(), v_reason);
  end if;
  insert into public.dispute_events (gig_id, actor_id, event) values (p_gig_id, auth.uid(), 'reported_to_admin');
  v_other := case when v_gig.poster_id = auth.uid() then v_gig.selected_provider_id else v_gig.poster_id end;
  perform public.notify(v_other, p_gig_id, 'dispute_reported', 'The dispute for "' || v_gig.title || '" was reported to ESG for review.');
end;
$$;

-- ---------------------------------------------------------------------------
-- Administrator review and closure (DISP-010/011/012).
-- ---------------------------------------------------------------------------
create function public.admin_close_dispute(p_gig_id uuid, p_outcome text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gig public.gigs%rowtype;
  v_row public.dispute_settlements%rowtype;
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not public.is_esg_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_outcome not in ('resolved', 'no_action', 'other') then raise exception 'Choose an outcome.' using errcode = '22023'; end if;
  if char_length(v_reason) < 1 or char_length(v_reason) > 1000 then
    raise exception 'Record a closure reason of 1-1000 characters.' using errcode = '22023';
  end if;
  select * into v_gig from public.gigs where id = p_gig_id for update;
  if not found then raise exception 'Gig not found.' using errcode = 'P0001'; end if;
  if v_gig.status <> 'disputed' then raise exception 'This dispute is already closed.' using errcode = 'P0001'; end if;
  select * into v_row from public.dispute_settlements where gig_id = p_gig_id for update;
  if not found or v_row.status <> 'reported' then raise exception 'Only a reported dispute can be closed by an administrator.' using errcode = 'P0001'; end if;

  update public.dispute_settlements set status = 'admin_closed', closed_by = auth.uid(), closed_at = pg_catalog.now(),
    closure_outcome = p_outcome, closure_reason = v_reason where gig_id = p_gig_id;
  update public.gigs set status = 'dispute_admin_closed' where id = p_gig_id;
  insert into public.dispute_events (gig_id, actor_id, event, detail) values (p_gig_id, auth.uid(), 'closed_by_admin', p_outcome);
  perform public.notify(v_gig.poster_id, p_gig_id, 'dispute_closed', '"' || v_gig.title || '" was closed by ESG after review.');
  perform public.notify(v_gig.selected_provider_id, p_gig_id, 'dispute_closed', '"' || v_gig.title || '" was closed by ESG after review.');
end;
$$;

-- What an administrator reviews: the reported cases, and the conversation behind one of them.
create function public.admin_dispute_queue()
returns table (gig_id uuid, title text, poster_username text, helper_username text, reporter_username text,
  report_reason text, reported_at timestamptz, requested_at timestamptz)
language plpgsql security definer stable set search_path = '' as $$
begin
  if not public.is_esg_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select s.gig_id, g.title, pp.username, hp.username, rp.username, s.report_reason, s.reported_at, s.requested_at
    from public.dispute_settlements s
    join public.gigs g on g.id = s.gig_id
    left join public.profiles pp on pp.id = g.poster_id
    left join public.profiles hp on hp.id = g.selected_provider_id
    left join public.profiles rp on rp.id = s.reported_by
    where s.status = 'reported' and g.status = 'disputed'
    order by s.reported_at;
end;
$$;

create function public.admin_dispute_messages(p_gig_id uuid)
returns table (id uuid, sender_username text, body text, created_at timestamptz)
language plpgsql security definer stable set search_path = '' as $$
begin
  if not public.is_esg_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
    select m.id, p.username, m.body, m.created_at from public.chat_messages m
    left join public.profiles p on p.id = m.sender_id
    where m.gig_id = p_gig_id order by m.created_at;
end;
$$;

revoke all on function public.request_dispute_settlement(uuid), public.agree_dispute_settlement(uuid),
  public.report_dispute(uuid, text), public.admin_close_dispute(uuid, text, text),
  public.admin_dispute_queue(), public.admin_dispute_messages(uuid) from public, anon;
grant execute on function public.request_dispute_settlement(uuid), public.agree_dispute_settlement(uuid),
  public.report_dispute(uuid, text), public.admin_close_dispute(uuid, text, text),
  public.admin_dispute_queue(), public.admin_dispute_messages(uuid) to authenticated;

commit;
