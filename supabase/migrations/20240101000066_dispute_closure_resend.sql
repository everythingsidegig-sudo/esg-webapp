-- ESG-OPS-001 v2.1 section 11.3, "Dispute closure": poster and helper are told in the app, and a missed notice may be
-- resent after the committed closure is verified. This adds the existing 'dispute_closed' notice (sent when two members
-- settle, or when ESG closes a reported dispute) to the resendable kinds, using the same rules as 0065:
--   * the closure must be committed (dispute settled or closed by ESG) before anything is resent;
--   * the recipient must still be the poster or the chosen helper on the gig;
--   * the same text is sent again as a new delivery attempt; the dispute and the gig are never touched;
--   * a repeated Resolve still cannot create a second closure notice (admin_close_dispute refuses a closed dispute).
-- Still not here: email (the app does not record email sends).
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

create or replace function esg_private.resendable_notice_type(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('assisted_draft_ready', 'assisted_draft_expired', 'posting_restricted', 'posting_restored',
                    'account_suspended', 'account_reactivated', 'gig_hidden', 'gig_unhidden', 'gig_cancelled_by_admin',
                    'dispute_closed');
$$;

create or replace function esg_private.notice_event_problem(p_notice public.notifications) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user public.profiles;
  v_gig public.gigs;
  v_state text;
begin
  if not esg_private.resendable_notice_type(p_notice.type) then
    return 'This kind of notice is sent once and cannot be resent.';
  end if;
  if p_notice.recipient_id is null then
    return 'The member who received it no longer exists.';
  end if;
  select * into v_user from public.profiles where id = p_notice.recipient_id;
  if not found then
    return 'The member who received it no longer exists.';
  end if;
  if p_notice.type in ('posting_restricted', 'posting_restored', 'account_suspended', 'account_reactivated') then
    if p_notice.type = 'posting_restricted' and v_user.posting_restricted_at is null then return 'Posting is no longer restricted for this member.'; end if;
    if p_notice.type = 'posting_restored' and v_user.posting_restricted_at is not null then return 'Posting is restricted again for this member.'; end if;
    if p_notice.type = 'account_suspended' and v_user.suspended_at is null then return 'This member is no longer suspended.'; end if;
    if p_notice.type = 'account_reactivated' and v_user.suspended_at is not null then return 'This member is suspended again.'; end if;
  else
    if p_notice.gig_id is null then
      return 'The gig is no longer linked to this notice.';
    end if;
    select * into v_gig from public.gigs where id = p_notice.gig_id;
    if not found then
      return 'The gig no longer exists.';
    end if;
    if p_notice.type = 'gig_hidden' and v_gig.hidden_at is null then return 'This gig is no longer hidden.'; end if;
    if p_notice.type = 'gig_unhidden' and v_gig.hidden_at is not null then return 'This gig is hidden again.'; end if;
    if p_notice.type = 'gig_cancelled_by_admin' and v_gig.status::text <> 'cancelled' then return 'This gig is no longer cancelled.'; end if;
    if p_notice.type = 'dispute_closed' then
      select s.status into v_state from public.dispute_settlements s where s.gig_id = p_notice.gig_id;
      if v_state is null or v_state not in ('settled', 'admin_closed') then return 'This dispute is not closed, so there is no closure notice to resend.'; end if;
      if p_notice.recipient_id is distinct from v_gig.poster_id and p_notice.recipient_id is distinct from v_gig.selected_provider_id then
        return 'This member is no longer one of the two people on the gig.';
      end if;
    end if;
    if p_notice.type in ('assisted_draft_ready', 'assisted_draft_expired') then
      select d.state into v_state from public.assisted_drafts d where d.gig_id = p_notice.gig_id;
      if v_state is null then return 'The draft no longer exists.'; end if;
      if p_notice.type = 'assisted_draft_ready' and v_state <> 'pending' then return 'This draft is no longer waiting for the poster to review it.'; end if;
      if p_notice.type = 'assisted_draft_expired' and v_state <> 'expired' then return 'This draft has not expired.'; end if;
    end if;
    if v_gig.poster_id is distinct from p_notice.recipient_id and p_notice.type in ('assisted_draft_ready', 'assisted_draft_expired', 'gig_hidden', 'gig_unhidden') then
      return 'The gig now belongs to someone else.';
    end if;
  end if;
  -- A newer notice of the same kind for the same member and gig replaces this one; resend that one instead.
  if exists (
    select 1 from public.notifications n
    where n.recipient_id = p_notice.recipient_id and n.type = p_notice.type and n.resend_of is null
      and n.gig_id is not distinct from p_notice.gig_id
      and (n.created_at, n.id) > (p_notice.created_at, p_notice.id)
  ) then
    return 'A newer notice of this kind was sent after this one. Resend that one instead.';
  end if;
  return null;
end;
$$;

commit;
