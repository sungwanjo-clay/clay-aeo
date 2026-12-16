-- 014: the startup offer ad audience. One list of portfolio companies, recomputed from each complete week, that feeds
-- both the LinkedIn and the Meta audience (through one Clay Audiences segment), so the two platforms stay 1:1.
--
-- A company is in the audience when, in that week's snapshot:
--   * Stage: Pre-Seed, Seed, Series A or "Early Stage VC" (or any label that doesn't name a later round), or no stage
--     at all (stealth, undisclosed, SAFE, convertible note, series unknown). Out: Series B and later, Later/Late Stage
--     VC, growth, private equity, IPO.
--   * Clay: not paying now, and either never paid or stopped paying at least 6 months (182 days) before the week.
--     A free workspace is fine. Out: paying now, stopped paying under 6 months ago, paid with no known churn date, and
--     companies whose Clay status couldn't be checked.
-- Stage is the latest round Discovery verified (company_snapshots.funding_stage), not Salesforce.
-- This is targeting, not eligibility: the Startup Offer Eligibility workflow still checks every applicant.

create or replace function portfolio.offer_audience(p_week date)
returns table (company_id uuid, name text, domain text, linkedin text, is_stealth boolean, funding_stage text,
               last_round_at date, clay_status text, firm_count int)
language sql stable set search_path = pg_catalog, pg_temp as $$
  select sc.company_id, c.name, c.domain, c.linkedin, c.is_stealth, st.funding_stage, st.last_round_at,
         case when sc.ever_paid then 'churned_6m_plus' when sc.has_workspace then 'free_workspace' else 'not_on_clay' end,
         cardinality(sc.firm_ids)
  from dashboard.snapshot_companies sc
  join dashboard.companies c on c.company_id = sc.company_id
  left join lateral (select s.funding_stage, s.last_round_at from portfolio.company_snapshots s
                     where s.company_id = sc.company_id and s.snapshot_date <= p_week
                     order by s.snapshot_date desc limit 1) st on true
  where sc.snapshot_date = p_week
    and sc.has_workspace is not null                        -- Clay status was checked
    and sc.paying_now is not true
    and (sc.paying_now is not null or sc.has_workspace = false)
    and (sc.ever_paid = false or (sc.ever_paid and sc.churned_at <= p_week - 182))
    and coalesce(lower(st.funding_stage), '') !~ '(^|[^a-z])series\s*[b-k]([^a-z]|$)|later? stage|(^|[^a-z])late vc|growth|private equity|ipo|buyout|mezzanine'
$$;

-- The latest complete, non-staging week (what the dashboard shows).
create or replace view dashboard.startup_offer_audience as
  select a.*, w.snapshot_date
  from (select max(snapshot_date) as snapshot_date from portfolio.snapshots where status = 'complete' and not is_staging) w
  cross join lateral portfolio.offer_audience(w.snapshot_date) a;

-- For the weekly Clay load (header x-portfolio-read-key or x-portfolio-key, 'state' kind, like portfolio_week_plan_h).
--   p_mode 'all'     : the whole audience, a page at a time (first load, or a full resync).
--   p_mode 'changes' : who joined and who left since the previous complete week, so both platforms add and remove alike.
create or replace function public.portfolio_offer_audience_h(p_mode text default 'changes', p_offset int default 0, p_limit int default 1000)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare h json := nullif(current_setting('request.headers', true), '')::json;
        k text := coalesce(h->>'x-portfolio-read-key', h->>'x-portfolio-key');
        cur date; prev date; out jsonb;
begin
  if k is null or not exists (select 1 from portfolio.ingest_keys ik
                              where ik.revoked_at is null and 'state' = any (ik.kinds) and ik.key_hash = extensions.crypt(k, ik.key_hash)) then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  if p_limit < 1 or p_limit > 2000 or p_offset < 0 then raise exception 'limit must be 1–2000, offset ≥ 0'; end if;
  select max(snapshot_date) into cur from portfolio.snapshots where status = 'complete' and not is_staging;
  select max(snapshot_date) into prev from portfolio.snapshots where status = 'complete' and not is_staging and snapshot_date < cur;

  if p_mode = 'all' then
    select coalesce(jsonb_agg(to_jsonb(a) order by a.name, a.company_id), '[]') into out
    from (select * from portfolio.offer_audience(cur) order by name, company_id offset p_offset limit p_limit) a;
    return jsonb_build_object('snapshot_date', cur, 'mode', 'all', 'offset', p_offset, 'rows', out,
                              'total', (select count(*) from portfolio.offer_audience(cur)),
                              'done', jsonb_array_length(out) < p_limit);
  elsif p_mode = 'changes' then
    return (
      with c as (select * from portfolio.offer_audience(cur)),
           p as (select * from portfolio.offer_audience(prev))
      select jsonb_build_object(
        'snapshot_date', cur, 'previous', prev, 'mode', 'changes',
        'total', (select count(*) from c),
        'added', coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from c
                           where prev is not null and not exists (select 1 from p where p.company_id = c.company_id)), '[]'),
        'removed', coalesce((select jsonb_agg(jsonb_build_object('company_id', p.company_id, 'name', p.name, 'domain', p.domain) order by p.name)
                             from p where not exists (select 1 from c where c.company_id = p.company_id)), '[]'))
    );
  else
    raise exception 'p_mode must be all or changes';
  end if;
end $$;

-- Let the dashboard read key export the view too.
create or replace function public.portfolio_export(p_key text, p_view text, p_offset int default 0, p_limit int default 1000) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare out jsonb;
begin
  if not exists (select 1 from portfolio.ingest_keys k
                 where k.revoked_at is null and 'read' = any (k.kinds) and k.key_hash = extensions.crypt(p_key, k.key_hash)) then
    raise exception 'invalid read key' using errcode = '28000';
  end if;
  if p_view not in ('firms', 'roster', 'companies', 'company_status', 'source_coverage', 'review_queue',
                    'snapshots', 'snapshot_companies', 'firm_penetration', 'portfolio_totals', 'source_runs',
                    'startup_offer_audience') then
    raise exception 'unknown view %', p_view;
  end if;
  if p_limit < 1 or p_limit > 5000 or p_offset < 0 then raise exception 'limit must be 1–5000, offset ≥ 0'; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(v)), ''[]'') from (select * from dashboard.%I order by 1, 2 offset %s limit %s) v',
                 p_view, p_offset, p_limit) into out;
  return jsonb_build_object('view', p_view, 'offset', p_offset, 'rows', out, 'done', jsonb_array_length(out) < p_limit);
end $$;

revoke execute on function portfolio.offer_audience(date) from public;
revoke execute on function public.portfolio_offer_audience_h(text, int, int) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.portfolio_offer_audience_h(text, int, int) from anon, authenticated';
    execute 'grant execute on function public.portfolio_offer_audience_h(text, int, int) to anon';
    execute 'revoke all on dashboard.startup_offer_audience from anon, authenticated';
  end if;
end $$;
grant select on dashboard.startup_offer_audience to dashboard_sync;
notify pgrst, 'reload schema';
