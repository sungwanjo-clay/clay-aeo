-- 013: fix the weekly plan's "new firm" test, and cap first-time discovery. Applies on top of 012.
--
-- 012 used dashboard.firms.roster_refreshed_at, which is almost never set (workflow_runs rarely records a
-- 'roster' run), so nearly every firm looked new and was sent to Discovery. A firm has had its baseline
-- when Discovery has written at least one source run for it (portfolio.source_runs).
--
-- Guard: at most 10 firms go to Discovery in one week (about 4,000 credits). The rest are listed in
-- discover_deferred and get their baseline in later weeks; a jump in new firms is visible, not expensive.

create or replace function public.portfolio_week_plan_h() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare h json := nullif(current_setting('request.headers', true), '')::json;
        k text := coalesce(h->>'x-portfolio-read-key', h->>'x-portfolio-key');
        hold text[] := array['amplitude', 'boardy', 'jp morgan', 'mercury', 'svb'];
        monday date := date_trunc('week', (now() at time zone 'America/Los_Angeles'))::date;
        cap int := 10;
begin
  if k is null or not exists (select 1 from portfolio.ingest_keys ik
                              where ik.revoked_at is null and 'state' = any (ik.kinds) and ik.key_hash = extensions.crypt(k, ik.key_hash)) then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  return (
    with f as (
      select d.name, exists (select 1 from portfolio.source_runs sr where sr.firm_id = d.firm_id) as has_baseline
      from dashboard.firms d
      where lower(d.name) <> all (hold)
    ), n as (
      select name, row_number() over (order by name) as i from f where not has_baseline
    )
    select jsonb_build_object(
      'snapshot_date', monday,
      'listed', (select count(*) from f),
      'refresh', coalesce((select jsonb_agg(jsonb_build_object('firm_name', name) order by name) from f where has_baseline), '[]'::jsonb),
      'discover', coalesce((select jsonb_agg(jsonb_build_object('firm_name', name) order by name) from n where i <= cap), '[]'::jsonb),
      'discover_deferred', coalesce((select jsonb_agg(name order by name) from n where i > cap), '[]'::jsonb))
  );
end $$;

revoke execute on function public.portfolio_week_plan_h() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.portfolio_week_plan_h() from anon, authenticated';
    execute 'grant execute on function public.portfolio_week_plan_h() to anon';
  end if;
end $$;
notify pgrst, 'reload schema';
