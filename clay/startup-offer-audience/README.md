# Startup offer ad audience

One list of portfolio companies feeds both the LinkedIn and the Meta audience, so the two platforms stay 1:1.
Rules: `supabase/migrations/014_startup_offer_audience.sql` (docs/startup-metrics.md, "Startup offer ad audience").

Clay GTM workspace (859539):

- **Startup offer audience: add one company** `wf_0tq5ls8i5btSdva4RDF` (published). Webhook or manual input: one company and
  `audience_status` in/out. In: upsert the company (tag "Startup Offer Audience (2026-12)" = in, stage, Clay status), Clay
  people search (up to 10), `pick_people.py` keeps 5, upsert each person (tag in, company domain). Out: tag the company out
  and every person tagged with its domain out. About 1.5 credits per company with people found, 0 without.
- **Startup offer audience: weekly sync** `wf_0tq5nhpZ7s6RCwXDQzc`. Mondays 2:45pm PT, after the portfolio Publish.
  `plan_run.py` → `portfolio_offer_audience_h` (Supabase account) → `build_items.py` → posts each company to the
  per-company workflow (webhook account). A scheduled run sends this week's joiners and leavers, and nothing if this
  Monday's week isn't closed yet. A manual run with `mode = all` sends one page (`offset`, `limit` ≤ 2000) of the whole
  list: the first load, or a full resync.

Audiences fields: companies `audf_0tq5lrikXHPboyoJAk8` (audience), `audf_0tq5lrisMwQqh26XEPx` (stage),
`audf_0tq5lrjB5PvKpJsRsTc` (Clay status); people `audf_0tq5lrj2yZ6KgxHCeBf` (audience), `audf_0tq5lrkdnzUPSvKGc3g`
(company domain). Segments and ad syncs (LinkedIn: companies + people; Meta: people with enhanced match) come from
the audience tag = in.

Known gap: if the portfolio week closes after the Monday run, that week's changes are skipped (the next run compares
the next two weeks). A monthly `mode = all` resync covers it.
