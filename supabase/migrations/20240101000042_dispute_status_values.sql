-- ESG-FS-DISP-002: two terminal statuses for a disputed gig. gig_status is a real Postgres enum and a new value
-- can never be used in the transaction that adds it, so this migration ONLY adds the values; everything that
-- uses them is in 20240101000043_dispute_settlement.sql, applied afterward as its own transaction.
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

alter type public.gig_status add value if not exists 'dispute_settled';
alter type public.gig_status add value if not exists 'dispute_admin_closed';

commit;
