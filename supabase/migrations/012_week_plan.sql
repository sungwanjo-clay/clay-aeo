-- 012: the weekly plan, read by the Clay "Portfolio weekly" workflow (scheduled Mondays in Clay).
-- Applies on top of 011. Read-only. Authorized like portfolio_state_h: Clay's existing Supabase writer connection
-- sends x-portfolio-key (granted 'state'), so no new key is needed.
--
-- Returns { snapshot_date, discover: [{firm_name}], refresh: [{firm_name}] }:
--   snapshot_date  this week's Monday (America/Los_Angeles), the week Publish closes
--   discover       listed firms that have never had a successful roster run (new or returning firms: baseline)
--   refresh        every other listed firm
-- Firms on hold (non-investor partners; mirrors clay/portfolio-discovery/routine.json "hold") are left out.

create or replace function public.portfolio_week_plan_h() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare h json := nullif(current_setting('request.headers', true), '')::json;
        k text := coalesce(h->>'x-portfolio-read-key', h->>'x-portfolio-key');
        hold text[] := array['amplitude', 'boardy', 'jp morgan', 'mercury', 'svb'];
        monday date := date_trunc('week', (now() at time zone 'America/Los_Angeles'))::date;
begin
  if k is null or not exists (select 1 from portfolio.ingest_keys ik
                              where ik.revoked_at is null and 'state' = any (ik.kinds) and ik.key_hash = extensions.crypt(k, ik.key_hash)) then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  return (
    select jsonb_build_object(
      'snapshot_date', monday,
      'discover', coalesce(jsonb_agg(jsonb_build_object('firm_name', f.name) order by f.name) filter (where f.roster_refreshed_at is null), '[]'::jsonb),
      'refresh',  coalesce(jsonb_agg(jsonb_build_object('firm_name', f.name) order by f.name) filter (where f.roster_refreshed_at is not null), '[]'::jsonb),
      'listed', count(*))
    from dashboard.firms f
    where lower(f.name) <> all (hold));
end $$;

revoke execute on function public.portfolio_week_plan_h() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.portfolio_week_plan_h() from anon, authenticated';
    execute 'grant execute on function public.portfolio_week_plan_h() to anon';
  end if;
end $$;
notify pgrst, 'reload schema';
