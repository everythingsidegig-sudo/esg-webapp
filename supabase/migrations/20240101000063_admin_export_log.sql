-- ESG-OPS-001 v2.1 sections 7.4, 19: every CSV export is recorded and re-checked on the server.
--   The export itself is built by the page from the same search functions the screen uses (so filters and the
--   administrator check are identical to the screen); this function is the export's own gate. It
--   (1) requires an active administrator, so a non-admin cannot obtain a file through the page's code path,
--   (2) records who exported what, with which filters and how many rows, in the append-only admin audit log, and
--   (3) returns the server's time, which the file shows as its "data as of" time.
-- Nothing is changed besides one audit row.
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

create function public.admin_log_export(p_kind text, p_filters jsonb, p_rows integer, p_truncated boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := pg_catalog.now();
begin
  perform esg_private.require_admin();
  if p_kind is null or p_kind not in ('users', 'gigs', 'user_gigs', 'dashboard_categories', 'dashboard_finance') then
    raise exception 'Unknown export.' using errcode = '22023';
  end if;
  if p_rows is null or p_rows < 0 or p_rows > 100000 then
    raise exception 'Invalid row count.' using errcode = '22023';
  end if;
  if p_filters is null or pg_catalog.jsonb_typeof(p_filters) <> 'object' or pg_catalog.length(p_filters::text) > 2000 then
    raise exception 'Invalid filters.' using errcode = '22023';
  end if;
  perform esg_private.admin_log('export', 'export', p_kind,
    pg_catalog.jsonb_build_object('filters', p_filters, 'rows', p_rows, 'truncated', coalesce(p_truncated, false)));
  return pg_catalog.to_char(v_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
end;
$$;

revoke execute on function public.admin_log_export(text, jsonb, integer, boolean) from public, anon, authenticated;
grant execute on function public.admin_log_export(text, jsonb, integer, boolean) to authenticated;

commit;
