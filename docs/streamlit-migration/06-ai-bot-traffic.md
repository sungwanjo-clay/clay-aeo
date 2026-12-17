# New Streamlit dashboard: **AI bot traffic**

> **For Cursor.** This document is the full spec for building a **new** Streamlit dashboard: which AI and search bots
> hit clay.com, which pages they read, and what that is worth once we join it to our own first-party data (human
> visits, sign-ups, customers, MCP sign-ups and AI citations). Nothing like it exists in the current Next.js dashboard,
> so there is no 1:1 to match. The **mockup** is the visual source of truth:
> <https://claude.ai/artifact/2jp9FpBzV7PRovAyD7RJQB> (6 artboards; press **Play** on Overview and on AI visibility to
> try the toggles).
>
> - **Read `01-workspaces.md` first.** This dashboard reuses its design system, number formatting, page shell, health
>   banner, section bars and Sources panel (references like **W§7.2**). Page grouping is the CRO one (**§5.2** here,
>   ported from `lib/plg/cro/pageTypes.ts`).
> - **Who uses it.** SEO / content and Growth. They will use it to decide what to write, fix or refresh, and Growth will
>   use the MCP view (§11.1) for a deep dive on whether AI-agent crawling leads MCP sign-ups.
> - **Why not just Profound.** Profound shows bot hits. Our edge is the join: the same page’s bot hits next to its human
>   visits, AI-referred visits, sign-ups, customers and AI citations, and bot activity next to MCP-sourced sign-ups.
>   Every view below has at least one first-party column.
> - **Mockup numbers.** The bot / company totals on the Overview are real at the time of the mockup; everything else is
>   sample data. Don’t copy any number from the mockup into code, tests or fixtures. This doc has no business figures
>   on purpose; where a check needs a number, compute it live.
> - **Mockup** = what it looks like. **This doc** = how it behaves, where every number comes from, and the copy for
>   tooltips. If they disagree on logic or wording, this doc wins. If they disagree on look, the mockup wins.
> - **Privacy.** `CLIENT_IP` and `FORWARDED_FOR` are in the bot table. **Never select them into a dashboard query,
>   cache, download or log.** See §15.

---

## Contents

1. [User stories](#1-user-stories)
2. [Page shell and tabs](#2-page-shell-and-tabs)
3. [Data sources](#3-data-sources)
4. [Definitions and tooltip copy](#4-definitions-and-tooltip-copy)
5. [Shared transforms](#5-shared-transforms)
6. [Filter bar](#6-filter-bar)
7. [Tab 1 · Overview](#7-tab-1-overview)
8. [Tab 2 · Pages × first-party data](#8-tab-2-pages)
9. [Tab 3 · Page drill-down](#9-tab-3-page-drill-down)
10. [Tab 4 · Bots & crawl health](#10-tab-4-bots-and-crawl-health)
11. [Tab 5 · AI visibility, MCP & anomalies](#11-tab-5-ai-visibility-mcp-and-anomalies)
12. [Tab 6 · Freshness & extras](#12-tab-6-freshness-and-extras)
13. [Anomaly detection](#13-anomaly-detection)
14. [Aggregate tables (build these first)](#14-aggregate-tables)
15. [Privacy and guardrails](#15-privacy-and-guardrails)
16. [Colors and chart specs](#16-colors-and-charts)
17. [Streamlit implementation notes](#17-streamlit-notes)
18. [Open items for the data team](#18-open-items)
19. [Acceptance checklist](#19-acceptance-checklist)
- [Appendix A: Snowflake SQL](#appendix-a-snowflake-sql)
- [Appendix B: AEO Supabase SQL](#appendix-b-aeo-supabase-sql)
- [Appendix C: Python ports](#appendix-c-python-ports)

---

## 1. User stories

**Core (from the brief)**

1. As SEO, I see total bot requests over time, split by purpose (training, indexing, live fetch), so I know if AI
   attention is growing.
2. As SEO, I see which bot companies and which individual bots hit us most (Claude, ChatGPT, Perplexity, Exa…), with a
   toggle between company and bot.
3. As content, I see the top and trending pages bots read, grouped by the CRO page types.
4. As content, for any page or page type, I see bot hits next to human visits, AI-referred visits, sign-ups and
   customers, so I can tell pages bots love but buyers ignore from pages that convert.
5. As SEO, I drill into one URL: daily hits per bot, AI-referred visits, the prompts that cite it, and the funnel from
   bot hit → visit → sign-up → customer.
6. As SEO, I see crawl health: status codes, 4xx/5xx and redirects served to bots, TTFB, and wasted crawl.
7. As SEO, I see whether crawled pages get cited (AEO citations) and which cited pages are rarely crawled.
8. As Growth, I see whether Exa crawling moves with Claude citations.

**Added (beyond Profound)**

9. As Growth, I see weekly bot fetches against **MCP-sourced sign-ups** per platform, with a lag, and the correlation.
10. As Growth, I split **Claude-User** into Claude Code vs the Claude apps.
11. As SEO / content, I see **AI click-through** overall and **by page type**: of the times an AI opened a page for
    someone, how often a person then clicked through, so we learn which kinds of content earn the click.
12. As content, I see **ignored pages**: live pages with zero bot hits in 30 days.
13. As content, I see a scatter of bot attention vs human value, one dot per URL.
14. As SEO, I get an **anomaly feed**: spikes, drops, a bot going silent, a new bot, error bursts, each linked to the
    first-party move it lines up with.
15. As content, I see **publish → first fetch** time per bot, using Webflow publish dates.
16. As content, I see **stale in the models**: pages updated in Webflow after the last GPTBot / ClaudeBot crawl.
17. As content, I see new-content cohorts: the share of pages published in a week that bots fetched within 7 / 30 days.
18. As SEO, I see robots.txt, llms.txt and sitemap fetches per bot.
19. As Growth, I see live fetches by hour (when people ask AI about us).
20. As Growth, I see the buyer-intent share of live fetches (Pricing, Product, Integrations, Conversion pages).
21. As SEO, I see verified vs spoofed bot traffic (once the model checks IP ranges; §18).

---

## 2. Page shell and tabs

Same shell as **W§2**: Terra header, health banner, sticky filter bar (§6), section bars, footer with the Sources panel
(**W§16.2**). Tabs, in this order, with these exact labels:

| # | Tab label | Mockup artboard | Main question |
|---|---|---|---|
| 1 | `Overview` | 1 · Overview | How much AI attention are we getting, from whom, and is it turning into visits and sign-ups? |
| 2 | `Pages` | 2 · Pages × first-party data | Which page types and URLs get bot attention vs human value? |
| 3 | `Page drill-down` | 3 · Page drill-down | Everything about one URL. |
| 4 | `Bots & health` | 4 · Bots & crawl health | Every bot, and is our site serving them well? |
| 5 | `AI visibility, MCP & anomalies` | 5 · AI visibility, MCP & anomalies | Do crawls lead to citations and MCP sign-ups? What changed? |
| 6 | `Freshness & extras` | 6 · Beyond Profound | Are the models reading our latest content? |

Header kicker per tab is in the mockup (e.g. `BOT LOGS JOINED TO AEO CITATIONS IN SUPABASE`). Below the header, a
yellow banner (Terra `lemon-100`) only while a source is stale or a known gap applies (§3.5).

---

## 3. Data sources

### 3.1 Snowflake (read only)

| Source | Grain | Used for | Key columns |
|---|---|---|---|
| `DBT.PROD.CLOUDFRONT_CDN_BOT_REQUEST_LOGS` | 1 row per bot request | everything bot | `REQUEST_DATE`, `REQUESTED_AT_UTC`, `REQUEST_HOST`, `URI_PATH`, `HTTP_STATUS_CODE`, `BOT_NAME`, `BOT_COMPANY`, `BOT_PURPOSE`, `USER_AGENT`, `RESPONSE_CONTENT_TYPE`, `RESPONSE_BYTES`, `TIME_TO_FIRST_BYTE_SECONDS`, `EDGE_RESULT_TYPE`, `EDGE_DETAILED_RESULT_TYPE` |
| `DBT.STAGING.STG_CLOUDFRONT__CDN_REQUEST_LOGS` | 1 row per request (all traffic) | **Exa only**, until the prod model classifies it (§18) | same columns, unclassified |
| `DBT.PROD.MARKETING_WEBSITE_SESSIONS` | 1 row per human session | human visits, AI-referred visits | `SESSION_ID`, `SESSION_START_UTC`, `SITE`, `PATH`, `URL`, `REFERRER`, `UTM_SOURCE`, `CHANNEL`, `SUB_CHANNEL`, `LOCALE`, `IP_ADDRESS` (join key only), `USER_ID` |
| `DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION` | 1 row per IP | removing bots from human sessions | `IP_ADDRESS`, `BINARY_BOT_EXCLUSION` |
| `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` | 1 row per workspace × window × type | sign-ups and customers per landing page and channel | `WORKSPACE_ID`, `WORKSPACE_CREATED_AT_UTC`, `SESSION_ID`, `BLENDED_ATTRIBUTION_CHANNEL`, `BLENDED_ATTRIBUTION_SUBCHANNEL`, `ATTRIBUTION_WINDOW`, `ATTRIBUTION_TYPE`, `BINARY_CONVERTED_CUSTOMER` |
| `DBT.PROD.CUSTOMERS` | 1+ rows per workspace | **MCP-sourced sign-ups** (governed flag) | `WORKSPACE_ID`, `CREATED_AT_UTC`, `BINARY_SOURCED_BY_MCP`, `MCP_SOURCE` |

Use `ATTRIBUTION_WINDOW = 'unbounded' AND ATTRIBUTION_TYPE = 'first_touch'`, the same as the CRO section (**W§A.2**),
so a page’s sign-ups here match the CRO tab’s.

### 3.2 AEO Supabase (read only from this dashboard)

The AI visibility project described in `05-ai-visibility.md` §2. This dashboard needs:

| Table | Grain | Used for |
|---|---|---|
| `aeo_cache_domain_urls` | run_day × platform × prompt_type × domain × url | which clay.com URLs AI answers cite, and how often |
| `responses` | 1 row per prompt run | the prompt text behind a citation (page drill-down) |

Prompts run weekly on ChatGPT and Claude, so citations are a **weekly** series. Exa is not a citing platform; “Exa
crawls vs Claude citations” compares Exa’s crawl with Claude’s citations.

### 3.3 Webflow (read only)

Publish and last-updated dates per page, for Tab 6. Use the Webflow Data API (`api.webflow.com`), CMS items
(`lastPublished`, `lastUpdated`, `createdOn`) and static pages. The token comes from Streamlit secrets
(`st.secrets["webflow"]["token"]`); never in code, the repo or this doc. Sync once a day into a small table
(`webflow_pages(url, page_type, created_on, last_published, last_updated)`), don’t call the API on page load.

### 3.4 What the bot table is and isn’t

- Starts **2025-12-05**. Loaded daily, about **1 day behind**; the health banner says so (§3.5).
- Covers the hosts `clay.com`, `www.clay.com`, `clay.run`, `clay.company`. The dashboard defaults to clay.com + www.
- Bots are classified by **user agent only**; IPs are not checked against the operators’ published ranges, so a
  spoofed UA counts as that bot. The “Verified vs spoofed” card (§10.6) waits on the model (§18).
- `BOT_PURPOSE` ∈ `training`, `indexing`, `live_fetch`, `other`.
- `Claude-User` includes **Claude Code** (UA contains `claude-code`). Split it (§5.4).
- **Exa** and **Cursor** are not classified in prod (§18).

### 3.5 Health banner

Show a yellow banner when any of these is true (copy in quotes):

| Check | Copy |
|---|---|
| `MAX(REQUEST_DATE)` < today − 2 | `Bot logs are behind: last day loaded is {date}.` |
| AEO `MAX(run_day)` < today − 8 | `AI citations are behind: last prompt run was {date}.` |
| Exa view shown from staging | `Exa comes from the raw CloudFront logs until the bot model classifies it.` |
| Cursor selected in §11.1 | see §11.1 |

---

## 4. Definitions and tooltip copy

Every metric gets an `ⓘ` tooltip. Keep them **short and ELI5**: one or two sentences, no column names unless the
reader needs them. Copy is verbatim.

| Metric | Definition (for code) | Tooltip copy |
|---|---|---|
| **Bot requests** | `COUNT(*)` from the bot table in range, after filters. | `Every time a known bot asked our server for something. One page view by a bot = one request.` |
| **Live fetches** | `BOT_PURPOSE = 'live_fetch'`. | `A person asked an AI a question, and the AI opened our page right then to answer it.` |
| **Training** | `BOT_PURPOSE = 'training'`. | `A bot copying pages to teach a future AI model. Nobody is waiting on the answer.` |
| **Indexing** | `BOT_PURPOSE = 'indexing'`. | `A search engine or AI search tool filing our page so it can find it later.` |
| **AI-referred visits** | Human sessions (bots removed, §5.5) whose referrer or `utm_source` is an AI tool (§5.6). | `People who clicked a link to us from ChatGPT, Claude, Perplexity or Gemini.` |
| **AI click-through** | AI-referred visits ÷ live fetches (Claude Code excluded), same pages and range. Rate per 100. By page type in §8.2. | `For every 100 times an AI opened our page for someone, how many people then clicked through to us.` |
| **Signups from AI answers** | Workspaces whose first-touch channel is `Organic: AI Tools` (unbounded window). | `New workspaces whose first visit came from an AI answer (ChatGPT, Claude, Perplexity, Gemini). Counted by the link they clicked or its UTM tag. MCP sign-ups are counted separately.` |
| **MCP-sourced signups** | Distinct workspaces with `BINARY_SOURCED_BY_MCP = 1` in `CUSTOMERS`, by `CREATED_AT_UTC`. | `New workspaces created through an AI tool’s Clay connector (MCP), for example from inside Claude or ChatGPT, without visiting our site first.` |
| **Signups** (page level) | Workspaces whose attributed first-touch session landed on the page / page type. | `New workspaces whose first visit started on this page.` |
| **Customers** (page level) | Same, with `BINARY_CONVERTED_CUSTOMER = 1`. | `Of those new workspaces, the ones that became paying customers.` |
| **Bot share** | Bot hits on the row ÷ bot hits on all rows. | `This page type’s slice of all bot hits.` |
| **Signup share** | Signups on the row ÷ signups on all rows with a session. | `This page type’s slice of all sign-ups that started on our site.` |
| **Cited pages / Cited (wks)** | URLs with ≥ 1 citation in AEO in range / number of weeks the URL was cited. | `How many weeks an AI answer linked to this page in our tracked prompts.` |
| **Crawl waste** | Bot requests answered with 3xx, 4xx or 5xx, or to non-HTML assets, ÷ all bot requests. | `Bot visits that didn’t reach a real page: redirects, errors or files like images.` |
| **TTFB p50 / p95** | Percentiles of `TIME_TO_FIRST_BYTE_SECONDS`. | `How long bots wait before our server starts answering. p95 = the slow end.` |
| **Correlation (r)** | Pearson r between two weekly series (§11.1). | `How closely two lines move together, from −1 to 1. Near 1: they rise and fall together. Near 0: no link. It does not prove one causes the other.` |
| **Publish → first fetch** | Hours from Webflow `last_published` to the bot’s first request for that URL after it. | `How long after we publish a page until this bot first reads it.` |
| **Stale in the models** | Webflow `last_updated` > the bot’s last request for the URL. | `We changed this page after the bot last read it, so the AI may still have the old version.` |

**How “Signups from AI answers” is set.** It is **not** UTM-only. Per `docs/utm-channel-rules.md`, `Organic: AI Tools`
is set when `utm_source` names the tool **or** the referrer is `chatgpt.com`, `gemini.google.com`, `perplexity.ai` or
`claude.ai`. MCP sign-ups are a different channel (`OAuth: MCP`) with no web session, so they never land in a page row;
they get their own tile and the §11.1 chart. For MCP counts use the governed `CUSTOMERS.BINARY_SOURCED_BY_MCP` flag,
not the attribution channel (they mostly agree; the flag is the source of truth).

---

## 5. Shared transforms

### 5.1 Path normalization (bot logs and sessions alike)

1. `LOWER(path)`; drop the query string (bot table already has it in `URI_QUERY`).
2. Strip one trailing `/` unless the path is `/`.
3. **Locale**: if the path is `/fr`, `/en`, `/es`, `/de` → path `/`, locale that code; if it starts with `/fr/` etc. →
   strip the first 3 chars, locale that code; else locale `default`. Same rule as `pathExpr` in `lib/plg/cro/sql.ts`.
   Locale becomes a **filter**, not a page type.
4. Host: `REQUEST_HOST` lowercased with `www.` removed. For sessions, `hostSql(URL)` from `pageTypes.ts`.

The join key between bot logs, sessions, AEO and Webflow is **(host, normalized path)**. For AEO, parse `url` →
host + path, then apply the same steps.

### 5.2 Page type (CRO grouping)

Port `PAGE_RULES` and `pageTypeOf` from `lib/plg/cro/pageTypes.ts` **line for line** (Appendix C.1). First match wins.
For bot rows, pass `site = 'marketing_website'` when the host is `clay.com`, and `site = ''` otherwise (so clay.run /
clay.company paths fall to `Other` unless a host rule matches). Types, in display order:

`Homepage`, `Pricing`, `Conversion pages`, `Product`, `Integrations`, `Solutions & use cases`, `Customer stories`,
`Blog`, `Dossier`, `Guides`, `University`, `Marketplace`, `Tools`, `Glossary`, `Templates/Claybooks`,
`Webinars & livestreams`, `Careers`, `Company & community`, `Not found (404)`, `Other`.

(`No attributed session` exists in the CRO list but never applies to a bot row; it shows up only where we count
sign-ups without a session, i.e. MCP.)

Compute page type **in the aggregate model** (§14), from the SQL CASE that `pageTypeSql()` prints, so Snowflake and
Python agree. Add a unit test that runs both on a fixed list of paths.

### 5.3 Pages only (default) vs all requests

Default filter `Pages only (HTML 200)`: `HTTP_STATUS_CODE = 200 AND RESPONSE_CONTENT_TYPE ILIKE 'text/html%'`. Other
options: `All requests`, `Errors only (4xx/5xx)`, `Redirects (3xx)`. Crawl health (Tab 4) always uses all requests.

### 5.4 Bot labels, Claude Code split and platform pairing

- `bot_label = CASE WHEN BOT_NAME = 'Claude-User' AND LOWER(USER_AGENT) LIKE '%claude-code%' THEN 'Claude-User · Claude Code'
  WHEN BOT_NAME = 'Claude-User' THEN 'Claude-User · apps' ELSE BOT_NAME END`.
- Exa (from staging until §18): `LOWER(USER_AGENT) LIKE '%exabot%' OR LOWER(USER_AGENT) LIKE '%exa.ai%'`, company `Exa`,
  purpose `indexing`.
- **Platform pairing** for MCP and citations (one row per AI platform):

| Platform (`MCP_SOURCE` / AEO platform) | Bot groups to compare |
|---|---|
| `claude` | `Claude-User · Claude Code`, `Claude-User · apps`, `ClaudeBot + Claude-SearchBot` |
| `chatgpt` | `ChatGPT-User`, `OAI-SearchBot`, `GPTBot` |
| `gemini` | `Google-Agent` (only since late April 2026; short series) |
| `cursor` | none yet (§18) |
| `copilot`, `grok` | none (show the MCP line only) |

### 5.5 Removing bots from human sessions

Join `MARKETING_IP_CRAWLER_CLASSIFICATION` on `IP_ADDRESS` and drop the session when
`COALESCE(BINARY_BOT_EXCLUSION, 0) = 1 AND (NULLIF(TRIM(USER_ID), '') IS NULL OR LOWER(USER_ID) <> UPPER(USER_ID))`
(the `bot()` rule in `lib/plg/cro/sql.ts`). `IP_ADDRESS` is a join key only: never select it out of the model.

### 5.6 AI referrer

A human session is **AI-referred** when the referrer host is one of `chatgpt.com`, `chat.openai.com`, `claude.ai`,
`perplexity.ai`, `www.perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com`, or `utm_source` is one of
`chatgpt.com`, `chatgpt`, `claude`, `perplexity`, `gemini`. If `CHANNEL = 'Organic: AI Tools'` is populated on the
sessions table, check it agrees and prefer it. Platform = which tool (for the drill-down’s “Referred visits from its app”).

---

## 6. Filter bar

Sticky, under the tabs (**W§5** style). Applies to every tab unless noted.

| Control | Options | Default |
|---|---|---|
| Range | `Last 7 days`, `Last 30 days`, `Last 90 days`, `Since logs began`, custom | `Last 90 days` |
| Company | all `BOT_COMPANY` values + `Exa` | `All companies` |
| Purpose | `Training`, `Indexing`, `Live fetch`, `Other` (multi) | `All purposes` |
| Response | §5.3 | `Pages only (HTML 200)` |
| Host | `clay.com`, `clay.run`, `clay.company` | `clay.com` |
| Locale | `All`, `default`, `fr`, `en`, `es`, `de` | `All` |
| Page type | §5.2 (multi) | all |

Tab 2 adds `Bot: all live fetch ▾` (single bot or bot group). Tab 3 adds `Split by: bot ▾` (bot / company / purpose).
Range picks **days** for daily charts and **ISO weeks (Mon start)** for weekly ones; partial current week is drawn
dashed.

---

## 7. Tab 1 · Overview

### 7.1 KPI tiles (6)

`Bot requests`, `Live fetches`, `AI-referred visits`, `AI click-through`, `Signups from AI answers`,
`MCP-sourced signups`. Each: value for range, Δ vs the previous equal range (▲/▼ %), tooltip from §4. The MCP tile is
purple (ube) and shows `{x}% of all sign-ups` under the value; clicking it jumps to Tab 5 §11.1. Grid
`repeat(auto-fit, minmax(150px, 1fr))`.

### 7.2 Requests over time

Daily stacked area. Toggle (segmented control): `By purpose` | `By bot`.

- `By purpose`: 4 series, colors §16.
- `By bot`: top 5 bots by hits in range as lines + `All other bots` grey. Legend clickable to hide a series.

### 7.3 Who’s hitting clay.com

Replaces Profound’s “Top companies”. Horizontal bars of **total requests in the selected range** (the mockup shows
since logs began). Toggle `Company` | `Bot`.

- `Company`: one bar per `BOT_COMPANY`, sorted desc.
- `Bot`: one bar per `bot_label` (§5.4), colored by purpose, sorted desc; Claude-User shows as its two halves.
- Last row, muted: `Exa — not in the bot model yet` with the staging count and the §3.5 note, until §18 is done.

Tooltip: `Which companies’ bots ask for our pages the most. Switch to Bot to see each crawler on its own.`

### 7.4 Anomaly feed

Latest 5 items from §13, each with the linked first-party move (e.g. `Claude Code fetches +35% wk/wk · Claude MCP
sign-ups +48% wk/wk`). Link `See all →` to Tab 5.

### 7.5 Trending pages

Table, top 10 URLs by Δ bot hits 7d vs prior 7d (min 50 hits). Columns: `Page`, `Page type`, `Bot hits 7d`, `Change`,
`Top bot`, `Signups`. Row click → Tab 3 for that URL.

---

## 8. Tab 2 · Pages

### 8.1 By page type

One row per page type (§5.2). Columns: `Page type`, `Pages` (distinct URLs with ≥ 1 bot hit), `Bot hits`, `Bot share`,
`Live fetches`, `Human visits`, `AI-referred`, `Signups`, `Signup share`, `Customers`, `Cited pages`. Colour
`Bot share` red when it is > 3× `Signup share`, `Signup share` green when > 3× `Bot share`. Under the table, the note:
`Page types follow the CRO grouping; locale prefixes are stripped, so use the Locale filter for /fr/ and others.`

### 8.2 AI click-through by page type

The question: *do some kinds of content earn the click from an AI answer more than others?* One row per page type,
sorted by rate, hidden below 1,000 live fetches in range.

- **Rate** = AI-referred visits ÷ live fetches × 100, on the **same pages** (join on host + normalized path) and the same
  range. Live fetches **exclude `Claude-User · Claude Code`** (a developer tool reading docs; no person clicks through).
- **Per app** columns compare each app with its own bot, so the ratio isn’t mixed: `ChatGPT` = chatgpt visits ÷
  `ChatGPT-User` fetches; `Claude apps` = claude visits ÷ `Claude-User · apps`; `Perplexity` = perplexity visits ÷
  `Perplexity-User` + `PerplexityBot` live fetches.
- Under the table, an expander `Trend by week` draws one line per page type (top 6 by live fetches), weekly rate, so
  content teams can see a type improving after a rewrite.
- **Caveats** (show as the footnote in the mockup): some AI apps strip the referrer and add no UTM, so the rate is a
  **floor**; compare types and weeks with each other, not with a benchmark. A visit can land on a different page than the
  one fetched (redirects); the same-path join drops those, which is fine for comparisons.
- Copy for the tooltip: `For every 100 times an AI opened one of these pages for someone, how many people then clicked
  through to it. Higher = this kind of page earns the click, not just the read.`

SQL: Appendix A.9.

### 8.2b Bot attention vs human value (scatter)

One dot per URL: x = bot hits (log), y = human visits (log), size = signups, color = page type. Quadrant labels:
`Bots and people` (top right), `Bots only` (bottom right), `People only` (top left). Click a dot → Tab 3.

### 8.3 Ignored pages

Count of live URLs (from the Webflow sync, §3.3) with **0 bot hits in 30 days**, by page type, with a CSV download of
the URLs.

### 8.4 By URL

Paged table (50 rows): `URL`, `Bot hits`, `Live fetches`, `Training`, `Human visits`, `AI-referred`, `Signups`,
`Customers`, `Cited (wks)`, `Flag`. `Flag` ∈ `Bots only`, `Cited, rarely crawled`, `Stale in models`, `404 to bots`.
Search box on URL. Row click → Tab 3.

---

## 9. Tab 3 · Page drill-down

Input: one URL (from a click or a search box; persisted in the query string `?url=`).

1. **From bot to customer, this page · 90 days**: a funnel of bars `Bot hits` → `Live fetches` → `AI-referred visits`
   → `All human visits` → `Signups` → `Customers`.
2. **Daily hits by bot, with AI-referred visits**: stacked bars per bot (or company / purpose, `Split by`), AI-referred
   visits as a line on the right axis.
3. **Prompts that cite this page**: from AEO (Appendix B.2): prompt text, platform, weeks cited, last cited.
4. **Platform breakdown for this page**: `Bot`, `Purpose`, `Hits`, `Share`, `Last seen`, `Non-200`,
   `Referred visits from its app` (AI-referred visits from the matching platform, §5.4 pairing).

---

## 10. Tab 4 · Bots & crawl health

Always all responses (ignores the Response filter).

1. **Every bot**: `Bot`, `Company`, `Purpose`, `Hits`, `30d trend` (sparkline), `Pages 200`, `4xx`, `First seen`.
   New bots (first seen in the last 14 days) get a `New` chip.
2. **Status codes · all bots**: stacked bars per day of 2xx / 3xx / 4xx / 5xx.
3. **Crawl waste**: % of bot requests that are 3xx/4xx/5xx or non-HTML, by company; top 20 wasted URLs.
4. **Claude-User, split**: Claude Code vs apps, daily lines (§5.4).
5. **Response time for bots (TTFB, p50 / p95)**: by company; flag p95 > 2 s.
6. **Verified vs spoofed**: placeholder card until §18 ships; copy: `Coming once the bot model checks each request
   against the operator’s published IP ranges.`

---

## 11. Tab 5 · AI visibility, MCP & anomalies

### 11.1 Bot visits vs MCP-sourced signups, weekly (the new chart)

The question: *when an AI platform’s agents read us more, do more people sign up through that platform’s MCP?* There
is **no page-level attribution** for MCP sign-ups (no web session), so this is a time-series comparison, not a join on
pages.

- **Controls**: platform `Claude` | `ChatGPT` | `Cursor` (plus `Gemini` when it has ≥ 8 weeks); lag `Same week` |
  `Bots lead 1 wk` | `Bots lead 2 wks` (default `Bots lead 1 wk`).
- **Chart**: x = ISO week, last 13 weeks (or the Range). Left axis: weekly requests for each bot group of the platform
  (§5.4), one line each. Right axis: MCP sign-ups for that platform as purple bars. With a lag of k weeks, the bot lines
  are shifted **right** by k so that week t’s bars sit under week t−k’s fetches.
- **Correlation panel**: for each bot group, Pearson r between the bot series at week t−k and MCP sign-ups at week t,
  over the weeks that have both (n shown under it). Also: MCP sign-ups total over the window. Bold the highest r.
  Below n = 8, show `—` and `Not enough weeks yet`.
- **Also check** (small text): `Which URLs did Claude Code fetch in the 24 h before a Claude MCP sign-up spike?` links
  to a pre-filtered Tab 2 (bot = Claude Code, range = the spike week − 1 day).
- **Cursor**: no Cursor bot is classified, so show the MCP bars only and the note
  `Cursor’s agent doesn’t identify itself in our logs yet. We’ve asked data to add a user-agent pattern, like Exa.`
- **Method notes for the deep dive** (show in an expander, not on the card): use weekly totals (daily is too noisy and
  weekday-shaped); also show r on week-over-week **changes** (first differences), because two series that both grow
  will correlate even with no link; keep the lag ≤ 2 weeks; treat r as a lead to investigate, not proof.

Tooltip: `Lines = how often that AI’s bots read our site each week. Bars = sign-ups through that AI’s Clay connector.
If the lines and bars rise and fall together, r is close to 1.`

SQL: Appendix A.6. Python: Appendix C.3.

### 11.2 Do crawled pages get cited?

Scatter per URL: x = bot hits from the platform’s bots (range), y = weeks cited by that platform in AEO. Platform toggle
ChatGPT / Claude.

### 11.3 Exa crawls vs Claude citations

Weekly: Exa requests (staging, §5.4) vs Claude citations of clay.com URLs (AEO), with r and a lag toggle like §11.1.

### 11.4 Cited, but bots rarely visit · Crawled heavily, never cited

Two lists of 10 URLs: cited in ≥ 2 weeks but < 10 bot hits in range; top bot hits with 0 citations.

### 11.5 Anomalies & patterns

Full table from §13: `When`, `Kind`, `What happened`, `Linked first-party move`.

---

## 12. Tab 6 · Freshness & extras

Needs the Webflow sync (§3.3).

1. **Publish → first fetch, median** per bot (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Googlebot, bingbot) for
   pages published in range.
2. **New-content cohorts**: by publish week, % of new pages fetched by any AI bot within 7 and 30 days.
3. **Stale in the models**: `Page`, `Updated`, `Last GPTBot / OAI`, `Last ClaudeBot`, `Cited?`, sorted by days stale.
4. **robots.txt, llms.txt & sitemap**: daily requests per bot to `/robots.txt`, `/llms.txt`, `/llms-full.txt`,
   `/sitemap*.xml`, with status codes.
5. **When people ask AI about us**: live fetches by hour of day (UTC) × weekday heatmap.
6. **Buyer-intent share of live fetches**: weekly share of live fetches on `Pricing`, `Product`, `Integrations`,
   `Conversion pages`.

---

## 13. Anomaly detection

Run daily after the bot table loads, on the aggregate (§14). For each series below, compare yesterday (or last week for
weekly series) with the mean and standard deviation of the **same weekday over the previous 4 weeks**:

| Kind | Series | Rule |
|---|---|---|
| `Spike` / `Drop` | requests per bot; per page type; per top-200 URL | z ≥ 3 or ≤ −3 and ≥ 500 requests on either side |
| `Silent` | requests per bot | a bot with ≥ 1,000/day on average goes to 0 for 2 days |
| `New bot` | distinct `BOT_NAME` | first seen in the table |
| `Errors` | 4xx+5xx share per bot | > 10% and z ≥ 3 |
| `MCP` | weekly MCP sign-ups per platform | z ≥ 2 on the weekly series |

**Linked first-party move**: for each anomaly, attach the largest same-period move (z ≥ 2) among: AI-referred visits
for the same page / page type, sign-ups for the same page type, MCP sign-ups for the paired platform (§5.4). Write to a
table `bot_anomalies(day, kind, subject, metric, value, baseline, z, linked_text)`; the dashboard only reads it.

---

## 14. Aggregate tables

The raw bot table is tens of millions of rows; **never** query it per render. Build these (dbt in Snowflake, owned by
data; or a nightly job writing to the same schema) and point Streamlit at them only.

| Model | Grain | Columns |
|---|---|---|
| `agg_bot_requests_daily` | day × host × path × locale × bot_label × status class × is_html | `page_type`, `bot_company`, `bot_purpose`, `requests`, `bytes`, `ttfb_p50`, `ttfb_p95`, `first_ts`, `last_ts` |
| `agg_bot_requests_hourly` | day × hour × bot_purpose × page_type | `requests` (live fetch heatmap) |
| `agg_human_sessions_daily` | day × host × path × locale | `sessions`, `ai_sessions`, `ai_sessions_by_platform` (object or 4 columns) |
| `agg_signups_by_landing_daily` | day × host × path × locale × channel | `signups`, `customers` |
| `agg_mcp_signups_weekly` | ISO week × mcp_source | `mcp_signups`, `all_signups` |
| `agg_aeo_citations_weekly` | ISO week × platform × host × path | `citations`, `responses_citing` (from Supabase, synced nightly) |
| `webflow_pages` | url | §3.3 |
| `bot_anomalies` | §13 | §13 |

`agg_bot_requests_daily` is incremental on `REQUEST_DATE` with a 3-day lookback (late files). Staging Exa rows are
unioned in with `bot_label = 'Exa'` until §18.

---

## 15. Privacy and guardrails

- **Never** select `CLIENT_IP`, `FORWARDED_FOR`, `COOKIE`, or sessions’ `IP_ADDRESS` into any aggregate, chart, CSV or
  log. They are join keys at most, inside the model.
- No user-level rows anywhere in the UI: the smallest grain shown is URL × day. Downloads are aggregates only.
- Snowflake role is read only. Webflow and Supabase credentials come from `st.secrets`; never hard-code or print them.
- Don’t put real numbers in tests or fixtures; generate fixtures.

---

## 16. Colors and charts

Terra tokens (as in **W§15**): background `#fefdfb`, text `#1b1a18`, muted `#6a6662`, border `#edebe8`, raised
`#f0eeea`, banner `#fff1b1`.

| Series | Color |
|---|---|
| Indexing | `#002254` |
| Live fetch | `#ff6a1a` |
| Training | `#0f8dae` |
| Other / all other bots | `#979da9` |
| MCP sign-ups (bars, tile) | `#bfbefc` bars, `#6347df` text, `#e7e9ff` tile background |
| Claude-User · Claude Code | `#ff6a1a` |
| Claude-User · apps | `#0f8dae` |

- Segmented toggles: selected = `#1b1a18` background, white text; unselected = white, `#cac8c4` border.
- Tooltips: an `ⓘ` 16 px circle after the title; hover or focus shows a dark box (max 280 px wide, 13 px).
- Dual-axis chart (§11.1): left axis label `fetches`, right axis `signups`; bars 40% of the week band.
- Use Altair or Plotly; one library across the app.

---

## 17. Streamlit notes

- `st.tabs` for the 6 tabs; filter bar in a container at the top; state in `st.session_state`, URL in
  `st.query_params` (`tab`, `url`, `platform`, `lag`).
- Cache queries with `st.cache_data(ttl=3600)` keyed on the filters; aggregates refresh once a day.
- Toggles (§7.2, §7.3, §11.1): `st.segmented_control` (or `st.radio(horizontal=True)`).
- Tooltips: `help=` on metrics and widgets where it exists; for section titles, a small HTML `ⓘ` with `title=`.
- Correlation: `numpy.corrcoef` on aligned, non-null weeks (Appendix C.3); show n.

---

## 18. Open items for the data team

1. **Exa**: add `exabot` / `exa.ai` UA patterns to the bot model (company `Exa`, purpose `indexing`). Until then Exa comes
   from staging.
2. **Cursor**: find and add Cursor’s agent UA. Without it §11.1 can’t compare Cursor.
3. **Claude Code**: optionally make the `claude-code` split a column in the model (`bot_variant`).
4. **Verified bots**: check requests against published IP ranges and add `IS_VERIFIED`; then build §10.6.
5. **Sessions AI channel**: confirm `MARKETING_WEBSITE_SESSIONS.CHANNEL` carries `Organic: AI Tools`, or keep §5.6.
6. **AEO sync**: nightly copy of `aeo_cache_domain_urls` into Snowflake so the citation joins run in one place.

---

## 19. Acceptance checklist

- [ ] No query in the app reads the raw bot table; all read §14 aggregates.
- [ ] `CLIENT_IP`, `FORWARDED_FOR`, `COOKIE`, `IP_ADDRESS` appear in no aggregate, chart, download or log.
- [ ] Page types for a fixed test list of paths match `pageTypeOf()` in TypeScript exactly (incl. `/fr/…` stripping).
- [ ] A page type’s `Signups` on Tab 2 equals the CRO tab’s sign-ups for the same type and range.
- [ ] `Bot requests` for a range equals `COUNT(*)` on the raw table for the same filters (spot check, once).
- [ ] The By purpose / By bot and Company / Bot toggles switch without re-querying.
- [ ] Claude-User shows as two rows / lines (Claude Code, apps) everywhere bots are listed.
- [ ] §8.2 click-through by page type excludes Claude Code fetches and hides types under 1,000 fetches.
- [ ] §11.1: lag shifts the lines, r recomputes, n is shown, r is hidden below 8 weeks, Cursor shows its note.
- [ ] Every metric has the §4 tooltip, verbatim.
- [ ] Health banner shows when bot logs are > 2 days behind or AEO > 8 days.
- [ ] Exa appears (from staging) with its note until the model classifies it.
- [ ] Webflow token read from secrets; the API is not called on page load.
- [ ] Anomalies come from `bot_anomalies`; each has a linked first-party move or `—`.

---

## Appendix A: Snowflake SQL

Snowflake SQL, for the aggregates in §14. `{PAGE_TYPE_CASE}` is the CASE expression printed by
`pageTypeSql('site', 'path', 'host')` in `lib/plg/cro/pageTypes.ts` (paste it, or generate it from the Python port).

### A.1 Normalized path and locale (macro)

```sql
-- input: raw path p
CASE WHEN LOWER(p) IN ('/fr','/en','/es','/de') THEN '/'
     WHEN REGEXP_LIKE(LOWER(p), '^/(fr|en|es|de)/.*') THEN SUBSTR(LOWER(p), 4)
     ELSE LOWER(p) END                                          AS path_l,
CASE WHEN REGEXP_LIKE(LOWER(p), '^/(fr|en|es|de)(/.*)?$') THEN SUBSTR(LOWER(p), 2, 2)
     ELSE 'default' END                                         AS locale,
-- then strip one trailing slash
IFF(path_l <> '/' AND RIGHT(path_l, 1) = '/', LEFT(path_l, LEN(path_l) - 1), path_l) AS path
```

### A.2 `agg_bot_requests_daily`

```sql
WITH b AS (
  SELECT
    REQUEST_DATE                                                      AS day,
    REPLACE(LOWER(REQUEST_HOST), 'www.', '')                          AS host,
    /* A.1 on URI_PATH */ path, locale,
    CASE WHEN BOT_NAME = 'Claude-User' AND LOWER(USER_AGENT) LIKE '%claude-code%' THEN 'Claude-User · Claude Code'
         WHEN BOT_NAME = 'Claude-User' THEN 'Claude-User · apps'
         ELSE BOT_NAME END                                            AS bot_label,
    BOT_COMPANY                                                       AS bot_company,
    BOT_PURPOSE                                                       AS bot_purpose,
    LEFT(TO_VARCHAR(HTTP_STATUS_CODE), 1) || 'xx'                     AS status_class,
    HTTP_STATUS_CODE = 200 AND RESPONSE_CONTENT_TYPE ILIKE 'text/html%' AS is_html_200,
    RESPONSE_BYTES, TIME_TO_FIRST_BYTE_SECONDS, REQUESTED_AT_UTC
  FROM DBT.PROD.CLOUDFRONT_CDN_BOT_REQUEST_LOGS
  WHERE REQUEST_DATE >= DATEADD(day, -3, (SELECT COALESCE(MAX(day), '2025-12-01') FROM {{ this }}))  -- incremental
)
SELECT day, host, path, locale, bot_label, bot_company, bot_purpose, status_class, is_html_200,
       {PAGE_TYPE_CASE with site = IFF(host = 'clay.com', 'marketing_website', ''), path, host} AS page_type,
       COUNT(*)                                     AS requests,
       SUM(RESPONSE_BYTES)                          AS bytes,
       APPROX_PERCENTILE(TIME_TO_FIRST_BYTE_SECONDS, 0.5)  AS ttfb_p50,
       APPROX_PERCENTILE(TIME_TO_FIRST_BYTE_SECONDS, 0.95) AS ttfb_p95,
       MIN(REQUESTED_AT_UTC) AS first_ts, MAX(REQUESTED_AT_UTC) AS last_ts
FROM b
GROUP BY ALL;
-- Exa until the model has it: UNION ALL the same SELECT over DBT.STAGING.STG_CLOUDFRONT__CDN_REQUEST_LOGS
-- WHERE LOWER(USER_AGENT) LIKE '%exabot%' OR LOWER(USER_AGENT) LIKE '%exa.ai%', with bot_label/company 'Exa', purpose 'indexing'.
```

### A.3 `agg_human_sessions_daily`

```sql
SELECT CAST(s.SESSION_START_UTC AS date)                AS day,
       REPLACE(SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s.URL,'')),'://',2),'/',1),'?',1), 'www.', '') AS host,
       /* A.1 on s.PATH */ path, locale,
       COUNT(*)                                         AS sessions,
       COUNT_IF(ai_platform IS NOT NULL)                AS ai_sessions,
       COUNT_IF(ai_platform = 'chatgpt')                AS ai_chatgpt,
       COUNT_IF(ai_platform = 'claude')                 AS ai_claude,
       COUNT_IF(ai_platform = 'perplexity')             AS ai_perplexity,
       COUNT_IF(ai_platform = 'gemini')                 AS ai_gemini
FROM (
  SELECT s.*,
         CASE WHEN ref_host IN ('chatgpt.com','chat.openai.com') OR LOWER(s.UTM_SOURCE) IN ('chatgpt','chatgpt.com') THEN 'chatgpt'
              WHEN ref_host = 'claude.ai' OR LOWER(s.UTM_SOURCE) = 'claude' THEN 'claude'
              WHEN ref_host IN ('perplexity.ai','www.perplexity.ai') OR LOWER(s.UTM_SOURCE) = 'perplexity' THEN 'perplexity'
              WHEN ref_host = 'gemini.google.com' OR LOWER(s.UTM_SOURCE) = 'gemini' THEN 'gemini' END AS ai_platform
  FROM (SELECT *, SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(REFERRER,'')),'://',2),'/',1),'?',1) AS ref_host
        FROM DBT.PROD.MARKETING_WEBSITE_SESSIONS) s
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION c ON c.IP_ADDRESS = s.IP_ADDRESS
  WHERE s.SITE = 'marketing_website'
    AND NOT (COALESCE(c.BINARY_BOT_EXCLUSION, 0) = 1
             AND (NULLIF(TRIM(s.USER_ID), '') IS NULL OR LOWER(s.USER_ID) <> UPPER(s.USER_ID)))
) s
GROUP BY ALL;
```

### A.4 `agg_signups_by_landing_daily`

```sql
SELECT CAST(a.WORKSPACE_CREATED_AT_UTC AS date) AS day,
       /* host, path, locale from s.URL / s.PATH as in A.3; NULL when no session */
       a.BLENDED_ATTRIBUTION_CHANNEL             AS channel,
       COUNT(DISTINCT a.WORKSPACE_ID)            AS signups,
       COUNT(DISTINCT IFF(a.BINARY_CONVERTED_CUSTOMER = 1, a.WORKSPACE_ID, NULL)) AS customers
FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION a
LEFT JOIN DBT.PROD.MARKETING_WEBSITE_SESSIONS s ON s.SESSION_ID = a.SESSION_ID
WHERE a.ATTRIBUTION_WINDOW = 'unbounded' AND a.ATTRIBUTION_TYPE = 'first_touch'
GROUP BY ALL;
-- "Signups from AI answers" = SUM(signups) WHERE channel = 'Organic: AI Tools'
```

### A.5 `agg_mcp_signups_weekly`

```sql
WITH ws AS (
  SELECT WORKSPACE_ID,
         MIN(CREATED_AT_UTC)                                   AS created_at,
         MAX(COALESCE(BINARY_SOURCED_BY_MCP, 0))               AS is_mcp,
         COALESCE(MIN(NULLIF(LOWER(MCP_SOURCE), '')), 'unknown') AS mcp_source
  FROM DBT.PROD.CUSTOMERS
  GROUP BY 1
)
SELECT DATE_TRUNC('week', created_at)::date AS week,          -- Snowflake WEEK_START must be 1 (Monday)
       IFF(is_mcp = 1, mcp_source, 'not_mcp')  AS mcp_source,
       COUNT(*)                                AS workspaces
FROM ws
GROUP BY ALL;
-- all_signups per week = SUM(workspaces) over every mcp_source incl. 'not_mcp'
```

### A.6 Weekly series for §11.1

```sql
WITH bots AS (
  SELECT DATE_TRUNC('week', day)::date AS week,
         CASE WHEN bot_label = 'Claude-User · Claude Code'                  THEN 'claude|Claude-User · Claude Code'
              WHEN bot_label = 'Claude-User · apps'                         THEN 'claude|Claude-User · apps'
              WHEN bot_label IN ('ClaudeBot','Claude-SearchBot')            THEN 'claude|ClaudeBot + Claude-SearchBot'
              WHEN bot_label IN ('ChatGPT-User','OAI-SearchBot','GPTBot')   THEN 'chatgpt|' || bot_label
              WHEN bot_label = 'Google-Agent'                               THEN 'gemini|Google-Agent' END AS k,
         SUM(requests) AS requests
  FROM agg_bot_requests_daily
  WHERE host = 'clay.com'                                    -- plus the filter bar's Response / Page type
  GROUP BY ALL HAVING k IS NOT NULL
)
SELECT b.week, SPLIT_PART(b.k, '|', 1) AS platform, SPLIT_PART(b.k, '|', 2) AS bot_group, b.requests,
       m.workspaces AS mcp_signups
FROM bots b
LEFT JOIN agg_mcp_signups_weekly m
  ON m.week = b.week AND m.mcp_source = SPLIT_PART(b.k, '|', 1)
ORDER BY 1;
-- The lag is applied in Python (C.3), not here, so the toggle doesn't re-query.
```

### A.7 Page drill-down (one URL)

```sql
SELECT day, bot_label, bot_purpose, SUM(requests) AS requests,
       SUM(IFF(status_class <> '2xx', requests, 0)) AS non_200, MAX(last_ts) AS last_seen
FROM agg_bot_requests_daily
WHERE host = %(host)s AND path = %(path)s AND day >= %(start)s
GROUP BY ALL;
```

### A.8 Stale in the models

```sql
SELECT w.url, w.last_updated,
       MAX(IFF(b.bot_label IN ('GPTBot','OAI-SearchBot'), b.last_ts, NULL)) AS last_openai,
       MAX(IFF(b.bot_label = 'ClaudeBot', b.last_ts, NULL))                AS last_claudebot
FROM webflow_pages w
LEFT JOIN agg_bot_requests_daily b ON b.host = w.host AND b.path = w.path
GROUP BY ALL
HAVING w.last_updated > COALESCE(last_openai, '1970-01-01') OR w.last_updated > COALESCE(last_claudebot, '1970-01-01');
```

### A.9 AI click-through by page type

```sql
WITH f AS (   -- live fetches per page, without Claude Code
  SELECT host, path, page_type,
         SUM(requests)                                                        AS fetches,
         SUM(IFF(bot_label = 'ChatGPT-User', requests, 0))                    AS f_chatgpt,
         SUM(IFF(bot_label = 'Claude-User · apps', requests, 0))              AS f_claude,
         SUM(IFF(bot_label IN ('Perplexity-User', 'PerplexityBot'), requests, 0)) AS f_perplexity
  FROM agg_bot_requests_daily
  WHERE bot_purpose = 'live_fetch' AND bot_label <> 'Claude-User · Claude Code'
    AND is_html_200 AND day BETWEEN %(start)s AND %(end)s
  GROUP BY ALL
), v AS (
  SELECT host, path, SUM(ai_sessions) AS visits, SUM(ai_chatgpt) AS v_chatgpt,
         SUM(ai_claude) AS v_claude, SUM(ai_perplexity) AS v_perplexity
  FROM agg_human_sessions_daily
  WHERE day BETWEEN %(start)s AND %(end)s
  GROUP BY ALL
)
SELECT f.page_type,
       SUM(f.fetches) AS live_fetches,
       100 * SUM(COALESCE(v.visits, 0))       / NULLIF(SUM(f.fetches), 0)      AS ctr_all,
       100 * SUM(COALESCE(v.v_chatgpt, 0))    / NULLIF(SUM(f.f_chatgpt), 0)    AS ctr_chatgpt,
       100 * SUM(COALESCE(v.v_claude, 0))     / NULLIF(SUM(f.f_claude), 0)     AS ctr_claude,
       100 * SUM(COALESCE(v.v_perplexity, 0)) / NULLIF(SUM(f.f_perplexity), 0) AS ctr_perplexity
FROM f LEFT JOIN v ON v.host = f.host AND v.path = f.path
GROUP BY 1
HAVING SUM(f.fetches) >= 1000
ORDER BY ctr_all DESC;
-- Weekly trend: add DATE_TRUNC('week', day) to both CTEs and the join.
```

---

## Appendix B: AEO Supabase SQL

Postgres, AEO project (read-only key from `st.secrets`).

### B.1 Weekly citations of clay.com URLs

```sql
select date_trunc('week', run_day)::date as week, platform,
       lower(regexp_replace(url, '^https?://(www\.)?', '')) as host_path,
       sum(url_count) as citations
from aeo_cache_domain_urls
where domain in ('clay.com', 'www.clay.com')
group by 1, 2, 3;
-- split host_path at the first '/', then apply §5.1 to the path in Python
```

### B.2 Prompts that cite one URL

Read `responses` for the URL’s citations (see `05-ai-visibility.md` Appendix H for the document shape): prompt text,
platform, run_day. Group by prompt; show weeks cited and last cited.

---

## Appendix C: Python ports

### C.1 Page type (port of `lib/plg/cro/pageTypes.ts`)

```python
import re

PAGE_RULES = [
    {"type": "Conversion pages", "sites": ["signup", "login"]},
    {"type": "University", "sites": ["university"]},
    {"type": "Marketplace", "hosts": ["marketplace.clay.com"]},
    {"type": "Marketplace", "anySite": ["/skills%"]},
    {"type": "Guides", "sites": ["ploy-guides"]},
    {"type": "Homepage", "eq": ["/"]},
    {"type": "Pricing", "like": ["/pricing%"]},
    {"type": "Conversion pages", "like": ["/signup%", "/demo%", "/contact%", "/quote%"]},
    {"type": "Product", "like": ["/claygent%", "/waterfall-enrichment%", "/signals%", "/ads%", "/audiences%",
        "/sequencer%", "/sculptor%", "/ai-formula%", "/clay-in-chatgpt%", "/sdr%", "/inbound-sdr%", "/changelog%",
        "/mcp%", "/agent%", "/account-agents%", "/workflows%", "/functions%", "/providers-signal%", "/forms%"]},
    {"type": "Integrations", "like": ["/integrations%"]},
    {"type": "Solutions & use cases", "like": ["/use-cases/%", "/clay-for-%", "/enterprise%", "/solutions%",
        "/gtm-engineering%"]},
    {"type": "Customer stories", "like": ["/customers%", "/customer-%"]},
    {"type": "Blog", "like": ["/blog%"]},
    {"type": "Dossier", "like": ["/dossier%", "/number-of-employees%"]},
    {"type": "Guides", "like": ["/guides%"]},
    {"type": "Tools", "like": ["/tools%", "/all-tools%"]},
    {"type": "Glossary", "like": ["/glossary%"]},
    {"type": "Templates/Claybooks", "like": ["/templates%", "/claybooks%"]},
    {"type": "Webinars & livestreams", "like": ["/webinar%", "/livestreams%"]},
    {"type": "Careers", "like": ["/jobs%", "/careers%", "/job-board%"]},
    {"type": "Not found (404)", "like": ["/404%"]},
    {"type": "Company & community", "like": ["/about%", "/press%", "/partners%", "/legal%", "/privacy%",
        "/community%", "/slack-community%", "/clay-campus%", "/community-scholarship%", "/series-%", "/gift%",
        "/the-wheel%", "/faq%", "/experts%"]},
]

def _like(pat: str, s: str) -> bool:
    rx = ".*".join(re.escape(x).replace("_", ".") for x in pat.split("%"))
    return re.fullmatch(rx, s) is not None

def page_type_of(site: str, path: str, host: str = "") -> str:
    for r in PAGE_RULES:
        if "sites" in r and site not in r["sites"]: continue
        if "hosts" in r and host not in r["hosts"]: continue
        if "anySite" in r and not any(_like(l, path) for l in r["anySite"]): continue
        if ("eq" in r or "like" in r) and not (site == "marketing_website" and (
                path in r.get("eq", []) or any(_like(l, path) for l in r.get("like", [])))): continue
        return r["type"]
    return "Other"
```

`_` is SQL LIKE’s one-character wildcard, as in the TS (Python 3.7+ `re.escape` leaves `_` alone, so the replace
works). Test it against the TS on a fixed list, including `/use-cases/x`, `/clay-for-sales`, `/fr/pricing` (after C.2),
`/skills/foo` and `/`.

### C.2 Path normalization

```python
LOCALES = ("fr", "en", "es", "de")

def normalize(path: str) -> tuple[str, str]:
    p = (path or "/").split("?")[0].lower()
    locale = "default"
    for l in LOCALES:
        if p == f"/{l}":
            p, locale = "/", l; break
        if p.startswith(f"/{l}/"):
            p, locale = p[3:], l; break
    if p != "/" and p.endswith("/"):
        p = p[:-1]
    return p, locale
```

### C.3 Lagged correlation (§11.1)

```python
import numpy as np
import pandas as pd

def lagged_r(df: pd.DataFrame, platform: str, lag: int) -> pd.DataFrame:
    """df: A.6 output. Returns one row per bot group: r, r on week-over-week changes, n."""
    d = df[df.platform == platform]
    mcp = d.groupby("week")["mcp_signups"].max().sort_index()
    out = []
    for g, s in d.groupby("bot_group"):
        bots = s.set_index("week")["requests"].sort_index().shift(lag, freq="7D")  # week t-lag -> t
        j = pd.concat([bots, mcp], axis=1, keys=["bots", "mcp"]).dropna()
        n = len(j)
        r = np.corrcoef(j.bots, j.mcp)[0, 1] if n >= 8 else np.nan
        dj = j.diff().dropna()
        r_diff = np.corrcoef(dj.bots, dj.mcp)[0, 1] if len(dj) >= 8 else np.nan
        out.append({"bot_group": g, "r": r, "r_diff": r_diff, "n": n})
    return pd.DataFrame(out)
```

Drop the current partial week before computing r.
