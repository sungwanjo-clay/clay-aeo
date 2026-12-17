-- 016: total-funding cap for the startup offer ad audience, matching the Startup Offer Application workflow.
-- A company whose total raised (company_snapshots.total_raised_usd, from Salesforce's total funding field) is above the
-- cap leaves the audience, whatever its stage. No total on record = decided on stage as before.
-- The cap is an offer term, so its value is kept out of the repo: it lives in portfolio.offer_settings.
--
-- After running this file, set the cap (dollars):
--   insert into portfolio.offer_settings (key, value) values ('funding_cap_usd', <CAP_USD>)
--   on conflict (key) do update set value = excluded.value, updated_at = now();
-- Until it is set the cap is off (Infinity).

create table if not exists portfolio.offer_settings (key text primary key, value numeric not null, updated_at timestamptz not null default now());
alter table portfolio.offer_settings enable row level security;
revoke all on portfolio.offer_settings from public;

create or replace function portfolio.offer_funding_cap_usd() returns numeric
language sql stable set search_path = pg_catalog, pg_temp as $$
  select coalesce((select value from portfolio.offer_settings where key = 'funding_cap_usd'), 'Infinity'::numeric)
$$;

create or replace function portfolio.offer_audience(p_week date)
returns table (company_id uuid, name text, domain text, linkedin text, is_stealth boolean, funding_stage text,
               last_round_at date, clay_status text, firm_count int)
language sql stable set search_path = pg_catalog, pg_temp as $$
  select sc.company_id, c.name, c.domain, c.linkedin, c.is_stealth, st.funding_stage, st.last_round_at,
         case when sc.ever_paid then 'churned_6m_plus' when sc.has_workspace then 'free_workspace' else 'not_on_clay' end,
         cardinality(sc.firm_ids)
  from dashboard.snapshot_companies sc
  join dashboard.companies c on c.company_id = sc.company_id
  left join lateral (select s.funding_stage, s.last_round_at, s.total_raised_usd from portfolio.company_snapshots s
                     where s.company_id = sc.company_id and s.snapshot_date <= p_week
                     order by s.snapshot_date desc limit 1) st on true
  where sc.snapshot_date = p_week
    and sc.has_workspace is not null                        -- Clay status was checked
    and sc.paying_now is not true
    and (sc.paying_now is not null or sc.has_workspace = false)
    and (sc.ever_paid = false or (sc.ever_paid and sc.churned_at <= p_week - 182))
    and coalesce(lower(st.funding_stage), '') !~ '(^|[^a-z])series\s*[b-k]([^a-z]|$)|later? stage|(^|[^a-z])late vc|growth|private equity|ipo|buyout|mezzanine'
    and coalesce(st.total_raised_usd, 0) <= portfolio.offer_funding_cap_usd()   -- no total on record = in
$$;

notify pgrst, 'reload schema';
