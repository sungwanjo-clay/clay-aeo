# PLG dashboard → Streamlit: **AI visibility** tab

> **For Cursor.** This document, together with the PDF export of this tab, is the full spec for rebuilding the
> **AI visibility** tab of the PLG Weekly Metrics dashboard in Streamlit. The result must match the current dashboard
> 1:1: the same numbers, copy, layout, colors, fonts, toggles and interactions.
>
> - **Read `01-workspaces.md` first.** This tab reuses the shared design system, formatting, page shell, health banner,
>   section bars and Sources panel from it (references like **W§7.2**).
> - **What the tab is for.** Every Monday a fixed set of GTM buyer prompts is run on ChatGPT and Claude. Each answer is
>   scored: does it mention Clay, where in the list, how positively, which sources it cites, which competitors it names,
>   whether it names Claygent or the Clay MCP, whether it recommends Clay as the next step, and which themes it attaches
>   to Clay. The tab shows how that moves week to week, against competitors and competing sources.
> - **This tab is different from the Workspaces tab in three ways:**
>   1. The dashboard’s date filters don’t apply. The tab has its **own** filter bar (platform, prompt type, period in
>      weeks). The filter card, the page sticky bar and the freshness pill are hidden.
>   2. Its data is **not in Snowflake today**. It lives in a separate Supabase project (the **AEO** project, not the
>      `startups` project the Startup and VC tabs use). §2 says what is there, how to read it, and the options for
>      Streamlit.
>   3. It has one **write**: notes on negative narratives (“Fix narrative”, §12.4), shared by everyone who opens the
>      dashboard.
> - **PDF** = what it looks like. **This doc** = how it behaves, where every number comes from, and the exact copy. If
>   they disagree on logic or wording, this doc wins. If they disagree on look, the PDF wins.
> - Quoted UI copy is verbatim. Keep the typographic characters (`’ “ ” – − · × ▲ ▼ ↓ ▸ ▾ ↗ ● ⚠`).
> - Code paths refer to the current codebase (repo `clay-aeo`):
>   - views: `components/plg/aeo/AeoView.tsx` (filters, tiles, charts, boards, tables) and `components/plg/aeo/Deep.tsx`
>     (Top cited domains, Narrative intelligence, the Fix narrative drawer);
>   - math and document shapes: `lib/plg/aeo/data.ts`;
>   - producer: `scripts/sync-aeo.mjs`; runbook and definitions: `docs/aeo-tab.md`;
>   - the AEO project’s cache tables: `supabase/cache_tables.sql`, with later patches in
>     `supabase/fix_incremental_cache_refresh.sql` (adds `url_type`) and `supabase/setup-cron.sql` (the daily job).
>
>   **Port `data.ts` and the aggregation in `sync-aeo.mjs` line for line** into Python. The run-cadence correction (§2.4)
>   and the brand merging are easy to get subtly wrong.

---

## Contents

1. [Page shell](#1-page-shell)
2. [Data: where it comes from and where it should live](#2-data)
3. [Definitions](#3-definitions)
4. [Period math](#4-period-math)
5. [Filter bar (sticky)](#5-filter-bar)
6. [KPI tiles](#6-kpi-tiles)
7. [Visibility by week · Most-mentioned brands](#7-visibility)
8. [Citations by week](#8-citations-by-week)
9. [Top cited domains](#9-top-cited-domains)
10. [Claygent & MCP · Recommended as the next step](#10-claygent-and-follow-up)
11. [How answers describe Clay (sentiment)](#11-sentiment)
12. [Narrative intelligence and Fix narrative](#12-narrative-intelligence)
13. [By PMM use case · By topic](#13-pmm-and-topic)
14. [Footer, Sources panel, empty and loading states](#14-footer-sources-states)
15. [Colors and chart specs](#15-colors-and-charts)
16. [Streamlit implementation notes](#16-streamlit-notes)
17. [Acceptance checklist](#17-acceptance-checklist)
- [Appendix G: SQL](#appendix-g-sql)
- [Appendix H: document shapes](#appendix-h-document-shapes)

---

## 1. Page shell

Same shell as the Workspaces tab (W§4, W§5), with these differences:

| Element | AI visibility |
|---|---|
| Eyebrow | `PLG weekly metrics · AI visibility · ChatGPT and Claude` |
| H1 | `AI visibility` |
| Sub | `How often AI answers mention, cite and recommend Clay, against competitors` |
| Freshness pill | **Hidden**. This is the only tab with no pill: the tab’s own footer says when it was synced (§14.1) |
| Preset label | **Hidden** |
| Tab bar | **AI visibility** highlighted (id `aeo`). Enable this option (W§5 renders unmigrated tabs disabled) |
| Filter card, page sticky filter bar, notice | **Hidden** (W§6, W§7.1). `--plg-sticky` is therefore `0px`: the tab’s filter bar (§5) sticks to the very top |
| Health banner | Shown (W§8.2). Problems with ids matching `^aeo_` get the hint `AI visibility counts for the latest week may be low; rates are still comparable.` |
| Sources panel | Collapsed at the bottom (§14.2) |

**Routing.** `#aeo` (or `?tab=aeo` in Streamlit). Filters are **not** in the URL today: every visit starts on All
platforms · Benchmark · 13 weeks. Wrap the view in an error boundary named `AI visibility`.

**Page order** (gap 24px, 32px from `sm`):
1. Filter bar (§5), then the period subline and the sample banner.
2. KPI tiles (§6).
3. Two cards side by side from `xl` (columns `1.35fr : 1fr`): **Visibility by week** and **Most-mentioned brands** (§7).
4. **Citations by week** (§8).
5. **Top cited domains** (§9).
6. Two cards side by side from `lg` (1:1): **Claygent & MCP mentions** and **Clay recommended as the next step** (§10).
7. **How answers describe Clay** (§11).
8. **Narrative intelligence** (§12).
9. Two cards side by side from `xl` (1:1): **By PMM use case** and **By topic** (§13).
10. Footer note (§14.1), then the Sources panel.

All cards are W§2.4 Cards with padding 20px (24px from `sm`), except Narrative intelligence: 20px (32px from `sm`).
Inside each card, the header block (H2 + subline) is a column with gap 4px. Card body gap is 16px, or 12px for the
§10, §11 and §13 cards. Sublines are 15px `muted`.

---

## 2. Data

> **Open decision: today’s store is Supabase, Snowflake preferred.** Everything this tab shows comes from the **AEO
> Supabase project**. Today a daily script sums its cache tables into weekly counts and stores them as JSON documents
> in the current dashboard’s key-value store, which Streamlit can’t read. §2.1–2.5 say exactly what is in the AEO
> project, how to read it, and how the weekly numbers are built, so they can be reproduced anywhere. §2.6 lists the
> options; **we’d prefer to consolidate into Snowflake and dbt if that’s possible.** Build the reader behind one
> function (`load_aeo() -> AeoData`, the shape in Appendix H) so the source can be swapped without touching the UI.

### 2.1 The AEO project

A separate Supabase project from `startups`. Treat the source tables as read-only from Streamlit.

| Object | What it holds |
|---|---|
| `public.prompts` | The prompt set: about 2,500 GTM buyer prompts, each with a prompt type (`Benchmark` = a category prompt that doesn’t name Clay; `Branded` = names Clay), a topic and a PMM use case |
| `public.responses` | One row per prompt × platform × run. Platforms are `ChatGPT` and `Claude`. The columns the tab uses: `run_day`, `platform`, `prompt_type`, `topic`, `clay_mentioned` (`yes`/`no`), `clay_mention_position`, `brand_sentiment` (`Positive`/`Neutral`/`Negative`), `claygent_or_mcp_mentioned`, `clay_recommended_followup`, `cited_domains` (jsonb array), `themes` (jsonb array of `{theme, sentiment, snippet}`) |
| `aeo_cache_daily` | Per `run_day × platform × prompt_type`: `total_responses`, `clay_mentioned`, `clay_cited_responses`, `total_with_citations`, `sum_position`, `count_position`, `positive_sentiment`, `neutral_sentiment`, `negative_sentiment`, `claygent_mentioned`, `clay_followup` (and two sentiment-score columns the tab doesn’t use) |
| `aeo_cache_competitors` | Per day × platform × type × `competitor_name`: `mention_count` (responses naming it) |
| `aeo_cache_domains` | Per day × platform × type × `domain`: `citation_type`, `response_count` (responses citing it) |
| `aeo_cache_domain_urls` | Per day × platform × type × domain × `url`: `title`, `url_type`, `url_count` |
| `aeo_cache_pmm` | Per day × platform × type × `pmm_use_case` × `pmm_classification`: `total_responses`, `clay_mentioned` (plus columns the tab doesn’t use) |
| `aeo_cache_topics` | Per day × platform × type × `topic`: `total_responses`, `clay_mentioned` |
| `refresh_dashboard_cache()` | Rebuilds the last 14 days of the cache tables from `responses`. Scheduled with pg_cron as job `refresh-dashboard-cache` at **07:00 UTC daily** (`supabase/setup-cron.sql`). **Keep this job running** wherever the source ends up: the tab reads only the cache tables plus `responses.themes` |

**Run cadence.** Until **Oct 30, 2026** every prompt ran daily. Since **Nov 2** each prompt runs once every Monday. A
Monday batch takes until about Friday to finish writing, and a batch can be written across two calendar days (the
Nov 23 batch landed on Nov 27 and 28). §2.4 handles both.

**How the cache counts a Clay citation.** `clay_cited_responses` counts responses where **any** cited domain contains
`clay` (`ILIKE '%clay%'`). The domain rows (§9) mark a domain as Clay’s own only if it is `clay.com` or ends in
`.clay.com`. These two rules are different. Keep both exactly as they are; don’t “fix” one to match the other, or
the citation rate will move.

### 2.2 Access (works today)

Read over HTTPS with Supabase’s REST API (PostgREST). The cache tables and `responses` are readable with the
project’s **publishable** key.

| | |
|---|---|
| Base URL | `{AEO_SUPABASE_URL}/rest/v1/<table>?select=…&<filters>` |
| Headers | `apikey: {AEO_SUPABASE_KEY}`, `Authorization: Bearer {AEO_SUPABASE_KEY}`, `Range: <from>-<to>`, `Range-Unit: items` |
| Paging | 1,000 rows per request. The current script keeps 6 pages in flight and stops at the first short page. Retry up to 4 times with 1s, 2s, 3s backoff |
| Keys | `AEO_SUPABASE_URL` and `AEO_SUPABASE_KEY` (the AEO project’s **publishable** key, `sb_publishable_…`). The dashboard owner provides both. Store them in Streamlit secrets; never in the repo |

Never use the project’s secret key (`sb_secret_…`) for this: it bypasses row-level security, and the tab only reads.

If Streamlit can reach Postgres directly (port 5432/6543), a read-only database role is the cleaner option. Ask the
owner for one; the SQL in Appendix G runs unchanged there.

### 2.3 What the tab needs

One `AeoData` object (Appendix H):
- `meta`: the week list (Mondays, oldest first, up to 26), the domain → citation type map, the Clay-owned domains, and
  `syncedAt`.
- 9 **slices**, one per platform (`all`, `chatgpt`, `claude`) × prompt type (`benchmark`, `branded`, `all`). Each slice
  holds weekly **counts**: the 11 core columns, plus counts per competitor, cited domain, PMM use case and topic.
- per slice: cited URLs under each kept domain (for the §9 drill-down) and narrative themes (for §12).
- `urlInfo`: url → [title, url type].

**Everything is stored as weekly counts, never rates.** Every rate on the tab is (sum of numerators over the selected
weeks) ÷ (sum of denominators). Never average weekly rates.

### 2.4 How the weekly numbers are built (port `sync-aeo.mjs`)

1. **Weeks.** Read all of `aeo_cache_daily`. Map each `run_day` to its **Monday** (ISO week, Monday start: unlike the
   Workspaces tab’s Sunday weeks). Keep the last **26** Mondays that have any run (`--weeks` overrides). `since` = the
   first kept Monday. All other reads filter `run_day >= since`.
2. **Leaves.** A row belongs to leaf `<platform>-<type>` only if `platform ∈ {ChatGPT, Claude}` and
   `prompt_type ∈ {Benchmark, Branded}` (the cache writes `__none__` for a missing type; drop those rows). Leaf ids are
   lowercase: `chatgpt-benchmark`, `claude-benchmark`, `chatgpt-branded`, `claude-branded`.
3. **Runs per week (the cadence correction).** For each leaf, `full_run` = its largest single-day `total_responses` over
   the kept weeks. For each leaf × week, `div = max(1, round(week_total_responses / full_run))`. Every count of that
   leaf × week (core columns, competitors, domains, URLs, PMM, topics) is **summed over the week’s days, divided by
   `div`, and rounded**. So a week of daily runs (before Nov 2) counts as one run, and a weekly batch written across
   two days is still one run. Count runs by responses, **not** by run days. Rates are unchanged by this.
4. **Core columns.** Per leaf × week, in this order (index = `W` in `data.ts`): 0 `total_responses`,
   1 `clay_mentioned`, 2 `clay_cited_responses`, 3 `total_with_citations`, 4 `sum_position`, 5 `count_position`,
   6 `positive_sentiment`, 7 `neutral_sentiment`, 8 `negative_sentiment`, 9 `claygent_mentioned`, 10 `clay_followup`.
   Null → 0.
5. **Competitors** (`aeo_cache_competitors`, rows with `mention_count >= 10` only):
   - drop Clay’s own names: `^(clay|claygent|clay mcp|clay\.com)$`, case-insensitive (Clay gets its own row, §7.2);
   - merge spellings: `apollo.io` → `Apollo`, `hunter.io` → `Hunter`, `sales navigator` → `LinkedIn Sales Navigator`,
     `zoominfo sales` → `ZoomInfo`, `hubspot crm` → `HubSpot` (keys matched lowercase, after trimming); every other
     name is kept as written, trimmed;
   - spellings of one brand can appear in the same answer, so for each leaf × **day** × brand take the **max** across
     spellings, never the sum; then add the days into weeks.
6. **Domains** (`aeo_cache_domains`, `response_count >= 10`): domain trimmed, lowercased, leading `www.` removed. Add
   `response_count` into weeks. Also tally `citation_type` votes per domain, weighted by `response_count`. A domain’s
   type is its most-voted type (`meta.domType`).
7. **PMM and topics** (`aeo_cache_pmm`, `aeo_cache_topics`): pairs of `[total_responses per week, clay_mentioned per
   week]`, keyed by the trimmed use case or topic. PMM rows are summed across `pmm_classification`.
8. **Keep only what’s shown**, ranked by total over all leaves and weeks: the top **40** competitors, the top **40**
   domains **plus every Clay domain** (`(^|\.)clay\.com$`), and the top **60** topics. PMM use cases are all kept.
9. **The other 5 slices are sums of the leaves:** `chatgpt-all` = chatgpt-benchmark + chatgpt-branded; `claude-all` =
   claude-benchmark + claude-branded; `all-benchmark` = chatgpt-benchmark + claude-benchmark; `all-branded` =
   chatgpt-branded + claude-branded; `all-all` = chatgpt-all + claude-all. A missing leaf counts as zeros.
10. **Checks.** In every slice and week, `mentioned ≤ total`, `cited ≤ withCit` and `withCit ≤ total`. If any check
    fails, stop and keep the previous data (the script exits 3). If the latest week’s `all-all` responses are under
    80% of the week before, warn `warning: the latest week (<week>) has <a> responses vs <b> the week before (partial
    batch?)`: the batch is probably still landing. Don’t block on it.
11. **Cited URLs** (§9 drill-down): read `aeo_cache_domain_urls` for the kept domains only (10 domains per request,
    `url_count >= 2`). Normalize domains as in step 6. Per domain, keep the **15** URLs with the most `url_count`
    across all leaves and weeks. Store per leaf × domain × url a weekly array, divided by `div` as in step 3; sum
    leaves into the other slices as in step 9. Keep `[title (first 160 chars), url_type]` for each kept URL, from the
    first row that has either.
12. **Narratives** (§12), from `responses.themes`:
    - **Which run days.** For a week that had daily runs (`div > 1` for any leaf), read only the week’s **earliest**
      run day. For a weekly-batch week, read **every** day it was written on.
    - Read `responses` for those days where `themes` isn’t `[]` (4 days per request): `run_day, platform, prompt_type,
      topic, themes`.
    - Each theme entry: name = `theme`, trimmed, inner whitespace collapsed; sentiment must be one of `Negative`,
      `Neutral`, `Positive` (case-insensitive), else skip it. Key = `<Sentiment>|<lowercase name>`.
    - Count **answers**, not mentions: an answer adds 1 to a key’s week at most once. Collect snippets (trimmed; over
      280 characters → first 277 + `…`) with platform, topic and run day.
    - Merge leaves into the other slices as in step 9 (counts add, snippets pool).
    - Per slice and sentiment, keep the **40** themes with the most answers. Per theme, keep the **6 newest**
      snippets, skipping repeats (case-insensitive exact text).
13. **meta**: `weeks`, `domType` (kept domains only), `clayDomains` (kept domains matching the Clay regex), `slices` (the
    9 ids), `syncedAt` (now, ISO), `urls: true`, `narratives: true`.

### 2.5 Freshness and health checks

Today the sync runs **daily** (it picks up each Monday batch when it lands; runbook in `docs/aeo-tab.md`). The daily
health check adds these problems (W§8.2):

| id | Level | Fails when | Detail |
|---|---|---|---|
| `aeo_sync` | alert | never synced, or `syncedAt` more than 8 days ago | `AI visibility data has never been synced` / `AI visibility last synced <d.d> days ago` |
| `aeo_week` | warn | the latest week is older than the Monday before last | `Latest AI visibility batch is the week of <YYYY-MM-DD>` (or `No AI visibility batch`) |
| `aeo_batch` | warn | the latest week has under 80% of the previous week’s answers (`all-all`), checked only once the latest Monday is at least 6 days old | `AI visibility: the week of <week> has <a> answers vs <b> the week before (batch incomplete)` |

Keep these checks wherever the job ends up.

### 2.6 Where the data should live in Streamlit (open)

| Option | What it means | Notes |
|---|---|---|
| **A. Snowflake + dbt (preferred)** | Land `prompts` and `responses` from the AEO project in Snowflake (e.g. a daily load of the rows since the last load). Then model §2.4 in dbt: a daily cache model per table (same columns as `aeo_cache_*`), a weekly model with the cadence correction, competitor and domain models with the merging rules, and a narratives model from the themes JSON (`LATERAL FLATTEN`). Streamlit queries those models | One warehouse for every tab; tests (`mentioned ≤ total` etc.) as dbt tests; no extra job. Needs the data team to agree the ingestion. Snowflake `DATE_TRUNC('week', …)` starts on Monday by default (`WEEK_START = 0/7`); check the session setting, since the Workspaces tab assumes Sunday weeks |
| **B. Read the AEO project directly** | Streamlit calls the REST API (§2.2) or Postgres, runs §2.4 in Python, and caches the result (`st.cache_data(ttl=6h)`) | Fastest to ship. About 20 paged requests and roughly 1–2 minutes cold, so cache it, or run it in a scheduled job that writes a parquet/JSON snapshot the app reads |
| **C. Keep the snapshot documents** | A scheduled job writes the same 29 documents (Appendix H) to a table or object store Streamlit can read | Closest to today; keeps the 256 KB-per-document limits for no reason once off the current store, so only use it as a bridge |

Whatever you pick, build `load_aeo()` to return the Appendix H shape, and run `check_aeo()` (§14.3) on it.

**The notes store (§12.4) needs a writable table.** Today notes are documents `aeonotes/<theme id>` in the dashboard’s
store. In Streamlit, use a small table: in Snowflake if the app’s role can write one, or in the AEO (or `startups`)
Supabase project, which already allows writes. Columns: `id` (text, primary key), `theme`, `sentiment`, `status`,
`note`, `updated_at`, and `updated_by` (new; Streamlit knows the viewer). Copy the existing notes over once, so no
status is lost.

---

## 3. Definitions

| Metric | Formula (sum each part over the selected weeks first) | Shown as |
|---|---|---|
| Visibility | `mentioned ÷ total` | % (1 decimal) |
| Citation rate | `cited ÷ withCit` (answers without any citation are left out) | % |
| Avg position | `sumPos ÷ cntPos`; 1 = Clay is the first tool named. **Lower is better** | `#3.2` (1 decimal) |
| Positive sentiment | `pos ÷ (pos + neu + neg)`, among answers that mention Clay | % |
| Claygent & MCP | `claygent` (a count of answers) | integer |
| Responses | `total` | integer |
| Recommended as the next step | `followup` (count); its subline rate is `followup ÷ mentioned` | integer |
| Brand share (competitor) | answers naming the brand ÷ `total`. Clay’s row uses `mentioned ÷ total` | % |
| Domain share | answers citing the domain ÷ `withCit`. An answer can cite several domains, so shares add up to more than 100% | % |
| Group visibility (PMM, topic) | Clay mentions in the group ÷ answers in the group | % |

A rate whose denominator is 0 is **null** and shows `–`.

The **Event Campaigns** PMM use case is hidden everywhere (`HIDDEN_PMM`).

---

## 4. Period math

`ranges(weeks, n)` in `data.ts`, with `weeks` = number of weeks in `meta.weeks` and `n` = the period (4, 8, 13 or 26):

- current = the last `n` weeks: `i1 = weeks − 1`, `i0 = max(0, weeks − n)`;
- previous = the `n` weeks before: `[i0 − n, i0 − 1]` if `i0 − n ≥ 0`; otherwise, if `i0 > 0`, the shorter stretch
  `[0, i0 − 1]`; otherwise there is no previous period (all deltas show `–`).

Labels:
- `curLabel` = `<Mon D> – <Mon D>` of the first and last current Mondays, e.g. `Sep 22 – Dec 14` (en-US, short month,
  UTC; en dash with spaces).
- `prevLabel` = `the <k> weeks before`, where k is the previous period’s length (it can be shorter than `n`), or
  `the period before` when there is no previous period.

---

## 5. Filter bar

A full-width **section bar** (W§7.2: page background, bleeds to the page edges, `top: 0px`), labelled `AI visibility
filters`. It sticks to the top of the screen for the whole tab.

**From `md` (768px) up**, three segmented controls (W§2.4, `md` size) in a wrapping row, gap 8px:

| Control | Options (label) | Default |
|---|---|---|
| Platform | `All platforms`, `ChatGPT`, `Claude` | All platforms |
| Prompt type | `Benchmark`, `Branded`, `All prompts` | **Benchmark** |
| Period | `Last 4 weeks`, `8 weeks`, `13 weeks`, `26 weeks` | **13 weeks** |

The prompt-type options have hover titles (native `title` tooltip):
- Benchmark: `Category prompts that don’t name Clay (about 85% of prompts): the real visibility test`
- Branded: `Prompts that name Clay; Clay is mentioned almost every time, so read these separately`
- All prompts: `Benchmark and Branded together`

**Below `md`**, the same three as compact native selects (rounded-full, padding 6px 10px, 13px, 1px `border`, white):
platform `All` / `ChatGPT` / `Claude`; prompt type `Benchmark` / `Branded` / `All prompts`; period `4 wks` / `8 wks` /
`13 wks` / `26 wks`.

**Right side (from `sm`)**: `curLabel` in 13px mono `muted`, no wrap, pushed right (`margin-left: auto`). Its hover title is
`<curLabel> vs <prevLabel>`.

**Under the bar** (pulled up 12px toward it): `<curLabel> vs <prevLabel>` in 13px mono `muted`.

**Sample banner.** Only when `meta.sample` is true (generated layout data, §14.3): a rounded 16px box, padding 12px 20px,
background `amberBg`, text `amberInk` 14px, holding an amber pill `Sample data` and
`Generated numbers in the shape of the AEO database, for layout review. Not real. The live copy replaces this once the AEO sync runs.`
In Streamlit you will normally never show sample data (see §14.3).

Every card below follows the selected slice (`sliceId(platform, type)`: `all-benchmark` by default) and period. The
competitor and domain colors do **not** change with filters (§15.1).

---

## 6. KPI tiles

Six tiles. Grid: 2 columns, 3 from `xl`, 6 from `2xl`; gap 12px. Each tile: radius 22px, background `tile`, padding
20px, gap 8px:
- header row: Eyebrow (W§2.4) + ⓘ InfoTip with a Def (W§2.4);
- value: mono, 26px (32px from `sm`), line-height 1, `ink`;
- delta line: 14px `ink`: the delta, then ` vs <prevLabel>` in `muted`.

| Eyebrow | Value | Delta | Tooltip (Def: definition / Source: / note) |
|---|---|---|---|
| `Visibility` | `fmtPct(visibility)` | percentage points (PP delta, below) | `Share of AI answers that mention Clay.` / `Source: AEO prompt runs (ChatGPT and Claude, one run per prompt per platform each week)` / `Clay mentions ÷ responses, summed over the period's weeks, never an average of weekly rates.` |
| `Citation rate` | `fmtPct(citation)` | PP delta | `Of answers that cite any source, the share that cite a Clay URL.` / — / `Answers without citations are left out of the denominator.` |
| `Avg position` | `#` + 1 decimal, or `–` | `+0.4` / `−0.4` / `0.0` (1 decimal, mono). Colored **inverted**: a lower position is better, so a negative change is `pos` blue. Under 0.05 in absolute value shows `0.0` in `zero` | `Where Clay appears among the tools an answer names, when it's mentioned. 1 = named first.` / — / `Lower is better.` |
| `Positive sentiment` | `fmtPct(positive)` | PP delta | `Of answers that mention Clay, the share that describe it positively.` / — / `Neutral and negative make up the rest (chart below).` |
| `Claygent & MCP` | `fmtInt(claygent)` | relative change | `Answers that name Claygent or the Clay MCP server specifically.` / — / `A count of answers, so it moves with the number of prompts run.` |
| `Responses` | `fmtInt(responses)` | relative change | `AI answers analyzed in the period: each prompt runs once per platform per week.` |

**PP delta** (used here and in every Change column): `d = (current − previous) × 100`. If either is null → `–` in
`faint`. If `|d| < 0.05` → `0` (shows `0.0pp`). Format `fmtPp`: `+1.2pp` / `−1.2pp` / `0.0pp` (true minus sign),
mono, colored by sign (`pos` / `neg` / `zero`).

**Relative change**: `(current − previous) ÷ previous`. If previous is 0 or missing → `–` in `faint`. If the absolute
value is under 0.0005 → 0. Format `fmtPctSigned` (`+12.3%`, `−4.0%`, `0.0%`), mono, colored by sign.

The tooltip copy above keeps a straight apostrophe in `period's` and `it's`, as the current page does.

---

## 7. Visibility

### 7.1 Card: `Visibility by week`

Header row (wraps, space-between):
- Left: H2 `Visibility by week`; subline `Share of answers that mention each brand · Clay and the five most-mentioned competitors`
  (the part after `·` is dropped when the toggle is on Clay only).
- Right: segmented control `With competitors` (default) / `Clay only`.

Then a legend row (§15.2): `Clay`, then the five competitors when shown. Then the line chart (§15.3, height 260):
- rows = the current weeks. Clay = `mentioned ÷ total` per week. Each competitor = `comp[name][week] ÷ total` per week;
- the five competitors = the top five non-Clay rows of the Most-mentioned brands board (§7.2) for the same slice and
  period.

The code also has a note `One week selected: pick a longer period to see the trend.` for a one-week period. No period
option is one week, so it never shows. You can leave it out.

### 7.2 Card: `Most-mentioned brands`

H2 `Most-mentioned brands`, subline `Share of answers naming each brand, <curLabel>`.

Board rows (`competitorBoard`): every kept competitor, `value = answers naming it ÷ total` over the current weeks,
`prev` the same over the previous weeks; plus a **Clay** row (`mentioned ÷ total`). Sort by value, descending.

Table (W§2.4 table header style; header cells 12px uppercase mono `muted`, letter-spacing 0.12em, padding 10px 12px):

| Column | Header | Content |
|---|---|---|
| Rank | `#` | rank in the full sorted list (1-based), mono `muted` |
| Brand | `Brand` | a 10px dot (Clay: `ink`; others: their fixed color, §15.1; unknown: `#D9D6CF`), the name (truncated), and under it a 4px bar on a `barTrack` track: width = value ÷ the largest value in the list (minimum 1%), fill `ink` for Clay and `#9A968E` for others. Takes the remaining width |
| Share | `Mentioned in` | `fmtPct(value)`, right, mono |
| Change | `Change` | PP delta (§6), right |

- The Clay row has background `#F6F5F1` and weight 600.
- Show the first **10** rows. If Clay isn’t among them, add the Clay row after them, with its true rank.
- With more than 10 rows, an underlined 14px `muted` link: `Show all <N>` / `Show fewer`.
- Body rows have padding 10px 12px and a 1px `border` bottom; text 14px `ink`.

---

## 8. Citations by week

Card: H2 `Citations by week` + ⓘ with Def `Of answers that cite any source, the share citing each domain. Clay's line counts any Clay-owned domain.`
/ note `An answer can cite several domains, so shares add up to more than 100%.`
Subline: `Clay vs the five most-cited other domains`.

Legend row: `Clay`, then the five domains. Line chart (§15.3, height 260):
- Clay per week = `cited ÷ withCit` (the cache’s Clay-citation count, §2.1);
- each domain per week = `dom[domain][week] ÷ withCit`;
- the five domains = the top five **non-Clay** domains by share over the current period (§9 order).

---

## 9. Top cited domains

Card. Header row (wraps, space-between):
- Left: H2 `Top cited domains` + ⓘ Def `Of answers that cite any source, the share citing each domain. Open a domain to see which of its pages get cited.`
  / note `An answer can cite several domains, so shares add up to more than 100%. Clay-owned domains are always listed.`
  Subline `Click a domain for its most-cited pages`.
- Right: a search box (type search, rounded-full, padding 8px 16px, 14px, 1px `border`, white; full width on phones,
  260px from `sm`), placeholder `Search domain or page…`.

**Rows** (`domainBoard`): every kept domain, `value = dom[domain] ÷ withCit` over the current weeks, `prev` likewise,
`n` = answers citing it (sum), `isClay` = it is in `meta.clayDomains`, `type` = `meta.domType[domain]`. Sort by value,
descending.

| Column | Header | Content |
|---|---|---|
| Rank | `#` (from `sm` only) | full-list rank, mono `muted` |
| Domain | `Domain` | a 20×20 rounded letter tile (first letter of the domain without `www.`, 11px semibold uppercase; Clay: `ink` with white text; others `#ECEAE4` with `muted` text), the domain (truncates from `sm`, wraps on phones), then a type chip (below the name on phones, beside it from `sm`) |
| Answers | `Answers` (from `sm` only) | `fmtInt(n)`, mono `muted` |
| Share | `Share` on phones, `Cited in` from `sm` | `fmtPct(value)`, mono |
| Change | `Chg` on phones, `Change` from `sm` | PP delta |
| (toggle) | — | `▸` closed, `▾` open, `muted`; only when URL data exists |

**Type chip** (rounded-full, padding 2px 8px, 11px uppercase mono, letter-spacing 0.08em):
- Clay-owned → `Owned`, background `#E3F4E8`, text `#1E6B3A` (this wins over any type);
- `Competition` → `Competition`, `#FBE7E1` / `#9A3412`;
- `Institution` → `Institution`, `#E6EEFF` / `#1E3A8A`;
- any other type except `Other` → the type as plain 12px `faint` text; `Other` or no type → nothing.

The Clay row has background `#F6F5F1`, weight 600. Rows are clickable (cursor pointer, hover background `#FAF9F6`)
when URL data exists, and toggle open.

**Which rows show.** With no search: the first **15**, plus any Clay domain ranked below 15, appended. Below the table,
when there are more than 15 rows: underlined `Show all <N>` / `Show fewer`.

**Search** (case-insensitive, trimmed): keeps domains whose name contains the text, or that have a page whose title or
URL contains it. While searching, every domain is listed (no 15 cap), and a domain with a matching page opens by
itself, with matching page titles colored `pos`. No match: centred 14px `faint` `No domain or page matches “<q>”.`

**Open row.** A second row, background `#FAF9F6`, spanning the columns after the rank:
- no pages in the period: 13px `faint` `No page-level citations in this period.`
- else a list of pages, most-cited first (`domainUrls`: the domain’s kept URLs summed over the current weeks, zeros
  dropped). Each item has a dashed top border, padding 6px 0:
  - a link (opens in a new tab; only `https://` URLs get an href): `↗` in `faint`, the title (or `host + path` when
    there’s no title) in medium weight, underlined on hover, and the URL type in 12px `faint` unless it is `Other`.
    Under it, `host + path` in 12px mono `muted`, truncated;
  - on the right, the count (`fmtInt`), 13px mono `muted`.
- Show **8** pages; then an underlined 13px link `+ <k> more pages` / `Show fewer pages`. Clicking it must not toggle the
  row.

Footnote when URL data exists, 13px `muted`: `Page counts are answers citing that page. The 15 most-cited pages of each domain are kept.`

---

## 10. Claygent and follow-up

Two cards. Each: H2 + ⓘ, a subline, then a count chart (§15.4, height 200) of the weekly count over the current weeks.

| Card | H2 | Tooltip (Def) | Subline |
|---|---|---|---|
| Left | `Claygent & MCP mentions` | `Answers per week that name Claygent or the Clay MCP server.` | `<fmtInt(claygent)> in the period · <fmtPct(claygent ÷ responses)> of answers` |
| Right | `Clay recommended as the next step` | `Answers per week that suggest trying Clay as the follow-up action, not just listing it.` | `<fmtInt(followup)> in the period · <fmtPct(followup ÷ mentioned)> of answers that mention Clay` |

---

## 11. Sentiment

Card: H2 `How answers describe Clay`, subline `Sentiment of answers that mention Clay, by week`. Legend row: `Positive`
(`pos` blue), `Neutral` (`#C9C6BF`), `Negative` (`neg` orange). Then a **100% stacked area chart** (§15.5, height 220):
per week, `pos`, `neu`, `neg` ÷ (`pos + neu + neg`). A week with no sentiment shows 0 for all three.

---

## 12. Narrative intelligence

Hidden entirely when the slice has no narrative data.

### 12.1 Card header

H2 `Narrative intelligence` + ⓘ Def `The themes AI answers attach to Clay, with the sentiment of each. Counted as answers that carry the theme, one run of every prompt per week.`
/ note `Negative themes come first: fix the narrative or the source it comes from.`
Subline: `Every theme AI answers attach to Clay. Negative ones need attention: fix the narrative or the source.`

### 12.2 Filters (sticky inside the card)

An **in-card section bar** (W§7.2: card background, bleeds to the card edges), labelled `Narrative filters`. It sticks
**directly under the tab’s filter bar**: its `top` is the filter bar’s current height, measured live (the bar wraps to
two lines on narrower screens). It leaves with the card.
- Sentiment, from `sm`: segmented control `All (<n>)`, `Negative (<n>)`, `Neutral (<n>)`, `Positive (<n>)`. The counts are
  answers summed over the themes in the period (`fmtInt`). On phones: a native select with the same labels (max 46%
  width).
- Search (same style as §9), placeholder `Search theme or quote…`; flexes to fill on phones, pushed right from `sm`.
- Changing either resets the list to 25 rows.

### 12.3 The list

Rows (`narratives`): every theme with answers in the current period. `n` = answers in the period, `prev` = answers in the
previous period. Order: **Negative, then Neutral, then Positive**; within each, most answers first. Filter by the
sentiment tab, and by search: the text appears in the theme name or in any of its snippets.

Each row (padding 16px 0, 1px `border` top, gap 10px):
- Line 1 (wraps, gap 12px × 6px):
  - sentiment label: an 8px dot + the sentiment, 11px uppercase mono, letter-spacing 0.12em. Negative dot and text
    `neg`; Neutral dot `#9A968E`, text `muted`; Positive dot `#1F8A4C`, text `#1F6B3A`;
  - the theme name, 16px semibold `ink`;
  - Negative themes only: a button `⚠ Fix narrative` (rounded-full, padding 4px 10px, 11px uppercase mono medium,
    letter-spacing 0.08em, `amberBg` / `amberInk`). It opens the drawer (§12.4);
  - if the theme has a note whose status isn’t `open`: a badge `Working on it` (`#E6EEFF` / `#1E3A8A`) or `Addressed`
    (`#E3F4E8` / `#1E6B3A`), rounded-full, 11px;
  - right-aligned, 13px mono `muted`, no wrap: `<n> answers · <n ÷ mentioned as %>`. If `prev > 0`, a delta follows:
    `▲<|n − prev|>` when `n ≥ prev`, else `▼<|n − prev|>`. Color by sign, **inverted for Negative themes** (fewer
    negative answers is good): Negative uses `prev − n`, others `n − prev`. The `·` share part is omitted when Clay has
    no mentions.
- Quotes: the first (newest) snippet; all of them when the row is open. Each quote:
  - text in curly quotes, 14px italic, relaxed line-height, `ink`. Markdown is stripped first (`**`, `__`, backticks
    removed; `[text](url)` → `text`). While searching, the first match is highlighted (`mark`, background `#FDF0B8`);
  - chips under it (12px): the platform (rounded-full; ChatGPT `#E2F4EE` / `#0B6B53`, Claude `#FBE6F0` / `#9D2462`,
    Gemini `#E6EEFF` / `#1E3A8A`, Perplexity `#EFE9FB` / `#5B21B6`, other `#EFEEEA` / `muted`), the topic (rounded-full,
    `#EFEEEA` / `muted`) and the date `Mon D` in mono `faint`.
- A link row (13px) when there is more to see: underlined `▸ <k> more examples` / `▾ Hide`; and while open, if the theme
  has more answers than stored snippets, `+ <n − snippets> more answers not shown` in `faint`. A theme whose later
  snippet matches the search opens by itself.

Show **25** rows; then an underlined link `Show 25 more of <total>`. Empty: centred 14px `faint`
`No theme or quote matches “<q>”.` when searching, else `No themes for this filter.`

Footnote, 13px `muted`: `Counts are answers carrying the theme (one run of every prompt per week); % is of answers that mention Clay. The 40 most frequent themes per sentiment are kept, with the 6 newest examples each.`

### 12.4 Fix narrative drawer

A modal panel sliding in from the right: full width on phones, 520px from `sm`, full height, scrolls, page background,
padding 24px, gap 20px, shadow `-8px 0 24px rgba(0,0,0,0.08)`. Backdrop `rgba(26,25,21,0.28)`; clicking it or pressing
Escape closes the drawer. Dialog label `Fix narrative: <theme>`.

- Top row: `● <Sentiment> theme` (12px uppercase mono, letter-spacing 0.12em, the sentiment’s text color) above the
  theme name (24px bold, letter-spacing −0.02em). On the right, a `Close` button (rounded-full, 1px `border`, white).
- Summary, 15px: `In <n> answers in this period · <share> of answers that mention Clay · <prev> in the period before.`
  (n and share bold; the share part only when Clay has mentions; the last part only when there is a previous period).
- `Newest examples` (12px uppercase mono `muted`), then every stored snippet as a quote (§12.3) in a white rounded box
  with a 1px border, padding 12px.
- A `tile`-colored box (radius 16px, padding 16px, gap 12px):
  - label `Suggested next steps`;
  - status: segmented control `Not started` (`open`, the default) / `Working on it` (`working`) / `Addressed` (`done`);
  - a 5-row textarea, placeholder `What would change this narrative? The page or source to fix, the content to publish, who owns it…`;
  - a `Save` button (ink pill, white text, padding 8px 20px), disabled until something changed; `Saving…` while
    saving. Next to it, 13px: `Saved for everyone who opens this dashboard.` after a save, `Couldn’t save. Try again.` in
    `neg` on error, or `Last updated <Mon D>` when the note exists.
  - When the viewer can’t write: status and textarea are disabled, and the line reads
    `You can view notes but not edit them here.`

**Saving.** Note id = the theme key (`<Sentiment>|<name>`), lowercased, every run of non-alphanumerics replaced by `-`,
leading and trailing `-` trimmed, max 120 characters (`theme` if empty). The record is
`{theme, sentiment, status, note (trimmed), updatedAt (ISO now)}` (add `updated_by` in Streamlit, §2.6). Notes are
loaded once when the tab opens, keyed by id. If loading fails, the page simply shows no statuses. If a write fails, the
viewer is treated as read-only from then on.

---

## 13. PMM and topic

Two cards with the same table:

| Card | H2 | Subline | First column header |
|---|---|---|---|
| Left | `By PMM use case` | `Clay’s visibility within each use case’s prompts` | `Use case` |
| Right | `By topic` | `Clay’s visibility within each topic’s prompts` | `Topic` |

Rows (`groupTable`): every group with answers in the current period (Event Campaigns excluded from PMM).
`responses` = sum of the group’s answers, `value` = mentions ÷ answers, `prev` likewise for the previous period, and a
sparkline of the weekly rate over the current weeks (null in weeks with no answers).

| Column | Header | Content |
|---|---|---|
| Name | `Use case` / `Topic` | text, min width 140px |
| Visibility | `Visibility` (sortable) | `fmtPct`, right, mono |
| Change | `Change` (sortable) | PP delta |
| Responses | `Responses` (sortable) | `fmtInt`, right, mono `muted` |
| Weekly | `Weekly` | sparkline (§15.6) |

Sorting: click a sortable header. Default **Responses**. The active header is `ink` with ` ↓`; the others are `muted`.
Sort orders are always descending: Responses by count; Visibility by value (null last); Change by `(value − prev)`
(nulls as 0). Show **10** rows; then `Show all <N>` / `Show fewer`.

---

## 14. Footer, Sources, states

### 14.1 Footer note

After the last cards, 13px `muted`:
`Synced <Mon D, YYYY, h:mm AM/PM>. Each prompt runs once per platform every Monday. Until Oct 30 prompts ran daily, so those weeks are averaged per run day to equal one run. Rates add up the counts over the selected weeks, never average weekly rates. The Event Campaigns use case is hidden.`
(`syncedAt` in en-US medium date and short time, in the viewer’s time zone. With sample data, the first sentence is
`Sample data.`)

In Streamlit, if you read the source live (option B), “Synced” = when the cached result was computed.

### 14.2 Sources panel (W§16.2)

| Name | Where | What |
|---|---|---|
| `Prompt runs` | `AEO Supabase project · public.responses (one row per prompt × platform × Monday batch), public.prompts` | `About 2,500 GTM buyer prompts run on ChatGPT and Claude every Monday; each answer scored for Clay mention, position, sentiment, citations, competitors, Claygent/MCP and follow-up` |
| `Weekly aggregates` | `AEO Supabase · aeo_cache_daily, aeo_cache_competitors, aeo_cache_domains, aeo_cache_pmm, aeo_cache_topics` | `Rebuilt daily by refresh_dashboard_cache(); summed into weeks by scripts/sync-aeo.mjs and stored in this page’s aeo collection as counts per platform × prompt type` (reword the last part to how Streamlit reads it) |

Query: label `Weekly visibility (AEO Supabase SQL editor)`, SQL = Appendix G.1.
Note: `Rates are summed over weeks (numerators and denominators), never averaged. Event Campaigns use case hidden.`
(or, with sample data, `Showing generated sample data until the first AEO sync runs.`).

### 14.3 Empty, loading and broken data

| State | Shown |
|---|---|
| Loading | 15px `muted` `Loading AI visibility…` |
| No data / failed check | 15px `neg` `AI visibility data isn’t synced yet. Run scripts/sync-aeo.mjs and store its output in this page’s aeo collection.` (reword the second sentence for Streamlit, e.g. what job to run) |
| Slice missing | 15px `neg` `No data for <All platforms|ChatGPT|Claude> · <Benchmark|Branded|all>.` |

**`check_aeo`** (port `checkAeo`): fails when there are no weeks, a listed slice is missing, a slice’s week count differs
from `meta.weeks`, or any week has `mentioned > total`, `cited > withCit` or `withCit > total`. A failing copy is never
shown.

The current page shows generated **sample** data (`lib/plg/aeo/sample.ts`) until the first sync. Streamlit doesn’t need
this: show the “not synced” state instead. Port the sample only if you want offline layout work, and then always
show the sample banner (§5).

---

## 15. Colors and charts

### 15.1 Series colors

- **Clay is always `ink` (`#1A1915`)**, drawn thicker, in every chart, legend, dot and bar.
- Competitors and domains use this categorical list, in order:
  `#2a78d6`, `#eb6834`, `#1baf7a`, `#eda100`, `#e87ba4`, `#008300`, `#6250d6`, `#e34948`; anything past 8 is `#9A968E`.
- **The colors are fixed by overall rank**, so a filter never repaints a line. Competitors: ranked by their total over
  **all weeks of the `all-all` slice**. Domains: the same, **excluding Clay domains**. Compute both once from `all-all`,
  not from the selected slice or period.
- Grid lines `#ECEAE5`. X axis line `#D9D6CF`. Tooltip cursor line `#B9B5AC`, 1px.
- Sentiment: Positive `pos` (`#2F5BEA`), Neutral `#C9C6BF`, Negative `neg` (`#C2410C`).

### 15.2 Legend row

Wrapping row, gap 20px × 8px, 13px. Each item: a 24px-wide rounded line (3px tall for Clay, 2px for others) in the
series color, then the name (Clay: `ink`, weight 600; others `muted`).

### 15.3 Share line chart (§7.1, §8)

- Height 260px, full width. Margins: top 8, right 28, bottom 0, left 0.
- Horizontal grid lines only.
- X axis: the week, labelled `Mon D`; ticks 12px mono `muted`; no tick marks; minimum gap between ticks 24px.
- Y axis: 0 to `top`, ticks as whole percents (`25%`), 12px mono `muted`, width 44, no axis line.
  `top = min(1, ceil(max(0.05, largest value) × 1.15 × 20) ÷ 20)`: 15% headroom, rounded up to 5 points, never above
  100%.
- Lines: competitors/domains 2px, no dots, active dot r=4 with a 2px white ring. Clay 3px, dots r=3 (filled, no stroke),
  active dot r=5 with a white ring. **Draw Clay last** so it sits on top. No animation.
- Tooltip (one for all lines): white, 1px `border`, radius 12px, padding 8px 12px, 13px mono. First line
  `Week of <Mon D>` in `muted`. Then one line per series, **sorted by value, highest first**: a `●` in the series
  color, the name, and the value right-aligned (`fmtPct`, 1 decimal). The Clay line is weight 600.

### 15.4 Count line chart (§10)

Height 200px, same axes and margins. Y axis: integers (`en-US` separators), width 52, no decimals. One line in `pos`
blue, 2.5px, dots r=3, active dot r=5 with a white ring. Tooltip: `Week of <Mon D>: <n>`.

### 15.5 Sentiment chart (§11)

Height 220px, same margins and X axis. Y axis 0–100% with ticks 0, 25, 50, 75, 100%. Stacked areas, bottom to top:
**Negative, Neutral, Positive**. Each has a 2px white edge; fills are fully opaque except Positive at 0.85. Tooltip:
`Week of <Mon D>`, then `● Positive x%`, `● Neutral x%`, `● Negative x%` (each dot in its color).

### 15.6 Sparkline (§13)

A 72×26 SVG (viewBox 100×26, stretched): a 2px `pos` polyline (round joins and caps) through the non-null weeks,
scaled between the series’ own min and max, and a 2.5px-radius dot on the last point. Fewer than two points: `–` in
`faint`.

---

## 16. Streamlit notes

- **Charts.** Use Plotly (or Altair) with `staticPlot` off but the modebar hidden. Set `hovermode="x unified"` for the
  share charts and build the tooltip with a custom hover template to match §15.3. Plotly’s unified hover can’t sort by
  value, so either sort the traces per week in a custom HTML tooltip, or accept trace order sorted by the period’s
  average, and note it in the PR. Clay’s trace must be added last.
- **Fonts and tokens.** Same as W§2 and W§18.1 (Inter for text, IBM Plex Mono for numbers and labels).
- **Filter bar.** A keyed container styled `position: sticky; top: 0` (W§7.3). Use `st.segmented_control` (or
  `st.pills`) for the three controls from `md` up, and `st.selectbox` below. Keep one canonical state in
  `st.session_state` and write it to `st.query_params` if you want links to filters (not required for 1:1).
- **The narrative bar** sticks under the filter bar. Measure the filter bar’s height in a small injected script and set
  a CSS variable (e.g. `--aeo-bar`) that the narrative bar’s `top` uses, like `--plg-sticky` in W§7.3.
- **Expanding rows** (§9 domains, §12 themes): render the tables as HTML with `<details>`/`<summary>` rows, or as
  `st.expander` per row if you can match the look. The domain search must open matching rows, so it has to drive the
  open state.
- **The drawer.** `st.dialog` is close enough for the Fix narrative panel if it can be widened to 520px on the right; if
  not, a right-hand column overlay with custom CSS. Saving writes one row (§2.6) and then reruns.
- **Caching.** Cache `load_aeo()` (6 hours is plenty: data changes at most once a day) and all derived views per
  (slice, period). Each filter change is pure in-memory math on 26 weeks: no queries.
- **Permissions.** Today any signed-in viewer can save notes. In Streamlit, decide whether that stays (simplest) or is
  limited to a list of editors. Show the read-only line (§12.4) for everyone else.

---

## 17. Acceptance checklist

**Numbers**
- [ ] For All platforms · Benchmark · 13 weeks, every tile matches the current dashboard, to the decimal.
- [ ] Each of the 9 slices × 4 periods gives the same tiles as the current dashboard (spot-check at least 6).
- [ ] Weeks before Nov 2 are divided by runs per §2.4, step 3: Responses for an October week is about one run, not seven.
- [ ] A batch written across two days counts as one run.
- [ ] Rates are summed then divided; changing the period never averages weekly rates.
- [ ] Brand spellings merge with max-per-day (§2.4 step 5); Clay’s own products never appear as competitors.
- [ ] Event Campaigns never appears.
- [ ] `check_aeo` rejects a copy with a count above its denominator.

**Filters and interactions**
- [ ] Defaults: All platforms · Benchmark · 13 weeks. The prompt-type hover titles are present.
- [ ] Phones get the three compact selects; `md` and up get segmented controls.
- [ ] The filter bar sticks to the top; the narrative filters stick right under it, and still do when the filter bar
      wraps to two lines.
- [ ] Competitor and domain colors stay the same when the platform, type or period changes.
- [ ] Most-mentioned brands always includes Clay, even when it ranks below 10.
- [ ] Top cited domains always includes Clay-owned domains; search opens rows with matching pages.
- [ ] GroupTable sorting works on all three columns; ↓ marks the active one.
- [ ] Fix narrative saves, shows the status badge on the row, and survives a reload for another viewer.

**Look**
- [ ] Clay is ink and thicker in every chart, and drawn on top.
- [ ] Tooltips show `Week of …` and sort lines by value.
- [ ] Copy matches §5–§14 character for character.
- [ ] No freshness pill or preset label in the header; the footer shows the sync time.

---

## Appendix G: SQL

### G.1 Weekly visibility (AEO Supabase SQL editor, Postgres)

The query on the Sources panel. Note that `date_trunc('week', …)` is Monday-start in Postgres, and that this quick
check **doesn’t** apply the cadence correction (rates are unaffected; counts for weeks before Nov 2 are about 7×).

```sql
select date_trunc('week', run_day)::date as week, platform, prompt_type,
  sum(clay_mentioned)::float / nullif(sum(total_responses), 0) as visibility,
  sum(clay_cited_responses)::float / nullif(sum(total_with_citations), 0) as citation_rate
from aeo_cache_daily group by 1, 2, 3 order by 1 desc;
```

### G.2 Weekly core counts with the cadence correction (Postgres)

The same as §2.4 steps 1–4 for one leaf at a time. Use it to check a Python port.

```sql
with d as (
  select date_trunc('week', run_day)::date as week, platform, prompt_type, run_day, total_responses,
         clay_mentioned, clay_cited_responses, total_with_citations, coalesce(sum_position, 0) as sum_position,
         count_position, positive_sentiment, neutral_sentiment, negative_sentiment, claygent_mentioned, clay_followup
  from aeo_cache_daily
  where platform in ('ChatGPT', 'Claude') and prompt_type in ('Benchmark', 'Branded')
),
weeks as (select distinct week from d order by week desc limit 26),
full_run as (  -- one full run = the leaf's largest single day over the kept weeks
  select platform, prompt_type, max(total_responses) as full_run
  from d where week in (select week from weeks) group by 1, 2
),
wk as (
  select week, platform, prompt_type,
         sum(total_responses) as total, sum(clay_mentioned) as mentioned, sum(clay_cited_responses) as cited,
         sum(total_with_citations) as with_cit, sum(sum_position) as sum_pos, sum(count_position) as cnt_pos,
         sum(positive_sentiment) as pos, sum(neutral_sentiment) as neu, sum(negative_sentiment) as neg,
         sum(claygent_mentioned) as claygent, sum(clay_followup) as followup
  from d where week in (select week from weeks) group by 1, 2, 3
)
select wk.week, wk.platform, wk.prompt_type,
       greatest(1, round(wk.total::numeric / nullif(f.full_run, 0))) as runs,
       round(wk.total     / greatest(1, round(wk.total::numeric / nullif(f.full_run, 0)))) as total,
       round(wk.mentioned / greatest(1, round(wk.total::numeric / nullif(f.full_run, 0)))) as mentioned,
       round(wk.cited     / greatest(1, round(wk.total::numeric / nullif(f.full_run, 0)))) as cited,
       round(wk.with_cit  / greatest(1, round(wk.total::numeric / nullif(f.full_run, 0)))) as with_cit
       -- … the same division for sum_pos, cnt_pos, pos, neu, neg, claygent, followup
from wk join full_run f using (platform, prompt_type)
order by 1, 2, 3;
```

Rounding: the script uses JavaScript `Math.round` (half rounds up); Postgres `round(numeric)` rounds half away from
zero. They agree for non-negative counts. In Python use `math.floor(x + 0.5)`, **not** `round()` (banker’s rounding).

### G.3 Snowflake + dbt (option A, sketch)

Once `responses` and `prompts` land in Snowflake (e.g. `AEO.RAW.RESPONSES`), the cache tables become dbt models. The
daily core model, matching `refresh_dashboard_cache()`:

```sql
-- models/aeo/aeo_daily.sql
select run_day, platform, coalesce(prompt_type, '__none__') as prompt_type,
  count(*) as total_responses,
  count_if(clay_mentioned ilike 'yes') as clay_mentioned,
  count_if(claygent_or_mcp_mentioned ilike 'yes') as claygent_mentioned,
  count_if(clay_recommended_followup ilike 'yes') as clay_followup,
  count_if(exists (select 1 from table(flatten(input => cited_domains)) f where f.value::string ilike '%clay%')) as clay_cited_responses,
  count_if(array_size(cited_domains) > 0) as total_with_citations,
  sum(iff(clay_mentioned ilike 'yes', clay_mention_position::float, null)) as sum_position,
  count_if(clay_mentioned ilike 'yes' and clay_mention_position is not null) as count_position,
  count_if(clay_mentioned ilike 'yes' and brand_sentiment = 'Positive') as positive_sentiment,
  count_if(clay_mentioned ilike 'yes' and brand_sentiment = 'Neutral') as neutral_sentiment,
  count_if(clay_mentioned ilike 'yes' and brand_sentiment = 'Negative') as negative_sentiment
from {{ source('aeo', 'responses') }}
group by 1, 2, 3
```

Snowflake doesn’t allow a correlated `exists (… flatten …)` inside `count_if` in every form. If it complains, compute a
per-response flag first (`array_size(filter(cited_domains, d -> d::string ilike '%clay%')) > 0`) in a staging model.
Check the competitor, domain, URL, PMM and topic definitions against `supabase/fix_incremental_cache_refresh.sql`
(the latest version of the refresh function) before modelling them. Weekly and narrative models then follow §2.4.
Use `DATE_TRUNC('week', run_day)` only if the session’s `WEEK_START` is Monday (0 or 1); otherwise compute Monday
explicitly: `dateadd(day, -mod(dayofweekiso(run_day) - 1, 7), run_day)`.

---

## Appendix H: document shapes

What the tab reads today (written by `scripts/sync-aeo.mjs`, typed in `lib/plg/aeo/data.ts`). `load_aeo()` in Streamlit
should return the same structure, however it is stored.

```text
AeoData = {
  meta: {
    version: 1,
    syncedAt: ISO string,
    sample?: true,                       // generated layout data only
    weeks: ["YYYY-MM-DD", …],            // Mondays, oldest first, ≤ 26
    domType: { domain: citationType },   // most-voted citation_type per kept domain
    clayDomains: [domain, …],            // kept domains matching (^|\.)clay\.com$
    slices: [sliceId, …],                // the 9 ids below
    urls: true, narratives: true,
    cadence: { dailyUntil: "2026-10-30", note: "Weeks before Nov 2 averaged per run" },   // informational
    narrDays: { week: ["YYYY-MM-DD", …] }                                                  // informational
  },
  slices: { sliceId: Slice },            // sliceId ∈ all|chatgpt|claude × benchmark|branded|all, e.g. "all-benchmark"
  urls:   { sliceId: { domain: { url: [count per week] } } },
  urlInfo: { url: [title, urlType] },
  narr:   { sliceId: { "<Sentiment>|<lowercase theme>": { name, s: Sentiment, n: [answers per week], snip: [Snippet ≤ 6] } } }
}

Slice = {
  w:     [[total, mentioned, cited, withCit, sumPos, cntPos, pos, neu, neg, claygent, followup], …],   // one row per week
  comp:  { brand:  [answers naming it per week] },
  dom:   { domain: [answers citing it per week] },
  pmm:   { useCase: [[answers per week], [Clay mentions per week]] },
  topic: { topic:   [[answers per week], [Clay mentions per week]] }
}

Snippet = { t: text (≤ 280 chars), p: platform, tp: topic, d: "YYYY-MM-DD" }
```

Every array runs parallel to `meta.weeks`.

**Storage today** (for reference, if you pick option C): 29 documents in collection `aeo`: `slice-<id>` (9),
`urls-<id>` (9, wrapped as `{u: …}`), `narr-<id>` (9, wrapped as `{t: …}`), `urlinfo` (`{i: …}`), and `meta`, written
last. Each stays under 250 KB. Notes: collection `aeonotes`, one document per theme id (§12.4).
