# PLG dashboard → Streamlit: **Startup program** tab, view 2 of 2: **VC and Partners**

> **For Cursor.** This document, together with the PDF export of this view, is the full spec for rebuilding the
> **VC and Partners** view of the PLG Weekly Metrics dashboard in Streamlit. The result must match the current
> dashboard 1:1: the same numbers, copy, layout, colors, fonts, toggles and interactions.
>
> - **Read `01-workspaces.md` and `02-startup-program.md` first.** This view reuses the shared design system,
>   formatting, page shell, health banner, “What moved” engine and Sources panel from `01-workspaces.md` (references
>   like **W§12**), and the program toggle and progress chart from `02-startup-program.md` (references like **S§3**).
> - **This view is different from every other tab in two ways:**
>   1. Its numbers come from **weekly snapshots in Supabase**, not from Snowflake queries on the dashboard’s dates. The
>      dashboard’s date filters don’t apply here and are hidden. Everything is “as of” the latest closed week.
>   2. It counts **companies, not workspaces**: every verified portfolio company of a tracked VC or accelerator,
>      whether or not it ever visited the startup page.
> - The one Snowflake query on this view is the **company detail** panel (D.1), run live when a company row is opened.
> - **PDF** = what it looks like. **This doc** = how it behaves, where every number comes from, and the exact copy. If
>   they disagree on logic or wording, this doc wins. If they disagree on look, the PDF wins.
> - Quoted UI copy is verbatim. Keep the typographic characters (`’ – − · ▸ ▾ ✕ ↑ ↓ ↕ ÷`).
> - Code paths (`components/plg/portfolio/PortfolioView.tsx`, `CompanyDetail.tsx`, `lib/plg/portfolio/*.ts`,
>   `scripts/sync-portfolio.mjs`, `supabase/migrations/*.sql`) refer to the current codebase (repo `clay-aeo`).

---

## Contents

1. [Page shell](#1-page-shell)
2. [Data: where it comes from and how to load it](#2-data)
3. [Definitions](#3-definitions)
4. [Page order and the top controls](#4-page-order-and-top-controls)
5. [The strip (five clickable numbers)](#5-the-strip)
6. [Progress chart](#6-progress-chart)
7. [What moved](#7-what-moved)
8. [Firms table](#8-firms-table)
9. [Companies table](#9-companies-table)
10. [Company detail panel (live Snowflake)](#10-company-detail-panel)
11. [How each list is built (sources)](#11-how-each-list-is-built)
12. [Shared table behaviour](#12-shared-table-behaviour)
13. [Footer, Sources panel, empty and loading states](#13-footer-sources-empty-loading)
14. [Named account lists (Top 20, Extended List)](#14-named-account-lists)
15. [Acceptance checklist](#15-acceptance-checklist)
- [Appendix C: Supabase view definitions](#appendix-c-supabase-view-definitions)
- [Appendix D: company detail SQL (Snowflake)](#appendix-d-company-detail-sql-snowflake)

---

## 1. Page shell

Same shell as the Startup Offer Program view (S§2), with these differences:

| Element | VC and Partners |
|---|---|
| Eyebrow | `PLG weekly metrics · Portfolio · VC and accelerator partners` |
| H1 | `VC and Partners` |
| Sub | `Portfolio companies with a workspace, paying and redeemed` |
| Freshness pill | Shown, same as W§5 (it describes the dashboard’s data end, not this view’s snapshot; the snapshot date is in the top controls, §4) |
| Preset label | **Hidden** |
| Tab bar | **Startup program** highlighted |
| Program toggle | Shown under the tab bar, right option active (S§3) |
| Filter card, sticky filter bar, notice | **Hidden** (this view has its own controls). `--plg-sticky` is therefore `0px` here |
| Health banner | Shown (W§8.2). Problems whose id starts with `portfolio` or `source_` carry the hint `VC and Partners numbers may be incomplete.` |
| Sources panel | Collapsed at the bottom (§13) |

**Routing.** `#portfolio` (or `?tab=portfolio`). Wrap the view in an error boundary named `VC and Partners`.

---

## 2. Data

> **Open decision: Supabase today, Snowflake preferred.** This view’s data lives in Supabase today, and §2.1–2.3 say
> exactly how to read it, so it can be built as is. We’d prefer to consolidate into Snowflake and dbt if that’s
> possible (§2.4). Build the reader behind one function (`load_portfolio() -> PortfolioData`) so the source can be
> swapped without touching the UI.

### 2.1 Pipeline (upstream, not part of the dashboard)

Clay workflows build a weekly snapshot in a Supabase project (schema `portfolio`, reporting views in schema
`dashboard`):
1. **Firm list** from the Venture Partner Program sheet (firm name, type, partner checkbox, To Approve tab…).
2. **Portfolio Discovery**: for each firm, candidate portfolio companies from several sources (firm website and pages,
   Crunchbase, PitchBook, Dealroom, news search, LinkedIn, X, Salesforce). Each candidate is checked against public
   evidence before it counts.
3. **Refresh Clay status**: each company is looked up in Snowflake by exact domain (`DBT.PROD.CUSTOMERS`, Salesforce
   accounts): workspaces, ever paid, paying now, paying ARR, churned ARR, first workspace / first paid dates.
4. **Publish this week**: the week closes; membership is frozen.

Only **complete, non-staging** snapshots are shown. The dashboard reads; it never writes to Supabase.

### 2.2 Views the dashboard reads

| View | One row per | Used for |
|---|---|---|
| `dashboard.snapshots` | snapshot week | which weeks are complete (`status = 'complete' and not is_staging`), the open week being built |
| `dashboard.portfolio_totals` | week × cut (`partnered`, `pending`, `not_partnered`, `all`) | the strip, What moved headline, ARR progress line |
| `dashboard.firm_penetration` | week × firm | Firms table, strip for one firm, What moved drivers |
| `dashboard.snapshot_companies` | week × company (members only) | Companies table |
| `dashboard.firms` | listed firm | names, type, partnership cut, roster refreshed date |
| `dashboard.roster` | company × firm | companies outside the totals (“Not in totals”), source totals |
| `dashboard.companies` | company | name, current domain |
| `dashboard.company_status` | company (latest snapshot) | stage, last round, total funding, sales tier, eligibility |
| `dashboard.source_coverage` | firm × source | §11 |
| `dashboard.source_runs` | firm × source × run | §11 (latest run per firm × source) |

Definitions of the views that produce numbers are in Appendix C (latest versions: migrations `008_churned_arr.sql`,
`009_sales_tier.sql`, `010_firm_list_sync.sql`).

**Access (works today).** The page reads these through `public.portfolio_export(p_key, p_view, p_offset, p_limit)`,
an RPC that takes a read key and returns pages of up to 5,000 rows (`done` is true on the last page). For Streamlit:

| Setting | Value |
|---|---|
| Supabase project URL | `https://erfisyzlrwzdgcafscmz.supabase.co` |
| Endpoint | `POST {url}/rest/v1/rpc/portfolio_export` |
| Headers | `apikey: {SUPABASE_PUBLISHABLE_KEY}`, `Content-Type: application/json` |
| Body | `{"p_key": "{PORTFOLIO_READ_KEY}", "p_view": "<view>", "p_offset": 0, "p_limit": 5000}` |
| Keys | `SUPABASE_PUBLISHABLE_KEY` (the project’s publishable key) and `PORTFOLIO_READ_KEY` (a read-only key; it can call `portfolio_export` and nothing else). The dashboard owner provides both |
| Alternative | connect to Postgres with the read-only `dashboard_sync` role and `select * from dashboard.<view>` (credentials from the dashboard owner) |

Keep the keys in Streamlit secrets (`.streamlit/secrets.toml` locally, the app’s secrets in Snowflake when deployed),
**never in the repo**:

```toml
[portfolio]
supabase_url = "https://erfisyzlrwzdgcafscmz.supabase.co"
publishable_key = "<from the dashboard owner>"
read_key = "<from the dashboard owner>"
```

A Snowflake-hosted Streamlit app needs an external access integration to reach the Supabase host; that is a data team
setting. If it can’t be granted, use the consolidation route in §2.4.

Read the views **one at a time**: the snapshot views are heavy and running them together hits Supabase’s statement
timeout. Retry a view up to 5 times on a statement-timeout error, waiting 5 s × attempt. Cache the assembled data for
6 hours (`st.cache_data`); the data only changes weekly.

### 2.3 Assembling the view’s data (what `scripts/sync-portfolio.mjs` does)

- `complete` = complete, non-staging snapshots, newest first. `latest` = `complete[0]` (or none). `previous` =
  `complete[1].snapshot_date` (or none).
- **Totals**: every complete week’s `portfolio_totals` rows (for the ARR progress line); the strip uses `latest` and
  `previous`.
- **Firm rows**: `firm_penetration` rows for `latest` and `previous` only.
- **Firms**: every row of `dashboard.firms` (`firm_id, name, firm_type, partnership_cut, on_proven_tab, stage_focus,
  region, roster_refreshed_at`).
- **Company rows**, one per company:
  - **Members** of the latest snapshot (`snapshot_companies` for `latest`), `inDenominator = true`:

    | Field | From |
    |---|---|
    | `id`, `name`, `domain` | `company_id`; `companies.name` (`(unknown)` if missing), `companies.domain` |
    | `firms`, `cuts` | `firm_ids`, `cuts` |
    | `lookup` | `lookup_status` (`matched`, `no_exact_match`, `needs_review`, `failed`, `missing`) |
    | `hasWorkspace`, `workspaces` | `has_workspace` (true / false / null), `workspace_count` |
    | `everPaid`, `payingNow` | `ever_paid`, `paying_now` (true / false / null = unknown) |
    | `redemption`, `eligibleToDate` | `redemption_status`, `eligible_to_date` |
    | `payingArr`, `churnedArr`, `churnedAt` | `paying_arr_usd`, `churned_arr_usd`, `churned_at` |
    | `firstWsAt`, `firstPaidAt` | `first_workspace_at`, `first_paid_at` (dates) |
    | `stage`, `lastRoundAt` | `company_status.funding_stage`, `last_round_at` |
    | `totalFunding` | `company_status.total_raised_usd` when > 0, else absent (never 0) |
    | `salesTier` | `company_status.sales_tier` when set |
  - **Outside the totals**: roster rows that are not `in_denominator`, not already members, with
    `verification_status` in `verified` or `review`. One row per company, `inDenominator = false`, firms and cuts
    gathered from all its roster rows, every status field null, `redemption = 'not_connected'`, and
    `notCountedReason`:
    - `in_review` when `verification_status = 'review'`;
    - else `not_verified` when it has qualifying sources;
    - else `workspace_match_only`.
  - Sort all rows by name.
- **Flags**:
  - `arrConnected`: some matched company in the latest week has `paying_arr_usd` not null.
  - `churnConnected`: some company in the latest week has `churned_arr_usd > 0`.
  - `eligibilityConnected`: some `company_status` row for the latest week has `funding_fit` set and not `unknown`.
- **Open week**: the open, non-staging snapshot, if any: `{snapshot_date, lookups}`.
- **Sources**: `source_coverage` rows (`companies`, `only_this_source`); `sourceTotals[firm]` = distinct verified
  companies per firm in `roster`; the **latest** `source_runs` row per firm × source (`status`, `companies`, `cap_hit`,
  `error` cut to 120 characters for runs that weren’t `ok`, `recorded_at` as a date).

`syncedAt` (shown in the top controls) = when you assembled the data, i.e. the cache fill time.

### 2.4 Preferred: consolidate into Snowflake and dbt (if possible)

The goal is one source for every tab: Snowflake, with the logic in dbt. That is possible here, with one dependency.

**What dbt can replace.**
- The `dashboard.*` views (Appendix C) become dbt community models (`models/community/…`, building into
  `dbt.community`). The SQL carries over almost one for one.
- The **Refresh Clay status** step goes away. Today a Clay workflow looks each company up in Snowflake and writes the
  answer into Supabase. In dbt it is a join on domain to `DBT.PROD.CUSTOMERS` (workspaces, ever paid, paying now,
  `ARR`, churn from the last invoice annualized, first workspace and first invoice dates), so it is never stale.
- Weekly history. Which companies counted in a week follows from evidence timestamps (a relationship counts from its
  first qualifying evidence, `first_observed_at`). Numbers that can’t be rebuilt later, such as each week’s paying ARR,
  are kept with a dbt snapshot taken weekly.

**What it needs: a landing place in Snowflake.** dbt only transforms data already in the warehouse. These come from
outside and are written by Clay workflows today: the firm list (Venture Partner Program sheet), discovered companies
and their evidence, verification status, and source runs. They need raw tables in Snowflake that the workflows (or a
sheet / connector sync) can write to. Ask the data team where those can land; `streamlit_apps.writeback` is set aside
for apps saving data, so a raw landing schema may be the better fit.

**If consolidation goes ahead**, keep the view identical: build models that return the same columns as the Supabase
views in §2.2, point `load_portfolio()` at them, and check one closed week’s strip, Firms table and Companies totals
against the Supabase numbers before switching over. Until then, read Supabase as in §2.2.

---

## 3. Definitions

| Term | Definition |
|---|---|
| **Firm** | A VC fund or accelerator on the Venture Partner Program list. `firm_type` is `vc_fund`, `accelerator` or `other` |
| **Partnership cut** | `pending` if the firm is on the To Approve tab; else `partnered` if its Partner box is checked; else `not_partnered` |
| **Verified portfolio** (the denominator) | Companies verified as backed by the selected firms, frozen when the week closed. A company counts when `verification_status = 'verified'` and at least one source that counts toward the denominator backs it (the firm’s own site, PitchBook, Crunchbase, Dealroom, announcements). Companies found only by matching our own workspaces don’t count |
| **With a workspace** | At least one Clay workspace, free or paid, matched on exact domain (`lookup_status = 'matched'`) |
| **Unknown** | Lookup `needs_review`, `failed` or `missing`. Never counted as zero |
| **Penetration** | with a workspace ÷ verified portfolio |
| **Ever paid / Paying now** | Over the company’s matched workspaces (any one is enough). `no_exact_match` → both false. Unknown when no workspace row says |
| **Paying unknown** | Has a workspace, paid status not read |
| **Paying ARR** | Current paying ARR: `DBT.PROD.CUSTOMERS.ARR` summed over the company’s distinct workspaces with `BINARY_CURRENT_CUSTOMER = 1`. 0 = read, nothing paying |
| **Churned** | Ever paid and nothing paying now. A company still paying from another workspace isn’t churned |
| **Churned ARR** | For a churned company, its last invoice annualized (`LATEST_INVOICE_AMOUNT` × 12 monthly, × 4 quarterly, × 2 bi-annually, × 1 yearly). `churned_at` = latest subscription cancellation (else latest invoice) |
| **Churned in 90 days** | Churned with `churned_at ≥ snapshot_date − 90` (computed, not shown) |
| **Eligible** | Ever confirmed eligible: some snapshot on or before this week had `funding_fit = 'fits'` and `net_new_check = 'pass'` (Seed or Series A, VC-backed, net-new workspace). The redemption denominator |
| **Redeemed** | Eligible and `redemption_status = 'redeemed'`. **Not connected** until promo-code redemptions arrive (`redemption_connected` false) |
| **Shared by partner** | On a portfolio list the firm sent us directly (`partner_list` evidence) |
| **Recently funded** | `last_round_at` within the 12 months before the snapshot week |

**How totals add up.** A company backed by two firms counts **in both firm rows** and **once** in a cut total or the
grand total. So firm rows add up to more than the total. This is the same for every count and for ARR.

---

## 4. Page order and top controls

A column, gap 24px / 32px from `sm`:

1. **Top controls** row (below)
2. If there is no complete snapshot: the **No completed snapshot** card (§13). Otherwise:
   1. the strip and its explanation line (§5)
   2. the progress chart (§6), when it has metrics
   3. What moved (§7)
   4. the Firms card (§8)
3. the Companies card (§9), when there is a latest week
4. the Sources card, “How each list is built” (§11)
5. the footer note (§13)

### 4.1 Top controls

A wrapping row, gap 12px, items centred:

1. **Cut switch**: a segmented control (W§2.4, `md` size), labelled `Firm cut`. Options in this order: `All firms`,
   `Partnered`, `Not partnered`, `Pending approval`. Default `All firms`.
2. **List switch** (§14): two toggle pills, `Top 20` and `Extended List`, in a group labelled `Account list`.
3. **Firm picker**: a label `Firm` (14px `muted`, gap 8px) and a select (rounded-full, padding 8px 12px, 14px, white,
   1px `border`). First option `Every firm` (cut All) or `Every {cut label lower-cased} firm`, e.g.
   `Every partnered firm`. Then the firms that have a row in the latest week **in this cut**, A–Z. Disabled when there
   are none.
4. **As-of line** (13px mono `muted`): `As of the week of {fmtDate(latest)} · synced {fmtDate(syncedAt)}`, or
   `No completed weekly snapshot yet`.

`fmtDate` on this view = `Mon D, YYYY` (`en-US`, month short, UTC), e.g. `Dec 7, 2026`; `–` for null.

### 4.2 Filter state and how controls interact

| State | Default | Changed by | Side effects |
|---|---|---|---|
| `cut` | `all` | cut switch (top, Firms bar, Companies bar: the same state) | clears `firm`, resets Companies paging |
| `list` | none | list switch (all three places) | resets Companies paging, closes the open company. Remembered per viewer |
| `firm` | none | firm picker (top or Companies bar), clicking a Firms row or a Sources row (toggles), the `✕` chip | resets Companies paging |
| `step` | none | clicking a strip number (toggles) | sets `status` to that step’s filter (or `All` when cleared), resets paging |
| `status` | `All` | Companies status chips | clears `step`; choosing `Churned` also sorts Companies by Churned ARR, high to low |
| `tier` | `all` | Companies tier chips (toggle; clicking the active one clears it) | resets paging |
| `q` | `''` | Companies search | resets paging |
| sorts | Firms: Paying ARR high→low; Companies: Company A–Z; Sources: Firm A–Z | headers | Companies paging resets on sort |
| paging | 150 rows per table | `Show … more`, `Show all`, `Collapse to 150` | |
| open company | none | clicking a company row (toggles; one at a time) | |

**Streamlit.** Keep these in `st.session_state`. Put `cut`, `firm` and `list` in `st.query_params` too, so a link
reproduces the view. The list choice is “remembered per viewer” today (browser storage key `plg.portfolio.list`); a
query param plus session state is an acceptable replacement.

---

## 5. The strip

Five clickable tiles in a grid: 1 column, 2 from `sm`, **5** from `xl`, gap 12px.

**Which counts.**
- No list selected: `c` = the `portfolio_totals` row for (`latest`, `cut`), or the `firm_penetration` row for
  (`latest`, `firm`) when a firm is picked. `p` = the same for `previous` (no previous → no deltas).
- A list selected (§14): `c` = counts recomputed from the list’s companies that are in the totals, after the cut and
  firm filters (§14.3). `p` = none.
- No `c` (nothing for this cut or firm this week): instead of the strip, 15px `muted`:
  `No verified portfolio companies for {firm name | cut label lower-cased} in this week.`

**Tile** (a button, `aria-pressed`): radius 22px, padding 20px, gap 8px, left-aligned.
- Background `tile`; when selected `#E8F6F8` with an inset 2px `pos` ring (`box-shadow: inset 0 0 0 2px #2F5BEA`).
- Row 1: eyebrow + InfoTip (`About {label}`). Clicking the InfoTip must not toggle the tile.
- Row 2: value, mono **34px**, line-height 1, `ink`. Not-connected tiles show `Not connected` at 22px, `faint`.
- Row 3: 14px `muted`, snug.

| Step | Label | Value | Row 3 | Click filters Companies to |
|---|---|---|---|---|
| `portfolio` | `Verified portfolio` | `fmtInt(c.portfolio)` | `the denominator`, then with `p`: ` · {+ or −}{|Δ|} vs last week` | `All` |
| `workspace` | `With a workspace` | `fmtInt(c.with_workspace)` | **`{fmtPct(pen)}`** (bold mono) ` penetration`, then with `p`: ` · {fmtPp(Δpen × 100)}`. If `workspace_unknown > 0`, a new line `{n} unknown (lookup failed or in review)` | `With a workspace` |
| `paying` | `Paying now` | `fmtInt(c.paying_now)` | **`{fmtPct(paying_now / portfolio)}`** ` of portfolio · {ever_paid} ever paid`; if ARR connected, new line **`{fmtUsd(paying_arr_usd)}`** ` current paying ARR`; if churn connected, new line **`{fmtUsd(churned_arr_usd)}`** ` churned ARR · {churned} churned`; if `paying_unknown > 0`, new line `{n} with a workspace, paid status unknown` | `Paying now` |
| `eligible` | `Eligible` | `fmtInt(eligible_to_date)`, or `Not connected` when eligibility isn’t connected (reason `The weekly eligibility check isn’t writing snapshots yet`) | `confirmed since tracking began` | `Eligible` |
| `redeemed` | `Redeemed` | `fmtInt(redeemed)`, or `Not connected` when `redemption_connected` is false (reason `Promo-code redemptions aren’t connected`) | connected: **`{fmtPct(redeemed / eligible_to_date)}`** ` of eligible`; else `÷ eligible = redemption rate` | `Redeemed` |

`Δ` in tile 1 uses `+` / `−` (U+2212) and thousands separators. `churned` falls back to `ever_paid − paying_now`
(never below 0) when the view doesn’t have the column.

**InfoTips** (Def format, W§2.4: definition / `Source:` / note):

| Step | Definition | Source | Note |
|---|---|---|---|
| portfolio | `Companies verified as backed by the selected firms, frozen when the week closed.` | `Firm rosters, Harmonic, PitchBook, Crunchbase, Dealroom, portfolio pages` | `Companies found only by matching our own workspaces don’t count.` |
| workspace | `Companies with at least one Clay workspace, free or paid, matched on exact domain.` | `Snowflake, read by the Refresh Clay status workflow` | `Failed lookups show as unknown, never zero.` |
| paying | `Companies with a workspace paying now. Churned ARR = last invoice, annualized, for companies that paid before and pay nothing now.` | `Snowflake · CUSTOMERS` | |
| eligible | `Companies ever confirmed eligible (Seed or Series A, VC-backed, net-new workspace). The redemption denominator.` | `Weekly snapshots` | |
| redeemed | `Eligible companies that redeemed the startup offer.` | | `Needs promo-code redemptions, not connected yet.` |

**`fmtUsd`** on this view: null → `–`; negative → `−` + the positive form; ≥ 1M → `$1.2M` (no decimal from $10M:
`$12M`); ≥ 1K → `$340K` (rounded); else `$900`.

**Explanation line** under the strip (14px `muted`), built from up to three parts:
1. If a list is selected: **`{Top 20 | Extended List}`** (bold `ink`) `: {inPortfolio} of {list size} companies are in the verified portfolio`,
   plus ` (before the firm filter)` when a cut other than All or a firm is set, then `; the numbers count those. `, an
   underlined link button `Show every company` (clears the list), and `. `.
2. If a firm is picked: `Showing {firm}. ` + underlined `Show the whole cut` (clears the firm) + `. `.
3. Always: `Click a number to list exactly those companies below; click a company to open its account, use cases and touchpoints. Penetration is over the whole verified portfolio; redemption only over companies confirmed eligible.`

---

## 6. Progress chart

The progress card from S§7 (same look, picker, tooltips and empty state), title `Progress`. There is no
previous-period line on this view, so there is no legend; only the note shows in the footer row. Shown only when
there is a latest week.

**Population.** This week’s verified companies for the cut and firm (`filterCompanies(status All)`, **not** narrowed by
the list, search, tier or status). `dated` = those with `firstWsAt`. `n` = all of them.

**Weeks.** `end` = the latest snapshot date. `start` = `mondayOf(earliest firstWsAt)` if that is within the last 104
weeks, else `mondayOf(end − 728 days)`. One point per 7 days from `start` up to `end`; a point `d` covers up to
`e = d + 6`. Labels `fmtShort(d)`.

Per point, over `dated`:
- `ws` = companies with `firstWsAt ≤ e`;
- `paid` = companies with `firstPaidAt ≤ e`;
- `paying` = of those, companies paying now, or whose `churnedAt > e`.

“A year ago” = the 53rd point from the end, when it exists.

| id | Option label | Points | Format | Summary |
|---|---|---|---|---|
| `ws` | `Companies with a workspace` | `ws` | `fmtInt` | `{last ws} now · {year-ago ws} a year ago` (the year-ago part only when it exists) |
| `pen` | `Penetration` | `ws / n` | `fmtPct(v, 0)` on the axis | `{fmtPct(last ws / n)} of {n} portfolio companies · {fmtPct(year-ago ws / n)} a year ago` |
| `paying` | `Paying companies` | `paying` | `fmtInt` | as `ws` |
| `paid` | `Ever paid` | `paid` | `fmtInt` | as `ws` |
| `arr` | `Paying ARR (weekly snapshots)` | one point per closed snapshot week: `paying_arr_usd` from `portfolio_totals` for the cut (or `firm_penetration` for the firm), oldest first; null when ARR isn’t connected | `fmtUsd` | `{fmtUsd(latest)} in the latest closed week · {n} week(s) so far` |

The first value in each summary is mono `ink`. With no `dated` companies the four company metrics have all-null points
and show their empty text.

- Empty text (company metrics): `Workspace history arrives with the next Clay status refresh (it adds when each company first got a workspace and first paid).`
- Note (company metrics): `Built from this week’s verified portfolio{ for {firm}}: when each company first got a workspace, first paid, and churned.`
- ARR empty text: `Paying ARR appears once a weekly snapshot closes with ARR.`
- ARR note: `One point per closed weekly snapshot; it fills in week by week.`

---

## 7. What moved

The shared card (W§12.1–12.3), comparing the **latest** closed week with the **previous** one, for the selected cut.
It ignores the firm, list and Companies filters. Drivers are firms (in the cut). Firm names are “name” runs.

**Inputs.** `c`, `p` = `portfolio_totals` for (`latest`, `cut`) and (`previous`, `cut`). `L`, `P` = firm rows in the cut
for each week.

**Where it stands** (a paragraph; only when ARR is connected and `c.paying_arr_usd > 0`):
`{paying_now} portfolio companies pay {usd(paying_arr_usd)} ARR, {with_workspace} of {portfolio} verified companies ({pct(with_workspace / portfolio)}) have a Clay workspace. `
then, for the top 3 firms by paying ARR (ARR > 0):
`The largest backers by paying ARR: {firm} {usd(arr)} ({share}% of the total; {paying_now} paying); {firm} …; and {firm} …. A company backed by several firms counts under each of them, so firm shares add up to more than 100%.`
(Separators: `; ` between items, ` and ` before the last; `share` = firm ARR ÷ cut ARR, rounded.)

**Cases.**
- No `c`: empty text `No closed weekly snapshot yet.`
- `c` but no `p` (first week): drivers = [Where it stands] if any. Empty text, when there is no Where it stands:
  `The week of {latest} is the first closed snapshot, so there's nothing to compare yet.` (straight apostrophe, as in
  the code). Headline lines without a change: `Verified portfolio companies`, `With a Clay workspace`, `Paying now`,
  `Paying ARR` (usd).
- Otherwise:

**Headline lines:** `headlineLine` for `Verified portfolio companies` (portfolio), `With a Clay workspace`,
`Paying now`, `Paying ARR` (kind usd), `Churned ARR` (kind usd). For usd lines the value is `usd(n)` and the change is
relative (`pct`).

**Drivers**, in order (omit nulls). Items = every firm in either week, `cur`/`prev` from its row (0 when missing):
1. `driverPara('Verified companies', 'companies', portfolio, items, {noun: 'firms'})`
2. `driverPara('Companies with a Clay workspace', 'companies', with_workspace, items, {noun: 'firms'})`
3. `driverPara('Paying companies', 'companies', paying_now, items, {noun: 'firms'})`
4. If both weeks have paying ARR: `driverPara('Paying ARR', 'ARR', paying_arr_usd, items, {usd: true, noun: 'firms'})`
5. If both weeks have churned ARR and either is non-zero:
   `driverPara('Churned ARR', 'ARR', churned_arr_usd, items, {usd: true, noun: 'firms', goodUp: false})` (an increase
   is shown in the “bad” color)
6. `ratePara('Workspace penetration', {with_workspace, 'companies with a workspace'}, {portfolio, 'verified companies'})`
7. `ratePara('Paying share', {paying_now, 'paying companies'}, {with_workspace, 'companies with a workspace'})`
8. Where it stands, if any.

`driverPara` with `usd: true` (extends W§12.3): amounts read `usd(|n|)` and signed amounts `+$12K` / `−$3K` instead of
`+n unit`; the flat lead reads `flat at {usd(cur)}`.

**Emerging signals** (up to 3), over latest firm rows:
- New this week with ≥ 10 verified companies:
  `{firm} (new this week): {portfolio} verified companies, {with_workspace} with a workspace, {paying_now} paying.`
- Paying ARR grew by ≥ $50,000: `{firm}: paying ARR {usd(before)} → {usd(now)}; {paying_now} paying companies.`

**Anomalies** (up to 5): a firm with ≥ 20 verified companies last week whose count fell by half or more (or that
vanished):
`{firm}: verified companies {before} → {now}. A drop this size usually means a source run failed this week rather than companies leaving the portfolio.`

---

## 8. Firms table

**Card**, padding 20px / 32px, gap 16px. H2 `Firms`.

**Sticky bar** directly under the H2: `position: sticky; top: var(--plg-sticky, 0px); z-index: 20`, background `card`,
1px `border` bottom, padding 12px, bleeding to the card edges (−20px / −32px with matching padding), wrapping row with
gap 12px. Contents:
1. the cut switch (same state as the top one, labelled `Which firms`);
2. the list switch;
3. a count (13px mono `muted`): `{n} firm` / `{n} firms`;
4. when a firm is picked, a chip `{firm} ✕` (rounded-full, padding 6px 12px, 13px, background `#E8F6F8`, 1px `pos`
   border) that clears it.

Under it (15px `muted`): `Click a firm to filter the numbers and companies to it. A company backed by two firms counts in both rows, once in the totals.`

**Rows.** The latest week’s `firm_penetration` rows in the cut (the list does **not** narrow this table). Clicking a
row picks that firm (clicking the picked firm clears it). The picked row has background `#E8F6F8`. Cursor pointer.

**Columns** (all sortable; numbers right-aligned mono; widths: table min 1280px):

| Header | Sort | Cell | Header tooltip (also in “What each column means”) |
|---|---|---|---|
| `Firm` | name | firm name, weight 600, no wrap | |
| `Type` | type | `Accelerator`, else `VC fund` | |
| `Partner` | cut | `Partnered` / `Pending approval` / `Not partnered` | `Partnered = the Partner box is checked in the Venture Partner Program sheet and the firm isn’t on To Approve. Pending = on To Approve.` |
| `Paying ARR` | paying_arr_usd | `fmtUsd`, weight 600; `Not connected` (reason `Current paying ARR arrives with the next Clay status refresh`) when ARR isn’t connected | `Current paying ARR (Snowflake CUSTOMERS.ARR for workspaces paying now) across the firm’s portfolio companies. Ranks which funds’ portfolios bring the most revenue. A company backed by two firms counts in both rows.` |
| `Churned ARR` | churned_arr_usd | `fmtUsd`, `$0` in `faint` when 0; `Not connected` (reason `Churned ARR arrives with the next Clay status refresh`) when churn isn’t connected | `ARR lost from portfolio companies that paid before and pay nothing now: each one’s last invoice, annualized. Sort by it to find the portfolios to re-engage. A company backed by two firms counts in both rows.` |
| `Portfolio` | portfolio | `fmtInt` | `Verified portfolio companies in the latest week: the denominator.` |
| `With a workspace` | with_workspace | `fmtInt` | |
| `Penetration` | penetration | `fmtPct(with_workspace / portfolio)` | `With a workspace ÷ portfolio.` |
| `Unknown` | workspace_unknown | `fmtInt`, `amberInk` when > 0, `faint` when 0 | `Companies whose workspace lookup failed or needs review. Not counted as zero.` |
| `Paying now` | paying_now | `fmtInt` | |
| `Ever paid` | ever_paid | `fmtInt` | |
| `Eligible` | – | `fmtInt` or `Not connected` | `Confirmed eligible since tracking began.` |
| `Redeemed` | – | `fmtInt` or `Not connected` | |
| `Shared by partner` | shared_by_partner | `fmtInt` | `Companies that were on a portfolio list the firm sent us directly. A coverage check on our own discovery; shown once a firm has shared a list.` **Column hidden unless some row has a value > 0.** |
| `Roster refreshed` | refreshed | `fmtDate(roster_refreshed_at)` in `muted` | `Last successful roster run for the firm.` |

Ties sort by firm name. **Empty:** `No firm in this cut has a roster in this week yet.` (14px `muted`).

**Total row** (a sticky footer, §12), only when there are 2+ rows and no firm is picked: background `#F7F6F2`, 2px
`ink` top border. First cell (spanning Firm, Type, Partner), weight 600: `Total · each company once`. When ARR is
connected and the firm rows’ ARR sum differs from the total (rounded), a second line (12px `muted`, normal weight):
`Firm rows add up to {fmtUsd(sum)}: companies backed by several firms count in each.` Then the totals from `c` (the
strip’s counts) in each column, weight 600 for Paying ARR, Churned ARR, Portfolio, With a workspace, Penetration and
Paying now; `–` in `faint` under Shared by partner; Roster refreshed empty.

Under the table: the paging control (§12); then, if firms in the cut have no row this week (no roster yet), 13px
`muted`: `{n} more firm in this cut has no roster yet.` / `{n} more firms in this cut have no roster yet.`; then the
`What each column means` disclosure (§12).

---

## 9. Companies table

Shown when there is a latest week.

**Card**, padding 20px / 32px, gap 16px.

**Header row**: H2 `Companies` on the left; on the right an `Export CSV` button (rounded-full, padding 8px 16px, 14px,
weight 500; `ink` background and white text when there are rows; `#EFEEEA` and `faint` text, `not-allowed` cursor,
when there are none). Tooltip: `Download these {n} companies as CSV`.

**Sticky bar** (same style as §8), contents in order:
1. cut switch;
2. list switch;
3. **tier chips** (group `Filter by Salesforce sales tier`), single toggle, clicking the active one clears it:
   - `Tier 1–2` (tooltip `Salesforce sales tier 1 or 2`): `Tier 1` or `Tier 2`;
   - `Tier 3–4` (`Salesforce sales tier 3 or 4`): `Tier 3` or `Tier 4`;
   - `Unmatched` (`No Salesforce record, or no sales tier on it`): no sales tier.

   Chip style: rounded-full, padding 6px 12px, 13px; on = `ink` background, white text, `ink` border; off = white,
   `ink` text, `border`.
4. **firm select** (`aria-label` `Filter companies by firm`): `Every firm` / `Every {cut} firm`, then the firms that
   back at least one counted company in the cut, A–Z, each as `{firm} ({n})`. Its border is `ink` while a firm is
   picked.
5. **search** (`type=search`), placeholder `Search company or domain`, rounded-full, padding 8px 16px, 14px, min width
   240px. Matches the name (case-insensitive, contains) or the domain (contains).
6. **status chips** (group `Filter by status`), single-select, same chip style, in this order:

| Chip | Shows |
|---|---|
| `All` | companies in the totals (with a list selected: every company on the list, counted or not) |
| `Not on Clay` | in totals, `hasWorkspace = false` |
| `Recently funded · not on Clay` | in totals, not on Clay, recently funded (§3) |
| `With a workspace` | in totals, `hasWorkspace = true` |
| `Paying now` | in totals, `payingNow = true` |
| `Churned` | in totals, `everPaid = true` and `payingNow = false` (also sorts by Churned ARR, high to low) |
| `Ever paid` | in totals, `everPaid = true` |
| `Lookup unknown` | in totals, `hasWorkspace` null |
| `Eligible` | in totals, eligible to date |
| `Redeemed` | in totals, redeemed |
| `Not in totals` | companies outside the totals |

**Which rows.** Start from all company rows (or, with a list selected, the list’s rows, §14). Keep a row when:
- a firm is picked → the row’s firms include it; else a cut other than All → the row’s cuts include it;
- the search matches;
- the status rule matches;
- the tier chip matches the row’s `salesTier`.

**Summary line** under the bar (14px mono `muted`):
`{n} company|companies`, then, when ARR is connected and some counted row matched,
` · {paying} paying · {fmtUsd(arr)} paying ARR` (the ARR bold `ink`), then, when churn is connected and some matched row
churned, ` · {churned} churned · {fmtUsd(churnArr)} churned ARR`. These sums cover **every** matching row (all pages),
counting only rows in the totals; a row’s churned ARR counts only when it isn’t paying now.

**Export error** (13px `neg`), when a download fails: `Export was cancelled or isn’t available here.`

**Table**, min width 1120px, inside a scroll box (§12). Row click opens the detail panel (§10). Columns:

| Header | Sort | Cell |
|---|---|---|
| `Company` | name | `▸` (closed) / `▾` (open) in an 16px-wide 11px `muted` slot, then the name (weight 600); under it the domain in 13px mono `muted`, or `stealth · no domain` |
| `Firm(s)` | firms (number of backers; a first click sorts fewest first, the column tip notwithstanding) | firm names joined `, ` (14px); `Not in portfolio` italic `faint` for list placeholders |
| `Type` | type | `VC fund`, `Accelerator`, or `VC fund + accelerator` when its backers are both; `–` |
| `Partner` | cut | the closest partnership among its backers: `Partnered`, then `Pending approval`, then `Not partnered`; `–` |
| `Paying ARR` | arr | weight 600 mono: `fmtUsd(payingArr)`; `$0` in `faint` when 0; `–` when ARR isn’t connected or the row isn’t in totals |
| `Churned ARR` | churn | `fmtUsd(churned ARR)` (0 if paying now); `$0` `faint`; `–` as above. Tooltip on a non-zero cell: `Churned {fmtDate(churnedAt)}: last invoice, annualized` (date omitted when unknown) |
| `Total funding` | funding | `fmtUsd(totalFunding)`, `–` when absent |
| `Sales tier` | tier | `Tier 1`…, `–` |
| `Clay workspace` | workspaces | see below |
| `Paid` | paid | see below |
| `Offer` | – | see below |
| `Stage` | stage | funding stage, `–` |
| `Last round` | lastRoundAt (newest first) | `fmtDate`, `–` |
| `In totals` | – | `Yes`, or (in `muted`) `No · not in a tracked portfolio` (list placeholder), `No · still being verified` (in_review), `No · only matched to our workspaces`, `No · not verified` |

**Clay workspace cell:**
- not in totals → `–` (`faint`);
- `hasWorkspace = true` → an `on_track` pill (W§2.2): `{n} workspace` / `{n} workspaces`, or `Matched` when the count
  is unknown;
- `false` → `Not on Clay`;
- unknown → `Unknown · lookup failed` / `Unknown · needs review` / `Unknown · not looked up` in `amberInk`.

**Paid cell:** not in totals or workspace unknown → `–`; paying now → **`Paying now`** (bold); ever paid →
`Ever paid`; no workspace, or `payingNow` and `everPaid` both false → `No` (`muted`); else `Unknown` (`amberInk`).

**Offer cell:** not in totals → `–`. When eligibility isn’t connected **and** redemption is `not_connected` → `Not
connected` (reason `Eligibility snapshots and promo-code redemptions aren’t connected yet`). Otherwise
`{Eligible | Not confirmed | Not connected} · {redemption not connected (faint) | **Redeemed** | Not redeemed}`.

**Sort values** (exactly what the cells show; blanks always last):
- `workspaces`: count (or 1 when matched without a count), 0 for not on Clay, null for unknown;
- `paid`: 2 paying now, 1 ever paid, 0 known never paid, null unknown;
- `arr` / `churn`: null when the cell shows `–`;
- `cut`: rank 0/1/2 as above;
- ties by name.

First-click direction: high to low for `Paying ARR`, `Churned ARR`, `Total funding`, `Clay workspace` and `Last round`;
low to high / A to Z for every other column (including `Firm(s)` and `Paid`, whose values are numbers but which start
ascending).

**Total row** (sticky footer, §12), when ARR is connected and some matching row is in totals: background `#F7F6F2`, 2px
`ink` top border.
- First cell (spanning Company, Firm(s), Type, Partner), weight 600:
  `Total · {n} company|companies`, plus ` (all pages)` when more rows match than are shown.
- `fmtUsd(arr)` under Paying ARR, `fmtUsd(churnArr)` (or `–`) under Churned ARR (both weight 600).
- Two empty cells, then under Clay workspace…: `{paying} paying now`, plus ` · {churned} churned` when any. The rest
  empty.

**Empty:** `No companies match these filters.` (14px `muted`).

Under the table: the paging control and `What each column means` (§12) with these definitions:

| Column | Definition |
|---|---|
| `Company` | `Name and current domain.` |
| `Firm(s)` | `Firms in the list that back it. Sorting puts companies with the most backers first.` |
| `Type` | `Type of the backing firm(s): VC fund or accelerator.` |
| `Partner` | `The closest partnership among its backing firms: Partnered, then Pending, then Not partnered.` |
| `Paying ARR` | `Current paying ARR across the company’s Clay workspaces.` |
| `Churned ARR` | `For a company that paid before and pays nothing now: its last invoice, annualized. Hover for the churn date. Sort by it for the re-engagement list.` |
| `Total funding` | `Total funding raised, from the company’s Salesforce account. Blank when it has no Salesforce record or Salesforce has no amount. Sort with “Not on Clay” to find well-funded companies that aren’t paying. It’s Salesforce’s figure as recorded, so a few records are clearly wrong (billions for a seed company); check the outliers before acting on them.` |
| `Sales tier` | `The Salesforce sales tier (Tier 1 is the highest). Blank without a Salesforce record.` |
| `Clay workspace` | `From Clay’s Snowflake lookup: matched (with the number of workspaces), no exact match, or unknown when the lookup failed or needs review.` |
| `Paid` | `Paying now, ever paid, or not. Unknown when Clay didn’t read paid status.` |
| `Offer` | `Eligible since tracking began, and redemption. Redemption shows Not connected until promo-code events are in.` |
| `In totals` | `Whether the company counts in the numbers above. Yes = a firm-first source (the firm’s own site, PitchBook, Crunchbase, Dealroom, announcements) verified the firm backs it. No = still being verified, or we only found it by matching our own Clay workspaces, which can’t prove who invested.` |

### 9.1 CSV export

Exports **every** row matching the filters (all pages), in the current sort order. File name:

`portfolio-{latest}-{list-}{firm slug | cut}-{status slug}{-tier}.csv`

- `{list-}`: `top20-` / `extended-` when a list is on;
- firm slug = lower-cased firm name with runs of non-alphanumerics replaced by `-`;
- status slug the same rule on the status label (e.g. `recently-funded-not-on-clay`);
- `-{tier}` = `-t12`, `-t34` or `-none` when a tier chip is on.

Columns, in order:
`company, domain, firms, in_denominator, lookup_status, has_workspace, workspaces, ever_paid, paying_now, paying_arr_usd, churned_arr_usd, churned_at, total_funding_usd, sales_tier, eligible_to_date, redemption, stage, last_round_at`

- `firms` = names joined `; `.
- `in_denominator` = `yes`, else the not-counted reason (or `no`).
- Booleans `true` / `false`, nulls empty.
- Quote a value containing `"`, `,` or a newline, doubling `"`. Lines end with `\n`, with a trailing newline.

In Streamlit, use `st.download_button` with this file name and CSV.

---

## 10. Company detail panel

Clicking a company row toggles an expanded row under it (one open at a time). The clicked row gets background
`#E8F6F8` and loses its bottom border; the detail row has background `#F4FAFB`, spans all columns, padding 0 12px
16px. The panel inside stays within the visible width of the horizontally scrolling table (sticky at left 12px, width =
scroll box width − 24px), so it doesn’t scroll sideways with the columns.

**Data.** One live Snowflake query per company (D.1), by its domains: its own domain plus any alternate spelling from
the named lists (§14.2, `lookupDomains`). Run it only when the row is opened; cache by the domain set (in Streamlit,
`st.cache_data(ttl=6h)` on the SQL text). Nothing is stored.

**States** (14px):
- no domain: `No domain, so there’s nothing to look up in Salesforce or Clay.` (`muted`);
- loading: `Loading {name} from Salesforce and Clay…` (`muted`);
- error: `Couldn’t load the account details. {message}` (`neg`).

**Value cleaning** (applied to every text value): `''`, `null`, `unknown`, `undefined`, `not applicable`,
`no campaign`, `none` (any case, trimmed) mean empty. A person whose name contains `integration user` is not an owner
(empty). Dates are cut to `YYYY-MM-DD` and shown as `fmtDate`.

**Layout** (column, gap 16px, padding 8px 0):

**1. Facts card** (white, 1px `border`, radius 18px, padding 16px; grid 2 columns, 4 from `md`, 7 from `xl`, gap 16px).
Each fact: label (11px uppercase mono `muted`, letter-spacing 0.12em), value (15px weight 600, truncated; `–` in
`faint` normal weight when empty), optional sub (12px `muted`). From the first Salesforce account (most recent
activity first):

| Label | Value | Sub |
|---|---|---|
| `Account owner` | owner | the account name, or `No Salesforce account on this domain` |
| `GTM engineer` | GTME | |
| `Growth strategist` | growth strategist | |
| `HQ` | `{city}, {state}, {country}` (empty parts dropped; country omitted when `United States`) | `Salesforce shipping address` / `Salesforce billing address` |
| `Sales tier` | tier | |
| `Account stage` | account stage, else account type | |
| `Last activity` | `fmtDate(last activity)` | when there are more accounts on the domain: `{n} more Salesforce account(s) on this domain` |

**2. Three columns** from `xl` (`1.1fr 1fr 1fr`, gap 16px), stacked below. Each section is a white card, 1px `border`,
radius 18px, padding 16px, gap 12px, with a title (15px weight 600) and an optional note on the right (12px mono
`muted`).

**a. `Use cases in Clay`**, note `last 90 days`.
- No workspace on the domain: `No Clay workspace on this domain.`
- Workspaces but no adopted use case:
  `No use case scored as adopted yet. Not seen doesn’t mean not used: only assets the model can read get scored.`, or,
  when there was no scored activity, `No scored activity in the last 90 days. Not seen doesn’t mean not used: only assets the model can read get scored.`
- Otherwise use cases grouped by pillar (group label as in the facts label style). Pillar names: `data_foundation` →
  `Data foundation`, `crm_health` → `CRM health`, `rep_enablement` → `Rep enablement`, `marketing` → `Marketing`,
  `outbound` → `Outbound`, `inbound` → `Inbound`; any other pillar → underscores to spaces, first letter capitalised;
  none → `Other`. Use cases sorted by days adopted (most first), then name. Each row (14px, gap 12px): the name
  (truncated, full name as tooltip); a 64×6px track `#E7E5E0` with a `pos` fill of `days / 90`; and `{days}d · since
  {fmtDate(first observed)}` (12px mono `muted`, tooltip `Adopted on {days} of the last 90 days; last seen {date}`).
- Footer when there are workspaces (12px `muted`):
  `{n} workspace(s) on this domain · scored activity on {active days} of 90 days · {share}% of assets scored. “Since” is the first day the model saw it, not when they started.`
  (the share part only when known, 0 decimals).

**b. `Touchpoint trail`**, note `{n} touch(es)` plus ` · first form {date}` when there is a form fill.
- Oldest first (the query returns newest first; reverse it), in a list that scrolls past 420px.
- Each touch: a dot on a vertical timeline (an 11px circle with a 2px `pos` border, **filled** `pos` for form fills,
  i.e. touch type containing `form`, white otherwise; a 1px `border` line joining dots, none after the last), then:
  - `{fmtDate} · {type or 'Touchpoint'}` (12px mono `muted`);
  - the offer (14px weight 600), when present;
  - `{contact or 'Unknown contact'}` + ` · {job level}` + ` · {qualification}` (13px; the extra parts `muted`);
  - `{channel} · {subtype} · partner {partner}` (12px `muted`, empty parts dropped);
  - when there is a meeting or opp: `Meeting booked {date} with {owner}` and/or `Opp: {stage}`, joined ` · ` (12px
    `ink`).
- None: `No marketing touchpoints on this domain.`

**c. Right column** (two stacked sections):
- `Latest rep activity`, note `completed, newest first`. A list scrolling past 260px. Each: `{fmtDate} · {kind}` (mono
  `muted`), the subject with any leading `[…]` tag (and an optional `:`) removed, truncated, `(no subject)` when empty;
  the owner (12px `muted`). None: `No completed rep activity on the Salesforce account.`
- `Opportunities`, note `open first`. Each row: name (weight 600, truncated, `Opportunity` when empty) and under it
  `{type} · created {date} · {GTM engineer}` (12px `muted`); on the right the stage (won → `pos`; closed → `muted`
  normal weight; open → `ink` weight 600) and under it `{fmtUsd(amount)} · {close date}` (12px mono `muted`). `fmtUsd`
  here: `$1.2M`, `$340K`, `$900`. None: `No opportunities on the Salesforce account.`

**3. Footnote** (12px `faint`):
`Live from Salesforce and dbt via Sigma, looked up by {domains joined ' / '}. Touchpoints use the same model as the inbound lead trail dashboard.`
(Reword “via Sigma” to the new source, e.g. `Live from Salesforce and dbt in Snowflake`.)

**Limits:** up to 3 accounts, 40 touchpoints, 15 activities, 8 opportunities.

---

## 11. How each list is built

**Card**, padding 20px / 32px, gap 16px. H2 `How each list is built`. Sub (15px `muted`):
`Total companies is each firm’s unique verified companies. Each source column is how many of them that source found, with how many only that source found in brackets; most companies are found by several sources, so the columns add up to more than the total. Every candidate is checked against public evidence before it counts, whichever source found it. A source in orange or red had a partial or failed run this week (hover for detail).`

**Rows.** The firms in the Firms table (latest week, cut). With no latest week: every firm with coverage. Click a row to
pick that firm (toggle); the picked row is `#E8F6F8`. Nothing renders when there are no firms.

**Columns** (all sortable, headers 12px uppercase mono, sticky top inside the scroll box; table min width 1080px):
1. `Firm` (A–Z first), weight 600;
2. `Total companies` (tooltip `Unique verified companies across all sources. Sources overlap (most companies are found by several), so the source columns add up to more than this.`), weight 600 mono, `–` when unknown;
3. one column per source that appears anywhere, in this order and with these names:

   | source id | Header |
   |---|---|
   | `official_portfolio` | `Firm website` |
   | `official_page` | `Firm pages` |
   | `crunchbase` | `Crunchbase` |
   | `pitchbook` | `PitchBook` |
   | `dealroom` | `Dealroom` |
   | `google` | `News search` |
   | `linkedin` | `LinkedIn` |
   | `x` | `X` |
   | `salesforce` | `Salesforce` |

   Cell: `{companies}` then ` ({only})` in `muted`, mono; `–` in `faint` when the source has no coverage for the firm.
   The number is colored by that source’s latest run status: `ok` → `ink`, `partial` → `amberInk`, `failed` → `neg`,
   `skipped` → `faint`. Tooltip: `{source}: {status} on {fmtDate(recorded_at)}, {n} candidates` + ` (hit its cap)` +
   ` · {error}`; `Not run for this firm` when there is no run.
4. `Last run` (newest first): the latest `recorded_at` over the firm’s sources, `fmtDate`, `muted`.

Ties by firm name. Paging (§12) with the word `firms`. Footnote (13px `muted`):
`Salesforce is our own CRM: it shows which accounts already list the firm as an investor, so it confirms rather than discovers.`

---

## 12. Shared table behaviour

**Scroll box.** The Firms, Companies and Sources tables each sit in a box with `overflow: auto`, max height 620px,
`overscroll-behavior: contain`. The header row is sticky at the top of the box (background `card`, z-index 10); the
total row is sticky at the bottom (`#F7F6F2`, 2px `ink` top border plus a 1px `ink` shadow above). The sticky filter
bars (§8, §9) are outside the box and stick to the page.

**Sort headers.** Uppercase buttons with `↑` / `↓` on the active column, a faint `↕` (35% opacity) on others; active
header `ink`, others `muted`; `aria-sort` set. Clicking the active column flips it. A new column starts **high to low**
for numeric columns and for dates (`Last round`, `Roster refreshed`, `Last run`), **A to Z** for text; the Companies
table lists its exceptions in §9. Blanks always sort last.

**Paging** (`MoreLess`), shown only when a table has more than 150 rows. A wrapping row (gap 8px, 14px `muted`):
`Showing {shown} of {total} {what}` (mono), then buttons (rounded-full, padding 8px 16px, 14px, white, 1px `border`,
`ink`): `Show {min(150, rest)} more` (while rows remain), `Show all` (when more than 150 remain), `Collapse to 150`
(when more than 150 are shown).

**`What each column means`.** A `<details>` (14px) whose summary is that text in `muted`. Inside, a definition list:
2 columns from `md` (`180px 1fr`, gap 24px × 8px): the column name (weight 600) and its definition (`muted`). Only
columns with a definition are listed.

**Streamlit.** These tables need sorting by header click, row click, sticky headers and footers inside a scroll box,
and an expanded detail row. Build them with the bidirectional custom component from W§18.4 (HTML table in, events
out: `sort`, `row_click`, `page`). `st.dataframe` can’t match the look or the expanded row.

---

## 13. Footer, Sources, empty and loading

**Footer note** (13px `muted`), always last:
`Source: the Clay portfolio workflow → Supabase weekly snapshots (roster frozen at the week’s close; workspace and paid status from Clay’s Snowflake lookup). This tab reads only the Supabase reporting views. Redemption stays Not connected until promo-code redemptions are available.`

**Sources and SQL panel** (W§16.2), rows (`DATA`, `SOURCE`, `NOTES`):

| Data | Source | Notes |
|---|---|---|
| `Firms, rosters, verified companies` | `Supabase · schema portfolio (written by Clay workflows: Portfolio Discovery, Refresh Clay status, Publish this week)` | `Firm list from the Venture Partner Program sheet` |
| `Clay workspace, paying, ARR, churn` | `Snowflake via the Refresh Clay status workflow: DBT.PROD.CUSTOMERS, Salesforce accounts` | `Written into weekly snapshots` |
| `Reporting views` | `Supabase · schema dashboard: firms, roster, companies, company_status, snapshots, snapshot_companies, firm_penetration, portfolio_totals, source_coverage, source_runs` | `Read through the read-key RPC public.portfolio_export; synced weekly into this dashboard (scripts/sync-portfolio.mjs)` (reword to how Streamlit reads it) |

Query blocks:
- `Read one view (Supabase SQL editor)`: one `select * from dashboard.{view};` line per view above.
- `Read one view (REST, with a read key)`:
  ```
  POST /rest/v1/rpc/portfolio_export
  {"p_key": "<read key>", "p_view": "firm_penetration", "p_offset": 0, "p_limit": 1000}
  ```
  note `Pages of up to 5,000 rows; "done" is true on the last page. Read keys live in portfolio.ingest_keys.`

Note: `Definitions of every view are in supabase/migrations (latest: 009_sales_tier.sql) in the clay-aeo repository.`

**Loading:** `Loading the portfolio snapshot…` (15px `muted`).
**Not synced** (the data can’t be read): `The portfolio data hasn’t been synced to this dashboard yet.` (15px `muted`).

**No completed snapshot** (data loads, but no week has closed): a card (padding 20px / 32px, gap 8px), H2
`No completed snapshot yet`, then (15px `muted`):
`{n} firms are loaded from the Venture Partner Program sheet. Numbers appear here once the first weekly snapshot closes: Clay builds the roster, looks each company up in Snowflake and writes the week to Supabase.`
and, when a week is open (15px `ink`):
`The week of {fmtDate(open week)} is being built: {lookups} companies looked up so far. It closes once every firm in the week has run.`
The Companies card is hidden in this state; the Sources card still shows.

---

## 14. Named account lists

### 14.1 What they are

Two account lists from the **Q4 Startup SLG** Google Sheet (read only; never edit the sheet), used as quick filters:

| id | Label | Sheet tab | How it is built |
|---|---|---|---|
| `top20` | `Top 20` | `Top 20` | column A company names; domains from `Name (domain)` in the cell, else the previous Top 20, else the extended tab, else the previous extended list; rows starting with `*` skipped; names that resolve nowhere are left out |
| `extended` | `Extended List` | `Extended list Dec7 ` (trailing space) | column A company, column B website; rows without a valid website skipped; duplicates by domain skipped |

**Membership is by domain only.** Matching by name pairs the wrong companies. Some companies have two spellings (sheet
vs portfolio); an entry with one of these domains gets both:
`supabase.io` ↔ `supabase.com`, `crosbylegal.com` ↔ `crosby.ai`, `corp.town.com` ↔ `town.com`.

A website cell becomes a bare lower-case host (scheme, `www.`, path, query and anything after a space removed) and must
look like a domain, else it’s skipped.

**Where the page gets them.** A copy is built into the code (`lib/plg/portfolio/lists.json`, shape
`{"top20": [{"name", "domains": [...]}], "extended": [...]}`). A bi-weekly routine rebuilds it from the sheet and the
page uses that newer copy when present. It refuses to write a rebuild when: the extended tab header isn’t
`Company | Website`; the Top 20 header isn’t `Company`; fewer than 50 extended or 10 Top 20 companies resolved; or more
than 30% (and more than 5) of a list would be removed at once. For Streamlit, ship `lists.json` with the app and, if
the data team wants, refresh it from the sheet on the same schedule with the same checks.

### 14.2 The switch

Two pills in a group labelled `Account list`, gap 6px: `Top 20`, `Extended List`. Rounded-full, padding 6px 12px,
13px. On: `pos` background and border, white text. Off: white, `ink` text, 1px `border`. Clicking the active one turns
the list off. Tooltip: `Only the {n} companies on the “{tab name}” tab of the Q4 Startup SLG sheet`. The same switch
appears in the top controls and both sticky bars.

### 14.3 What a list changes

- **Rows** (`listRows`): one row per list entry, in list order. If one of its domains matches a company row’s domain,
  that company row (each company once); otherwise a **placeholder** row: the list name, first domain, no firms, not in
  totals with reason `not_in_portfolio`, every status null. Placeholders still open the detail panel by domain.
  `inPortfolio` = entries that matched.
- **Strip counts** (`countsOf`), over the list rows after the cut and firm filters, counting only rows in the totals:
  `portfolio` = their number; `with_workspace`, `no_exact_match`, `workspace_unknown` by `hasWorkspace`
  (true / false / null); `ever_paid`, `paying_now`; `paying_unknown` = has a workspace and paying unknown;
  `eligible_to_date`; `redeemed`; `redemption_connected` = any row not `not_connected`; `paying_arr_usd` = sum;
  `churned` = ever paid and not paying now; `churned_arr_usd` = sum of churned ARR of rows not paying now. No
  previous week, so no deltas.
- **Companies table**: the list rows instead of all companies; status `All` shows every list row, counted or not.
- **Firms table, progress chart and What moved are not narrowed** by the list.

---

## 15. Acceptance checklist

**Numbers.** For the latest closed week, the strip, the Firms table (every column and the total row) and the
Companies summary line match the current dashboard for: All firms; each cut; one firm; each list. A company backed by
two firms counts in both firm rows and once in the total; the “Firm rows add up to …” line appears when ARR differs.

**Unknowns.** Unknown lookups and paid status show as Unknown, never 0. Eligible and Redeemed stay Not connected until
their sources are connected.

**Shell.** Tab bar highlights Startup program; the program toggle shows VC and Partners active; no filter card, no
compact filter bar, no preset label.

**Sticky.** The Firms and Companies bars stick to the top of the page while their card is on screen; table headers
stick inside their scroll box and the total rows stick to its bottom.

**Interactions.**
- Clicking a strip tile filters Companies; clicking it again clears it. Clicking a status chip clears the tile.
- Firm rows and Sources rows pick a firm; the ✕ chip and “Show the whole cut” clear it.
- `Churned` sorts by Churned ARR.
- Sorting follows §12; paging shows 150 at a time.
- Export downloads exactly the filtered rows with the file name from §9.1.
- Opening a company runs D.1 once and shows the four sections; reopening is instant (cached).

**Copy.** Every quoted string above, including header tooltips and the “What each column means” lists.

---

## Appendix C: Supabase view definitions

The latest definition of each view the dashboard reads, copied from `supabase/migrations` (PostgreSQL). They are here
so the definitions in §3 can be checked against the source; Streamlit only needs to `select *` from them (§2.2).

### C.0 Partnership cut

```sql
create function portfolio.partnership_cut(f portfolio.firms) returns text language sql immutable as $$
  select case when f.on_to_approve_tab then 'pending' when coalesce(f.partner_checkbox, false) then 'partnered' else 'not_partnered' end
$$;
```

### C.1 `dashboard.snapshots` (003_header_auth_staging.sql)

```sql
create or replace view dashboard.snapshots as
  select s.snapshot_date, s.status, s.completed_at, s.reopened_count,
         (select count(*) from portfolio.snapshot_membership m where m.snapshot_date = s.snapshot_date) as member_links,
         (select count(distinct company_id) from portfolio.snapshot_membership m where m.snapshot_date = s.snapshot_date) as member_companies,
         (select count(*) from portfolio.workspace_lookups l where l.snapshot_date = s.snapshot_date) as lookups,
         s.snapshot_date = (select max(snapshot_date) from portfolio.snapshots where status = 'complete' and not is_staging) as is_latest_complete,
         s.is_staging
  from portfolio.snapshots s;
```

### C.2 `dashboard.snapshot_companies` (008_churned_arr.sql)

```sql
create or replace view dashboard.snapshot_companies as
  with mem as (
    select m.snapshot_date, m.company_id, array_agg(distinct m.firm_id) as firm_ids,
           array_agg(distinct m.partnership_cut) as cuts, bool_or(m.shared_by_partner) as shared_by_partner
    from portfolio.snapshot_membership m group by m.snapshot_date, m.company_id
  ), ws as (
    select snapshot_date, company_id, count(distinct workspace_id) as workspace_count,
           array_agg(distinct match_method order by match_method) as match_methods,
           bool_or(ever_paid) as any_ever_paid, bool_or(paying_now) as any_paying_now,
           count(ever_paid) as ever_paid_known, count(paying_now) as paying_now_known
    from portfolio.workspace_matches group by snapshot_date, company_id
  )
  select mem.snapshot_date, mem.company_id, mem.firm_ids, mem.cuts, mem.shared_by_partner,
         coalesce(l.lookup_status, 'missing') as lookup_status,
         case l.lookup_status when 'matched' then true when 'no_exact_match' then false end as has_workspace,
         case when l.lookup_status = 'matched' then ws.workspace_count when l.lookup_status = 'no_exact_match' then 0 end as workspace_count,
         ws.match_methods,
         case when l.lookup_status = 'no_exact_match' then false when l.lookup_status = 'matched' and ws.ever_paid_known > 0 then ws.any_ever_paid end as ever_paid,
         case when l.lookup_status = 'no_exact_match' then false when l.lookup_status = 'matched' and ws.paying_now_known > 0 then ws.any_paying_now end as paying_now,
         l.first_workspace_at, l.first_paid_at,
         coalesce(l.redemption_status, 'not_connected') as redemption_status, l.redeemed_at,
         e.funding_fit, e.net_new_check, fe.first_eligible_at, (fe.first_eligible_at is not null) as eligible_to_date,
         case when l.lookup_status = 'no_exact_match' then 0 when l.lookup_status = 'matched' then l.paying_arr_usd end as paying_arr_usd,
         -- Churned = paid before, nothing paying now. Its ARR is what it paid on its last invoice, annualized.
         case when l.lookup_status = 'no_exact_match' then 0
              when l.lookup_status = 'matched' and ws.paying_now_known > 0 and ws.ever_paid_known > 0 and ws.any_ever_paid and not ws.any_paying_now then l.churned_arr_usd
              when l.lookup_status = 'matched' and ws.paying_now_known > 0 then 0 end as churned_arr_usd,
         case when l.lookup_status = 'matched' and ws.any_ever_paid and not ws.any_paying_now then l.churned_at end as churned_at
  from mem
  left join portfolio.workspace_lookups l on l.snapshot_date = mem.snapshot_date and l.company_id = mem.company_id
  left join ws on ws.snapshot_date = mem.snapshot_date and ws.company_id = mem.company_id
  left join portfolio.company_snapshots e on e.snapshot_date = mem.snapshot_date and e.company_id = mem.company_id
  left join lateral (select min(h.snapshot_date) as first_eligible_at from portfolio.company_snapshots h
                     where h.company_id = mem.company_id and h.snapshot_date <= mem.snapshot_date
                       and h.funding_fit = 'fits' and h.net_new_check = 'pass') fe on true;
```

### C.3 `dashboard.firm_penetration` (008_churned_arr.sql)

```sql
create or replace view dashboard.firm_penetration as
  select m.snapshot_date, m.firm_id, m.partnership_cut,
         count(*)                                                        as portfolio,
         count(*) filter (where m.shared_by_partner)                     as shared_by_partner,
         count(*) filter (where c.has_workspace)                         as with_workspace,
         count(*) filter (where c.lookup_status = 'no_exact_match')      as no_exact_match,
         count(*) filter (where c.lookup_status in ('needs_review', 'failed', 'missing')) as workspace_unknown,
         count(*) filter (where c.ever_paid)                             as ever_paid,
         count(*) filter (where c.paying_now)                            as paying_now,
         count(*) filter (where c.has_workspace and c.paying_now is null) as paying_unknown,
         count(*) filter (where c.eligible_to_date)                      as eligible_to_date,
         count(*) filter (where c.eligible_to_date and c.redemption_status = 'redeemed') as redeemed,
         bool_or(c.redemption_status <> 'not_connected')                 as redemption_connected,
         coalesce(sum(c.paying_arr_usd), 0)                              as paying_arr_usd,
         count(*) filter (where c.paying_now and c.paying_arr_usd is null) as paying_arr_unknown,
         count(*) filter (where c.ever_paid and not c.paying_now)          as churned,
         coalesce(sum(c.churned_arr_usd), 0)                             as churned_arr_usd,
         count(*) filter (where c.ever_paid and not c.paying_now and c.churned_at >= m.snapshot_date - 90) as churned_90d
  from portfolio.snapshot_membership m
  join dashboard.snapshot_companies c on c.snapshot_date = m.snapshot_date and c.company_id = m.company_id
  group by m.snapshot_date, m.firm_id, m.partnership_cut;
```

### C.4 `dashboard.portfolio_totals` (008_churned_arr.sql)

```sql
create or replace view dashboard.portfolio_totals as
  with x as (
    select c.*, cut from dashboard.snapshot_companies c, unnest(c.cuts || '{all}'::text[]) cut
  )
  select snapshot_date, cut,
         count(*)                                                   as portfolio,
         count(*) filter (where has_workspace)                      as with_workspace,
         count(*) filter (where lookup_status = 'no_exact_match')   as no_exact_match,
         count(*) filter (where lookup_status in ('needs_review', 'failed', 'missing')) as workspace_unknown,
         count(*) filter (where ever_paid)                          as ever_paid,
         count(*) filter (where paying_now)                         as paying_now,
         count(*) filter (where has_workspace and paying_now is null) as paying_unknown,
         count(*) filter (where eligible_to_date)                   as eligible_to_date,
         count(*) filter (where eligible_to_date and redemption_status = 'redeemed') as redeemed,
         bool_or(redemption_status <> 'not_connected')              as redemption_connected,
         coalesce(sum(paying_arr_usd), 0)                           as paying_arr_usd,
         count(*) filter (where paying_now and paying_arr_usd is null) as paying_arr_unknown,
         count(*) filter (where ever_paid and not paying_now)      as churned,
         coalesce(sum(churned_arr_usd), 0)                         as churned_arr_usd,
         count(*) filter (where ever_paid and not paying_now and churned_at >= snapshot_date - 90) as churned_90d
  from x group by snapshot_date, cut;
```

### C.5 `dashboard.firms` (010_firm_list_sync.sql)

```sql
create or replace view dashboard.firms as
  select f.firm_id, f.name, f.firm_type, f.partner_checkbox, f.on_proven_tab, f.on_to_approve_tab,
         f.stage_focus, f.is_multi_stage, f.sector_focus, f.region, f.outreached, f.referral_utm_campaign, f.referral_utm_medium,
         (select max(finished_at) from portfolio.workflow_runs w where w.firm_id = f.firm_id and w.workflow = 'roster' and w.status = 'succeeded') as roster_refreshed_at,
         portfolio.partnership_cut(f) as partnership_cut,
         f.removed_at
  from portfolio.firms f
  where f.removed_at is null;
```

### C.6 `dashboard.roster` (001_portfolio.sql)

```sql
create view dashboard.roster as
  with ev as (
    select e.relationship_id,
           array_agg(distinct e.source order by e.source) as sources,
           array_agg(distinct e.source order by e.source) filter (where s.counts_toward_denominator) as qualifying_sources,
           min(e.first_observed_at) filter (where s.counts_toward_denominator) as first_qualified_at,
           bool_or(e.source = 'partner_list') as shared_by_partner,
           max(e.last_observed_at) as last_observed_at,
           (array_agg(e.evidence_url order by s.counts_toward_denominator desc, e.first_observed_at) filter (where e.evidence_url is not null))[1] as evidence_url
    from portfolio.relationship_evidence e join portfolio.sources s using (source)
    group by e.relationship_id
  )
  select cf.relationship_id, cf.company_id, cf.firm_id, cf.relationship, cf.round_or_batch, cf.invested_at,
         cf.verification_status, coalesce(ev.sources, '{}') as sources, coalesce(ev.qualifying_sources, '{}') as qualifying_sources,
         ev.first_qualified_at, coalesce(ev.shared_by_partner, false) as shared_by_partner, ev.last_observed_at, ev.evidence_url,
         (cf.verification_status = 'verified' and ev.first_qualified_at is not null) as in_denominator
  from portfolio.company_firms cf left join ev using (relationship_id);
```

### C.7 `dashboard.companies` (001_portfolio.sql)

```sql
create view dashboard.companies as
  select c.company_id, c.name, c.is_stealth, c.industry, c.hq_country, c.created_at as first_seen_at,
         (select ci.value from portfolio.company_identifiers ci where ci.company_id = c.company_id and ci.id_type = 'domain' and ci.retired_at is null
           order by ci.first_seen_at desc limit 1) as domain,
         coalesce((select array_agg(ci.value order by ci.first_seen_at) from portfolio.company_identifiers ci
           where ci.company_id = c.company_id and ci.id_type = 'domain'), '{}') as all_domains,
         (select ci.value from portfolio.company_identifiers ci where ci.company_id = c.company_id and ci.id_type = 'linkedin' limit 1) as linkedin
  from portfolio.companies c;
```

### C.8 `dashboard.company_status` (009_sales_tier.sql)

```sql
create or replace view dashboard.company_status as
  select s.company_id, s.snapshot_date, s.funding_stage, s.last_round_at, s.last_round_amount_usd, s.total_raised_usd, s.is_vc_backed,
         s.headcount, s.headcount_growth_6m_pct, s.funding_fit, s.funding_fit_reason, s.clay_account, s.net_new_check, s.net_new_reason,
         s.offer_tier_credits, s.opportunity_score, s.score_drivers, s.data_gaps,
         h.first_funding_fit_at, h.first_eligible_at, s.sales_tier
  from (select distinct on (company_id) * from portfolio.company_snapshots order by company_id, snapshot_date desc) s
  join (select company_id,
               min(snapshot_date) filter (where funding_fit = 'fits') as first_funding_fit_at,
               min(snapshot_date) filter (where funding_fit = 'fits' and net_new_check = 'pass') as first_eligible_at   -- enters the cumulative eligible cohort
        from portfolio.company_snapshots group by company_id) h using (company_id);
```

### C.9 `dashboard.source_coverage` (001_portfolio.sql)

```sql
create view dashboard.source_coverage as
  select r.firm_id, src as source, count(*) as companies,
         count(*) filter (where cardinality(r.sources) = 1) as only_this_source
  from dashboard.roster r, unnest(r.sources) src
  where r.verification_status = 'verified'
  group by r.firm_id, src;
```

### C.10 `dashboard.source_runs` (004_incremental_state.sql)

```sql
create view dashboard.source_runs as
  select sr.run_id, sr.firm_id, sr.source, sr.status, sr.companies, sr.new_companies, sr.cap_hit, sr.checkpoint, sr.error, sr.recorded_at
  from portfolio.source_runs sr;
```

## Appendix D: company detail SQL (Snowflake)

The query the detail panel runs when a company row is opened (§10), with Sigma table ids replaced by warehouse paths.
Generated for the domains `supabase.io` and `supabase.com` (a list entry with an alias, §14.1). The domain list goes
into every `IN (...)`. Only lower-case, valid domains are allowed (`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`);
with none, don’t run the query.

`USER` is a reserved word in Snowflake, so the Salesforce user table is quoted: `FIVETRAN.SALESFORCE."USER"`. Check
the table names against your warehouse.

Each row has `k` (`acct`, `tp`, `act`, `opp`, `uc`, `cov`), an order `ord` and 13 text columns `c1`…`c13`:

| `k` | rows | `c1` … |
|---|---|---|
| `acct` | up to 3, most recent activity first | id, name, owner, GTME, growth strategist, city, state, country, HQ source (`Shipping` / `Billing`), tier, stage, type, last activity |
| `tp` | up to 40, newest first | timestamp, contact, job level, touchpoint type, offer, channel, qualification, contact owner, opp stage, meeting date, meeting owner, partner, subtype |
| `act` | up to 15, newest first | date, subject, kind (task subtype), owner |
| `opp` | up to 8, open first then newest | created, name, stage, amount, type, close date, is closed, is won, GTM engineer, owner role |
| `uc` | one per use case adopted in the last 90 days | label, days adopted, first observed, last seen, workspaces, pillar |
| `cov` | one | workspaces on the domain, active days, average share of assets scored, last active day |

Booleans arrive as text (`true` / `false`). Sort rows by `ord` before reading them.

### D.1 Company detail

```sql
WITH acct AS (
  SELECT a."ID" AS "id", a."NAME" AS "name", uo."NAME" AS "owner", ug."NAME" AS "gtme", us."NAME" AS "gs",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_CITY" ELSE a."BILLING_CITY" END AS "city",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_STATE" ELSE a."BILLING_STATE" END AS "state",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_COUNTRY" ELSE a."BILLING_COUNTRY" END AS "country",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN 'Shipping' WHEN a."BILLING_CITY" IS NOT NULL THEN 'Billing' ELSE NULL END AS "hq_src",
    a."SALES_TIER_C" AS "tier", a."ACCOUNT_STAGE_C" AS "stage", a."TYPE" AS "type", a."LAST_ACTIVITY_DATE" AS "last_act",
    ROW_NUMBER() OVER (ORDER BY a."LAST_ACTIVITY_DATE" DESC NULLS LAST, a."CREATED_DATE") AS "rn"
  FROM FIVETRAN.SALESFORCE.ACCOUNT a
  LEFT JOIN FIVETRAN.SALESFORCE."USER" uo ON uo."ID" = a."OWNER_ID"
  LEFT JOIN FIVETRAN.SALESFORCE."USER" ug ON ug."ID" = a."GTME_C"
  LEFT JOIN FIVETRAN.SALESFORCE."USER" us ON us."ID" = a."GROWTH_STRATEGIST_C"
  WHERE a."IS_DELETED" = false AND LOWER(a."DOMAIN_C") IN ('supabase.io', 'supabase.com')
),
ws AS (
  SELECT DISTINCT CAST(c."WORKSPACE_ID" AS text) AS "wid" FROM DBT.PROD.CUSTOMERS c WHERE LOWER(c."DOMAIN") IN ('supabase.io', 'supabase.com')
),
tp AS (
  SELECT f.*, ROW_NUMBER() OVER (ORDER BY f."TOUCHPOINT_TIMESTAMP_UTC" DESC) AS "rn"
  FROM DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL f WHERE LOWER(f."ACCOUNT_DOMAIN") IN ('supabase.io', 'supabase.com')
),
act AS (
  SELECT k."ACTIVITY_DATE" AS "d", k."SUBJECT" AS "subject", k."TASK_SUBTYPE" AS "subtype", uk."NAME" AS "owner",
    ROW_NUMBER() OVER (ORDER BY k."ACTIVITY_DATE" DESC NULLS LAST, k."CREATED_DATE" DESC) AS "rn"
  FROM FIVETRAN.SALESFORCE.TASK k
  LEFT JOIN FIVETRAN.SALESFORCE."USER" uk ON uk."ID" = k."OWNER_ID"
  WHERE k."IS_DELETED" = false AND k."STATUS" = 'Completed' AND k."ACCOUNT_ID" IN (SELECT "id" FROM acct)
    AND (k."TYPE" IS NULL OR k."TYPE" <> 'Routing')
    AND (k."SUBJECT" IS NULL OR (k."SUBJECT" NOT LIKE '[Gong In]%' AND k."SUBJECT" NOT LIKE '[Sales @ In]%' AND k."SUBJECT" NOT LIKE 'Routing Triggered%'))
),
opp AS (
  SELECT o.*, ROW_NUMBER() OVER (ORDER BY CASE WHEN o."IS_CLOSED" THEN 1 ELSE 0 END, o."CREATED_DATE" DESC) AS "rn"
  FROM DBT.PROD.OPPORTUNITIES o WHERE o."ACCOUNT_ID" IN (SELECT "id" FROM acct)
),
uc AS (
  SELECT u."USE_CASE" AS "use_case", MAX(u."DISPLAY_NAME") AS "label", MAX(r."PILLAR") AS "pillar", COUNT(DISTINCT u."ACTIVITY_DATE") AS "days",
    MIN(u."FIRST_OBSERVED_ADOPTED_DATE") AS "first_obs", MAX(u."ACTIVITY_DATE") AS "last_seen", COUNT(DISTINCT u."WORKSPACE_ID") AS "n_ws"
  FROM DBT.PROD.USECASE_WORKSPACE_ADOPTION_DAILY u
  LEFT JOIN DBT.PROD.USECASE_REGISTRY r ON r."USE_CASE" = u."USE_CASE"
  WHERE CAST(u."WORKSPACE_ID" AS text) IN (SELECT "wid" FROM ws) AND u."BINARY_ADOPTED" = 1
    AND u."ACTIVITY_DATE" >= CURRENT_DATE - INTERVAL '90 days'
  GROUP BY 1
),
cov AS (
  SELECT (SELECT COUNT(*) FROM ws) AS "n_ws", COUNT(DISTINCT v."ACTIVITY_DATE") AS "days", AVG(v."SHARE_ASSETS_SCORED") AS "share", MAX(v."ACTIVITY_DATE") AS "last_day"
  FROM DBT.PROD.USECASE_WORKSPACE_ACTIVITY_DAILY v
  WHERE CAST(v."WORKSPACE_ID" AS text) IN (SELECT "wid" FROM ws) AND v."ACTIVITY_DATE" >= CURRENT_DATE - INTERVAL '90 days'
)
SELECT 'acct' AS "k", "rn" AS "ord", CAST("id" AS text) AS "c1", CAST("name" AS text) AS "c2", CAST("owner" AS text) AS "c3", CAST("gtme" AS text) AS "c4", CAST("gs" AS text) AS "c5", CAST("city" AS text) AS "c6", CAST("state" AS text) AS "c7", CAST("country" AS text) AS "c8", CAST("hq_src" AS text) AS "c9", CAST("tier" AS text) AS "c10", CAST("stage" AS text) AS "c11", CAST("type" AS text) AS "c12", CAST("last_act" AS text) AS "c13" FROM acct WHERE "rn" <= 3
UNION ALL
SELECT 'tp', "rn", CAST("TOUCHPOINT_TIMESTAMP_UTC" AS text) AS "c1", CAST("CONTACT_NAME" AS text) AS "c2", CAST("CONTACT_JOB_LEVEL" AS text) AS "c3", CAST("TOUCHPOINT_TYPE" AS text) AS "c4", CAST(COALESCE(NULLIF("SFDC_OFFER_NAME", 'not applicable'), "EXTERNAL_PLATFORM_OFFER_NAME", "CAMPAIGN_NAME") AS text) AS "c5", CAST("DIRECT_CHANNEL" AS text) AS "c6", CAST("QUALIFICATION_STATUS_AT_TOUCHPOINT" AS text) AS "c7", CAST("CONTACT_OWNER_NAME" AS text) AS "c8", CAST("OPP_CURRENT_STAGE_VALUE" AS text) AS "c9", CAST("MEETING_AFTER_BOOKED_DATE" AS text) AS "c10", CAST("MEETING_AFTER_OWNER_NAME" AS text) AS "c11", CAST("PARTNER_NAME" AS text) AS "c12", CAST("TOUCHPOINT_SUBTYPE" AS text) AS "c13" FROM tp WHERE "rn" <= 40
UNION ALL
SELECT 'act', "rn", CAST("d" AS text) AS "c1", CAST("subject" AS text) AS "c2", CAST("subtype" AS text) AS "c3", CAST("owner" AS text) AS "c4", NULL AS "c5", NULL AS "c6", NULL AS "c7", NULL AS "c8", NULL AS "c9", NULL AS "c10", NULL AS "c11", NULL AS "c12", NULL AS "c13" FROM act WHERE "rn" <= 15
UNION ALL
SELECT 'opp', "rn", CAST("CREATED_DATE" AS text) AS "c1", CAST("NAME" AS text) AS "c2", CAST("STAGE_NAME" AS text) AS "c3", CAST("AMOUNT" AS text) AS "c4", CAST("TYPE" AS text) AS "c5", CAST("CLOSE_DATE" AS text) AS "c6", CAST("IS_CLOSED" AS text) AS "c7", CAST("IS_WON" AS text) AS "c8", CAST("GTM_ENGINEER" AS text) AS "c9", CAST("OWNER_ROLE" AS text) AS "c10", NULL AS "c11", NULL AS "c12", NULL AS "c13" FROM opp WHERE "rn" <= 8
UNION ALL
SELECT 'uc', 0, CAST(uc."label" AS text) AS "c1", CAST(uc."days" AS text) AS "c2", CAST(uc."first_obs" AS text) AS "c3", CAST(uc."last_seen" AS text) AS "c4", CAST(uc."n_ws" AS text) AS "c5", CAST(uc."pillar" AS text) AS "c6", NULL AS "c7", NULL AS "c8", NULL AS "c9", NULL AS "c10", NULL AS "c11", NULL AS "c12", NULL AS "c13" FROM uc
UNION ALL
SELECT 'cov', 0, CAST(cov."n_ws" AS text) AS "c1", CAST(cov."days" AS text) AS "c2", CAST(cov."share" AS text) AS "c3", CAST(cov."last_day" AS text) AS "c4", NULL AS "c5", NULL AS "c6", NULL AS "c7", NULL AS "c8", NULL AS "c9", NULL AS "c10", NULL AS "c11", NULL AS "c12", NULL AS "c13" FROM cov
```
