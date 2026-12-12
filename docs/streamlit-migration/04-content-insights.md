# PLG dashboard → Streamlit: **Content insights** tab

> **For Cursor.** This document, together with the PDF export of this tab, is the full spec for rebuilding the
> **Content insights** tab of the PLG Weekly Metrics dashboard in Streamlit. The result must match the current
> dashboard 1:1: the same numbers, copy, layout, colors, fonts, toggles and interactions.
>
> - **Read `01-workspaces.md` first.** This tab reuses the shared design system, formatting, page shell, health banner,
>   section bars and Sources panel from it (references like **W§7.2**).
> - **What the tab is for.** Clay sponsors YouTube creators in the GTM, cold email and AI lead-gen niche. Each
>   sponsored video gets its own `?via=` link. The tab answers three questions: which of our videos drove signups,
>   what the niche is watching right now, and **what to make next** (up to 15 video ideas, each with a brief that can
>   be downloaded and handed to a creator or an agent).
> - **Two kinds of evidence, never mixed up.** *Watch demand* is views against a channel’s own median (the weekly niche
>   scan, other creators’ videos, no Clay link). *Signup proof* is new Clay workspaces per 1,000 views (our program’s
>   videos, warehouse). Every table and every sentence on the tab says which one it is showing.
> - **This tab is different from the Workspaces tab in two ways:**
>   1. The dashboard’s date filters don’t apply. Everything is **lifetime since Apr 6** (the program’s first tracked
>      week) up to the dashboard’s data end (W§9), plus the latest weekly scan. The filter card and the page sticky bar
>      are hidden.
>   2. Most of its inputs are **not in Snowflake today**: the placement list comes from a Google Sheet, video stats and
>      the niche scan from the YouTube Data API, and both are stored as JSON documents in the current dashboard’s own
>      key-value store. §2 says what they are, how they are made, and the options for where they live in Streamlit.
> - **PDF** = what it looks like. **This doc** = how it behaves, where every number comes from, and the exact copy. If
>   they disagree on logic or wording, this doc wins. If they disagree on look, the PDF wins.
> - Quoted UI copy is verbatim. Keep the typographic characters (`’ “ ” – − · × ▲ ▼ ↓ ↑ › ← → ✕ ↗`).
> - Code paths refer to the current codebase (repo `clay-aeo`): the view is
>   `components/plg/creators/InsightsView.tsx`; the logic is `lib/plg/creators/{compute,scan,themes,brief,utm,sql}.ts`;
>   the producers are `scripts/{creators-from-sheet.py,sync-creators.mjs,niche-scan.mjs,niche-analyze.mjs,niche-thumbs.mjs,creator-roster.mjs}`;
>   the runbooks are `docs/creator-sheet.md` (daily) and `docs/niche-scan.md` (weekly). **Port `compute.ts`,
>   `scan.ts`, `themes.ts`, `brief.ts` and `utm.ts` line for line** into Python: the copy on the tab is generated from
>   numbers inside those files, and a paraphrase will not match.

---

## Contents

1. [Page shell](#1-page-shell)
2. [Data: where it comes from and where it should live](#2-data)
3. [Definitions and constants](#3-definitions-and-constants)
4. [Building the view model (`buildCreators`)](#4-building-the-view-model)
5. [Page order and the section bar](#5-page-order-and-the-section-bar)
6. [Make these next (ideas and briefs)](#6-make-these-next)
7. [New this week (pulse)](#7-new-this-week)
8. [Videos explorer](#8-videos-explorer)
9. [Themes](#9-themes)
10. [Winners vs losers](#10-winners-vs-losers)
11. [Creators to work with](#11-creators-to-work-with)
12. [Data checks (folded)](#12-data-checks)
13. [Side panel (video detail)](#13-side-panel)
14. [Shared pieces (badges, thumbnails, sparklines, tables)](#14-shared-pieces)
15. [Sources panel, empty and loading states](#15-sources-empty-loading)
16. [Streamlit implementation notes](#16-streamlit-notes)
17. [Acceptance checklist](#17-acceptance-checklist)
- [Appendix E: creator links SQL (Snowflake)](#appendix-e-creator-links-sql-snowflake)
- [Appendix F: document shapes](#appendix-f-document-shapes)

---

## 1. Page shell

Same shell as the Workspaces tab (W§4, W§5), with these differences:

| Element | Content insights |
|---|---|
| Eyebrow | `PLG weekly metrics · Content insights · YouTube creators` |
| H1 | `Content insights` |
| Sub | `What’s working on YouTube, why it works, and what to make next` |
| Freshness pill | Shown, same as W§5 (the dashboard’s data end) |
| Preset label | **Hidden** |
| Tab bar | **Content insights** highlighted. Enable this option (W§5 renders unmigrated tabs disabled) |
| Filter card, page sticky filter bar, notice | **Hidden** (W§6, W§7.1). `--plg-sticky` is therefore `0px`: the tab’s own section bar (§5) sticks to the very top |
| Health banner | Shown (W§8.2). Hints for this tab’s problems: ids matching `^creators_` or `^scan_` → `Content insights may be missing new creators or videos. Other tabs are unaffected.`; ids matching `^yt_` → `Content insights video stats may be stale.` |
| Sources panel | Collapsed at the bottom (§15) |

**Routing.** `#insights` (or `?tab=insights`). An idea has its own link: `#insights-idea=<key>` (URL-encoded, key is
`theme:subject`, e.g. `ai-leads:ai-assistant`), which opens this tab with that idea’s row expanded and scrolled into
view (§6.3). In Streamlit use `?tab=insights&idea=<key>` and keep the hash form working if you can (see §16). Wrap the
view in an error boundary named `Content insights`.

---

## 2. Data

> **Open decision: today’s stores, Snowflake preferred.** The warehouse half (signups per link, §2.3) is already in
> Snowflake. The other half (placement list, YouTube stats, the weekly niche scan, the creator roster, thumbnails) is
> made by scripts outside Snowflake and stored as JSON documents in the current dashboard’s key-value store, which
> Streamlit can’t read. §2.1–2.2 say exactly what those documents hold and how they are made, so they can be
> reproduced anywhere. §2.4 lists the options for where they live; **we’d prefer to consolidate into Snowflake and dbt
> if that’s possible.** Build the reader behind one function per input (`load_creators()`, `load_scan()`,
> `load_roster()`, `load_thumbs()`, `load_creator_links(data_end)`) so the source can be swapped without touching the UI.

### 2.1 Producers today (upstream, not part of the dashboard)

| Input | Made by | When | Source | Stored as |
|---|---|---|---|---|
| **Placement list** + **our videos’ YouTube stats** | `scripts/creators-from-sheet.py` (sheet → JSON), then `scripts/sync-creators.mjs` (adds YouTube metadata). Runbook `docs/creator-sheet.md` | Daily ~5:07 (before the 5:37 dashboard refresh); the dashboard refresh re-runs the YouTube half if the morning pull didn’t | **Creator_Roster** Google Sheet (tabs README, Creators, Placements, Candidates; Drive file id in `docs/creator-sheet.md`), YouTube Data API | doc `youtube/creators`, thumbnails in `youtube/creators-thumbs-<i>` |
| **Niche scan** | `scripts/niche-scan.mjs` (pull) → `scripts/niche-analyze.mjs` (score, `lib/plg/creators/scan.ts`) → weekly review writes the briefs (`recs`) → `scripts/niche-thumbs.mjs`. Runbook `docs/niche-scan.md` | Weekly, Mondays | YouTube Data API (search + uploads of ~90 tracked channels; seed terms in `lib/plg/creators/scan.config.json`) | doc `youtube/scan`, thumbnails in `youtube/scan-thumbs-<i>` |
| **Creator roster** | `scripts/creator-roster.mjs` | Weekly, after the scan | YouTube Data API (newest 50 uploads per tracked channel), the team’s decisions from the sheet’s Creators tab | doc `youtube/roster` |
| **Signups per link** | the dashboard itself, live | each load | Snowflake (Appendix E) | — |

Guards the producers already enforce (keep them wherever the jobs end up):
- `creators-from-sheet.py` exits 3 and writes nothing when the Placements tab is missing, a required column is gone
  (`Creator`, `Video title`, `Platform`, `Post ID`, `Go live`, `Link token`, `Measurable?`, `Shared token?`,
  `Excluded from benchmarks`), or no row parses. Columns are read **by header name**, not position. Hand-typed values
  are tolerated (dates as `2026-12-01`, `12/01/2026` or `Dec 1, 2026`; numbers with commas; Y/N in any case; tokens
  with stray spaces).
- `sync-creators.mjs --prev` exits 3 when the sheet lists under **70%** of the current placements (unless `--force`).
- `niche-analyze.mjs --recs` fails if a written idea’s theme has no copies that worked in this scan, its subject isn’t
  one of the theme’s topics, or two ideas are the same topic.
- **Fees, payments, contacts and outreach in the sheet are never exported.** Keep it that way.

What `sync-creators.mjs` adds per video (from the YouTube Data API): title, channel, publish date, length, views,
likes, comments, **chapters** (chapter lines in the description), **clayLine** (the description line of the first Clay
link, 1-based), link count. Per channel: subscribers, video count and the **channel median** (median views of its
long-form uploads, 3 min+, newest 5 excluded). It also lists **candidates**: newer uploads on program channels,
published on or after the channel’s first program go-live, whose description links to Clay (`clay.com` or `?via=`)
but which the sheet doesn’t list (§4.6). Quota: about 3 units per channel and 1 per 50 videos.

### 2.2 The documents

Full field lists are in Appendix F. In short:

| Doc | Holds | Size |
|---|---|---|
| `youtube/creators` | `placements[]` (one per sheet row), `videos{vid: meta}`, `channels{id: meta}`, `candidates[]`, `tags{vid: themeId}` (hand-checked themes), `fetchedAt` (YouTube side refreshed), `listAt` (sheet imported), `sheetAsOf` (sheet’s Drive modifiedTime), `daily` (per-video snapshots; **not used by the tab**), `thumbParts` | < 240 KB |
| `youtube/creators-thumbs-<i>` | `thumbs{vid: "data:image/jpeg;base64,…"}`, 320×180 | ~240 KB each |
| `youtube/scan` | `pool` (counts and base rates), `channels`, `videos[]` (compact rows, only the ones the tab shows), `themes[]` (per-theme stats with `topics[]`), `formats[]`, `traits[]`, `pulse` (new videos, new channels, rising terms), `recs[]` (the written briefs), `prevRecKeys`, `prevFetchedAt`, `seen`, `tracked`, `thumbParts` | < 240 KB |
| `youtube/scan-thumbs-<i>` | `thumbs{vid: data URI}`, 176×99 | ~230 KB each |
| `youtube/roster` | `builtAt`, `rows[]` (one per tracked channel: status, subs, median, Clay signals, tokens, team decision) | < 240 KB |

**Thumbnails.** The page merges both thumbnail sets into one map (`{...scanThumbs, ...creatorThumbs}`, creator thumbs
win on a clash). A missing thumbnail renders a blank `tile`-colored 16:9 block. Both sets are only copies of the public
`https://i.ytimg.com/vi/<vid>/mqdefault.jpg`; if the Streamlit host can load that URL in the viewer’s browser, you can
skip storing thumbnails and use the URL directly (check the Snowflake-hosted app’s content policy first; if it blocks
external images, keep the stored copies).

### 2.3 Warehouse: signups per link (Appendix E)

One query, `creatorsSql(dataEnd)` in `lib/plg/creators/sql.ts`, per **link token × week**:

| Column | Meaning |
|---|---|
| `k` | `'v'` visitors row, `'w'` workspaces row |
| `tok` | the normalised `?via=` token |
| `wk` | week start, `DATE_TRUNC('week')` as a `YYYY-MM-DD` string |
| `n1` | `v`: distinct `ANONYMOUS_ID` with a pageview carrying the token, likely bots excluded (same bot rule as Media and CRO, W§14.0). `w`: new workspaces |
| `n2` | `w`: Tier 1–3 workspaces (same tier rule as the Workspaces tiles: domain segment not `personal`, Salesforce account `SALES_TIER_C` in Tier 1–3) |
| `n3` | `w`: activated within 7 days, counted only for **matured** workspaces (created on or before `dataEnd − 7`) |
| `n4` | `w`: matured workspaces (the activation denominator) |
| `n5` | `w`: paid (`BINARY_CONVERTED_CUSTOMER`) |

- **Attribution:** governed 90-day first touch (`ATTRIBUTION_WINDOW = '90_days'`, `ATTRIBUTION_TYPE = 'first_touch'`)
  whose session URL contains `via=`. Visitors come from `MARKETING_PAGEVIEWS.AFFILIATE_ID`.
- **Token normaliser** (both sides, so they join): lower case, trim, remove the URL-encoded wrapper
  `https%3a%2f%2fclay.com%3fvia%3d`, then keep what’s before the first `?`, `&` and `%`.
- **Window:** from `max(dataEnd − 273 days, 2026-04-06)` to `dataEnd`. The 273-day cap kept the result under Sigma’s
  10,000-row limit; keep it for parity (it changes nothing until the program is older than 273 days).
- **Weeks start on Sunday.** The Python side buckets dates with the same rule (`weekOf`: the Sunday on or before). The
  current Snowflake account’s `DATE_TRUNC('week', …)` returns Sundays; check it in the Streamlit connection
  (`SELECT DATE_TRUNC('week', DATE '2026-12-10')` must return `2026-12-06`) and set `ALTER SESSION SET WEEK_START = 7`
  if it doesn’t. Note that Apr 6, 2026 is a Monday: it is the floor of the data, so the first bucket is the week
  starting Sunday Apr 5.
- Cache it with `st.cache_data(ttl=6h)` keyed on `dataEnd`, like the other tabs (W§1). It takes 10–30 seconds cold.

**Parsing (`parseCreatorRows`):** column names are matched case-insensitively. Build `token → week → {vis, ws, t13,
act, mat, paid}`: a `v` row adds `n1` to `vis`; a `w` row adds `n1..n5` to `ws, t13, act, mat, paid`. Skip rows with
an empty token or week. Check the columns `k, tok, wk, n1..n5` exist before parsing and show the error state (§15) if
not.

### 2.4 Where the documents should live in Streamlit (open)

| Option | What it takes | Notes |
|---|---|---|
| **A. Snowflake + dbt (preferred, if possible)** | Land the **sheet** in Snowflake (a Google Sheets connector on the Creator_Roster Placements and Creators tabs, or a service account the data team already uses), and land the **YouTube pulls** in Snowflake (a scheduled job writing raw API responses to landing tables, or a Snowflake external-access function calling the YouTube Data API). Then the scoring in `scan.ts` and the per-video metadata become dbt models in `dbt.community` | The weekly review step (an agent writing `recs`, `docs/niche-scan.md` step 4) is judgment, not SQL: it needs a small writeback table (`streamlit_apps.writeback` or a landing table) holding one row per idea with the `ScanRec` fields. Ask the data team where landing tables can go |
| **B. Same JSON documents, new store** | Point the existing scripts at a store Streamlit can read: a key → JSON table in Snowflake (`doc_key VARIANT`), or the Supabase project already used by VC and Partners (`03-vc-and-partners.md` §2.2) | Fastest path to parity: no logic moves. The scripts stay as they are; only the write step changes |
| **C. Files** | The jobs write the JSON files to a stage or bucket the app reads | Simple, but no history and no row-level checks |

Whatever the choice, keep: the guards in §2.1; the order **thumbnails first, header document last** (so the page never
reads a header that points at thumbnail parts that aren’t written yet); and the health checks below.

**Credentials (names only; values from the dashboard owner, kept in Streamlit secrets or the job’s secret store,
never in the repo):**

| Name | Used by | What it is |
|---|---|---|
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN` | `sync-creators.mjs`, `niche-scan.mjs`, `creator-roster.mjs` | A Google OAuth client and a read-only refresh token for the YouTube Data API (any read-only token can read public videos). Token endpoint `https://oauth2.googleapis.com/token`. Daily quota is the Google project’s default 10,000 units: a weekly scan uses about 4,000, a monthly discovery run about 7,000 |
| Google Drive read access to the Creator_Roster sheet | `creator-sheet` job | Today the job exports the sheet through a Google Drive connector (`download_file_content` as `.xlsx`). In Snowflake, a Sheets connector or a service account with Viewer on the file |
| Snowflake | the app | the same read-only connection as the other tabs |

Hosts the jobs call: `www.googleapis.com` (YouTube Data API), `oauth2.googleapis.com`, `i.ytimg.com` (thumbnails).

**Health checks** (W§8.2; `scripts/health-check.mjs`), to reproduce against whichever store you pick:

| id | Level | Passes when | Message |
|---|---|---|---|
| `scan_sync` | warn | the scan’s `fetchedAt` is ≤ 8 days old | `Content insights: niche scan from <date>` (+ ` (partial: YouTube quota ran out)`), or `Content insights: no niche scan yet` |
| `scan_partial` | warn | the scan isn’t partial | `Content insights: the last niche scan is partial (YouTube quota ran out)` |
| `creators_sync` | warn | `youtube/creators` exists and `fetchedAt` ≤ 30 hours old | `Content insights: the creator program list has never been synced` / `Content insights: creator video stats last updated <n> days ago (the daily refresh didn't re-sync them)` |
| `creators_list` | warn | `listAt` ≤ 3 days old | `Content insights: program sheet last pulled from Drive <n> days ago` (+ ` (sheet edited <date>)`); `new placements and team decisions are missing until the pull works again` (+ `. <n> newer Clay-linked videos on creators' channels are waiting to be reviewed`) |
| `creators_thumbs` | warn | every thumbnail part exists | `Content insights: <n> of <thumbParts> thumbnail parts missing` |

---

## 3. Definitions and constants

All in `lib/plg/creators/*.ts`. Copy the numbers exactly.

### 3.1 Our videos (signup proof): `RESULT`

```
RESULT = { workedPerK: 1, workedMinWs: 10, failedPerK: 0.25, failedMinViews: 5000, minViews: 2000, youngDays: 14 }
```

- **Per 1K views** (`perK`) = `1000 × workspaces / views`, only when the attribution is **direct** (the link is the
  video’s own) and views > 0. Otherwise null (shown `–`).
- **Young**: went live within the last 14 days of `dataEnd` (`live > dataEnd − 14`).
- **Result** (`judge`), in order:
  1. `unjudged` if attribution ≠ direct, young, format = `Short`, no views, or views < 2,000.
  2. `worked` if `perK ≥ 1` **and** workspaces ≥ 10.
  3. `failed` if views ≥ 5,000 **and** `perK < 0.25`.
  4. `neutral` otherwise.
- Labels: `Worked`, `Failed`, `In between` (neutral), `Not judged`.
- **Attribution** (from the sheet’s flags, in order): `excluded` if Excluded from benchmarks; `unmeasured` if not
  Measurable; `shared` if Shared token **or** the token is on 2+ YouTube/Instagram rows; else `direct`. Labels:
  `Own link`, `Shared link`, `Excluded by the program`, `Not measurable`.
- Everything is **lifetime** token totals since Apr 6. For a shared link the totals are the whole token’s.

### 3.2 The niche scan (watch demand): `SCAN`

```
SCAN = { longSecs: 180, minChannelVideos: 15, minMedian: 100, excludeNewest: 5, minAgeDays: 21, outlier: 3,
         worked: 2, failed: 0.7, under: 0.5, neighbours: 31, minOutlierViews: 5000, newDays: 14, earlyMinDays: 2 }
```

- **Channel median**: median views of the channel’s long-form uploads (≥ 180 s), newest 5 excluded; needs 15+ such
  uploads and a median ≥ 100, else null (its videos aren’t scored).
- **Multiple** (`x`) = views ÷ channel median. **Neighbour multiple** (`nb`) = views ÷ median of the 30 long-form
  uploads around it (15 either side, needs 10+).
- A video is **judged** once 21+ days old. A copy **worked** at `x ≥ 2`, **failed** at `x < 0.7`. A **hit** /
  outlier is `x ≥ 3` (the table of outliers also needs `nb ≥ 3` and 5,000+ views). Under-performers: `x < 0.5`.
- **Early**: younger than 21 days; its multiple is “so far” and can only go up. Shown `early` / `Too new`.
- **Base rate** = share of judged videos at 3×+; **worked rate** = share at 2×+ (`scan.pool`).
- Niche video result on the tab (`svResult`): early or no multiple → `Not judged`; `x ≥ 2` → `Worked`; `x < 0.7` →
  `Failed`; else `In between`.

### 3.3 Themes, title formats, subjects, assistants (`themes.ts`)

One taxonomy for both sides. **Theme** = what the video is about; the first matching title rule wins (order matters).
A program video can carry a hand-checked theme (`youtube/creators → tags`), which wins over the rules. Port the
`THEMES` array verbatim (id, label, desc, `clayFit`, regex). Labels and Clay fit:

| id | Label | Clay fit |
|---|---|---|
| `gtm-career` | GTM engineer career | 1 |
| `clay-course` | Clay course or tutorial | 1 |
| `clay-narrow` | Clay feature or tactic | 1 |
| `authority` | Borrowed authority | 0.6 |
| `ai-leads` | AI tool + lead gen build | 1 |
| `lead-lists` | Lead lists and data | 1 |
| `cold-email` | Cold email strategy and copy | 0.8 |
| `linkedin` | LinkedIn outreach | 0.6 |
| `deliverability` | Deliverability and infrastructure | 0.3 |
| `cold-calling` | Cold calling and sales skills | 0.3 |
| `signals` | Signals and intent | 1 |
| `automation` | Automation builds | 0.6 |
| `ai-use-cases` | AI tool use cases | 0.4 |
| `agency-growth` | Getting clients and agency growth | 0.6 |
| `off-niche` | Off-niche lifestyle or news | 0 (no rule) |
| `other` | Other | 0 (no rule matched) |

Clay fit shown as `High` (≥ 1), `Medium` (≥ 0.6), `Low` (otherwise). It only weights the recommendations.

**Title formats** (`FORMATS`, a title can have several): `Course, full guide or masterclass`,
`For beginners / step by step`, `Year-tagged`, `Time-boxed (“in 23 minutes”)`, `“I tried / tested N…”`,
`Tool replacement (“I cancelled X”)`, `“X just changed Y forever” / “the new way”`, `Number listicle`,
`“Steal / copy my X”`, `Stop / mistakes / warning`, `Proof number (“$30k/month”, “2,000 leads”)`, `“Free”`,
`Question title`. Port the regexes verbatim.

**Subjects** (`SUBJECTS`, first match): `AI assistants`, `n8n`, `Zapier or Make`, `Apollo`, `Google Maps`,
`LinkedIn and Sales Navigator`, `Instantly, Smartlead or Lemlist`, `Hormozi`, `Clay`, `General`. Clay counts as
`general` inside the two Clay themes; LinkedIn as `general` inside the LinkedIn theme. **Topic** = theme + subject;
its label is the theme label, or `<theme label>: <subject label>` (e.g. `AI tool + lead gen build: AI assistants`).

**Assistants** (AI-assistant topics): Claude, ChatGPT (`chatgpt|\bgpt|openai`), Grok, Gemini.

**Default play per theme** (`PLAYS`: use case, landing page, landing URL, offer, CTA) and **related resources**
(`RESOURCES`, up to 3 clay.com pages per theme): port verbatim; they fill the brief when the weekly review didn’t
write a field.

### 3.4 Recommendations: `REC`

```
REC = { minCopies: 8, minWinChannels: 3, count: 15, perTheme: 3, perSubject: 2, topicMinCopies: 8,
        topicMinChannels: 3, topicMinEdge: 0.1, minFit: 0.4,
        signup: { converts: 1.5, mixed: 1.1, untested: 1, no: 0.6 } }
```

§4.3 has the ranking.

### 3.5 Formatting

W§3 for integers (`fmtInt`, `–` for null) and percentages (`fmtPct(x, d)`). Two local formats:
- `r1(x)`: `–` for null; `x ≥ 10` → 0 decimals; `x ≥ 1` → 1 decimal; else 2 decimals. Used for multiples and per-1K.
- `compact(x)`: `≥ 1e6` → `1.2M`; `≥ 1e4` → `45K` (rounded); else `fmtInt`. Used for subscribers and views in
  secondary lines.
- Age in days: `max(0, round((scan.fetchedAt − published) / 1 day))`.

---

## 4. Building the view model

`buildCreators(creatorsDoc, warehouseRows, dataEnd, scanDoc, rosterDoc)` in `compute.ts`. `scanDoc` and `rosterDoc`
may be missing; the tab still renders (sections that need them are hidden or show their empty copy).

### 4.1 Our videos

1. Placements = sheet rows with a token, platform `YouTube` or `Instagram`, and a video id or a views value.
2. Count each token’s rows (`sharedWith`).
3. One row per video: key = video id, else `token:title`. **The sheet lists some videos twice** (one row per segment):
   keep the first.
4. Per row: title (YouTube’s, else the sheet’s, else `—`), channel, subscribers, views (YouTube’s, else the sheet’s),
   channel median, multiple = views ÷ median, minutes, chapters, clayLine, theme (§3.3), placement (sheet’s, else
   `Short` for shorts, else `—`), Rewardful clicks / signups / conversions (sheet), warehouse lifetime totals for the
   token, `perK`, young, result (§3.1).
5. **Sparkline**: new workspaces per week from the go-live week to `dataEnd`’s week (0 for weeks with none).
6. `live` videos = those with views > 0 or any visitors or workspaces. Everything below uses `live`.
7. **Table rows**: a shared token becomes **one row** titled `<n> videos on one link`, views summed, multiple, minutes
   and perK null, keeping the list of titles. Sort by workspaces desc, then views desc.
8. `worked` = judged rows that worked, by perK desc; `failed` = failed, by views desc. `medianPerK` over judged rows.

### 4.2 Themes (`themeRows`)

For each theme (`other` only if a video has it), over `live` videos on the theme:
- judged, worked, failed counts; workspaces summed **once per token**, excluded videos left out; median perK of
  judged; best = judged video with highest perK; demand = the scan’s theme stat if it has 10+ judged copies.
- **Signup state**: `converts` if worked ≥ 1 and worked ≥ failed; `mixed` if worked ≥ 1; `no` if failed ≥ 1; else
  `untested`.
- **Watched** = the scan’s hit rate on the theme ≥ the scan base rate (fallback 0.19).
- **Verdict** (tone): converts → `Double down` if watched, `Converts, smaller audience` if it has demand, else
  `Converts` (pos); mixed → `Depends on the angle` (neutral); no → `Watched, doesn’t convert` if watched, else
  `Avoid` (neg); untested → `Test it` if watched, else `No evidence yet` (neutral).
- Keep themes with videos or demand. Sort by signup rank (converts 3, mixed 2, untested 1, no 0), then workspaces.

### 4.3 Ideas (`recommend`)

No scan → no ideas. Otherwise:
1. Candidates: each scan theme with Clay fit ≥ 0.4 and copies. Weight `k = clayFit × momentum × REC.signup[theme’s
   signup state]`, where **momentum** = `(recentRate + 0.02) / (priorRate + 0.02)` clipped to [0.5, 2] (1 if either
   side has < 5 videos; recent = last 90 days of judged videos, prior = the year before).
2. With topics: each topic that passes `topicOk` (8+ copies, 4+ worked, 3+ channels with a winner, at least one
   source example, worked rate ≥ niche worked rate + 0.10) is a candidate with score
   `winRate × log2(1 + winChannels) × k`, where `winRate = (worked + 1) / (worked + failed + 2)`.
   Scans without topics: one candidate per theme with 8+ judged copies, 3+ win channels, and a hit rate ≥ base or a
   `converts` signup state.
3. Sort by score; pick up to **15**, at most **3 per theme** and **2 per subject** (`general` unlimited). Skip a
   candidate whose lead example, or half its examples, already source a picked idea.
4. For each picked idea, build the `Rec` exactly as in `compute.ts`: the written brief from the weekly review
   (`scan.recs` matching theme + subject) wins field by field over the theme’s default play; title format pick; the
   assistant to name; examples (worked copies), losers (failed copies), our videos on the topic (or the theme, when
   none name the topic’s subject: `oursScope = 'theme'`), proof numbers, winning attributes (sorted helps → unclear →
   few → hurts), the five reasons, the “why” bullets and the four `measure` lines.
5. **Status**: `first` when the scan has no previous scan, else `still` if the key was recommended last week
   (`prevRecKeys`; for old scans compared by theme), else `new`. **Dropped** = last week’s ideas not on this week’s
   list (labels).

**Attribute verdict** (`attrVerdict`): effect = worked share with it − worked share without it. Fewer than 5 copies →
`Too few copies to tell`; |effect| < 0.10 → `No clear difference`; positive → `▲ Helps`; negative → `▼ Hurts`.

### 4.4 Winners vs losers (`compare`)

Only when there are both winners and losers. Nine factor rows (Theme, Placement, Creator fit, Title, Views vs the
channel’s usual, Channel size, Length, Chapters, Clay link in the description) with the worked and failed sentences
built in `compare()`, and one **takeaway** sentence. Port verbatim (the sentence templates are in code).

### 4.5 Program totals, unmapped tokens, reconcile

- **program** = warehouse totals over tokens that are on a placement; **all** = over every token; programShare =
  program ws ÷ all ws.
- **unmapped**: tokens not on any placement with workspaces > 0 or 50+ visitors, top 25 by workspaces then visitors;
  the channel name from the roster when one of its rows lists the token.
- **reconcile**: program tokens where Rewardful signups ≥ 5 or warehouse workspaces ≥ 5, by Rewardful desc.

### 4.6 Videos not in the sheet (candidates → review groups → “Not in sheet” rows)

Candidates are grouped by creator. A link’s identity is its normalised token (trailing `.,;:!)]` removed), else the
link URL. Each candidate is: `sheet` if its token is already on a placement (or `known`); `standing` if the same link
is on 2+ of that creator’s newer videos (their everyday affiliate link); else `review`. Then one **untracked row per
link** (a standing link’s videos merged, placement `Standing link`), added to the Videos table with the
`Not in sheet` badge, never judged, never counted in totals.

### 4.7 Creators to work with (`prospects`)

- From the roster: status `Talks Clay`, decision not `Ignore`, and its latest Clay video’s title passes
  `mentionsClay`.
- From the scan: videos whose title passes `mentionsClay` on channels that aren’t program channels, have 100+
  subscribers, and the roster doesn’t mark as `Affiliate`, `Program`, `Brand` or `Ignore`. Several on one channel
  count up `clayVideos` and keep the newest as `latest`.
- **`mentionsClay`**: `clay.com` or `claygent`, or the word `clay` next to a GTM word and without a pottery word (both
  regex lists in `compute.ts`; the roster script uses the same rule).
- Sort by latest Clay video date, newest first. **isNew** = first seen after the roster’s first build and within the
  last 14 days.
- **affiliates** = roster rows with status `Affiliate`: their count and the workspaces of all their tokens.

### 4.8 Funnel

Nine steps (label · value · note · owner · conversion of): `Impressions` (n/a, `Only the creator sees it`, Creator);
`Views` (lifetime views of non-excluded videos, `YouTube, program videos`, Creator); `Link clicks` (Rewardful clicks,
`Rewardful, program sheet`, Creator, of views); `Visitors` (`clay.com, bots excluded`, Creator, of link clicks);
`Email capture` (n/a, `Links land on the homepage: no offer page yet`, Offer page owner); `New workspaces`
(`First touch on the link`, Lifecycle, of visitors); `Tier 1–3` (`Marketing tile rule`, Lifecycle, of workspaces);
`Activated in 7 days` (`Of workspaces 7+ days old`, Lifecycle, of matured); `Paid` (`Paying customer`, Lifecycle, of
workspaces).

`learnings` is also computed in `compute.ts` but **not rendered** on the tab. Skip it.

---

## 5. Page order and the section bar

Vertical gap between sections 48px (64px ≥ 640px). The whole view fades to 55% opacity while a refresh is loading
(`aria-busy`).

1. **Section bar** (sticky, W§7.2 style, `top: 0`, z 30, page background, bottom border): one pill link per section,
   then a right-aligned status line.
   - Pills (13px, rounded-full, 1px `border`, white background, `ink` text, underline on hover; click smooth-scrolls to
     the section): `Make next`, `This week`, `Videos`, `Themes`, `Winners vs losers`, `Creators to work with`,
     `Data checks`.
   - Status (13px `muted`, `margin-left: auto`):
     `Scan of <scan date>: <videos> videos on <channels> channels · our creators: <judged> videos judged, <program ws> workspaces since Apr 6`.
     Without a scan the first part reads `No niche scan yet · `.
   - Sections scroll to sit below the bar (`scroll-margin-top` 144px).
2. Make these next (§6) · 3. New this week (§7, only with a scan) · 4. Videos (§8) · 5. Themes (§9) ·
6. Winners vs losers (§10) · 7. Creators to work with (§11, hidden when there are no prospects and no roster) ·
8. Data checks (§12) · then the Sources panel (§15).

**Section header** (all sections): eyebrow (W§2.4), H2 at 28px (36px ≥ 640px), weight 700, line-height 1.1,
letter-spacing −0.035em, `ink`; optional sub at 16px `muted`, max width 860px. 20px gap to the content.

---

## 6. Make these next

### 6.1 Empty

No ideas → eyebrow `Make these next`, title `No niche scan yet`, text (15px `muted`):
`Recommendations come from the weekly niche scan (scripts/niche-scan.mjs, then niche-analyze.mjs → youtube/scan).`

### 6.2 The idea list

- Eyebrow `Make these next · scan of <YYYY-MM-DD>`; title `<n> videos to make next`; sub:
  `One idea per topic. Ranked on how far the niche’s copies beat their own channel, then` **`signups`** (bold, `ink`)
  ` where our creators have made it. Click a row to see everything behind it.`
- One card, no padding. A header row (≥ 768px only) and one row per idea, each with a 1px top border.
- **Grid** (≥ 768px, shared by header and rows): `32px | minmax(0,2.4fr) | minmax(0,1.3fr) | 150px | 150px | 140px | 20px`,
  gap 16px, align start, padding 20px / 32px. On phones a row stacks.
- **Header** (12px mono uppercase, `muted`, 0.12em, bottom border): `#` · `Working title` · `Topic` ·
  `Views vs median` ⓘ (right) · `Our signups` ⓘ (right) · `Trend` ⓘ · (blank). Tooltips (W§2.4 InfoTip + Def):
  - Views vs median: `The median copy’s views against its channel’s median long-form video, and the top copy’s. Other creators’ videos carry no Clay link, so views are the only evidence for them.`
  - Our signups: `New workspaces from our creators’ videos on this topic (first touch on the video’s own link), and how many of the judged ones worked. “Theme” when none name the topic’s tool.` Source line: `FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION × MARKETING_WEBSITE_SESSIONS`.
  - Trend: `The theme’s share of videos at 3×+ their channel: the year before against the last 90 days.`
- **Row** (a button, full width, `aria-expanded`; hover `#F6F5F1`; expanded background `tile`; padding 16px / 32px):
  1. Rank, 18px mono `faint` (on phones the rank prefixes the title as `<n>. `).
  2. **Title** (semibold). Under it, 12px `muted`: `Sell it as: <format label> · name <assistant>` (either part
     optional), then badges `New` (blue, status new) and `Draft` (grey, brief not written by the weekly review).
  3. **Topic** label, 14px `ink`.
  4. **Views vs median** (right): bold mono `<median multiple>×` (`–`), then 12px mono `muted`
     `top <top multiple>× · <channels> ch.`
  5. **Our signups** (right): with our videos → bold mono `<ws> ws`, then 12px `muted` `<worked> of <judged> worked` or
     `none judged yet`, plus ` · theme` when the scope is the theme. Without → `No data` (`muted`) and
     `not made by us yet` (12px `faint`).
  6. **Trend**: needs 5+ recent and 5+ prior videos, else `–` (`faint`). d = recent rate − prior rate:
     `▲ Rising` (green `#1F6B3E`) if d > 0.05, `▼ Cooling` (`neg`) if d < −0.05, else `Steady` (`muted`), weight 600;
     under it 12px mono `muted` `<prior%> → <recent%> at 3×+` (0 decimals).
  7. `›` 18px `faint`, rotated 90° when expanded (150ms).
- **Footnote** under the card (13px `muted`):
  `<n> new since the scan of <prev date>. ` (only with a previous scan) +
  `Off the list since then: <labels>. ` (only if any dropped) +
  `A topic makes the list with 8+ copies on 3+ channels and a hit rate 10+ points above the niche’s; at most 3 per theme.`

### 6.3 Expanding an idea

Clicking a row toggles it (one open at a time) and **writes the idea’s link** into the URL
(`#insights-idea=<encoded key>`; closing writes `#insights`). Loading the page with that link opens the tab, expands
the idea and scrolls it to the top (`scroll-margin-top` 160px, after ~300ms). Opening an idea from elsewhere on the
tab (the niche detail panel, §13) closes the side panel, expands the row and smooth-scrolls to it.

The expanded body (background `tile`, padding 0 32px 32px, 32px between blocks):

0. **Angle** (if any), 15px `muted`, max 860px.
1. **`Views vs their channel’s median`** (H2, W§2.4). Line (13px `muted`):
   `<worked> of <n> copies on this topic got 2×+ their channel’s usual views (niche <niche worked rate, 0 dp>), on <channels> channels; the median copy <med>×. These are other creators’ videos: no Clay link, so no signups to show.`
   Then one **niche row** per example (§14.4).
2. **`Our creators on this <topic|theme>`** (H2). With videos: line
   `<ws> new workspaces; <w> of <j> judged videos worked; best <perK> per 1K views.` (middle parts only when they
   apply) + ` None of our videos name this topic’s tool, so these are the theme’s.` when the scope is the theme. Then up
   to 6 of our videos (by workspaces): a button row (hover `#ECEAE4`, radius 12px) with a 72px thumbnail (≥ 640px),
   title (medium, 1 line ≥ 640px, 2 on phones), `<creator> · <placement> · <views> views` (13px `muted`), right-aligned
   mono **`<ws>`** `ws` and `<perK> per 1K` or `shared link`, and the result badge. Click opens the side panel.
   Without videos: `None of our creators has made this yet, so there’s no signup data: this video doubles as the test.`
3. **`The brief`** (H2) with two buttons on the right: **`Download full brief (.md)`** (ink pill, white text) and
   **`Copy for an agent`** (white pill, border; changes to `Copied`, or `Copy failed: use Download`). Both use the
   Markdown brief (§6.4). Then a card (padding 20px) with a two-column definition list (labels 96px / 140px ≥ 640px,
   `muted`; 14px):
   `Title` (bold) · `Use case` · `Offer` · `CTA` · `Proposed UTMs` (mono code + a small `Copy` pill that turns into
   `Copied`) · `Thumbnail` (if written) · `Structure` (if written) · `Related resources` (links, new tab, up to 3).
4. **`Winning attributes`** (H2, only if the topic has attributes). Line:
   `Of the topic’s <n> copies in the niche, the share that got 2×+ their channel’s median views when they have each attribute, against when they don’t. Helps or hurts at 10+ points with 5+ copies.`
   Card with a table: `Attribute` · `Copies with it` · `Worked with it` · `Worked without it` · `Read`.
   “Worked with it” and “Read” are green (helps) or `neg` (hurts), weight 600; `muted` and 400 for unclear / few. Read
   = the verdict label plus ` +12 pts` / ` −8 pts` (mono `muted`; not for “too few”).
5. **`Why each decision`** (H2): one item per reason **except Placement** (it is in the download, not on screen):
   bold label, a 12px `faint` source tag (`weekly review`, `theme default` or `from the data`), then the sentence.

### 6.4 The brief file

`briefMarkdown(rec, data)` in `lib/plg/creators/brief.ts`: port it line for line. File name:
`video-brief-<rank>-<key with non-alphanumerics → '-', trailing '-' removed>.md` (e.g.
`video-brief-1-ai-leads-ai-assistant.md`). It contains: title line, topic, scan date and data end, draft/written note,
Context, “Sourced from” (copies that worked, copies that failed, our sponsored videos), the brief (Title, Use case to
show, Related resources, Offer, CTA, Proposed UTMs, Thumbnail, Structure, Angle), Why each decision (all six, Placement
included), Evidence summary, Winning attributes table, Measure it, Title formats tried, and a closing line. In
Streamlit: `st.download_button(label='Download full brief (.md)', data=md, file_name=..., mime='text/markdown')`; copy
to clipboard needs a tiny component (`navigator.clipboard.writeText`).

**Proposed UTMs** (`utm.ts`): `?utm_source=youtube&utm_medium=influencerinternal&utm_campaign=<name>`, name =
`<short offer>_video_youtube` where short offer = the first 4 words of the slugged working title that aren’t stop words
or bare numbers (slug: NFD, accents removed, lower case, non-alphanumerics → `_`). The person isn’t known yet, so it’s
left off. This matches how the campaign-creation workflow names campaigns; keep it identical.

**Measure it** (on the brief only): `Link` – `Its own ?via= token, used by this video only (shared links can’t be measured)`;
`Landing page` – the brief’s landing; `Read it` – `Workspaces per 1K views after 14 days: 1+ with 10+ workspaces worked, under 0.25 failed`;
`Nurture` – `To define with lifecycle`.

---

## 7. New this week

Only with a scan. Eyebrow `Pulse`, title `New this week`, sub:
`Videos first seen <since> on the <channels> tracked channels, title terms rising against the past year, and themes gaining or losing hits. Early multiples are views so far against the channel’s median, so they can only go up. Signups show only for our creators’ videos; the rest carry no Clay link. Click a video for its details.`
where `<since>` = `since the last scan (<prev date>)` or `in the last 14 days (first scan)`.

1. **Three tiles** (1 column on phones, 3 ≥ 640px; `tile` background, radius 22px, padding 20px): value 34px mono,
   label 15px medium, sub 13px `muted`:
   - `<newTotal>` · `new videos` · `<earlyHits> already at 1.5×+ their channel`
   - `<new channels>` · `new channels` · `found by this week’s searches`
   - `<terms>` · `rising terms` · `at least 2× their share of last year’s titles`
2. **`Breaking out early`** card: `New videos ranked by their early multiple. Next week they’re judged like the rest.`
   Niche table (§14.5) with theme in the subline and an `Age (days)` column, top 15; a `Show <n> more` / `Show top 15`
   link toggles up to 40. No new videos → `No new videos in this scan.`
3. A 3-column row (≥ 1024px; stacked below):
   - **`Rising terms`**: up to 8; each: bold term (15px) and 13px mono `muted` `<now> new · <base> last year · <lift>×`,
     then its example videos as links (open the side panel). None → `Nothing rising above 2× this week.`
   - **`Theme momentum`**: `Share of videos at 3×+ in the last 90 days vs the year before.` Table of up to 6 themes with
     10+ recent and 10+ prior videos, sorted by |change|: theme · `<prior%> → <recent%>` (recent bold) · `▲12pp` green
     or `▼8pp` `neg`.
   - **`New channels`** (only if any): their names, comma-separated.
4. If any idea is new: `New ideas this week: #3, #7.` (13px `muted`).

---

## 8. Videos explorer

Eyebrow `Explore`, title `Videos`, sub:
`Slice by source, time and theme. Our creators’ videos are ranked by the workspaces they drove (click a column to sort); the niche scan’s by how far they beat their own channel.`
+ when there are untracked rows: `[Not in sheet] marks <n> newer Clay-linked video(s) by our creators that the program sheet doesn’t list: their link’s workspaces show, but they aren’t judged or counted in the program’s totals. Sponsored? Add a row to the sheet’s Placements tab.` (the badge itself, §14.1).

**Controls** (a wrapping row of chips, W§2.4 Chip; thin 1×20px `border` dividers between groups):
- Source: `Our creators · workspaces` | `Niche scan · views` (second only with a scan). Default ours.
- Time: `New this week` (14 days) | `Last 90 days` | `All time` (default). Ours filter on go-live date; niche on
  published date, except “New this week”, which shows the scan’s new videos (`isNew`). Age is measured from the scan
  date (or the data end without a scan).
- Theme select (rounded pill, 13px): `All themes` + every theme present on either side, except `Other`.
- Niche only, sort select: `Sort: multiple` (default) | `Sort: views` | `Sort: newest`.

State is per session (not in the URL).

### 8.1 Our creators

Rows = table rows (§4.1) + untracked rows (§4.6), excluding `excluded` attribution unless “show all” is on, filtered
by theme and time. Card; table min width 1120px, horizontal scroll inside the card.

| Column | Content |
|---|---|
| `Video` | 96px thumbnail, title (medium, 2 lines; a link to YouTube in a new tab, except shared groups, whose title shows the list of titles on hover), then 13px `muted` `<creator> · <fit> · <subs> subs · live <date> · <n> videos` (parts when present), then the `Not in sheet` badge for untracked rows |
| `Theme · placement` | theme label, placement under it (13px `muted`) |
| `Views` ↕ | mono |
| `× median` ↕ ⓘ | `<r1>×`; green ≥ 2, `neg` < 0.7, `faint` `–` when null. Tip: `Views against the channel’s median long-form video. Under 1 = the sponsored video did worse than the channel’s usual.` |
| `Workspaces` ↕ ⓘ | mono 600. Untracked with no token: `no token` (12px `faint`, title `The link has no ?via= token, so its signups can’t be counted`). Tip: `New workspaces whose first-touch session was the video’s link (?via=), 90-day window, since Apr 6.` Source `FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION × MARKETING_WEBSITE_SESSIONS` |
| `Tier 1–3` ↕ | mono |
| `Act. 7d` ↕ | activated ÷ matured, 0 dp, `–` with no matured |
| `Paid` ↕ | mono |
| `Per 1K views` ↕ ⓘ | `r1`, mono 600. Tip `Workspaces per 1,000 views. Only for videos with a link of their own.` Note `Worked: 1+ with 10+ workspaces. Failed: under 0.25 with 5,000+ views.` |
| `Weekly` | sparkline 72×20 (§14.3) |
| `Result` | untracked → `not judged` (12px `faint`); young → `Too new` (blue); direct → result badge; shared → `Shared link`; else the attribution label (grey) |

- **Sort**: default Workspaces descending. Clicking a sortable header: a new column sorts descending first; the same
  column flips. The active header is `ink` with ` ↓` / ` ↑`; others `muted`. Nulls sort as −1 (last when descending).
  `aria-sort` set.
- First 10 rows; footer link `Show all <n>, including excluded` / `Show top 10` (also turns excluded rows on/off).
- Footer note: `A link shared by several videos is one row: its workspaces can’t be split between them. “Excluded” and “Not measurable” follow the program sheet’s flags.`
- Empty: `None of our creators’ videos went live in this slice.`
- Clicking a row opens the side panel (§13); clicking the title link opens YouTube without opening the panel.

### 8.2 Niche scan

Scan videos on non-program channels, filtered and sorted as above. Niche table (§14.5) with theme in the subline, top
20; `Show all <min(200, n)>` / `Show top 20`. Note:
`The scan keeps outliers (3×+ the channel and its neighbours, 5,000+ views, two per channel), each theme’s winners and failures, and every new video. Views only: the scan can’t see signups.`
Empty: `No scan videos for this slice.`

---

## 9. Themes

Eyebrow `Themes`, title `What worked and what didn’t, by theme`, sub:
`Two columns of proof side by side: our creators’ videos judged on workspaces, and the niche scan’s copies judged on views (share at 3×+ their channel; scan base rate <base%>). Click a theme to see our videos on it.`

**Theme table** (card, min width 1000px). Rows sorted by (worked − failed) desc, then niche hit rate desc. Clicking a
row selects it (background `tile`, `aria-selected`); clicking it again goes back to all.

| Column | Content |
|---|---|
| `Theme` | label (medium) and `<desc> · <n> of ours` (13px `muted`) |
| `Verdict` | badge: green (pos), red (neg), grey (neutral) with the verdict text (§4.2) |
| `Ours: worked · failed` | `<w>` green (or `faint` at 0) ` · ` `<f>` `neg` (or `faint`) |
| `Workspaces` | mono |
| `Median per 1K` | `r1`, mono 600 |
| `Niche: hit rate` | `<rate%> of <n>` (`of <n>` `faint`); `neg` when under the base rate; `–` without demand |
| `Copies worked · failed` | `<worked> · <failed>` from the scan, or `–` |
| `Clay fit` | High / Medium / Low |

**Second card**: H2 `<All themes | theme label>: our videos that worked (top) and failed (bottom)` and, when a theme
is selected, a `Show all themes` link. Table (min width 880px): `Video` (64px thumbnail, title 1 line, creator, plus
` · <theme>` when showing all) · `Placement` · `Views` · `× median` · `Minutes` · `Chapters` · `Workspaces` (600) ·
`Per 1K` (600) · `Result`. Worked videos first (by perK desc), then failed (by views desc). Click opens the side
panel. None → `None of our videos on this theme has enough views and workspaces to judge yet.`

---

## 10. Winners vs losers

Eyebrow `Why they work`, title `Winners vs losers, side by side`, sub:
`Our creators’ <w> videos that worked on signups against the <f> that failed. Same rules as above; small groups, so read as direction.`

1. **Takeaway** (if any): a block with `ink` background, white text, 16px, radius 16px, padding 16px / 20px.
2. A 2-column row (≥ 1280px: 3fr / 2fr; stacked below):
   - **Factors** card: table `Factor` · `Worked (<w>)` (green text) · `Failed (<f>)` (`neg` text), rows from §4.4.
   - **`Reach vs signups`** card: `Each dot is a video. Right = more views, up = more workspaces per 1K views (both log scale).`
     Scatter 320px tall: x = views (log, ticks `compact`), y = max(0.01, perK) (log, domain from 0.01, ticks `r1`),
     dot size fixed, grid `barTrack`. Three series: Worked `#1F6B3E`, In between `rgba(26,25,21,0.35)`, Failed `neg`.
     Tooltip (dark `ink` box, white 12px, max 260px): **`<creator>: <title>`** then
     `<views> views · <ws> workspaces · <perK> per 1K`. Legend under it (13px `muted`, 10px dots). Plotly: `scatter`
     with `log` axes, `hovertemplate`, no zoom bar (W§18.5 for interaction defaults).
3. With a scan, a 2-column row (≥ 1280px):
   - **`In the niche: what winners have that losers don’t`**:
     `Every scored video: <wn> that got 2×+ their channel’s median views against <fn> under 0.7×. Views only (no Clay links). Sorted by lift: how much more often winners have the trait.`
     Table `Trait` · `Of winners` (green if above losers) · `Of losers` (`neg` if above winners) · `Lift` (`<r1>×`,
     600; green ≥ 1.2, `neg` ≤ 0.8, `–` if losers 0). From `scan.traits`, sorted by lift desc.
   - **`Title formats`**: `Share of each format’s videos at 3×+ their channel (base rate <base%>), with its best copy.`
     Formats with 20+ videos, by hit rate desc: `Format` (medium) · `Hit rate` (`<rate%> of <n>`, green ≥ base else
     `neg`) · `Best copy` (title + mono `<x>×`).

---

## 11. Creators to work with

Hidden when there are no prospects and no roster. Eyebrow `Affiliate hunting`, title `Creators to work with`, sub:
`Creators in the niche who talk about Clay but aren’t partnered: Clay in their video titles, no Clay affiliate link, not in the program. Newest Clay video first. From the weekly roster of <roster date> and the niche scan; mark Recruit, Track or Ignore in the sheet’s Creators tab (Ignore hides them).`
(` of <roster date>` only when the roster exists.)

Card; table (min width 720px), top 10: `Creator` (link to the channel, new tab, + `New` badge, + ` · <decision>`
12px `muted`) · `Subscribers` (`compact`) · `Median views` (`compact`) · `Clay videos` · `Latest video about Clay`
(13px link to the video, 1 line, full title on hover; under it mono `muted` `<date> · <views> views`).
Empty: `No one outside the program and the affiliate program is talking about Clay right now.`
Footer (13px `muted`): `Top 10 of <n>. ` (if more) +
`Not listed: <n> creators already in the affiliate program (their own Clay link), who drove <ws> workspaces since Apr 6; their links are under Data checks.` (if any).

---

## 12. Data checks

A collapsed `<details>` block (`tile` background, radius 16px). Summary (16px semibold, padding 16px / 20px):
`Data checks: program funnel, untracked links, Rewardful vs warehouse`. In Streamlit: `st.expander` styled the same,
collapsed by default.

Inside (padding 0 20px 24px, 24px gaps):
1. Intro (13px `muted`): `For whoever reports the program’s numbers: how far people get from a view to a paid workspace, Clay links bringing signups that the sheet doesn’t list (the channel shows when the roster knows it), and whether the sheet’s Rewardful signups agree with the warehouse (red = more than 40% apart).`
2. **Funnel**: 9 white boxes (2 columns, 3 ≥ 640px, 9 ≥ 1280px; radius 12px, padding 12px; steps with no value at 60%
   opacity): label 11px mono uppercase `muted` · value 20px mono (`compact`; `n/a` `faint` when null; exact value on
   hover) · `<conv%> of <of label>` (11px mono `muted`; 2 dp when under 1%, else 1 dp; blank when none) ·
   `<note> · <owner>` (11px `muted`).
3. Two tables side by side (≥ 1024px):
   - Eyebrow `Clay links with signups that no sheet row lists`: `Token` (code + ` · <channel>`) · `Visitors` ·
     `Workspaces` · `Paid`, top 10.
   - Eyebrow `Rewardful signups vs warehouse workspaces`: `Token` (code + creator) · `Rewardful` · `Warehouse` ·
     `Ratio` (`<warehouse ÷ rewardful, 2 dp>×`; `neg` when Rewardful ≥ 20 and the ratio is under 0.6 or over 1.6),
     top 12.
4. Closing line (13px `muted`):
   `Program links drove <program ws> of <all ws> affiliate-link workspaces since Apr 6 (<share, 0 dp>). Data through <dataEnd>; video stats updated <fetchedAt date>; creator list imported from the program sheet <listAt date>.`

---

## 13. Side panel

Opens from any video row (ours or niche). A right-hand drawer: full width on phones; ≥ 768px `56vw`, min 620px,
max 980px; page background; shadow; scrolls on its own; the page behind is locked and dimmed
(`rgba(26,25,21,0.32)`). Escape or a click on the backdrop closes it. A sticky header row: the panel title
(13px mono uppercase `muted`, 0.1em) `Niche video` or `Our creator’s video`, and a `✕ Close` ink pill (`✕` only on
phones). Body padding 24px / 32px, 32px gaps; it scrolls back to the top when its content changes. In Streamlit use
`st.dialog` (wide) or a right-hand column overlay; it doesn’t have to be a true drawer as long as the content,
order and close behaviour match.

### 13.1 Niche video

1. 288px thumbnail beside (≥ 640px) the title (22px bold, −0.02em, link to YouTube), then 14px `muted`
   `<channel> · <subs> subscribers · channel new this week · published <date> (<age> days ago)` (parts when present),
   badges (`New this week`, `Too new to judge` or the result, the theme, each title format), and a
   `Watch on YouTube ↗` ink pill.
2. Stat card (2 columns, 4 ≥ 640px; label 11px mono uppercase, value 20px mono, sub 12px `muted`):
   `Views` (sub `so far` if early) · `Channel median` (`long-form, newest 5 excluded`) · `× channel`
   (`early: can only go up` or `worked at 2×+, failed under 0.7×`) · `× neighbours` (`vs the 30 uploads around it`) ·
   `Length` (`<m> min`) · `Chapters` · `Likes` (`<1 dp %> of views`) · `Comments` (`<r1> per 1K views`).
3. Note (13px `muted`): `Public data from the YouTube Data API. Impressions, click-through and watch time are only visible to the channel owner, so they’re on the Media properties tab for our own channels only; this video’s signups can’t be seen either, since it doesn’t carry our link.`
4. **`Why it matters`** (if any): `Its title uses rising terms: <b>terms</b>.` and up to 4 links
   `Feeds idea #<rank>: <b>title</b> →` (an idea it sources, or one on its theme whose format the video uses).
   Clicking one closes the panel and expands that idea (§6.3).

### 13.2 Our creator’s video

1. 288px thumbnail beside the title (22px bold; a YouTube link unless it’s a shared group), then
   `<creator> · <fit> · <subs> subscribers · live <date> · via <agency>`.
   Untracked rows add a yellow note (`#FDF3DC` / `#8A5A00`, radius 12px):
   `Not in the program sheet, so it isn’t judged or counted in the program’s totals.` +
   ` The same link is on several of their videos (their standing link), so its workspaces can’t be split between them.`
   (standing) or ` Sponsored? Add a row to the sheet’s Placements tab and it’s counted from the next morning.`
   Badges: `Not in sheet` / `Too new` / result (direct) / attribution label, then theme and placement.
   Shared groups: `On this link: <titles joined by ' · '>`.
2. Stat card: `Views` · `× channel median` (`median <n>`) · `Visitors` (`clay.com, from the link`) · `New workspaces`
   (`first touch on the link`) · `Per 1K views` (`shared or no own link` or `worked at 1+, failed under 0.25`) ·
   `Tier 1–3` · `Activated in 7 days` (`<act ÷ mat, 0 dp>`, sub `of <mat> matured`) · `Paid` · `Length` · `Chapters` ·
   `Clay link` (untracked: the token or `no token`, sub `link token`; else `missing` or `line <n>`, sub
   `of the description`) · `Rewardful signups` (`program sheet`).
3. With 2+ weeks: eyebrow `New workspaces per week since it went live` and a 560×80 sparkline.

---

## 14. Shared pieces

### 14.1 Badges

Rounded-full, padding 2px / 8px, 12px, no wrap.

| Tone | Background | Text | Used for |
|---|---|---|---|
| Good | `#E3F1E8` | `#1F6B3E` | Worked; positive verdicts |
| Bad | `#FCE9E2` | `neg` | Failed; negative verdicts |
| Mid | `#EFEEEA` | `muted` | In between, Not judged, Draft, themes, formats, placements, `Mentions Clay`, attribution labels |
| New | `#E4ECFD` | `#2F5BEA` | New, New this week, Too new, Too new to judge |
| Not in sheet | `#FDF3DC` | `#8A5A00` | `Not in sheet` |

Green text used outside badges (multiples ≥ 2, worked counts, ▲) is `#1F6B3E`.

### 14.2 Thumbnails

16:9, radius 6px, `object-fit: cover`, fixed width (96 table, 72 lists, 64 themes, 288 panel; capped to the column on
phones). Missing → a `tile` block of the same size.

### 14.3 Sparkline

Polyline, `pos` color, stroke 1.5, scaled to max(1, values); fewer than 2 points → `–` (`faint`). 72×20 in tables,
560×80 in the panel. In Streamlit render as inline SVG (cheaper than a Plotly figure per row).

### 14.4 Niche row (idea detail)

Button row, hover `#F1F0EC`, radius 12px: 72px thumbnail (≥ 640px) · title (medium) and
`<channel> · <subs> subs · <date>` · right mono **`<x>×`** `median` and `<views compact> views` · result badge or
`Too new`. Opens the side panel.

### 14.5 Niche table

Min width 860px. Columns: `Video` (title, medium; `Mentions Clay` badge when the title passes `mentionsClay` and it
isn’t one of our videos; subline `<channel> · <subs> subs · <theme> · <date>`) · `× channel median` (mono 600; green
≥ 2, `neg` < 0.7; ` early` in `faint` for early videos) · `Views` (with `median <n>` under it) · `Age (days)` or
`Minutes` · `Chapters` (`–` for 0) · `Signups` ⓘ (our videos: bold `<ws> ws`; others `no Clay link` 12px `faint`;
tip `New workspaces from the video’s own Clay link. Only our creators’ videos have one; for everyone else’s there’s nothing to measure.`)
· `Result` (`Too new` or the result badge). Rows clickable (hover `#F6F5F1`) → side panel.

### 14.6 Tables in general

Header cells 12px mono uppercase `muted`, 0.12em, padding 12px, bottom border; numbers right-aligned, no wrap, padding
12px / 10px; rows with a 1px bottom border. Wide tables scroll horizontally inside their card (bleeding to the card
edge). See W§18.4 for clickable and sortable tables in Streamlit.

---

## 15. Sources, empty and loading

**States, in order** (each a 15px paragraph in place of the view):
1. Creators document missing (never synced): `neg`
   `The creator program list isn’t synced yet. Run scripts/creators-from-sheet.py and scripts/sync-creators.mjs and store the output in this page’s youtube collection.`
   (Adjust the last clause to the new store, e.g. `… and load the output into <store>.`, but keep the first sentence.)
2. The warehouse query failed: `neg` `<problem title>: <problem body>` (W§8.4).
3. Still loading: `muted` `Querying Sigma for creator links… first load takes 10–30 seconds.` In Streamlit say
   `Querying Snowflake for creator links… first load takes 10–30 seconds.`
4. Building the view failed: `neg` with the error message.
5. Otherwise the view. While a refresh runs, the previous view stays at 55% opacity (W§8.3).

**Sources panel** (W§16.2), collapsed at the bottom:

| DATA | SOURCE | NOTES |
|---|---|---|
| Placement list (video ↔ link token) | Affiliate team’s Influencer Master sheet → db youtube/creators | scripts/creators-from-sheet.py, then scripts/sync-creators.mjs. Creator, video, token, placement type, fit tier, the program’s Excluded / Measurable / Shared-token flags, Rewardful clicks and signups |
| Video and channel metadata | YouTube Data API (public) | Views, length, chapters, where the Clay link sits in the description; channel median = recent long-form uploads, newest 5 excluded |
| Visitors per token | DBT.PROD.MARKETING_PAGEVIEWS | Distinct cookies with AFFILIATE_ID = token; likely bots excluded (MARKETING_IP_CRAWLER_CLASSIFICATION) |
| Workspaces per token | DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION × MARKETING_WEBSITE_SESSIONS | 90-day first touch; the first-touch session URL carries ?via=<token>. Tier 1–3: lib/plg/tier.ts. Activated within 7 days of matured workspaces. Paid: BINARY_CONVERTED_CUSTOMER |

Query: `Creator links by week` (Appendix E, generated for the current data end). Notes:
- `Weeks start on Sunday (the warehouse’s DATE_TRUNC week). The first week starts Apr 6.`
- `A link shared by several videos is reported once at the creator level; per-view rates only use videos with a link of their own.`
- `Fees, payments and contacts in the program sheet are not loaded here.`

(If the store changes, update the “db youtube/creators” wording to the new location.)

---

## 16. Streamlit notes

- **Port the logic, don’t re-derive it.** `compute.ts` (`buildCreators`, `recommend`, `compare`, `themeRows`), `scan.ts`
  (only the types if the scan stays a script; all of `analyze` if it moves into dbt/Python), `themes.ts`, `brief.ts`,
  `utm.ts`. Regexes: JavaScript `\b` and `i` flags map to Python `re.I`; `\p{M}` → `unicodedata` combining check.
  Sorting must be stable and use the same tie-breakers.
- **Golden test.** Before switching, run both on the same inputs (one `youtube/creators`, `youtube/scan`,
  `youtube/roster` and one warehouse result) and compare the serialized view model: ideas (keys, order, titles,
  proof numbers), table rows (key, ws, perK, result), themes (verdicts), funnel, reconcile. Then compare one brief’s
  Markdown byte for byte.
- **Idea expansion.** Rows are buttons that toggle one open idea; build the list with a custom component or with
  `st.button` per row plus `st.session_state['idea']`, writing `st.query_params['idea']`. On load, read the param (and
  `#insights-idea=` via a tiny components.html bridge if you keep hash links) and scroll to the anchor (W§7.3 bridge).
- **Side panel.** `st.dialog` is fine; open it from row clicks (W§18.4 table component returning the clicked key).
- **Section bar.** The same keyed sticky container as W§7.2/7.3, `top: 0` (no page bar on this tab).
- **Caching.** Warehouse query: `st.cache_data(ttl=6h)` keyed on `dataEnd`. Documents: cache on their
  `fetchedAt`/`builtAt` so a new sync shows on the next rerun. The view model is pure: cache it on the inputs’ keys.
- **Thumbnails.** ~300 data URIs (~4–15 KB each). Embed them in the HTML you render (or use the i.ytimg.com URL, §2.2);
  don’t put them in `st.image` one by one.
- **Everything is lifetime.** No date filter here; don’t wire the global filters to this tab.

---

## 17. Acceptance checklist

**Numbers**
- [ ] Section bar status line matches: scan date, videos, channels, judged videos, program workspaces.
- [ ] Same ideas in the same order, same titles, `New` / `Draft` badges, views-vs-median, our signups and trend.
- [ ] An idea’s proof line, our videos, brief fields, UTMs, winning attributes and reasons match.
- [ ] The downloaded brief is byte-identical for at least two ideas (one written, one draft).
- [ ] Videos table (ours): default sort, top 10, every column; show-all count; untracked rows and badges.
- [ ] Niche table: filters (time, theme, sort) give the same rows.
- [ ] Themes table: verdicts, counts, rates, sort order; the worked/failed list per theme.
- [ ] Winners vs losers: takeaway, factors, scatter points, traits and formats tables.
- [ ] Creators to work with: same 10 creators, same order, footer counts.
- [ ] Data checks: funnel values and conversions, unmapped tokens, reconcile ratios and red flags, closing line.

**Behaviour**
- [ ] `#insights-idea=<key>` (or `?idea=`) opens the tab with that idea expanded and scrolled into view; toggling an
      idea updates the link.
- [ ] Section pills scroll to their sections; the section bar sticks at the top.
- [ ] Side panel opens from every video row, closes on Escape / backdrop / Close; “Feeds idea #n” opens the idea.
- [ ] Sort headers toggle descending → ascending; title links open YouTube without opening the panel.
- [ ] Copy buttons copy (brief, UTMs) and show `Copied`.
- [ ] Empty states: no scan (Make next empty copy, no Pulse section), no roster (Hunt hidden when no prospects),
      creators doc missing, query failed, loading.

**Look**
- [ ] Fonts, colors and spacing per W§2; badge tones per §14.1; thumbnails at the listed sizes.
- [ ] Phone width: idea rows stack, tables scroll inside their cards, panel goes full width.

---

## Appendix E: creator links SQL (Snowflake)

Generated by `creatorsSql('2026-12-10')` and translated to warehouse paths (W§18.6). For another data end, change the
three dates: the window floor (`max(dataEnd − 273, 2026-04-06)`), `dataEnd`, and the matured cutoff `dataEnd − 7`.
The bot rule is the shared one (W§14.0); the Tier 1–3 rule is the Workspaces tile rule (W§10.3).

```sql
WITH pv AS (
  SELECT SPLIT_PART(SPLIT_PART(SPLIT_PART(REPLACE(LOWER(TRIM(p."AFFILIATE_ID")), 'https%3a%2f%2fclay.com%3fvia%3d', ''), '?', 1), '&', 1), '%', 1) AS "tok", CAST(CAST(DATE_TRUNC('week', p."TIMESTAMP_UTC") AS date) AS string) AS "wk", p."ANONYMOUS_ID" AS "aid"
  FROM DBT.PROD.MARKETING_PAGEVIEWS p
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION bc ON bc."IP_ADDRESS" = p."IP_ADDRESS"
  WHERE CAST(p."TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-04-06' AND DATE '2026-12-10'
    AND NULLIF(TRIM(p."AFFILIATE_ID"), '') IS NOT NULL
    AND NOT (COALESCE(bc."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(p."USER_ID"), '') IS NULL OR LOWER(p."USER_ID") <> UPPER(p."USER_ID")))
), ws AS (
  SELECT b."WORKSPACE_ID" AS "wid", CAST(CAST(DATE_TRUNC('week', b."WORKSPACE_CREATED_AT_UTC") AS date) AS string) AS "wk", CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) AS "day",
         CASE WHEN b."BINARY_ACTIVATED_WORKSPACE" = 1 AND b."DAYS_TO_ACTIVATION" <= 7 THEN 1 ELSE 0 END AS "act",
         COALESCE(b."BINARY_CONVERTED_CUSTOMER", 0) AS "paid",
         SPLIT_PART(SPLIT_PART(SPLIT_PART(REPLACE(LOWER(TRIM(SPLIT_PART(s."URL", 'via=', 2))), 'https%3a%2f%2fclay.com%3fvia%3d', ''), '?', 1), '&', 1), '%', 1) AS "tok"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION b
  JOIN DBT.PROD.MARKETING_WEBSITE_SESSIONS s ON s."SESSION_ID" = b."SESSION_ID"
  WHERE b."ATTRIBUTION_WINDOW" = '90_days' AND b."ATTRIBUTION_TYPE" = 'first_touch'
    AND CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-04-06' AND DATE '2026-12-10'
    AND s."URL" ILIKE '%via=%'
), cu AS (
  SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg"
  FROM DBT.PROD.CUSTOMERS GROUP BY "WORKSPACE_ID"
), a AS (
  SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier"
  FROM FIVETRAN.SALESFORCE.ACCOUNT
  WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL
  GROUP BY LOWER("DOMAIN_C")
)
SELECT 'v' AS "k", "tok", "wk", COUNT(DISTINCT "aid") AS "n1", 0 AS "n2", 0 AS "n3", 0 AS "n4", 0 AS "n5"
FROM pv WHERE "tok" <> '' GROUP BY "tok", "wk"
UNION ALL
SELECT 'w', ws."tok", ws."wk", COUNT(*),
       SUM(CASE WHEN COALESCE(cu."seg", '') <> 'personal' AND a."tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END),
       SUM(CASE WHEN ws."day" <= DATE '2026-12-03' THEN ws."act" ELSE 0 END),
       SUM(CASE WHEN ws."day" <= DATE '2026-12-03' THEN 1 ELSE 0 END),
       SUM(ws."paid")
FROM ws LEFT JOIN cu ON cu."wid" = ws."wid" LEFT JOIN a ON a."dom" = cu."dom"
WHERE ws."tok" <> '' GROUP BY ws."tok", ws."wk"
```

---

## Appendix F: document shapes

TypeScript types from `lib/plg/creators/compute.ts` and `scan.ts`. Field names are the contract between the producers
and the page; keep them if the documents move (option B), or use them as column names (option A).

```ts
type CreatorsDoc = {
  fetchedAt: string            // YouTube side last refreshed (daily)
  listAt?: string              // placement list last imported from the sheet
  sheetAsOf?: string | null    // the sheet's Drive modifiedTime at import
  placements: Placement[]
  videos: Record<string, VideoMeta>       // by YouTube video id
  channels: Record<string, ChannelMeta>   // by channel id
  candidates?: Candidate[]
  tags?: Record<string, string> | null    // hand-checked theme per video id
  daily: Record<string, [string, number|null, number|null, number|null, number|null][]>  // not used by the tab
  thumbParts?: number
}
type Placement = {
  creator; fit; status; agency; title; channelUrl; url; platform; vid; live; videoStatus; format; placement: string | null
  views; clicks; signups; conversions: number | null       // sheet values (Rewardful for clicks/signups/conversions)
  excluded: boolean; measurable: boolean; shared: boolean   // the program's own data-quality flags
  token: string                                            // the ?via= link token, normalised
}
type VideoMeta = { title; channelId; channel; published: string; secs; views; likes; comments; chapters: number
  clayLine: number | null; links: number; chars: number }
type ChannelMeta = { title: string; subs: number | null; videos: number | null; median: number | null; sample: number }
type Candidate = { vid; creator: string | null; title; live; token: string; views: number; known: boolean; link?: string }

type RosterDoc = { builtAt: string; rows: RosterRow[] }
type RosterRow = { id; name; url: string
  status: 'Program' | 'Affiliate' | 'Talks Clay' | 'Niche' | 'Brand' | 'Too small'; sources: string[]
  subs: number | null; median: number | null; uploads90: number; lastUpload: string | null
  clayTitles: number; clayLinks: number; checked: number; tokens: string[]
  lastClay: { vid: string; title: string; date: string } | null; firstSeen: string
  decision?: string | null; notes?: string | null }

type ScanDoc = {
  version: 1; fetchedAt; analyzedAt: string; prevFetchedAt: string | null; partial: boolean
  pool: { channels; videos; scored; outliers; outliers10x; under: number; baseRate: number; workedRate: number }
  traits?: { label: string; w: number; wn: number; f: number; fn: number }[]
  channels: Record<string, { t: string; subs: number | null; median: number | null; program?: 1; isNew?: 1 }>
  videos: SV[]            // only the videos the tab can show
  themes: ThemeStat[]     // see scan.ts (topics[], attrs[], winners, losers, recent/prior hits)
  formats: { id; n; hits; below: number; best: string[]; worst: string[] }[]
  pulse: { newTotal; earlyHits: number; newVideos: string[]; newChannels: string[]
           terms: { term: string; now: number; base: number; lift: number; vids: string[] }[] }
  recs?: ScanRec[]        // the weekly review's written briefs
  prevRecThemes?: string[]; prevRecKeys?: string[]; seen: string[]; tracked: string[]; thumbParts?: number
}
type SV = { id; c /* channel id */; t /* title */; p /* published */: string; m /* minutes */; v /* views */: number
  x: number | null /* × channel */; nb: number | null /* × neighbours */; ch /* chapters */: number
  th: ThemeId; f: FormatId[]; early?: 1; isNew?: 1; l?: number /* likes */; cm?: number /* comments */ }
type ScanRec = { theme; subject?; format?; title; angle; thumbnail; structure; offer; notes?; useCase?; landing?
  landingUrl?; cta?; copy?; placement?; why?: Partial<Record<'title'|'useCase'|'landing'|'cta'|'copy'|'placement'|'thumbnail'|'structure', string>> }
```
