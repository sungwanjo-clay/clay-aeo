# PLG dashboard → Streamlit: tab 1 of 6, **Workspaces**

> **For Cursor.** This document, together with the PDF export of the current tab, is the full spec for rebuilding the
> **Workspaces** tab of the PLG Weekly Metrics dashboard in Streamlit. The result must match the current dashboard 1:1:
> the same numbers, copy, layout, colors, fonts, toggles and interactions.
>
> - **PDF** = what it looks like. **This doc** = how it behaves, where every number comes from, and the exact copy.
>   If they disagree on logic or wording, this doc wins. If they disagree on look, the PDF wins.
> - Quoted UI copy is verbatim. Keep the typographic characters: curly apostrophe `’`, en dash `–`, minus sign `−`,
>   middle dot `·`, arrows `▲ ▼ ↑ ↓ ↕ ▾ ▴`, `≥`.
> - The current implementation is React/Next.js + Recharts and queries Snowflake through Sigma. Paths like
>   `lib/plg/compute.ts` refer to that codebase (repo `clay-aeo`). If you can read it, it is the reference for anything
>   unclear here.
> - The other tabs (Media properties, Content insights, Startup program, AI visibility) get their own docs later. For
>   now they show in the tab bar, disabled (§5).

---

## Contents

1. [Stack and architecture](#1-stack-and-architecture)
2. [Design system: fonts, colors, components](#2-design-system)
3. [Number and date formatting](#3-number-and-date-formatting)
4. [Page layout and order](#4-page-layout-and-order)
5. [Header and tab bar](#5-header-and-tab-bar)
6. [Filters: state, URL, presets, fiscal calendar](#6-filters)
7. [Sticky filter bar and section bars](#7-sticky-filter-bar-and-section-bars)
8. [Banners, loading and error states](#8-banners-loading-and-error-states)
9. [Data end and freshness](#9-data-end-and-freshness)
10. [Data model: queries, ranges and definitions](#10-data-model)
11. [Section: Overview (KPI tiles + cumulative chart)](#11-overview)
12. [Section: What moved](#12-what-moved)
13. [Section: Channels (channel table, MCP, domain quality)](#13-channels)
14. [Section: Conversion (CRO)](#14-conversion-cro)
15. [Section: Tier 4 hand-raisers](#15-tier-4-hand-raisers)
16. [Data quality strip, Sources and SQL panel](#16-data-quality-strip-and-sources-panel)
17. [Configuration constants](#17-configuration-constants)
18. [Streamlit implementation notes](#18-streamlit-implementation-notes)
19. [Acceptance checklist](#19-acceptance-checklist)
- [Appendix A: SQL (Snowflake)](#appendix-a-sql-snowflake)

---

## 1. Stack and architecture

| Concern | Current dashboard | Streamlit target |
|---|---|---|
| Data | Snowflake through the Sigma connector (the team connection); tables referenced by Sigma ids | Snowflake directly (`st.connection("snowflake")` or the data team’s connector). Use the warehouse paths in §10.1 |
| Caching | Results cached up to **6 hours** per query text | `@st.cache_data(ttl=6*3600)` keyed on the SQL text. Record when each result was fetched (it feeds the freshness pill, §5) |
| Charts | Recharts | Plotly (`st.plotly_chart`); it covers dashed lines, bars, custom hover and box selection for drag-to-zoom |
| State | URL query params + React state | `st.query_params` for the filters; `st.session_state` for section toggles |
| Read-only | Yes | Yes. Every query is a `SELECT`. The one write is the restatement log (§8.1) |

**Query plan for the tab.** Seven queries, all parameterised by the filters. Run the main ones first so the top of
the page renders while the slow ones load:

| # | Query | Feeds | Run when | Typical time |
|---|---|---|---|---|
| Q0 | Freshness (A.1) | data end (§9) | page load | fast |
| Q1 | Main dashboard (A.2) | tiles, channel table, MCP, domain quality, What moved, data quality | filters change | fast |
| Q2 | Daily series (A.3) | cumulative chart metric picker | filters change | fast |
| Q3 | Conversion (A.4) | CRO section (everything but the trend) | filters change | slow, up to ~1 min |
| Q4 | Conversion trend (A.5) | CRO “Page types over time” chart | filters change | slow |
| Q5 | Tier 4 aggregates (A.7) | Tier 4 tiles, What moved, tables | filters change | 10–30 s first load |
| Q6 | Tier 4 account list (A.8) | “Tier 4 accounts to nurture” | data end changes (not the filters) | 10–30 s |
| — | CRO entry-page export (A.6) | CSV download | **only on click** | slow |

Suggested module layout (adjust freely):

```
app.py                     # page config, global CSS, header, tabs, filters, section order
plg/theme.py               # tokens (§2), CSS string, HTML helpers (card, tile, pill, infotip, chip)
plg/fmt.py                 # formatters (§3)
plg/dates.py, fiscal.py    # date math, presets, comparison ranges (§6)
plg/sql/*.py               # SQL builders (Appendix A), one per query
plg/compute.py             # view model for Overview + Channels (§11–13)
plg/insights.py            # “What moved” sentence rules (§12)
plg/cro.py, tier4.py       # CRO and Tier 4 view models (§14–15)
plg/ui/sticky.py           # sticky bar + IntersectionObserver bridge (§7)
plg/ui/tables.py           # HTML tables + the interactive table component (§18.4)
```

---

## 2. Design system

### 2.1 Fonts

Load from Google Fonts:

```
https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500&display=swap
```

| Role | Font stack |
|---|---|
| Body, headings, buttons | `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif` |
| Numbers, eyebrows, pills, table cells, dates, date inputs, the compare select | `'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace` |

The rule of thumb: **every number is mono**, every label is Plus Jakarta Sans, except that eyebrows and pills are mono
uppercase.

### 2.2 Color tokens

| Token | Value | Used for |
|---|---|---|
| `page` | `#FBFAF7` | page background; sticky section bars outside cards |
| `card` | `#FFFFFF` | cards |
| `tile` | `#F3F2EF` | KPI tiles, share tiles, Sources panel, nurture cards |
| `border` | `rgba(26,25,21,0.10)` | every 1px border and table rule |
| `ink` | `#1A1915` | text; “on” chips; Total row background; tooltip background |
| `muted` | `rgba(26,25,21,0.62)` | secondary text, table headers, eyebrows |
| `faint` | `rgba(26,25,21,0.42)` | tertiary text, “–” placeholders, bullets, disabled |
| `pos` | `#2F5BEA` | positive deltas, the “actual” line and bars, links |
| `neg` | `#C2410C` | negative deltas, error text |
| `zero` | `rgba(26,25,21,0.55)` | zero / null deltas |
| `barTrack` | `#E7E5E0` | CRO chart gridlines |
| `amberBg` / `amberInk` | `#FDF6D8` / `#6B4E00` | restatement banner, Anomalies box, heads-up banner |
| Segmented track | `#EFEEEA` | the pill track behind segmented controls; disabled buttons |
| Active big tab | `#E8F6F8` | active tab in the tab bar; selected CRO table row; active nurture card (border `#9ED6DE`) |
| Group row | `#F1F0EC` | channel table group rows; MCP bar track |
| Rest row | `#FAF9F6` | CRO “Other … pages” row; hover on clickable rows |
| Total row (CRO) | `#F7F6F2` | CRO table total row |
| Chart grid | `#ECEAE5` | cumulative chart gridlines |
| Chart axis | `#D9D6CF` | cumulative chart x-axis line and hover cursor |
| Comparison line | `#7A7770` | dashed goal / period-before line, pace line |
| CRO comparison line | `#9A968E` | dashed comparison line in “Page types over time” |
| Insight up / down | `#1F8A4C` / `#C4462B` | ▲ / ▼ changes in “What moved” only (not `pos`/`neg`) |
| Error box | `#FDECEC` / `#7A1F12` | section error box; “behind” pill |
| Alert banner | `#FCE9E2` bg, `neg` text | health “Problem” banner |
| Data quality icons | ok `#1E7A46`, warn `#9A5B00`, info `muted` | Data quality strip |
| CRO trend series | `#2F5BEA, #C2410C, #1F8A4C, #7C3AED, #B45309, #0E7490` | one per page type, in this order |

Pill tones (all pills: 13px, uppercase, letter-spacing 0.1em, mono, padding 6px 12px, fully rounded):

| Tone | Background | Text |
|---|---|---|
| neutral | `#FFFFFF` + 1px `border` | `ink` |
| amber | `#FDF6D8` | `#6B4E00` |
| behind | `#FDECEC` | `#7A1F12` |
| at_risk | `#FDF6D8` | `#5C4500` |
| on_track | `#E6EEFF` | `#1E3A8A` |

### 2.3 Type scale

Breakpoints are Tailwind’s: `sm` ≥ 640px, `md` ≥ 768px, `lg` ≥ 1024px, `xl` ≥ 1280px, `2xl` ≥ 1536px. “A / B” below
means base / `sm` and up.

| Element | Size | Weight | Letter-spacing | Other |
|---|---|---|---|---|
| H1 (page title) | 40px / 60px | 700 | −0.04em | line-height 1.05 |
| Section title (Conversion, Tier 4 hand-raisers) | 30px / 40px | 700 | −0.035em | line-height 1.1 |
| H2 (card title) | 22px / 26px | 700 | −0.03em | |
| Eyebrow | 12px | 500 | 0.14em | uppercase, mono, `muted` |
| Page sub | 17px | 400 | | `muted` |
| Section sub | 16px | 400 | | `muted` |
| Card body / card sub | 15–16px | 400 | | |
| KPI tile value | 44px / 52px | 400 | −0.02em | mono, line-height 1 |
| CRO tile value | 34px | 400 | | mono |
| Tier 4 tile value | 40px | 400 | | mono |
| Share tile value | 32px | 400 | | mono |
| Table header | 12px | 500 | 0.12em | uppercase, mono, `muted` |
| Table cell | 14–15px | 400 | | numbers mono |
| Footnotes | 13px | 400 | | `muted` |

### 2.4 Components (build these once, reuse everywhere)

**Card.** `<section>` with background `card`, 1px `border`, radius **22px**. Padding is set per card (listed per section).

**Tile.** Radius 22px, background `tile`, no border. KPI tiles: padding 24px / 32px, gap 12px. Header row: eyebrow
(+ optional ⓘ) on the left, optional badge (a pill) on the right.

**Eyebrow.** 12px, weight 500, uppercase, letter-spacing 0.14em, mono, `muted`.

**Segmented control.** A pill track (`#EFEEEA`, padding 6px, gap 2px, fully rounded) holding pill buttons.
- `md` size: padding 8px 12px (16px from `sm`), 14px, weight 500.
- `lg` size (tab bar only): padding 10px 16px (24px from `sm`), 15px / 17px.
- Active: background `#FFFFFF` (md) or `#E8F6F8` (lg), shadow `0 1px 2px rgba(0,0,0,0.06)`.
- Inactive: transparent. Text `ink`; disabled text `faint` with `not-allowed` cursor. Wraps on narrow screens.

**Pill.** See tones above.

**InfoTip (ⓘ).** A 16×16 circle, 1px `faint` border, a mono “i” at 10px weight 600 in `muted`. On hover or keyboard
focus a tooltip opens **below**, centred: 280px wide (max `100vw − 2rem`), background `ink`, white 13px text, radius
12px, padding 12px 14px, large shadow, z-index 50. An 8px transparent gap above the tip lets the pointer move into it,
so links inside stay clickable.

**Def (tooltip body).** One format everywhere, three stacked lines, gap 6px:
1. the definition (white);
2. `Source: …` at 70% white (optional);
3. a note at 70% white (optional).

Only metrics that aren’t self-explanatory get a tooltip.

**Chip** (filter toggle). Fully rounded, padding 6px 12px, 13px, no wrap.
- On: background `ink`, white text, 1px `ink` border.
- Off: white background, `ink` text, 1px `border`.

**MultiSelect** (CRO page types). A chip-styled button reading `{label}` or `{label} · {n}` plus ` ▾` (closed) or
` ▴` (open). It is styled “on” when anything is selected. It opens a 280px dropdown (white, 1px border, radius 12px,
shadow) with:
- a checkbox list, max height 320px, scrolling. Each row has the label on the left and a count in mono `faint` on the
  right (`en-US` thousands separators). Rows highlight `#F3F2EF` on hover.
- a footer: `Clear` (underlined; `faint` and disabled when nothing is selected) on the left, `Done` (ink pill) on the
  right.

It stays open while you tick boxes. It closes on Done, a click outside, Escape, or the page scrolling more than 40px.

**Delta text.** A number colored by its sign (`pos` / `neg` / `zero`, see §3), always mono.

**Tables.** Full width, collapsed borders. Header row: 12px uppercase mono `muted`, letter-spacing 0.12em, 1px
`border` under it. Body rows: 1px `border` under each. Numbers right-aligned and mono. Wide tables scroll
horizontally inside their card; each table’s minimum width is listed per section.

---

## 3. Number and date formatting

All numbers use `en-US` formatting. “–” (en dash) stands for null or not available everywhere.

| Function | Rule | Examples |
|---|---|---|
| `fmtInt(n)` | round, thousands separators; null → `–` | `12,345` |
| `fmtSigned(n)` | `+` / `−` (U+2212) / nothing for 0, then `fmtInt(|n|)` | `+120`, `−45`, `0` |
| `fmtPct(p, d=1)` | `p×100` to `d` decimals + `%`; null → `–` | `fmtPct(0.1234)` → `12.3%` |
| `fmtPctSigned(p, d=1)` | sign (+ / − / none) + `|p×100|` to `d` decimals + `%`; null → `–` | `+4.2%`, `−0.8%` |
| `fmtPp(pp)` | input already in points; sign + 1 decimal + `pp` | `+1.2pp`, `−0.4pp`, `0.0pp` |
| `fmtK(n)` | `|n| ≥ 1000` → `round(n/1000)` + `K`; else `round(n)` | `12K`, `950` |
| `usd(n)` | ≥1M → `$1.2M`; ≥1K → `$12K`; else `$950` | |
| `deltaColor(n)` | null or 0 → `zero`; > 0 → `pos`; < 0 → `neg` | |

Dates are ISO `YYYY-MM-DD` strings, always **UTC**.

| Function | Output |
|---|---|
| `fmtShort(d)` | `Nov 4` (3-letter month + day, no leading zero) |
| `fmtRange(a, b)` | `Nov 4 – Nov 10, 2026`. When the years differ: `Dec 28, 2025 – Jan 3, 2026` |
| `fmtRangeCompact(a, b)` | same month: `Nov 2–8`; else `Oct 26 – Nov 1` (no year) |
| `daysBetween(a, b)` | **inclusive** day count (`a == b` → 1) |
| `mondayOf(d)` | the Monday on or before `d` (weeks start Monday) |

---

## 4. Page layout and order

Page title (browser tab): **`PLG Weekly Metrics — Clay`**. Wide layout. Background `page` everywhere. Hide Streamlit’s
own header, toolbar, footer and default padding so the page matches the PDF.

Page container padding: 16px / 24px vertical on mobile, `sm` 40px horizontal and 32px vertical, `xl` 64px horizontal.
Vertical gap between blocks: 24px / 32px from `sm`.

Top to bottom:

1. **Header** (§5)
2. **Tab bar** (§5)
3. **Restatement banner**, only when there are restatements (§8.1)
4. **Sticky filter bar**: fixed overlay, hidden until the filter card scrolls away (§7.1)
5. **Filter card** (§6)
6. **Health banner**, only when the daily check found something (§8.2)
7. Workspaces content, which fades to **opacity 0.55** while reloading (§8.3):
   1. Refresh error line, if any: `Refresh failed: {error}` (14px, `neg`)
   2. `#ws-overview`: KPI tiles, then the cumulative chart (§11)
   3. `#ws-moved`: What moved (§12)
   4. `#ws-channels`: channel table, then **MCP by platform** and **Domain quality mix** side by side from `xl` (1
      column below) (§13)
   5. `#ws-cro`: Conversion section (§14)
   6. `#ws-tier4`: Tier 4 section (§15)
   7. Data quality strip (§16.1)
8. **Sources and SQL** panel, collapsed (§16.2)

Each of these blocks is wrapped in its own error boundary (§8.4):
- Headline tiles
- Cumulative chart
- What moved
- Channel table
- MCP by platform
- Domain quality
- Conversion
- Tier 4 hand-raisers

**Anchor ids** `ws-overview`, `ws-moved`, `ws-channels`, `ws-cro` and `ws-tier4` are the targets of the sticky bar’s
jump links. Give each a scroll margin of about 80px.

**Section heads** (Conversion, Tier 4): a `<section>` with a 1px `border` top rule, top padding 24px / 40px and gap
20px / 24px. Inside, stacked with an 8px gap:
- eyebrow
- section title (30px / 40px)
- sub (16px `muted`)

Then the section body.

---

## 5. Header and tab bar

### Header

A flex row, wrapping, items aligned to the bottom, space between, gap 16px.

**Left** (column, gap 12px):
- Eyebrow: `PLG weekly metrics · Workspaces`
- H1: `New workspaces`
- Sub: `By channel and tier, with conversion and Tier 4 hand-raisers`

**Right** (row, gap 12px, wraps):
- **Freshness pill** (neutral tone).
  - Text: `Data through {fmtShort(dataEnd)} · refreshed {Mon D, h:mm AM}`, e.g.
    `Data through Dec 10 · refreshed Dec 12, 3:04 AM`. “Refreshed” is when the main query result was fetched (cache
    fill time), formatted `en-US` with month short, day, hour numeric, minute 2-digit. Without a fetch time, show only
    `Data through Dec 10`.
  - Tooltip (`title`): `Live from Snowflake through your Clay Sigma connector. Cached up to 6 hours.` Reword the source
    for the new stack, e.g. `Live from Snowflake. Cached up to 6 hours.`
- **Preset label**: a plain rounded-full box (white, 1px border, padding 10px 20px, 16px `ink`). It shows the active
  preset’s label (`Last 7 days`, `Last 28 days`, `Last 90 days`, `Quarter to date`, `Fiscal year to date`) or
  `Custom dates`.

### Tab bar

A **large** segmented control (§2.4), labelled “Dashboard section”, with options in this order:

| id | Label |
|---|---|
| `workspaces` | Workspaces |
| `social` | Media properties |
| `insights` | Content insights |
| `startup` | Startup program |
| `aeo` | AI visibility |

Active = Workspaces (`#E8F6F8` background). Until the other tabs are migrated, render them disabled (`faint` text) with
tooltip `Coming soon`.

Routing: keep a `tab` query param (or hash) for later tabs. The old hash `#tier4` opens Workspaces; scroll to
`#ws-tier4` if you support it.

---

## 6. Filters

### 6.1 State and URL

The filter state is `{ preset | null, start, end, compare, grain }`. It is the **only** dashboard-wide state, and it
lives in the URL.

| Param | Values | Default | Written to the URL when… |
|---|---|---|---|
| `preset` | `last7`, `last28`, `last90`, `qtd`, `ytd` | `last7` | a preset is active |
| `start`, `end` | `YYYY-MM-DD` | — | custom dates (both are written; `preset` is then omitted) |
| `compare` | `previous_period`, `previous_year` | `previous_period` | it isn’t the default |
| `grain` | `day`, `week`, `month` | `day` | it isn’t the default |

Parsing rules (`resolveParams`):
- Invalid `compare` or `grain` → default.
- If **both** `start` and `end` are valid ISO dates, **custom dates win** over any preset:
  - swap them if reversed;
  - clamp `end` to `dataEnd`;
  - then clamp `start` to `≤ end`.
- Otherwise use `preset` (invalid or missing → `last7`) and compute its range.

Writing rules (`paramsFor`, on every filter change):
- Picking a preset clears `start` / `end`.
- Picking either date, or zooming the chart, clears `preset` and writes both dates.

### 6.2 Presets (anchor on the data end, never today)

`dataEnd` is the last complete day of data (§9).

| id | Label | Range |
|---|---|---|
| `last7` | Last 7 days | `dataEnd − 6` → `dataEnd` |
| `last28` | Last 28 days | `dataEnd − 27` → `dataEnd` |
| `last90` | Last 90 days | `dataEnd − 89` → `dataEnd` |
| `qtd` | Quarter to date | fiscal quarter start → `dataEnd` |
| `ytd` | Fiscal year to date | fiscal year start → `dataEnd` |

**Fiscal calendar.** The year starts **Feb 1**. Quarters:
- Q1 = Feb–Apr
- Q2 = May–Jul
- Q3 = Aug–Oct
- Q4 = Nov–Jan (ends in the next calendar year)

`fiscalYearStart(d)` = Feb 1 of `d`’s year if `d`’s month ≥ Feb, else Feb 1 of the previous year.
`fiscalQuarter(d)`: `q = floor(monthsSinceFYStart / 3)`; it runs from the 1st of month `Feb + 3q` to the day before the
1st of month `Feb + 3(q+1)`; label `Q{q+1}`.

### 6.3 Comparison range

| id | Label | Range |
|---|---|---|
| `previous_period` | Previous period | the same number of days immediately before: `prevStart = start − len`, `prevEnd = start − 1`, where `len = daysBetween(start, end)` (inclusive) |
| `previous_year` | Same period last year | `start − 364` → `end − 364` (364, not 365, keeps weekdays aligned) |

### 6.4 Grain

| id | Label | Bucketing |
|---|---|---|
| `day` | Daily | each day |
| `week` | Weekly | Monday-start weeks |
| `month` | Monthly | calendar months |

Grain affects only charts (the cumulative chart and the CRO trend), never totals.

### 6.5 Filter card (the full filter UI)

A card with padding 16px / 32px, column, gap 20px. Two rows, each a wrapping flex row with space between and gap 16px.

**Row 1**
- **Left:** presets as a md segmented control (`Last 7 days`, `Last 28 days`, `Last 90 days`, `Quarter to date`,
  `Fiscal year to date`). None is highlighted when the dates are custom.
- **Right** (15px `muted`, gap 12px): `From` [start date] `to` [end date].
  - Date inputs: mono 15px, white, 1px border, radius 12px, padding 10px 12px (16px from `sm`).
  - `max = dataEnd`; `min` = first day of data if known (else none).
  - Changing either date sets custom dates.

**Row 2**
- **Left** (gap 16px):
  - the label `GRAIN` (13px, uppercase, 0.14em, mono, `muted`);
  - a md segmented control with `Daily`, `Weekly`, `Monthly`;
  - `Compare to` (15px `muted`) followed by a select: mono 15px, white, 1px border, radius 12px, padding 10px 40px 10px
    16px, min-width 220px, a chevron-down icon 16px `muted` at the right. Options: `Previous period`,
    `Same period last year`.
- **Right** (15px):
  - `{fmtRange(start, end)}` in mono `ink`;
  - then ` · {N} days · vs ` in `muted`;
  - then `{fmtRange(prevStart, prevEnd)}` in mono `muted`.

Example: `Nov 12 – Nov 25, 2026 · 14 days · vs Oct 29 – Nov 11, 2026`

---

## 7. Sticky filter bar and section bars

Filters “follow you” in two layers, and they stack:
1. a **page-level compact filter bar** (dates and comparison) that appears once the filter card scrolls off screen;
2. **section bars** (a section’s own cuts) that stick just **below** it while their section is on screen, then scroll
   away with the section.

### 7.1 Page-level sticky filter bar

**Visibility.**
- Hidden while any part of the filter card is in the viewport. Use an IntersectionObserver on the filter card,
  threshold 0: shown = `!isIntersecting`.
- It is a **fixed overlay** (`position: fixed; top: 0; left: 0; right: 0; z-index: 40`), so showing and hiding it
  **never moves the page**.
- It fades with an opacity transition. When hidden it is `opacity 0`, `pointer-events none`, `visibility hidden`.

**Look.**
- Background `rgba(251,250,247,0.96)`, `backdrop-filter: blur(6px)`.
- 1px `border` bottom, shadow `0 2px 8px rgba(0,0,0,0.04)`.
- Horizontal padding matches the page (16 / 40 / 64px), vertical padding 10px.
- Contents in a wrapping row, gap 16px horizontal and 8px vertical.

**Contents, left to right.**
1. **Date range select** (rounded-full, padding 6px 12px, 14px, white, 1px border).
   - Options: `Last 7 days`, `Last 28 days`, `Last 90 days`, `Quarter to date`, `Fiscal year to date`.
   - When the dates are custom, a first option `Custom dates` is added and selected.
   - Choosing a preset applies it.
2. **Compare select**, same style. Options are prefixed with `vs` and lower-cased: `vs previous period`,
   `vs same period last year`.
3. **Range label**: `{fmtRange(start,end)} · vs {fmtRange(prevStart,prevEnd)}` (13px mono `muted`).
4. **Section jump links**, pushed to the right from `sm`: `Overview`, `What moved`, `Channels`, `CRO`, `Tier 4`.
   - 13px weight 500 `ink`, padding 4px 12px, underline on hover.
   - `CRO` and `Tier 4` show only if those sections are rendered (their data has loaded or is loading; they’re omitted
     when the section isn’t available).
   - Clicking smooth-scrolls so the section top lands at `sectionTop − barHeight − 12px`, i.e. just under the bar. Use
     `window.scrollTo({top, behavior: 'smooth'})`, not a plain anchor jump.

**Stacking variable.** Whenever the bar shows or hides, set the CSS variable `--plg-sticky` on `<html>` to the bar’s
height in px when shown, `0px` when hidden. Section bars use it as their `top`.

The controls here and in the filter card edit the **same** state; changing one updates the other.

### 7.2 Section bars

A toolbar that is `position: sticky; top: var(--plg-sticky, 0px); z-index: 30`, with padding 12px vertical, a wrapping
row with gap 8px, and a 1px `border` bottom.

| Variant | Background | Bleed |
|---|---|---|
| Full width (CRO page-type bar) | `page` | bleeds to the page edges: negative margins equal to the page padding (16 / 40 / 64px) with matching inner padding |
| In-card (channel table filters, Tier 4 account filters) | `card` | bleeds to the card edges: −20px / −32px with matching padding |

Section bars on this tab:
- **Channel table** (§13.1): channel-group chips, Groups only, Counts / % of row.
- **Conversion** (§14.1): page-type chips, multiselect, and the “Showing …” label. This one applies to **every** card in
  the Conversion section.
- **Tier 4 accounts to nurture** (§15.6): path chips, region, VC-backed, search, count.

The CRO bar’s filter applies to the whole Conversion section, so it stays pinned while you scroll through the section
and leaves with it. The in-card bars do the same within their card.

### 7.3 Streamlit notes for §7

Streamlit has no native “appear when X scrolls off screen” and no native sticky containers. One way that works:
- Render the compact bar in a keyed container, e.g. `st.container(key="plg-sticky")`. Recent Streamlit versions give it
  the class `st-key-plg-sticky`; check this in your version. Style it with `position: fixed`.
- Inject a zero-height `streamlit.components.v1.html` script that reaches `window.parent.document`. It should:
  - observe the filter card’s container;
  - toggle a `shown` class on the sticky bar;
  - update `--plg-sticky`;
  - wire the jump links to smooth-scroll.

  Make it idempotent across reruns: guard with a flag on `window.parent`, and re-attach when Streamlit replaces the
  nodes, using a MutationObserver.
- Make section bars keyed containers with `position: sticky; top: var(--plg-sticky,0px)`. Sticky only works if no
  ancestor between the bar and the scroll container has `overflow` set; override Streamlit’s block styles where needed.
- Two widgets can’t share a key. Give the compact bar’s selects their own keys and an `on_change` callback that writes
  the canonical filter state and `st.query_params`. Do the same for the filter card’s widgets.

---

## 8. Banners, loading and error states

### 8.1 Restatement banner

**When.** It shows under the tab bar when a closed week’s total moved by more than **3%** since we last recorded it.

**Mechanism.** The main query returns daily totals (`day` rows, §10.3) for the `recent` range. For every **closed and
fully covered** Monday–Sunday week (7 days present and Sunday ≤ `dataEnd`):
- No record yet → store `{week_start, total, first_seen_at, updated_at}`.
- `|new − stored| / stored > 0.03` → store the new total, `previous = stored`, `restated_at = now`, and show it.
- A week restated within the last 14 days keeps showing `previous → total` from the store.

Storage needs one small writable table, e.g. `plg_week_snapshots(week_start date pk, total int, previous int,
restated_at timestamp, first_seen_at timestamp, updated_at timestamp)`. If the new stack gives no write access, skip
the writes silently and never show the banner. Ask the data team.

**Look.** Rounded 16px, padding 12px 20px, 14px text, `amberBg` background, `amberInk` text. One line per restatement:

`Week of {fmtShort(week_start)} restated from {fmtInt(old)} to {fmtInt(new)} ({fmtSigned(new−old)}, {fmtPctSigned((new−old)/old)} vs last snapshot).`

### 8.2 Health banner

The current dashboard reads a JSON verdict written by a scheduled daily data check:

```json
{ "version": 1, "checkedAt": "ISO timestamp", "status": "ok|warn|alert",
  "problems": [{ "id": "cache_main_stale", "level": "alert|warn", "detail": "human sentence" }] }
```

If the new stack has no health check yet, leave the banner out and list it as a gap. If it does:

**Show / hide.**
- Hidden while loading.
- Hidden when `status = ok` and the check is fresh.
- **Silent**: the check is more than **50 hours** old (or never ran). Silent counts as an alert.

**Look.**
- Red when it’s an alert: background `#FCE9E2`, text `neg`.
- Amber when it’s a warning: `amberBg` / `amberInk`.
- Rounded 16px, padding 12px 20px, 14px.

**Title** (bold):

| Case | Title |
|---|---|
| silent | `The daily data check hasn’t run since {Mon D}, so nothing has been verified since then` (or `The daily data check hasn’t run yet`) |
| alert | `Problem: some numbers below may be wrong. Check before sharing them.` |
| warn | `Heads-up: minor data gaps. The numbers are fine to use.` |

**Problem lines.** Up to 4, alerts first. Each line has:
- a tag `Problem` or `Heads-up` (11px, weight 600, uppercase, on white at 60% opacity);
- the problem’s `detail`;
- ` · {hint}` at 80% opacity, picked by id prefix:

| Id prefix | Hint |
|---|---|
| `cache_` | `Workspaces, Social, Startup program and Tier 4 show data up to that date until the next refresh.` |
| `portfolio`, `source_` | `VC and Partners numbers may be incomplete.` |
| `aeo_` | `AI visibility counts for the latest week may be low; rates are still comparable.` |
| `creators_`, `scan_` | `Content insights may be missing new creators or videos. Other tabs are unaffected.` |
| `yt_` | `Content insights video stats may be stale.` |

**Footer** (12px, 75% opacity, not when silent): `Checked {Mon D, h:mm AM}. Ask Claude in this project to fix it.` In
the new stack this would say who to ask instead.

**Dismiss.** A button on the right: `Hide until next check` (alert) or `Dismiss` (warn). Store the dismissal per viewer
(localStorage key `plg.health.dismissed`; any per-browser store is fine).
- A warning stays hidden until the **set of problem ids** changes.
- An alert comes back with the **next check** (its key includes `checkedAt`).

### 8.3 Loading

- On the first load, show a centred `Loading PLG metrics…`. If there is no data at all, show `No PLG data yet`. If it
  fails, show `Could not load PLG metrics`.
- When filters change, keep the old content visible and fade the Workspaces block to **opacity 0.55** until the new data
  is in (`aria-busy`). Don’t blank the page. The CRO and Tier 4 blocks fade the same way when their own data is stale.
- Section placeholders while their query runs (15px `muted`):
  - Conversion: `Querying Sigma for landing-page conversion… this one scans site sessions and can take up to a minute.`
  - Tier 4: `Querying Sigma for Tier 4 hand-raisers… first load takes 10–30 seconds.`
  - Accounts list: `Querying Sigma for the account list…`
  - Cumulative chart: `Loading the daily series (Clay Sigma, or the saved copy)…`
  - CRO trend: `Loading the trend…`

  Replace “Sigma” with “Snowflake” in the new stack, and drop “or the saved copy”.

### 8.4 Errors

- A failed refresh of the main query shows `Refresh failed: {error}` above the sections (14px `neg`) and keeps the old
  numbers.
- Every section is wrapped in an error boundary. A rendering exception in one section shows a box in its place and the
  rest of the page renders: rounded 16px, padding 16px 20px, 15px, background `#FDECEC`, text `#7A1F12`, reading
  **`{Section name} couldn’t be shown.`** in bold followed by the error message. The boundary resets when the filters
  change.
- A failed CRO or Tier 4 query shows its error message in `neg` in place of that section.
- If the CRO trend’s data fails its check, only the chart is replaced:
  `This chart’s data didn’t pass its check, so it isn’t shown ({reason}). The rest of Conversion is unaffected.`

---

## 9. Data end and freshness

`dataEnd` is the **last day that every source has fully loaded**. No tile, chart or table runs a day ahead of another.
Compute it from Q0 (A.1): one row per `(src, day, n)` for the last **36** days, from five sources:

| src | Table | Date column | Filter |
|---|---|---|---|
| workspaces | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` | `WORKSPACE_CREATED_AT_UTC` | `ATTRIBUTION_WINDOW = '90_days' AND ATTRIBUTION_TYPE = 'first_touch'` |
| customers | `DBT.PROD.CUSTOMERS` | `CREATED_AT_UTC` | — |
| sessions | `DBT.PROD.MARKETING_WEBSITE_SESSIONS` | `SESSION_START_UTC` | — |
| pageviews | `DBT.PROD.MARKETING_PAGEVIEWS` | `TIMESTAMP_UTC` | — |
| clicks | `SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED` | `TIMESTAMP` | — |

Per source:
1. `newest` = the newest day present that is ≤ today (UTC). If there are no rows, the source has no full day.
2. Candidate = `newest − 1` (the newest day is still loading), capped at yesterday (UTC).
3. The candidate must look whole: its count must be ≥ **25%** of the **median** of the same weekday 7, 14, 21 and 28
   days earlier (ignore zero days; if there is no history, accept it). If not, step back one day. Allow at most **3**
   steps back (4 candidates). If none passes, the source has no full day.

`dataEnd` = the **earliest** candidate across sources. If any source has no full day, `dataEnd` is undefined: show the
error state.

---

## 10. Data model

### 10.1 Tables (warehouse paths)

| Short name | Warehouse path |
|---|---|
| blended attribution | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` |
| attribution metrics | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION_METRICS` |
| customers | `DBT.PROD.CUSTOMERS` |
| SFDC account | `FIVETRAN.SALESFORCE.ACCOUNT` |
| pageviews | `DBT.PROD.MARKETING_PAGEVIEWS` |
| sessions | `DBT.PROD.MARKETING_WEBSITE_SESSIONS` |
| crawler / IP | `DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION` |
| CTA clicks | `SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED` (the dbt model `DBT.PROD.CONVERSION_BUTTON_CLICKED` is a pass-through of it; either works, the Segment source is about a day fresher) |
| SLG touchpoints | `DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL` |
| opportunity map | `DBT.PROD.INT_OPPORTUNITY_SOURCE_TOUCHPOINT_MAP` |

### 10.2 Date ranges the tab needs

From the filter state and `dataEnd`:

| Key | Range | Used for |
|---|---|---|
| `cur` | `start` → `end` | everything “selected” |
| `prev` | comparison range (§6.3) | every “vs” number |
| `qtd` | quarter start → `dataEnd`. The quarter is the configured goal quarter containing `dataEnd`; if none is configured, the fiscal quarter start | the Tier 1–3 QTD tile (always QTD, whatever the filter) |
| `wk` | the most recently **completed** Mon–Sun week on or before `dataEnd`: `wkEnd = mondayOf(dataEnd + 1) − 1`, `wkStart = wkEnd − 6` | weekly commentary (not shown on this tab; keep in the model) |
| `pwk` | the week before `wk` | same |
| daily `recent` | `min(qtdStart, dataEnd − 20)` → `dataEnd` | spike detector, restatements |

### 10.3 The base population (Q1)

One row per **new workspace** from blended attribution, with `ATTRIBUTION_WINDOW = '90_days'` and
`ATTRIBUTION_TYPE = 'first_touch'`, dated by `CAST(WORKSPACE_CREATED_AT_UTC AS date)`.

| Field | Definition |
|---|---|
| `cat` | `COALESCE(BLENDED_ATTRIBUTION_CHANNEL_CATEGORY, 'undefined')` |
| `ch` | `COALESCE(BLENDED_ATTRIBUTION_CHANNEL, 'undefined')` |
| `sub` | `BLENDED_ATTRIBUTION_SUBCHANNEL` when `ch = 'OAuth: MCP'`, else `''` |
| `q` (quality) | `COALESCE(CUSTOMER_DOMAIN_QUALITY_SEGMENT, 'not available')`. Values: `personal`, `non-personal: high quality`, `non-personal: low quality`, `spam`, `not available` |
| `act` | 1 if `BINARY_ACTIVATED_WORKSPACE = 1 AND DAYS_TO_ACTIVATION <= 7` |
| `mcp`, `msrc` | from CUSTOMERS by workspace: `MAX(COALESCE(BINARY_SOURCED_BY_MCP,0))`, `COALESCE(MIN(NULLIF(MCP_SOURCE,'')),'unknown')` (the governed MCP flag) |
| `tier` | **The tier rule** (below) |
| `dseg` | from `CUSTOMERS.CUSTOMER_DOMAIN_SEGMENT`: `personal` / `academic` as is, null → `unknown`, else `non_personal` |

**The tier rule.** One rule for the whole dashboard, 1:1 with Marketing’s Q4 source-of-truth tile.
- workspace → `CUSTOMERS.DOMAIN` (lower-cased; `MIN` per workspace) → `SALESFORCE.ACCOUNT.DOMAIN_C` (lower-cased).
- Only live accounts (`IS_DELETED = false`) with a `DOMAIN_C` and a `SALES_TIER_C`.
- The **best** tier per domain: `MIN(SALES_TIER_C)`, so `Tier 1` < `Tier 2` < `Tier 3` < `Tier 4`.
- Personal (free-mail) domains (`CUSTOMER_DOMAIN_SEGMENT = 'personal'`) never get a tier.
- Anything without a tier is `Unassigned`, shown as **Unmatched**. Tier columns therefore always add up to the total.

**Query Q1 returns labelled rows** (`b` = bucket). See A.2 for the full SQL.

| `b` | `d` | Other columns | Meaning |
|---|---|---|---|
| `cur`, `prev`, `qtd`, `wk`, `pwk` | `''` | `cat, ch, sub, tier, q, n` | workspace counts by channel × tier × quality in that range |
| `dom:cur`, `dom:prev` | `''` | `q` = dseg, `n` | CUSTOMERS domain-segment cross-check |
| `x:{cur\|prev}:activated` | | `n` | activated within 7 days, **among matured** workspaces |
| `x:{cur\|prev}:matured` | | `n` | workspaces created ≥ 7 days before `dataEnd` (`day <= dataEnd − 7`) |
| `x:{cur\|prev}:visitors` | | `n` | MBR unique visitors (below) |
| `x:{cur\|prev}:paid` | | `n` | new paid PLG workspaces |
| `m:{cur\|prev}` | `msrc` | `n` | MCP-sourced workspaces by MCP source |
| `sot:now` | | `tier, n` | **QTD Tier 1–3** by tier through `dataEnd` (source of truth, below) |
| `sot:wk` | | `tier, n` | the same through `dataEnd − 7` |
| `sot:day` | day | `n` | the same by day, quarter start → `dataEnd` |
| `day` | day | `ch` (`unattributable` or `''`), `q`, `n` | daily totals over the cur, prev and recent ranges |

**MBR definitions.** These match the monthly business review’s PLG headline metrics.
- **Unique visitors** = `COUNT(DISTINCT ANONYMOUS_ID)` from MARKETING_PAGEVIEWS where:
  - `SITE IN ('marketing_website','signup')`;
  - the date is in range;
  - `COALESCE(TIMEZONE,'') NOT LIKE 'Asia/%'` and `NOT IN ('UTC','Etc/UTC')`.

  Count each range exactly. Visitors don’t add up across days.
- **HQ trial users** = new workspaces with `q = 'non-personal: high quality'`.
- **New paid** = `COUNT(DISTINCT WORKSPACE_ID)` from CUSTOMERS with `FIRST_GTM_MOTION = 'PLG'` and
  `FIRST_INVOICE_UTC` in range.
- **Visitor → HQ trial user** = HQ ÷ visitors.
- **Trial → paid** = new paid ÷ HQ, same period. This is not a cohort.
- **Activation** (not in the MBR) = activated within 7 days ÷ matured.

**Source-of-truth Tier 1–3 (QTD tile).** This counts **CUSTOMERS** workspaces by `CREATED_AT_UTC` (not blended
attribution) whose domain matches a live account at Tier 1–3 (best tier), personal excluded, with no quality filter.
It intentionally ties to Marketing’s Q4 scoreboard tile.

### 10.4 Daily series (Q2, A.3)

These are per-day metrics for the cumulative chart’s metric picker, covering the cur and prev days. Rows are of kind
`w` (workspaces), `v` (visitors) or `p` (paid). Each row has `d` = day and these columns (0 where they don’t apply):

| Column | Meaning |
|---|---|
| `ws` | new workspaces |
| `hq` | high-quality workspaces |
| `np` | non-personal (high + low quality) |
| `t13` | Tier 1–3 workspaces (the base tier rule) |
| `t13hq` | Tier 1–3 high-quality workspaces |
| `act` | activated within 7 days, matured days only |
| `mat` | matured workspaces (activation’s base) |
| `vis` | MBR unique visitors **that day**, so summed over days they are *visits* |
| `paid` | new paid PLG workspaces (first invoice that day) |

---

## 11. Overview

### 11.1 KPI tiles

**Grid:** 1 column; `md` 2; `xl` 3; `2xl` 5. Gap 16px / 24px.

Let `prevLabel` be `last year` when compare = previous_year, else `previous period`.

**Tile 1: `Tier 1–3 workspaces · {Q} QTD`** (e.g. `Tier 1–3 workspaces · Q4 QTD`). Only when a goal quarter contains
`dataEnd` and the SOT rows loaded.
- **Value:** QTD Tier 1–3 total (`sot:now` summed).
- **Badge pill** (top right), by `vsPace = total ÷ paceToday`:

  | vsPace | Pill |
  |---|---|
  | ≥ 0.95 | `On pace` (on_track) |
  | ≥ 0.90 | `At risk` (at_risk) |
  | otherwise | `Behind pace` (behind) |

- **Lines:**
  1. `T1 {n} · T2 {n} · T3 {n}` (mono, `muted`)
  2. `Target {target} · pace line today {pace} ({vsPace, 0 dp %})`, where
     `pace = round(target × daysBetween(qStart, dataEnd) ÷ daysBetween(qStart, qEnd))`
  3. `+{added}` (delta-colored) ` in the last 7 days · as of {fmtShort(dataEnd)}`, where `added = sot:now − sot:wk`
- **Pace sparkline** (full width, 64px tall, SVG viewBox 260×64, pad 4), over every day of the quarter:
  - dashed pace line `#7A7770`, 1.25px, dash 3 3, `pace_k = round(target × (k+1) ÷ qDays)`;
  - cumulative actual through `dataEnd` as a `pos` 2px line with a 10%-opacity `pos` area fill below it;
  - a 3.5px `pos` dot at the last actual point;
  - y scale 0 → max of pace and actual.
- **Legend line** (13px `muted`, space between): `━ actual · ┅ pace line` (the `━` in `pos`) on the left;
  `Source dashboard ↗` link in `pos` on the right, to `SOT_DASH_URL` (§17).
- **ⓘ:**
  - `Workspaces created this quarter at Tier 1–3 Salesforce accounts (best tier per domain), personal emails excluded. Matches Marketing’s Q4 source-of-truth tile.`
  - Source: `CUSTOMERS → Salesforce account tier`
  - Note: `Always quarter to date, whatever the filter. Source dashboard ↗` (the link in `#9CC3FF`)

**Tile 2: `New workspaces`**
- **Value:** total new workspaces in `cur`.
- **Line:** `{fmtPctSigned(Δ%)}` (delta-colored) ` vs {prevLabel} ({fmtInt(prevTotal)})`.
- `Δ% = (cur − prev) / prev`; null when prev = 0.

**Tile 3: `Tier 1–3 workspaces`**
- **Value:** cur workspaces with tier ∈ Tier 1–3.
- **Lines:**
  1. `{fmtPctSigned(Δ%)} vs {prevLabel} ({prev})`
  2. `{vsGoal, 0 dp %} vs goal of {goal} for these dates`, or `No goal configured for part of these dates` when the goal
     is null.
- **Goal for a range** = straight-line proration of the quarter target. Each day contributes `target ÷ daysInQuarter`
  from the configured quarter that contains it. If **any** day in the range isn’t in a configured quarter → null.
- **ⓘ:**
  - `New workspaces at Tier 1–3 Salesforce accounts (best tier per domain), personal emails excluded. Goal = the Marketing Q4 scoreboard's Tier 1–3 target, paced in a straight line over the quarter and prorated to these dates.`
  - Source: `Blended attribution → CUSTOMERS domain → Salesforce tier`
  - Note: `Same rule as the quarter-to-date tile, for the selected dates. It's the only official goal: there are none per tier or on HQ.`

**Tile 4: `Non-personal share`**
- **Value:** `nonPersonal ÷ all` (0 dp %), where `nonPersonal` = high + low quality, `personal` = `q = 'personal'` and
  `all` = total.
- **Lines** (counts mono; “share” is a pp delta of the share, delta-colored, or `–`):
  1. `Non-personal {n} · {Δ% of the count} · share {±x.xpp}`
  2. `Personal {n} ({share, 0 dp}) · {Δ%} · share {±x.xpp}`
- **ⓘ:**
  - `Share of new workspaces with a business email (high and low quality). Personal = Gmail, Outlook, iCloud and the like.`
  - Note: `The rest are spam or not yet scored.`

**Tile 5: `Conversion rates · vs {prevLabel}`**
- No big value. It spans 2 columns at `xl` and 1 at `2xl`.
- Three rows, each with a 1px `border` bottom and 6px vertical padding:
  - label + ⓘ on the left;
  - on the right, the rate at 22px mono (1 dp %) and then a pp delta vs prev, delta-colored, or `–`.

| Row | Rate | ⓘ text |
|---|---|---|
| `Visitor → HQ trial user` | HQ ÷ visitors | `New HQ workspaces ({hq}) ÷ unique visitors ({visitors}) on clay.com and signup pages.` Note: `MBR definition, the one the monthly report uses: excludes UTC and Asia time zones.` |
| `Trial → paid` | paid ÷ HQ | `New paid PLG workspaces ({paid}, first invoice in the period) ÷ new HQ workspaces in the same period.` Note: `MBR definition. Not a cohort: some payers signed up earlier.` |
| `Activation` | activated ÷ matured | `Workspaces that built a golden table (1 basic + 2 advanced enrichments in one table) within 7 days ({activated}) ÷ workspaces old enough to have had 7 days ({matured}).` Note: `Workspaces from the last 7 days are left out until they’ve had their full week.` |

If the visitor / paid inputs are missing, show `Available on the live (Sigma) dashboard.` in `muted`. In the new stack
this should never happen; show `–`.

### 11.2 Cumulative chart

A card with padding 20px / 40px, column, gap 24px.

**Header row** (wraps, space between, baseline-aligned). On the left, in a row:
- **Title (H2)**, built from the metric and view:
  - Cumulative + goal metric: `Cumulative Tier 1–3 workspaces vs goal`
  - Cumulative + count metric: `Cumulative {label, first letter lower-cased}`, e.g. `Cumulative new workspaces`
  - Cumulative + rate metric: `Running {label lower-first}`, e.g. `Running visitor → HQ trial user`
  - Per-bucket: `{label} per {day|week|month}`. The goal metric reads `Tier 1–3 workspaces vs goal per week`.
- **Metric select** (rounded-full, padding 6px 12px, 14px, white, 1px border), labelled “Metric”. It is disabled until
  the daily series loads, with tooltip `The other metrics load with the daily series (Clay Sigma or the saved copy)`.
- **View segmented** (md):
  - `Cumulative`
  - `Per {day|week|month}`: disabled until the daily series loads; tooltip `Each {grain}’s own total (the grain set in the filters)`.

**Right of the header** (15px / 16px `muted`):
- goal metric: `Goal {goalTotal} for these dates` (number mono). In per-bucket view add `, its share each {grain}`. With
  no goal: `No goal for these dates`.
- other metrics: `Dashed: {fmtRange(prevStart, prevEnd)}`.

**Metric options**, in this order. **Default `t13`.** Rates are running ratios of running sums.

| id | Label | Numerator ÷ denominator |
|---|---|---|
| `t13` | Tier 1–3 workspaces vs goal | `t13` (and the goal line) |
| `ws` | New workspaces | `ws` |
| `vis` | Visits (daily unique visitors) | `vis` |
| `np` | Non-personal workspaces | `np` |
| `paid` | New paid workspaces | `paid` |
| `npShare` | Non-personal share | `np ÷ ws` |
| `visHq` | Visitor → HQ trial user | `hq ÷ vis` |
| `trialPaid` | Trial → paid | `paid ÷ hq` |
| `activation` | Activation (7 days) | `act ÷ mat` |

**Buckets.** Walk the days `start` → `end`. Group by grain: day; Monday-week, labelled by the first in-range day; or
month, labelled `Dec 26` style (`Mon YY`, en-US short month + 2-digit year). Each bucket has `start`, `end` and `label`:
- day / week labels: `fmtShort(day)`;
- week label: `fmtShort(max(monday, start))`.

**Series, cumulative view.** For bucket i, with `k` = days from `start` to the bucket’s `end`:
- `actual` = the running sum of the numerator over days 0..k from `start` (for rates, running num ÷ running den; null if
  den = 0);
- `prev` = the same over days 0..k from `prevStart`, only while `k ≤ prevLen − 1` (else null);
- `goal` (t13 only) = the cumulative prorated goal through that day, rounded.

**Series, per-bucket view.**
- `actual` = the bucket’s own total (or ratio).
- `prev` = the same day offsets in the comparison period.
- `goal` = this bucket’s share of the goal: the cumulative goal minus the previous bucket’s.
- A week or month cut short by the range shows a shorter bar. Add this to the footnote:
  `The first or last {grain} covers only the days in the date range, so its bar is shorter. `

**Drawing.** Height 300px; margins top 24, right 28, bottom 4, left 0.

| Element | Spec |
|---|---|
| Gridlines | horizontal only, `#ECEAE5` |
| X axis | bucket labels, 12px mono `muted`, no tick lines, axis line `#D9D6CF`, min tick gap 24px, keep first and last |
| Y axis | 12px mono `muted`, width 44px, no axis line. Formatter: `fmtK` for counts, `fmtPct(1)` for rates |
| Cumulative view | `actual` as a linear line, `pos`, 3px; **no dots except a 5px dot on the last point**, and the last point’s value above it (12px mono `ink`, 12px up, centred) |
| Comparison line | `goal` (t13) or `prev` (others): linear, `#7A7770`, 2px, dash 6 5, no dots, connects gaps |
| Per-bucket view | `actual` as bars, `pos` at 85% opacity, top corners radius 4, max bar width 36px; the dashed line over the bars |
| Animation | none |

**Tooltip** (white, 1px border, radius 12px, padding 8px 12px, 13px mono, small shadow):
1. Date: one day `Nov 12`; a bucket `Nov 12 – Nov 18, 2026` (fmtRange). `muted`.
2. `Actual {v}` (t13) or `This period {v}` (others), in `pos`. Counts use `fmtInt`, rates `fmtPct(1)`, null `–`.
3. `Goal {fmtInt}` if there is a goal (`muted`).
4. `Period before {v}` for non-goal metrics when there is a prev value (`muted`).

**Footer** (wraps, space between):
- **Legend** (15px `ink`, gap 24px): a 28×6 line swatch per series.
  - Goal metric: `Actual` (solid `pos`) and `Goal` (dashed `#7A7770`, dash 5 4).
  - Other metrics: `This period` and `Period before`.
- **Note** (14px `muted`): `{partial-bucket note}Drag across the chart to zoom into those dates.`

**Drag to zoom.** Mouse-down on one bucket and drag to another; the selection is shaded `pos` at 8% opacity. On release
over a different bucket, set **custom dates** from the first selected bucket’s `start` to the last selected bucket’s
`end`. That clears the preset, updates the URL and reloads. In Plotly: `dragmode='select'` and
`st.plotly_chart(..., on_select="rerun", selection_mode="box")`, then map the selected x range to buckets.

Before the daily series arrives, the chart area (300px) shows the loading text from §8.3.

---

## 12. What moved

A narrative card, generated by rules, with **no LLM**. The same component is reused by the Conversion section
(`What moved · conversion`) and the Tier 4 section (`What moved`).

### 12.1 Card layout

- Card padding 20px / 32px, gap 20px.
- H2 `What moved`, then an optional note (14px `muted`). On this tab the note is
  `The latest days are still settling; counts can move about 5% as attribution completes.` when the range isn’t settled
  (§16.1).
- **Empty:** `No new workspaces in either period.` (15px `muted`).
- **Drivers:** from `lg`, two independent columns with 32px column gap. Items 1, 3, 5… go left and 2, 4, 6… go right;
  stack each column with a 20px gap so a short block never leaves a hole beside a tall one. Below `lg`, one column.
  - A driver is either a **paragraph** (15px, relaxed line height) or a **block**:
    - a lead line;
    - bullets with a `•` in `faint`, 4px apart;
    - an optional note in 14px `muted`.
- **Emerging signals** (only if any): a 1px top border, the eyebrow `Emerging signals`, then `•` bullets.
- **Anomalies** (only if any): a rounded 12px box, padding 16px, `amberBg` / `amberInk`, the eyebrow `Anomalies`, then
  one line each.
- **All metrics** (collapsed `<details>`, 14px `muted`), summary `All metrics vs the period before`. It holds the
  headline lines as `•` bullets (15px `ink`).

### 12.2 Inline runs

The text is made of runs:
- plain text;
- **bold**;
- a **name**: weight 500, `ink`;
- a **change** (below).

**Change.** A colored arrow and a positive magnitude in mono, no wrap. Units:
- `pct`: relative; `12%`, with 1 dp below 10%;
- `pp`: `1.2pp`;
- `abs`: thousands separators.

The arrow is `▲` up / `▼` down. It is colored `#1F8A4C` when the move is good and `#C4462B` when bad; “good” defaults
to up. Flat (|pp| < 0.05, |pct| < 0.005, or abs = 0) shows `— 0.0pp` / `— 0%` / `— 0` in `muted` mono. Null shows `–`
in `muted`.

### 12.3 Rules (shared engine, `lib/plg/insights.ts`)

- Three layers: the **headline** (aggregate) → **drivers** (contributors). The layers needn’t reconcile.
- **Direction-aligned drivers.** A segment that went down cites only items that went down. At most one opposite item
  may follow, as `Offsetting:`.
- Prose, no advice. Never “monitor”, “investigate”, “consider”…
- Optional sections are omitted entirely when nothing qualifies.

**`headlineLine(label, cur, prev, kind)`** → **`{label}`**`: {value}, {change} vs the period before`.
- Rates show `pct` with 1 dp below 10% and a pp change.
- When prev = 0 and cur > 0: `new (none in the period before)`.
- When prev is null: `– vs the period before`.

**`driverPara(metric, unit, total, items, {minVolume, noun})`** → a block.
- Items below `minVolume` in **both** periods are never cited.
- If the net is 0: lead **`{metric}`** ` flat at {cur} vs the period before`. If items moved both ways, append
  `, with a shift between them` and add two bullets: the biggest riser and the biggest faller.
- Otherwise the lead is **`{metric}`** `{change pct} · {up|down} {|net|} vs the period before`. If prev = 0 instead:
  **`{metric}`** ` · up {net} from none in the period before`.
- If any single item moved more than the net (a mix shift), append ` · items moved both ways by more than the net` and
  drop the “% of the net change” parts.
- Bullets: the top 3 same-direction movers by |Δ|:
  `{name} {+n unit} · {x}% of the net change`, then ` · {tag}` if the item has one. Use the singular unit for 1.
- Then at most one bullet `Offsetting: {name} {−n unit} · offsets {x}%`.

**`ratePara(label, num, den, minDen)`** → a paragraph.
- Null if either den is 0.
- `|Δpp| < 0.05` → **`{label}`** ` held at {rate}.`
- Else **`{label}`** `{change pp} · now {rate}: {num move} while {den move}.` A move reads:
  - `{noun} rose|fell {x}% ({prev} → {cur})`;
  - `{noun} held at {n}`;
  - `{noun} went from 0 to {n}`.
- If `den.cur < minDen`, append ` This period rests on {n} {den noun}, so a few people move the rate a lot.`

### 12.4 Workspaces “What moved” content

**Headline lines** (inside “All metrics”):
- `New workspaces`
- `High-quality trial users`
- `Tier 1–3 workspaces`

When the rates loaded, also:
- `Visitors`
- `Visit → HQ trial` (rate)
- `Activation rate` (rate)
- `Trial → paid` (rate)

**Drivers, in order:**
1. `driverPara('New workspaces', 'workspaces', total, channel groups, {noun: 'channel groups'})`.
2. `driverPara('By channel', …, every channel, {minVolume: 10})`, only if it has bullets. Its lead is replaced by
   **`By channel`**`, the biggest movers:`. Each channel carries its group label as a tag.
   - Channel `undefined` reads `No channel recorded`; `unattributable` reads `Unattributable`.
3. **MCP signups** by platform: `driverPara('MCP signups', 'workspaces', mcp total, platforms, {minVolume: 5})`. Unknown
   or empty platform → `Unknown platform`. If both shares exist, append to the lead:
   ` · {share, 1 dp}% of new workspaces ({change pp})`.
4. Rates, when both periods have them:
   - `ratePara('Visit → HQ trial', HQ as 'high-quality trials', visitors as 'visitors', 200)`
   - `ratePara('Activation rate', activated as 'activated workspaces', matured as 'workspaces with a full week', 50)`
   - `ratePara('Trial → paid', paid as 'paying workspaces', HQ as 'high-quality trials', 50)`

**Emerging signals:**
- Up to 3 channels, by current volume, with `cur ≥ 20` and (`prev = 0` or `cur ≥ 3×prev`):
  `{name} ({group}): {cur} new workspaces vs {prev}.` (or `, none the period before.`).
- Then MCP platforms with `cur ≥ 10` and `prev = 0`, until there are 4 items:
  `MCP · {platform}: {cur} new workspaces, the first in this comparison.`

**Anomalies:**
- If the classification-shift detector fired (§13.3):
  `High-quality share of non-personal workspaces moved {change pp} while non-personal volume held roughly flat: about {reclassified} workspaces look reclassified from high to low quality, so the HQ figures reflect a scoring change more than a change in signups.`
- If there were unattributable spikes (§16.1):
  `Unattributable signups spiked on {days, comma-joined ISO} (up to {max share, 0 dp}% of the day), which usually means session matching broke, so channel shares on those days are understated.`

---

## 13. Channels

### 13.1 Channel table: `New workspaces by channel and tier`

A card with padding 20px / 32px, gap 24px.
- H2: `New workspaces by channel and tier`
- Sub (16px `muted`): `Blended attribution, all new workspaces. Tier = SFDC Sales Tier of the customer domain.`

**In-card section bar** (§7.2):
- The label `CHANNEL GROUP` (12px uppercase mono `muted`, 0.12em).
- Chip `All`: on when nothing is selected; clicking it clears the selection.
- One chip per group present (`OAuth`, `Organic`, `Paid & Earned Campaigns`, `Unattributed`). These are **multi-select
  toggles**.
- Chip `Groups only` (tooltip `Show only the group rows`) hides child rows.
- Pushed right from `sm`: a segmented control with `Counts` and `% of row`.

**Table.** Min width 900px, 15px mono `ink`, scrolls horizontally on small screens. Columns:

| Column | Header | Notes |
|---|---|---|
| Channel | `Channel` | left-aligned; names in Plus Jakarta Sans |
| Selected | `Selected` | cur count |
| Prev | `Prev. period` (or `Last yr` when compare = previous_year) | hover shows `{header}: {n}` |
| Δ | `Δ` | `fmtSigned`, delta-colored; 0 shows `0` |
| % | `%` | `fmtPctSigned`, delta-colored |
| Tier 1 … Tier 4, Unmatched | `Tier 1`, `Tier 2`, `Tier 3`, `Tier 4`, `Unmatched` | cur counts, or `% of row` (count ÷ row cur, 0 dp). The `Unmatched` header has tooltip `Customer domain matches no SFDC account with a Sales Tier (mostly personal email)` |

Header cells: 12px uppercase, padding 16px 10px, `muted`, 0.12em.

**Rows:**
- **Group row:** bold, background `#F1F0EC`, label in Plus Jakarta Sans.
- **Child rows:** indented, with 32px left padding. Label in Plus Jakarta Sans, no wrap.
- **Total row:** bold, background `ink`, white text, and **deltas in white too**. Label `Total`, or
  `Total (selected groups)` when filtered. When filtered, the total is re-summed from the shown groups so the table adds
  up.
- All rows have padding 16px 10px.

**Grouping.**
- `BLENDED_ATTRIBUTION_CHANNEL_CATEGORY` → group (§17). Unknown categories fall to Unattributed, so totals always
  reconcile.
- Children are the channels (`ch`) in that group, sorted by cur desc, then prev desc, then label.
- Groups appear in the order OAuth, Organic, Paid & Earned Campaigns, Unattributed, and only if they have children.

**Channel display names:**
- `Marketing Content: Clay Education` → `Marketing Content: Clay Ed`
- `Paid Physical Format: Out of Home` → `Paid Physical: OOH`
- `undefined`, `null` or empty → `No channel recorded`
- `unattributable` → `Unattributable`

### 13.2 `MCP-sourced signups by platform`

A card with padding 20px / 40px, gap 24px. Header row (wraps, space between, baseline-aligned):
- left: H2 `MCP-sourced signups by platform`;
- right, 15px `muted`: `{share} of all workspaces`, then `, up from {prevShare}` or `, down from {prevShare}` when both
  exist. Shares use `fmtPct(1)` in mono.

**Rows** (one per platform, gap 12px, 16px text), a 4-column grid:
- base: `minmax(96px,140px) 1fr 64px 48px`;
- `sm`: `160px 1fr 72px 56px`.

| Column | Content |
|---|---|
| 1 | platform name, truncated |
| 2 | bar: 18px tall, radius 6px, track `#F1F0EC`, fill `pos`, width `max(0.6%, cur ÷ maxCur)` |
| 3 | cur, mono, right-aligned |
| 4 | Δ vs prev, `fmtSigned`, delta-colored |

- Platform = `MCP_SOURCE` with any `OAuth: MCP: ` prefix stripped; empty / `undefined` / `null` → `Unknown platform`.
- Sorted by cur desc, then name.
- `share = mcpTotal ÷ all new workspaces`.
- Empty: `No MCP signups in this range.`

### 13.3 `Domain quality mix`

A card with padding 20px / 40px, gap 24px.
- H2 `Domain quality mix`.
- On the right, an amber pill `Likely classification shift` when the detector fired. Its tooltip:
  `Non-personal volume is roughly flat but the HQ/Low-Q split moved sharply. Confirm with data-eng before interpreting HQ share.`

**Table** (16px). Header (12px uppercase mono `muted`): `Domain type`, `Selected`, `Δ`, `%`. Rows have 16px vertical
padding:
- `Personal`
- `Non-personal: high quality`
- `Non-personal: low quality`
- `Spam`
- `Not available`: only if cur ≥ **5**

**Share tiles** (2 columns from `sm`, gap 16px; radius 18px, `tile` background, padding 20px / 24px):

| Tile | Value | Line | Tooltip |
|---|---|---|---|
| `HQ share` | HQ ÷ all, 32px mono | `vs {prev} · {±pp}` | the independent check (below) |
| `Low-quality share` | low-quality ÷ all | `vs {prev} · {±pp}` | — |

The low-quality tile’s pp delta color is **inverted**: up is bad.

The HQ tile’s tooltip reads:

`Independent check (CUSTOMERS.CUSTOMER_DOMAIN_SEGMENT): non-personal {n} vs {prev} ({±Δ}). Quality-scored non-personal: {hq+lowq} vs {prev}. If CUSTOMERS non-personal is flat but HQ moved, it is a classification shift.`

If the check didn’t load: `Independent CUSTOMERS domain check not loaded for this range.`

**Footnote** (13px `muted`):

`Shares are of all new workspaces. Shift detector fires when HQ share of non-personal moves ≥15pp (now {±x.xpp}) or low-quality share of total exceeds 15%. Weekend HQ counts can lag 24–48h; don't react to a single weekend-day dip.`

**Classification-shift detector.**
- `hqNp = hq ÷ (hq + lowq)`, for cur and prev; `shiftPp = (hqNp − prevHqNp) × 100`.
- It fires if `|shiftPp| ≥ 15` **or** `lowq ÷ total > 0.15`.
- `reclassified = max(0, round(prevHqNp × (hq + lowq) − hq))`.

---

## 14. Conversion (CRO)

A section head (§4):
- id `ws-cro`
- eyebrow `Conversion rate optimization`
- title `Conversion`
- sub `New visitors to workspace and CTA clicks, by landing page, channel and device.`

Body: column, gap 24px / 32px. The whole body fades to 0.55 while its data is stale.

### 14.0 Definitions (Q3 and Q4, A.4 and A.5)

| Term | Definition |
|---|---|
| **Entry session** | a cookie’s **first-ever** session: `MARKETING_WEBSITE_SESSIONS.SESSION_ASC_RANKER = 1`, by session start date |
| **Likely bot** | the IP is crawler-flagged (`MARKETING_IP_CRAWLER_CLASSIFICATION.BINARY_BOT_EXCLUSION = 1`, joined on IP address) **and** the user id is missing or not numeric (contains a letter) |
| **New visitor** | an entry session with `WORKSPACE_STATUS = 'no existing workspace'` that is not a likely bot |
| **Page type** | the session’s entry page grouped by the rules in A.9. The path is lower-cased with locale prefixes `/fr /en /es /de` stripped; the host comes from the session URL; the site is `SESSIONS.SITE` |
| **Workspaces** | the attribution model as is: `FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` with `ATTRIBUTION_WINDOW = 'unbounded'` and `first_touch`, counted by `WORKSPACE_CREATED_AT_UTC` date, attached to the landing page, channel, device and country of their attributed `SESSION_ID`. With no session in the sessions table (MCP / CLI sign-ups, survey-only, unattributable): page type `No attributed session`, channel `No session`, device / country `Unknown`, path `(no session)` |
| **New customers** | the same model’s rows with `BINARY_CONVERTED_CUSTOMER = 1`, counted by `FIRST_INVOICE_UTC` date, on the same session’s landing page |
| **Tier 1–3 workspaces** | of those workspaces, non-personal domain and Salesforce tier 1–3 (the tier rule) |
| **CTA clickers** | new visitors with a `CONVERSION_BUTTON_CLICKED` row for the same anonymous id from **1 minute before** to **24 hours after** the session start. `BUTTON_TYPE` `Self-serve` → self-serve, `Contact Form` → demo |
| **Zone** | from `ELEMENT_LOCATION`: `pricing` → Pricing plan cards; empty → Not tagged; `navbar` → Navbar; contains `hero` → Hero; contains `footer`, or `cta_section` → Footer; starts with `homepage` → Page body; else Other |
| **Device** | `PLATFORM`: Windows; macOS (`macOS` or `Mac OS X`); Linux; Mobile (iOS / Android); empty → Unknown; else Other |
| **Country** | the IP country of the first session (for workspaces: of the attributed session). Per range, keep the top **12** by new visitors + workspaces; the rest go to `Other` |

**Note.** New visitors are counted by first-visit date and workspaces by created date. “Workspaces per new visitor”
therefore compares the same period’s two counts, not one cohort’s journey.

**Metrics** (a segment = any cut, for cur or prev):

| Metric | Formula |
|---|---|
| `convRate` | workspaces ÷ new visitors |
| `ctr` | CTA clickers ÷ new visitors |
| `demoShare` | demo clickers ÷ (demo + self-serve clickers) |
| `botShare` | bots ÷ entry sessions |
| `tierShare` | Tier 1–3 workspaces ÷ workspaces |
| `conv1d` | new visitors whose first session created a workspace within 24 hours (the attributed session is that session, created ≥ 1 minute before and < 1 day after the session start) ÷ new visitors. Trend only |

### 14.1 Page-type section bar (full width, sticky, §7.2)

It drives **every** card in the Conversion section: tiles, What moved, trend, by-channel, by-device / country, entry
pages and CTA zones. The **By page type** table is the exception: it always lists every type.

From left to right:
- The label `PAGE TYPE` (12px uppercase mono `muted`, 0.12em).
- Chip `All pages`: on when nothing is selected; clears the selection.
- Quick chips `Homepage`, `Pricing`, `Blog`, `University`, `Dossier`. Each is on when the selection is exactly that
  type, and clicking it **replaces** the selection with that one type.
- MultiSelect `All page types` (§2.4). It lists every page type that has new visitors in cur, in the canonical order
  (A.9), each with its cur new-visitor count.
- From `sm`, pushed right (13px `muted`): `Showing **{scope}**`. Scope is:
  - `All pages`;
  - the selected types joined by ` + ` when there are 3 or fewer;
  - otherwise `{n} page types`.

### 14.2 Tiles

**Grid:** 1 column; `sm` 2; `xl` 5. Gap 16px. Tiles: radius 22px, padding 20px, gap 8px, value 34px mono, line 14px.
A “pp line” is a pp change (delta-colored, `+0.0pp` when below 0.05pp) followed by ` vs period before ({prev rate, 1 dp})`
in `muted`; the Demo and Bot tiles show the pp change alone.

| Tile | Value | Line | ⓘ |
|---|---|---|---|
| `New visitors` | cur new visitors | `{Δ%}` ` vs period before` | `First-ever sessions from people with no workspace yet, by the page type they entered on.` Source: `MARKETING_WEBSITE_SESSIONS`. Note: `Likely bots (crawler IP, no Clay user id) are left out.` |
| `Workspaces per new visitor` | convRate (1 dp) | `{n} workspaces · {pp} vs period before ({prev})` | `Workspaces created in the period ÷ new visitors in the period. Workspaces are the attribution model’s, by the landing page of their first-touch session.` Source: `FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION (unbounded) · MARKETING_WEBSITE_SESSIONS`. Note: `Two counts from the same dates, not one cohort: a workspace’s first visit can be older.` |
| `CTA click-through` | ctr (1 dp) | `{n} clickers · {pp} vs period before ({prev})` | — |
| `Demo share of CTA clicks` | demoShare (0 dp) | `{demo} demo · {self-serve} self-serve · {pp}` | `Demo clickers ÷ demo plus self-serve clickers.` Source: `CONVERSION_BUTTON_CLICKED · button type` |
| `Likely-bot share` | botShare (0 dp), value in **muted** | `{bots} of {entries} entries · {pp}` | `Share of first-ever sessions flagged as likely bots and excluded from every other number here.` Source: `MARKETING_IP_CRAWLER_CLASSIFICATION` |

### 14.3 What moved · conversion

The §12 card titled `What moved · conversion`, for the current selection.

- **Empty:** `No new visitors in either period.`
- **Drivers:**
  1. `driverPara('Workspaces (attribution model)', 'workspaces', …, by page type, {minVolume: 10, noun: 'page types'})`
  2. `driverPara('New visitors', 'visitors', …, by page type, {minVolume: 100})`
  3. `ratePara('Workspaces per new visitor', workspaces as 'workspaces', new visitors as 'new visitors', 500)`
  4. `ratePara('CTA click-through', clickers as 'clickers', new visitors as 'new visitors', 500)`
  5. When `|Δ demoShare| ≥ 0.02`:
     **`CTA mix`** `{change pp} · demo is now {x}% of CTA clickers ({demo} demo vs {ss} self-serve).`
- **Emerging:** up to 3 entry pages, in new-visitor order, with `newVisitors ≥ 200`, `workspaces ≥ 20` and a rate that
  is new or at least doubled (prev visitors < 50, or rate ≥ 2× prev):
  `{page}: {n} new visitors converting at {x.x}%` + ` (was {y.y}%)` (when prev visitors ≥ 50) + `.`
- **Anomalies:**
  - Bot share moved ≥ 10pp:
    `Likely-bot share of entry sessions moved {change pp, up = bad} to {x}%. Bots are excluded from new visitors, but a swing this size usually means some unflagged bot traffic is still in the denominator.`
  - Each device with ≥ 200 new visitors and 0 workspaces (up to 3 anomalies in total):
    `{device}: {n} new visitors and no attributed workspaces. Either signup is broken there or the attribution model can't link these visitors to a workspace.`
  - `Not found (404)` with ≥ 500 new visitors:
    `Not found (404): {n} new visitors landed on a missing page this period. Broken inbound links are a direct conversion leak.`

### 14.4 `Page types over time` (trend)

A card with padding 20px / 32px.
- H2 `Page types over time`.
- A metric select on the right. **Default `New workspaces`.**

| Metric | Value | Format |
|---|---|---|
| New workspaces | workspaces | int |
| New customers | customers | int |
| Visits (first sessions, bots excluded) | entries − bots | int |
| New visitors | new visitors | int |
| Workspaces per new visitor | convRate | 1 dp % |
| Workspace 1-day conversion rate | conv1d | **2 dp** % |
| CTA click-through | ctr | 1 dp % |
| Demo share of CTA clickers | demoShare | 0 dp % |

**Series.**
- One line per selected page type, up to 6. With no selection, only **Homepage**.
- Colors in order: `#2F5BEA, #C2410C, #1F8A4C, #7C3AED, #B45309, #0E7490`.
- With **exactly one** type selected, add a dashed comparison line (`#9A968E`, 2px, dash 5 4) named
  `{type}, comparison period`. It is aligned day by day: day k of the comparison goes in the same bucket as day k of
  the current range.
- Buckets follow the filter grain, from `start` to `end`. Partial weeks or months are kept and flagged.

**Closed window.** The CTA metrics (`ctr`, `demo`) and `conv1d` count only days whose 24-hour window has closed, i.e.
days ≤ `dataEnd − 1`.

**Description** (15px `muted`), assembled from these parts:
1. A selection note:
   - no selection: `Homepage, the biggest entry point; pick page types in the bar above to compare others. `
   - more than 6 selected: `The first 6 selected page types. `
2. `{Daily|Weekly (Mon–Sun)|Monthly}, {Nov 12 – Nov 25}`
3. A comparison clause:
   - exactly one type: `; the dashed line is {Oct 29 – Nov 11}, lined up day by day`
   - otherwise: `; pick a single page type to see the comparison period`
4. `. `
5. If there are partial buckets: `Hollow dots are part periods ({spans}), so their counts cover fewer days. `
6. If the metric is windowed: `This metric needs a closed 24-hour window, so it counts days through {Mon D}. `
7. Always:
   `Workspaces by created day, new customers by first-invoice day, visitors by first-visit day. 1-day conversion rate: new visitors whose first session created a workspace within 24 hours, by first-visit day, so it doesn’t mix cohorts like workspaces per new visitor does.`

**Chart.**
- Height 320px; margins 16 / 16 / 0 / 0; gridlines `#E7E5E0`, horizontal only.
- Monotone lines, 2px, connecting gaps.
- Partial buckets get a hollow dot: r = 4, white fill, line-colored stroke 2px. Other points get no dot, unless there
  are ≤ 2 points, in which case all points get dots.
- Legend shown.
- X ticks: the bucket’s first day `Nov 12`, or `Dec 26` (`Mon YY`) for months. Y ticks use the metric formatter.
- Tooltip label: `{span}` + ` ({days} of 7 days)` for a partial week, or ` ({days} of the month’s days)` for a partial
  month; + ` vs {comparison span}` when there is a comparison.
- **Detection-change marker.** If the data spans **2026-09-15**, draw a vertical dashed reference line (`faint`, dash
  2 3) at that bucket, labelled `Workspace detection change` (11px `muted`, inside top right), and add a footnote:
  `On Sep 15 prior-workspace detection widened, so more first-time visitors count as existing users and the new-visitor denominator shrinks from then on.`

**States:**
- Loading: `Loading the trend…`
- No rows: `No data for these page types and dates.`
- `conv1d` with no data: `The 1-day conversion rate isn’t in this saved copy yet; it arrives with the next daily refresh (or connect Clay Sigma to load it now).`
  In the new stack, just show the rate.

### 14.5 Segment tables (shared component)

Used for **By page type**, **By channel**, **By device / By country** and **Top entry pages**.

- Card padding 20px / 32px, gap 16px.
- Header: H2 and sub (15px `muted`), an optional switcher on the right, and an optional grey note box below.
- The table sits in a 1px bordered, rounded 12px, scrollable box. The header row is **sticky inside the box** with a
  white background.
- Min width 1180px (full) or 980px (compact).

**Columns**, all sortable unless marked:

| Header | Value | Full | Compact | Header tooltip |
|---|---|---|---|---|
| (label) | name; entry pages in mono | ✓ | ✓ | |
| `Type` (entry pages only, not sortable) | page type, 13px `muted` | ✓ | | |
| `New visitors` | int | ✓ | ✓ | |
| `Δ` | Δ% vs prev, 0 dp, delta-colored | ✓ | ✓ | `New visitors: change vs the period before` |
| `Share` (not sortable) | of the table’s total new visitors, 1 dp, `muted` | ✓ | | |
| `Workspaces` | int | ✓ | ✓ | `Workspaces created in the period whose first-touch session (blended attribution model, unbounded window) landed here` |
| `Δ` | Δ% | ✓ | ✓ | `Workspaces: change vs the period before` |
| `New customers` | int | ✓ | ✓ | `Workspaces whose first invoice is in the period (blended attribution model, unbounded window), by their first-touch landing page` |
| `Δ` | Δ% | ✓ | ✓ | `New customers: change vs the period before` |
| `WS / visitor` | convRate, 1 dp | ✓ | ✓ | `Workspaces ÷ new visitors, both in the period` |
| `Δ` | pp, flat below 0.05 | ✓ | ✓ | `Change in workspaces per new visitor vs the period before, in percentage points` |
| `Tier 1–3 share` | tierShare, 0 dp; hover `{t13} of {ws} workspaces` | ✓ | ✓ | `Of these workspaces, the share on a non-personal email domain whose Salesforce account is Tier 1, 2 or 3. Sort by it to find pages that convert high-quality signups.` |
| `CTA CTR` | ctr, 1 dp | ✓ | ✓ | |
| `Demo share` | demoShare, 0 dp | ✓ | | |

**Sorting.**
- The header button reads the label + `↑` or `↓` when active, `↕` at 35% opacity otherwise. The active header is `ink`,
  the rest `muted`.
- The first click sorts numbers descending and the label ascending; the next click flips it.
- Nulls sort last in either direction. The “Other pages” rest row is always last.
- Default sort: new visitors desc. For entry pages with a page-type selection: workspaces desc.

**Rows.** Padding 10px 12px, 1px bottom rule.

### 14.6 The four tables

**By page type** (full).
- Sub: `Where new visitors first land. Click a row to add it to the filter.`
- Every page type, always unfiltered. Sorted by new visitors desc, ties in canonical order.
- **Rows are clickable**: a click toggles the type in the section filter. Each label is prefixed `● ` (selected, `ink`)
  or `○ ` (`faint`); selected rows have background `#E8F6F8`; hover is `#FAF9F6`.
- Ends with a total row (background `#F7F6F2`, weight 600) labelled `All page types`, Share `100%`.

**By channel** (compact).
- Sub: `Channel of the first session · {scope}.`
- Channel = `SESSIONS.CHANNEL` (empty → `Unknown`); workspaces without a session → `No session`.

**By device / By country** (compact). A `Device | Country` segmented switch on the right; the title, label header and
sub switch with it.
- Device sub: `Operating system of the first session · {scope}.`
- Country sub: `IP country of the first session (workspaces: of their attributed session); each period’s top 12, the rest in Other · {scope}.`

From `2xl`, By channel and By device / country sit side by side, with a gap of 24px / 32px.

**Top entry pages** (full).
- Sub:
  `The 40 entry pages with the most new visitors, plus each page type’s top 10 by new visitors and top 5 by workspaces; every other page is summed in the last row, so the table adds up to {the whole site | the selected page types} · {scope}. Export all pages for the full list.`
  When types are selected, add ` Sorted by workspaces.`
- Rows are the kept paths for the selected types. Labels:
  - clay.com paths as is (`/pricing`);
  - other sites by where they live: `marketplace.clay.com/...`, `clay.com/...` (Ploy guides),
    `university.clay.com/...`, `app.clay.com/signup...`;
  - otherwise `site:path`.
- A **rest row**, italic `muted`, background `#FAF9F6`, always last:
  `Other {Type }pages ({n} pages, {m} with a workspace)`. The type name is included only when exactly one type is
  selected.
- With a type selection, add a total row: `All {Type} pages` for one type, `Selected page types` for several.
- The box has a max height of 620px. It shows the top 25 rows plus the rest row; a button below toggles
  `Show all {n}` / `Show top 25`.
- **Spread note** (grey box), when types are selected:
  - if ≥ 10 pages have a workspace and the top page has < 10% of them:
    **`Long tail:`** `{ws} workspaces came from {pages} different pages, and no page brought more than {top}. No single page drives it; judge the page type as a whole.`
  - else: **`{ws} workspaces`** ` from {pages} {page|pages}; the top page brought {top} ({share, 0 dp}).`
- **Export button** (top right of the card): `Export all pages (CSV)`.
  - A rounded-full ink button; grey `#EFEEEA` / `faint` when unavailable.
  - Tooltip: `Every {selected-type }entry page with current and previous period numbers, not just the top rows`.
  - On click: `Exporting…`, a message `Querying every entry page… this can take up to a minute.`, then it runs A.6 for
    the selected types.
  - Download file name: `entry-pages-{slug}-{curStart}_{curEnd}.csv`. The slug is the selected types lower-cased and
    hyphenated, joined by `+`, or `all-pages`.
  - CSV columns:
    `entry_page,page_type,path_key,new_visitors,new_visitors_prev,workspaces,workspaces_prev,new_customers,new_customers_prev,ws_per_visitor,ws_per_visitor_prev,tier1_3_workspaces,tier1_3_share,cta_clickers,cta_ctr,demo_clickers,self_serve_clickers`.
    Ratios have 4 decimals, empty when the denominator is 0.
  - Done: `Downloaded {n} pages.` Cap the result at 9,999 rows. If it hits the cap, append
    ` — capped at Sigma’s row limit (sorted by workspaces, then new visitors); pick fewer page types for the rest`. In
    the new stack the cap is optional.
  - Failure (in `neg`): `Export failed: {message}.`

### 14.7 `CTA clicks by page zone`

A card. H2 `CTA clicks by page zone`. Sub:

`Conversion-button clicks by new visitors within a day of their first visit, by where the button sits · {scope}.`

When filtered, append ` The self-serve and demo split is shown for all pages only.`

The table has min width 640px, with columns:
- `Zone`
- `Clicks`
- `Share`: of the total clicks, 1 dp, `muted`
- `Change`: Δ% of clicks, 0 dp, delta-colored
- `Self-serve` and `Demo`: click counts, **only when unfiltered**

Zone labels: `Hero`, `Navbar`, `Page body`, `Footer`, `Pricing plan cards`, `Not tagged`, `Other`. Sort by clicks desc.

Empty: `No CTA clicks for this selection.`

---

## 15. Tier 4 hand-raisers

A section head:
- id `ws-tier4`
- eyebrow `SLG · Tier 4 hand-raisers`
- title `Tier 4 hand-raisers`
- sub `Tier 4 accounts don’t get an SDR demo. Where they go next, and who to nurture.`

Body: column, gap 24px / 32px; it fades while stale.

### 15.0 Definitions (Q5, A.7)

The cohort is Salesforce accounts with an **SLG touchpoint** (`INT_SLG_TOUCHPOINT_FUNNEL_DETAIL`) dated in the range
**while the account was Tier 4**:
- `ACCOUNT_SALES_TIER = 'Tier 4'`: the point-in-time tier, from snapshots that start around Feb 2026;
- `ACCOUNT_ID` not null;
- aggregator accounts excluded (`ACCOUNT_IS_AGGREGATOR`).

Tier 4 never counts as an MQAL, so these accounts get no SDR demo. Outcomes are **as of today**, so older cohorts have
had longer to move.

| Step | Definition |
|---|---|
| Tier 4 accounts raising a hand | distinct accounts with such a touchpoint in the range |
| Have a workspace | a work-domain workspace (`CUSTOMERS.CUSTOMER_DOMAIN_SEGMENT = 'other'`, domain contains a dot, not `clay.com` / `clay.run` / `clayhq.com`) on the account domain, created any time |
| Created a workspace after | the latest workspace on the domain was created on or after the account’s **first** Tier 4 touchpoint in the range |
| Activated | a workspace on the domain has `FIRST_ACTIVATION_UTC` |
| Paying now | a workspace on the domain has `FIRST_INVOICE_UTC` and `BINARY_CURRENT_CUSTOMER = 1` |
| Moved up to Tier 1–3 | `ACCOUNT_SALES_TIER_CURRENT` ∈ Tier 1–3 today |
| Reached S2 | a new-business opp on the account (`INT_OPPORTUNITY_SOURCE_TOUCHPOINT_MAP`, `IS_NEW_BUSINESS_OPPORTUNITY = 'yes'`, `IS_S2_OPP = 1`) whose latest S2 entry is on or after that first touchpoint, sourced or not |

Rates are a share of the accounts. Monthly cohorts are fixed months by each account’s first Tier 4 touchpoint since
**2026-04-01**. They don’t change with the filter.

### 15.1 Tiles

**Grid:** 1 column; `sm` 2; `xl` 4. Gap 16px. Tiles: radius 22px, padding 24px, gap 12px, value 40px mono, line 15px.
Rates use 1 dp below 10%, else 0 dp. Each pp line reads `{±pp}` (delta-colored) ` vs period before ({prev rate})` in
`muted`.

| Tile | Value | Line | ⓘ |
|---|---|---|---|
| `Tier 4 accounts raising a hand` | accounts | `{Δ%}` ` vs period before ({prev})` | `Salesforce accounts with a sales touchpoint (demo form, webinar, event…) while Tier 4. Tier 4 is never an MQAL, so no SDR demo.` Source: `INT_SLG_TOUCHPOINT_FUNNEL_DETAIL`. Note: `Aggregator domains (gmail.com etc.) left out.` |
| `Created a workspace after` | newWs ÷ accounts | `{n} accounts · {pp line}` | `Accounts where a work-domain workspace was created on or after their first Tier 4 touchpoint in the range.` Source: `CUSTOMERS · domain match` |
| `Paying now` | paying ÷ accounts | `{n} accounts · {pp line}` | `Accounts with a paying self-serve workspace on their domain today.` Source: `CUSTOMERS` |
| `Moved up to Tier 1–3` | retiered ÷ accounts (**1 dp**) | `{n} accounts · {s2} reached S2`, line break, `{pp line}` | `Accounts that are Tier 1–3 in Salesforce today, so a rep can work them.` Note: `Reached S2 = any new-business S2 on the account after the touchpoint.` |

### 15.2 What moved (Tier 4)

The §12 card (title `What moved`).

- **Empty:** `No Tier 4 hand-raisers in this period.`
- **Drivers:**
  1. `driverPara('Tier 4 accounts raising a hand', 'accounts', …, by touchpoint type, {minVolume: 10})`
  2. `ratePara('Created a workspace after', newWs as 'accounts with a new workspace', accounts, 50)`
  3. `ratePara('Paying', paying as 'paying accounts', …, 50)`
  4. `ratePara('Re-tiered to Tier 1–3', retiered as 're-tiered accounts', …, 50)`
- **Emerging**, from the account list:
  - **`{n} accounts`** ` still at Tier 4 look mis-tiered (200+ employees or $10K+ self-serve ARR), led by {name}, {name}, {name}.`
  - **`{n} accounts`** ` on the list are VC-backed in the portfolio scrape` + ` ({k} backed by a partner firm)` + either
    `; {e} are Seed or Series A and not paying, so they fit the startup offer.` or `.`

    This needs the portfolio data (§15.6). Omit it if that data isn’t available yet.

### 15.3 `Where they went`

A card. H2 `Where they went`. Sub:

`The period’s Tier 4 hand-raisers and where they are today, as a share of the accounts. Outcomes are as of today, so the period before has had longer to move.`

Table, min width 720px, columns `Step`, `This period`, `Share`, `Period before`, `Share`, `Change`. One row per step, in
the §15.0 order:
- The Step cell has the label (semibold) above a 13px `muted` definition:

  | Step | Definition shown |
  |---|---|
  | Tier 4 accounts raising a hand | `Accounts with an SLG touchpoint while Tier 4 (demo form, webinar, event, contact form…)` |
  | Have a workspace | `A work-domain workspace on the account’s domain, created any time` |
  | Created a workspace after | `A workspace created on or after the account’s first Tier 4 touchpoint in the period` |
  | Activated | `A workspace on the domain has been activated` |
  | Paying now | `A workspace on the domain has invoiced and is a current customer` |
  | Moved up to Tier 1–3 | `The Salesforce account is Tier 1–3 today` |
  | Reached S2 | `A new-business opportunity on the account entered S2 after the touchpoint (sourced or not)` |

- The first row has no shares, and its Change is the Δ% of accounts.
- Other rows: shares of the accounts, and Change in pp (delta-colored).
- The period-before columns are `muted`.

### 15.4 `How they raised a hand`

H2. Sub: `Tier 4 accounts by touchpoint type. An account can appear under more than one type.`

Table, min width 460px, columns `Touchpoint`, `Accounts`, `Before` (`muted`), `Change` (Δ%). Touchpoint =
`TOUCHPOINT_TYPE_REPORTING` (null → `Other`). Sort by cur accounts desc.

From `xl`, this card and **Monthly cohorts** sit side by side.

### 15.5 `Monthly cohorts`

H2. Sub:

`Accounts by the month of their first Tier 4 touchpoint since Apr 26, and the share that has moved since. Fixed months, so they don’t change with the date filter.`

Table, min width 520px, columns:

| Column | Content |
|---|---|
| `Month` | `Apr 26` (`Mon YY`) |
| `Accounts` | cohort size |
| `New ws` | share; hover `{n} accounts` |
| `Paying` | share; hover `{n} accounts` |
| `Tier 1–3` | share; hover `{n} accounts` |
| `S2` | share, always 1 dp; hover `{n} accounts` |

Shares use 1 dp below 10%, else 0 dp (except S2).

### 15.6 `Tier 4 accounts to nurture` (Q6, A.8)

H2 `Tier 4 accounts to nurture`. Sub:

`Accounts still Tier 4 with a touchpoint in the last 180 days, top 400 by score. Each gets one PLG nurture path.`

**Export CSV button** (top right, ink pill; grey when the list is empty). Tooltip `Download these {n} accounts as CSV`.
It downloads the **currently filtered** list as `tier4-{all|path-slug}.csv` with these columns, in order:

| Column | Column | Column |
|---|---|---|
| Account | Domain | Salesforce account id |
| Employees | Industry | Region |
| Touchpoints (180d) | Last touchpoint | Last touchpoint type |
| Demo or contact form | Workspaces | Activated |
| Paying | Self-serve ARR | Plan |
| Active days (28d) | Investors (portfolio scrape) | Partner firm |
| Stage | Last round | Total funding |
| Score | Nurture path | |

Yes / no fields are `yes` / `no`; investors are joined with `; `. Company-level fields only, **never contacts**. If the
export fails: `Export was cancelled or isn’t available here.`

**Nurture path cards** (grid: 1 column; `sm` 2; `xl` 3; `2xl` 6; gap 8px). One per path.
- Each card: rounded 16px, padding 12px, `tile` background. When active: `#E8F6F8` background and 1px `#9ED6DE` border.
- Contents, stacked:
  - top row: the path name (14px semibold) and its count (mono) on the right;
  - the rule (12px `muted`);
  - the play (12px `ink`).
- Clicking a card toggles that path’s filter.

| Path | Rule | Play |
|---|---|---|
| Re-tier review | `200+ employees, or $10K+ self-serve ARR` | `Likely mis-tiered: ask RevOps to review the tier before nurturing` |
| Startup offer | `VC-backed Seed or Series A in the portfolio scrape, not paying` | `Startup program offer, through the backing firm where it’s a partner` |
| Grow paid plan | `Already paying (self-serve plan)` | `Expansion: usage and credit-pacing plays toward a bigger plan or more seats` |
| Free to paid | `Activated (using Clay), still on the free plan` | `First purchase: upgrade prompts tied to what they’ve already built` |
| Activation nurture | `Workspace, not activated` | `Onboarding: first table, first enrichment` |
| Trial invite | `No workspace on their domain` | `Invite to start a workspace from the content they engaged with` |

**Path assignment** (first match wins):
1. employees ≥ 200 or ARR ≥ $10,000 → Re-tier review
2. not paying and the portfolio stage matches `^(seed|series a)\b` (case-insensitive) → Startup offer
3. paying → Grow paid plan
4. activated → Free to paid
5. has a workspace → Activation nurture
6. otherwise → Trial invite

**In-card section bar:**
- Chip `All paths`.
- One chip per path, `{path} {count}` (the count at 60% opacity). Each toggles that path.
- A region select (`All regions` + the distinct regions), shown only when there are 2 or more regions.
- Chip `VC-backed only` (tooltip `{n} accounts matched the portfolio scrape`), shown only when portfolio data is present.
- A search input, placeholder `Search account, domain or industry`: rounded-full, 13px, full width on mobile and 260px
  from `sm`. It does a case-insensitive contains-match on name, domain or industry.
- Pushed right: `{n} accounts` (13px `muted`).

**Table.**
- A scrollable box, max height 640px, rounded 12px with a 1px border, sticky white header, min width 1280px, 14px.
- **Sortable** headers (same as §14.5): Account (asc on first click), Employees, Touchpoints, Last, Active 28d, ARR,
  Score. Default: score desc.

| Header | Cell |
|---|---|
| `Account` | name (weight 500) above the domain (12px `muted`) |
| `Employees` | int, mono |
| `Industry · region` (not sortable) | industry (or `–`) above the region (12px `muted`) |
| `Investors · stage` (not sortable; header tooltip `From the portfolio scrape, matched on domain`) | up to 2 firms + `+N` (hover shows all), with a `Partner` badge (11px, `#E6EEFF` / `#1E3A8A`) when any is partnered. Below: `{stage} · last round {YYYY-MM} · {usd(funding)}` (12px `muted`) or `–` |
| `Touchpoints` | int + a `pos` ` ●` when a demo / contact form was filled (tooltip `Filled in a demo or contact-sales form`) |
| `Last` | date (mono) above the last touchpoint type (12px `muted`) |
| `Product` (not sortable) | `{n} workspace(s)` or `No workspace`, above `Paying · {plan}` / `Activated, not paying` / `Not activated` |
| `Active 28d` | days active in the last 28 (or `–` without a workspace) |
| `ARR` | `usd(arr)` or `–` |
| `Score` | int; hover `Size {s} + intent {i} + product {p}` |
| `Path` | nurture path |

**Footnote** (13px `muted`):

`Score (0–100): **size** up to 30 (200+ employees 30, 50–199 22, 20–49 14, 10–19 8); **intent** 20 for a demo or contact-sales form, plus 10 for 3+ touchpoints (5 for 2); **product** 15 for an activated workspace, 10 for 5+ active days in the last 28, 10 for paying. Hover a score for its parts. Paths are checked in order: re-tier review (200+ employees or $10K+ ARR) first, then expansion, upgrade, activation, trial invite.`

**Score, as computed in SQL.**
- **Size:** employees ≥ 200 → 30; ≥ 50 → 22; ≥ 20 → 14; ≥ 10 → 8; else 3.
- **Intent:** a demo form (`TOUCHPOINT_TYPE` ∈ `Demo Form Fill`, `Contact Us Form Fill`, `Paid Ads Demo Form Fill`) → 20;
  plus 10 for ≥ 3 touchpoints or 5 for exactly 2.
- **Product:** activated → 15; ≥ 5 active days in 28 → 10; paying → 10.

The list keeps accounts whose **current** tier is still Tier 4, ordered by score desc, then employees desc (nulls
last), then last touchpoint desc, limit 400.

**Portfolio enrichment (optional dependency).** Investors, partner flag, stage, last round and total funding come from
the VC / portfolio scrape, matched on a normalised domain (lower-case, no scheme, no `www.`, no path). Today it lives
in the dashboard’s own store; it moves with the Startup program / VC tab later. Until then, hide `VC-backed only`, show
`–` in Investors · stage, and skip the Startup offer path and its Emerging line.

---

## 16. Data quality strip and Sources panel

### 16.1 `Data quality`

A card with padding 24px / 32px, gap 16px. Title `Data quality` (16px bold). Then a list with a 10px gap; each row has
a 16px icon and 14px text:

| Icon | Meaning |
|---|---|
| ok | a green check |
| warn | an amber triangle |
| info | a grey “i” |

Rows, in order:
1. Unattributable spikes. A spike is a day in the last 7 days of data (`dataEnd − 6` → `dataEnd`, with n > 0) where
   `unattributable ÷ n > 12%`.
   - warn when there are spikes:
     `Unattributable spike (>12% of the day) on {Nov 12 (13.4%), …}. Usually a session-matching regression; check before reading channel mix.`
   - ok otherwise: `No unattributable spikes in the last 7 days of data (threshold 12% of a day).`
2. Known incidents whose dates fall in cur or prev (info), one per incident:
   `Known incident in range: {label} ({dates, fmtShort, comma-joined}).`
3. Reconciliation mismatches (warn): `Workspace-level totals differ from fct_plg_workspace_blended_attribution_metrics on {day (facts vs metrics), …}.`
   This is the last 5. It isn’t computed in the current Sigma version, so it is optional.
4. Last refresh failed (warn): `Last nightly refresh failed: {message}`. Optional.
5. Settling (info). Settled means `end ≤ today − 14`.
   - settled: `Selected dates are settled (closed 14+ days ago).`
   - not settled: `Selected dates are still settling: expect roughly −4–5% restatement over the next 1–2 weeks as spam / Clay-internal filtering catches up.`
6. Always (info): `Instagram, Facebook and TikTok in-app browsers strip referrers, so those numbers come from the HDYHAU survey and won't reconcile with first-touch session data.`

### 16.2 `Sources and SQL` (collapsed panel at the bottom)

A `<details>` element: rounded 16px, `tile` background, padding 16px 20px / 24px. Summary: `Sources and SQL` (15px
semibold). Inside:

**A sources table**, min width 640px, 14px, headers `DATA`, `SOURCE` (mono) and `NOTES` (`muted`):

| Data | Source | Notes |
|---|---|---|
| New workspaces, channel, quality, activation | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` | 90-day window, first-touch attribution; one row per workspace. Activation = golden table within 7 days, among workspaces 7+ days old |
| MCP-sourced signups | `DBT.PROD.CUSTOMERS` | BINARY_SOURCED_BY_MCP and MCP_SOURCE (the governed MCP flag), among new PLG workspaces |
| Latest complete day | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION_METRICS` | Day rows with CURRENT_TIME_PERIOD_FLAG = 0 |
| Workspace domain and first invoice | `DBT.PROD.CUSTOMERS` | Domain → Salesforce tier; FIRST_INVOICE_UTC for new paid (FIRST_GTM_MOTION = PLG) |
| Sales tier | `FIVETRAN.SALESFORCE.ACCOUNT` | Marketing Q4 Tier 1–3 tile rule: SALES_TIER_C by DOMAIN_C, live accounts, best tier per domain, personal emails excluded |
| Visitors | `DBT.PROD.MARKETING_PAGEVIEWS` | MBR definition (what the monthly report uses): distinct ANONYMOUS_ID on marketing_website + signup, excluding UTC and Asia/* time zones |
| Entry sessions, landing page, channel, device | `DBT.PROD.MARKETING_WEBSITE_SESSIONS` | First-ever session per cookie (SESSION_ASC_RANKER = 1); WORKSPACE_STATUS = no existing workspace |
| Bot filter | `DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION` | BINARY_BOT_EXCLUSION = 1 and no Clay (numeric) user id |
| Workspaces and new customers (CRO) | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` | ATTRIBUTION_WINDOW unbounded, first touch. Workspaces by WORKSPACE_CREATED_AT_UTC, new customers BINARY_CONVERTED_CUSTOMER = 1 by FIRST_INVOICE_UTC; landing page, channel and device from the attributed SESSION_ID |
| CTA clicks | `SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED` | BUTTON_TYPE Self-serve \| Contact Form; ELEMENT_LOCATION → zone; 1 minute before to 24 hours after |
| Tier 4 hand-raisers | `DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL` | SLG touchpoints where ACCOUNT_SALES_TIER (point-in-time) = Tier 4; aggregator accounts excluded |
| Re-tiered | `DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL` | ACCOUNT_SALES_TIER_CURRENT is Tier 1–3 today |
| Workspace, activation, paying, ARR, usage | `DBT.PROD.CUSTOMERS` | Work-domain workspaces (segment other) on the account domain; Clay’s own domains excluded |
| Reached S2 | `DBT.PROD.INT_OPPORTUNITY_SOURCE_TOUCHPOINT_MAP` | Any new-business opp on the account that entered S2 after the first Tier 4 touchpoint |

The “Latest complete day” row describes an older method. The data end now comes from Q0 (§9); reword the row to
match.

**Notes** (13px `muted`):
- `The dbt model DBT.PROD.CONVERSION_BUTTON_CLICKED is not in Sigma, so the page reads its Segment source (a pass-through view: same rows, about a day fresher).`
- `Point-in-time tiers come from Salesforce account snapshots that start around February 2026, so monthly cohorts start in April 2026.`

**Queries**: one block per query **actually run for the current filters**. Each block has:
- a label (14px semibold) with a `Copy` button on the right (rounded-full, white, 1px border, 13px; shows `Copied`
  after use);
- an optional note (13px `muted`);
- the SQL in a `<pre>`: white, 1px border, rounded 12px, 12px mono, max height 360px, scrolling.

| Label | Note |
|---|---|
| `Dashboard query (current filters)` | |
| `Latest complete day` | |
| `Daily series for the cumulative chart’s metric picker` | `Visits are daily unique visitors summed over days, so they run above the unique-visitor tile.` |
| `Conversion query (current filters)` | `Definitions from monty (Clay’s data analyst agent), growth-marketing landing-page playbook.` |
| `Conversion trend by page type (the selected dates and comparison period)` | |
| `Movement, touchpoint types, monthly cohorts (current filters)` | |
| `Accounts to nurture (last 180 days)` | `Company-level fields only; no contacts.` |

The current page has a `Snowflake | Sigma` dialect switch. In the new stack there is only Snowflake, so drop the
switch.

---

## 17. Configuration constants

Keep these in one config module. They are business decisions, reviewed in one place.

**Goal quarters.** There is one official goal: **new workspaces from Tier 1–3 accounts** (all quality), paced in a
straight line over the quarter. There are no per-tier, HQ or channel goals.

```python
QUARTERS = [
  {"label": "Q4", "start": "2026-11-01", "end": "2027-01-31", "target": 18448},
]
# Add Q1 FY27 (2027-02-01 → 2027-04-30) when the plan owner sets it; until then any range touching it shows "No goal".
```

The current dashboard can also override goals at runtime from a `plg_goals` table (`scope = 'tier13'`, `start`,
`end`, `label`, `value`). Optional.

**SOT link:** `SOT_DASH_URL = https://claude.ai/artifact/1jxaG3mZJXJjVXEPypTMRF?sk=FvlvORPXOjz6MMmpzacEmg#overview`

**Channel groups** (display order):

| id | Label |
|---|---|
| `oauth` | OAuth |
| `organic` | Organic |
| `paid` | Paid & Earned Campaigns |
| `unattributed` | Unattributed |

**Category → group:**

| Category | Group |
|---|---|
| `OAuth` | oauth |
| `Organic` | organic |
| `Paid Ads`, `Influencer`, `Marketing Content`, `Marketing Outbound`, `Sales Outbound`, `Hybrid Outbound`, `Field Marketing`, `Paid Physical Format` | paid |
| `undefined`, `unattributable`, `not tiered`, and **anything unrecognised** | unattributed |

**Pacing:** on track ≥ 0.95; at risk ≥ 0.90; otherwise behind.

**Guardrails:**

| Name | Value |
|---|---|
| `settleDays` | 14 |
| `restatementPct` | 0.03 |
| `hqShareShiftPp` | 15 |
| `lowQualityShareOfTotal` | 0.15 |
| `unattributableDailyShare` | 0.12 |
| `domainMinCount` | 5 |
| `activationWindowDays` | 7 |

**Known incidents:**

| Dates | Label |
|---|---|
| 2026-10-15, 2026-10-16, 2026-10-20 | `Session-matching regression (unattributable spike)` |

**CRO constants:**

| Name | Value |
|---|---|
| `topPaths` | 40 |
| `topPathsPerType` | 10 |
| `topPathsByWorkspaces` | 5 |
| `topCountries` | 12 |
| `detectionChange` | 2026-09-15 |
| export cap | 9,999 |

**Tier 4 constants:**

| Name | Value |
|---|---|
| `cohortStart` | 2026-04-01 |
| `listDays` | 180 |
| `listLimit` | 400 |
| internal domains | `clay.com`, `clay.run`, `clayhq.com` |
| re-tier thresholds | 200 employees, $10,000 ARR |

---

## 18. Streamlit implementation notes

### 18.1 Global CSS

Inject once, with `st.markdown("<style>…</style>", unsafe_allow_html=True)`:
- `@import` the Google Fonts URL (§2.1) and set the body and all Streamlit text to Plus Jakarta Sans.
- Page background `#FBFAF7`. Hide `header[data-testid="stHeader"]`, the toolbar, the footer and “Made with Streamlit”.
- Reset `.block-container` padding to the page padding in §4 and max-width to none.
- Style Streamlit widgets to match §2.4. Target keyed containers (`.st-key-…`) rather than fragile generated class
  names. The widgets:
  - `st.segmented_control` / `st.pills`: track `#EFEEEA`, active white;
  - selects;
  - date inputs: mono, radius 12px;
  - buttons.
- Override Streamlit’s stale-element dimming so a reloading block sits at **0.55** opacity, or wrap blocks and set it
  yourself.

### 18.2 What to build as HTML vs widgets

| Element | Build as |
|---|---|
| Header, pills, tiles, InfoTips, What moved, banners, Data quality, static tables (channel table, MCP bars, domain quality, CTA zones, Where they went, touchpoint types, monthly cohorts) | HTML strings via `st.markdown(unsafe_allow_html=True)` or `st.html`, styled with the tokens. CSS-only hover tooltips work for InfoTip |
| Presets, grain, Counts / % of row, Device / Country, chart view | `st.segmented_control` |
| Compare, metric pickers, region | `st.selectbox` |
| From / to dates | `st.date_input` |
| Chips (channel groups, page types, paths, Groups only, VC-backed only) | `st.pills` (`selection_mode="multi"` where the chips multi-select), or small buttons; style the “on” state ink |
| Page-type MultiSelect | `st.popover("All page types · N ▾")` holding checkboxes with counts, plus Clear / Done. Popover close behaviour differs slightly; accept that |
| Interactive tables (CRO segment tables: sort, click row to filter, Show all; Tier 4 accounts: sort) | see §18.4 |
| Charts | Plotly. Hide the modebar; set fonts to the tokens |
| CSV downloads | `st.download_button`. The CRO export must first **run the query on click**: button → query → then show a `download_button` with the file |

### 18.3 State and reruns

- On every run, read the filters from `st.query_params`. Write back with the rules in §6.1. The URL must round-trip:
  pasting a URL reproduces the view.
- Keep section-local toggles in `st.session_state` (channel groups, Groups only, mode, CRO page types, Device /
  Country, trend metric, chart metric and view, Tier 4 path / region / VC / search, sort states). They are **not** in
  the URL, matching today.
  - Reset nothing on filter change, except the CRO entry-page table’s “Show all” (it resets when the selection changes).
- Use `@st.fragment` for the CRO and Tier 4 sections so their slow queries and local toggles don’t rerun the whole page.

### 18.4 Interactive tables

HTML tables can’t send clicks back to Python. For sortable headers, clickable rows (By page type → filter) and Show all
/ top 25, either:
- **(a)** build one small bidirectional custom component (`streamlit.components.v1.declare_component`, vanilla JS or
  React) that renders the table HTML from §14.5 / §15.6 and returns `{sort, clickedRowId}`. This is recommended for 1:1;
  or
- **(b)** use `st.dataframe` with `column_config` and `on_select="rerun", selection_mode="multi-row"` for row picking,
  accepting a visual difference. Write the difference down.

### 18.5 Drag-to-zoom

See §11.2. Plotly box select → `st.plotly_chart(on_select="rerun", selection_mode="box", key=…)` → selection x range →
buckets → set custom dates → update the query params.

### 18.6 SQL notes

- The Appendix SQL is the current queries with Sigma table ids swapped for warehouse paths. Snowflake accepts all of it
  as written: quoted identifiers, `CAST(x AS string)`, `DATEADD`, `INTERVAL '1 minute'`.
- Build the SQL from parameters with the same structure (Appendix A shows which date goes where). Validate every date
  against `^\d{4}-\d{2}-\d{2}$` before inlining it, as today, or use bind parameters.
- **Row-limit packing.** The CRO queries pack many rows into one string with `LISTAGG` (originally `STRING_AGG`) only
  to stay under Sigma’s 10,000-row limit. Two rows use it:
  - `lcp`: country × page types, `"type~n~a~p~x~c~y~z~cu~t"` joined by `|`;
  - `dayp`: day × page types, `"type~n~a~p~x~c~y~z~q~w"`.

  Direct Snowflake has no such limit. You may return them **unpacked** (one row per day × page type, and per range ×
  country × page type) and drop the unpack step. If you keep packing, unpack exactly as described.
- Column letters in the CRO and Tier 4 queries:

  | Query | Columns |
  |---|---|
  | CRO | `n` entry sessions (bots included), `a` new visitors, `p`/`ws` workspaces, `x` CTA clickers, `c` demo clickers, `z` self-serve clickers, `y` bots (`pathx`: pages with a workspace), `q`/`cu` new customers, `t` Tier 1–3 workspaces, `w` 1-day converters (trend only) |
  | Tier 4 | `n` accounts, `a` with a workspace, `p` new ws, `x` activated, `c` paying, `y` re-tiered, `z` S2. For `tp` rows, `n` touchpoints and `a` accounts |

- The CRO row kinds `k`: `all`, `lx` (page type | channel), `ld` (page type | device), `lz` (page type | zone: `n`
  clicks, `a` clickers), `cta` (zone | motion), `path` (page type | path), `pathx` (page type: the rest of its pages
  summed; `n` = how many pages, `y` = how many with a workspace), `lcp` (country packed).
- `croSql` labels ranges `"{start}~{end}"`. Map these labels back to `cur` / `prev` in Python.

---

## 19. Acceptance checklist

### Numbers

Pick two states and compare with the current dashboard: **Last 7 days**, and **custom Nov 12 – Nov 25 vs previous
period**. Every number must match exactly:
- the five KPI tiles;
- the channel table (all rows and tier columns, in counts and % of row);
- MCP rows;
- the domain quality rows and share tiles;
- the cumulative chart’s last values for each of the 9 metrics;
- the CRO tiles and the By page type table;
- the Tier 4 tiles and Where they went.

### Filters

- [ ] The data end follows §9; presets end on it, never today.
- [ ] Quarter to date starts Nov 1 (Q4); Fiscal year to date starts Feb 1.
- [ ] Same period last year shifts by 364 days.
- [ ] Custom dates: reversed dates swap; an end past the data end clamps; the preset label reads `Custom dates`.
- [ ] The URL round-trips; defaults are left out of it.

### Sticky behaviour

- [ ] The compact bar is invisible while any part of the filter card is on screen; it appears once the card scrolls
  away and never shifts the layout.
- [ ] Jump links land each section just under the bar.
- [ ] `CRO` and `Tier 4` links only show when those sections exist.
- [ ] The CRO page-type bar sticks under the compact bar while you scroll the Conversion section, then leaves with it.
- [ ] The channel-table and Tier 4 account bars stick inside their cards, under the compact bar.

### Look

- [ ] Fonts and colors match §2. Every number is IBM Plex Mono.
- [ ] Card radius is 22px. The active tab is `#E8F6F8`; the active small segmented button is white on `#EFEEEA`.
- [ ] Delta colors are blue up / orange down / grey zero. What moved arrows are green / red.
- [ ] The Total row is ink with white text, including deltas.
- [ ] Responsive grids match §11.1, §14.2 and §15.1 at 640 / 768 / 1280 / 1536px.

### Interactions

- [ ] Chart metric picker (9 metrics) and Cumulative / Per {grain} view; drag-to-zoom sets custom dates.
- [ ] Channel table: group chips (multi), Groups only, Counts / % of row, totals re-summed.
- [ ] CRO: All pages / quick chips / multiselect filter every card except By page type; clicking a By page type row
  toggles it.
- [ ] CRO: sortable columns; Device / Country switch; Show all / top 25; trend metric picker; the comparison line only
  with one type; export CSV.
- [ ] Tier 4: path cards and chips, region, VC-backed only (when data exists), search, sort, export CSV.
- [ ] Every ⓘ shows its exact Def text. Every section has its error boundary. Reloads fade to 0.55 without blanking.

### Copy

- [ ] Every string quoted in this doc appears verbatim. Sigma-specific wording is updated where this doc says so.

---

## Appendix A: SQL (Snowflake)

These are the exact queries the current page runs, with Sigma table ids replaced by warehouse paths, `DATE_ADD` by
`DATEADD`, and `STRING_AGG` by `LISTAGG`. They were generated for one example state so every date is distinct and you
can see where each goes:

| Placeholder | Example value | How to compute |
|---|---|---|
| today (UTC) | `2026-12-12` | system date, UTC |
| `dataEnd` | `2026-12-10` | §9 |
| `cur` | `2026-11-12` → `2026-11-25` | the filters (custom dates in this example) |
| `prev` | `2026-10-29` → `2026-11-11` | §6.3 (previous period) |
| `qtd` | `2026-11-01` → `2026-12-10` | goal quarter start → `dataEnd` |
| `wk` / `pwk` | `2026-11-30` → `2026-12-06` / `2026-11-23` → `2026-11-29` | §10.2 |
| daily `recent` | `2026-11-01` → `2026-12-10` | `min(qtdStart, dataEnd − 20)` → `dataEnd` |
| SOT week-ago end | `2026-12-03` | `dataEnd − 7` |
| matured cutoff | `DATEADD('day', -7, DATE '2026-12-10')` | `dataEnd − 7` |
| Q1 base window | `2026-10-29` → `2026-12-10` | the earliest start → the latest end over every range above |
| CRO / Tier 4 range table | `'2026-11-12~2026-11-25'`, `'2026-10-29~2026-11-11'` | cur and prev, labelled `"{start}~{end}"` |
| CRO session window | from `2026-10-29` to `dataEnd` | min(cur start, prev start) → `dataEnd` |
| Tier 4 base window | from `2026-04-01` | min(range starts, cohortStart) |
| Tier 4 list window | `2026-06-13` → `2026-12-10` | `dataEnd − 180` → `dataEnd` |

### A.1 Freshness (Q0)

```sql
SELECT 'workspaces' AS "src", CAST(CAST("WORKSPACE_CREATED_AT_UTC" AS date) AS string) AS "day", COUNT(*) AS "n"
FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION
WHERE CAST("WORKSPACE_CREATED_AT_UTC" AS date) >= DATE '2026-11-06' AND "ATTRIBUTION_WINDOW" = '90_days' AND "ATTRIBUTION_TYPE" = 'first_touch'
GROUP BY CAST("WORKSPACE_CREATED_AT_UTC" AS date)
UNION ALL
SELECT 'customers' AS "src", CAST(CAST("CREATED_AT_UTC" AS date) AS string) AS "day", COUNT(*) AS "n"
FROM DBT.PROD.CUSTOMERS
WHERE CAST("CREATED_AT_UTC" AS date) >= DATE '2026-11-06'
GROUP BY CAST("CREATED_AT_UTC" AS date)
UNION ALL
SELECT 'sessions' AS "src", CAST(CAST("SESSION_START_UTC" AS date) AS string) AS "day", COUNT(*) AS "n"
FROM DBT.PROD.MARKETING_WEBSITE_SESSIONS
WHERE CAST("SESSION_START_UTC" AS date) >= DATE '2026-11-06'
GROUP BY CAST("SESSION_START_UTC" AS date)
UNION ALL
SELECT 'pageviews' AS "src", CAST(CAST("TIMESTAMP_UTC" AS date) AS string) AS "day", COUNT(*) AS "n"
FROM DBT.PROD.MARKETING_PAGEVIEWS
WHERE CAST("TIMESTAMP_UTC" AS date) >= DATE '2026-11-06'
GROUP BY CAST("TIMESTAMP_UTC" AS date)
UNION ALL
SELECT 'clicks' AS "src", CAST(CAST("TIMESTAMP" AS date) AS string) AS "day", COUNT(*) AS "n"
FROM SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED
WHERE CAST("TIMESTAMP" AS date) >= DATE '2026-11-06'
GROUP BY CAST("TIMESTAMP" AS date)
```

### A.2 Main dashboard (Q1)

```sql
WITH ws AS (
  SELECT "WORKSPACE_ID" AS "wid",
         CAST("WORKSPACE_CREATED_AT_UTC" AS date) AS "day",
         COALESCE("BLENDED_ATTRIBUTION_CHANNEL_CATEGORY", 'undefined') AS "cat",
         COALESCE("BLENDED_ATTRIBUTION_CHANNEL", 'undefined') AS "ch",
         CASE WHEN "BLENDED_ATTRIBUTION_CHANNEL" = 'OAuth: MCP' THEN "BLENDED_ATTRIBUTION_SUBCHANNEL" ELSE '' END AS "sub",
         COALESCE("CUSTOMER_DOMAIN_QUALITY_SEGMENT", 'not available') AS "q",
         CASE WHEN "BINARY_ACTIVATED_WORKSPACE" = 1 AND "DAYS_TO_ACTIVATION" <= 7 THEN 1 ELSE 0 END AS "act"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION
  WHERE "ATTRIBUTION_WINDOW" = '90_days' AND "ATTRIBUTION_TYPE" = 'first_touch'
    AND CAST("WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
), c AS (
  SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg",
         CAST(MIN("CREATED_AT_UTC") AS date) AS "created",
         MAX(COALESCE("BINARY_SOURCED_BY_MCP", 0)) AS "mcp", COALESCE(MIN(NULLIF("MCP_SOURCE", '')), 'unknown') AS "msrc"
  FROM DBT.PROD.CUSTOMERS
  GROUP BY "WORKSPACE_ID"
), a AS (
  SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier"
  FROM FIVETRAN.SALESFORCE.ACCOUNT
  WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL
  GROUP BY LOWER("DOMAIN_C")
), base AS (
  SELECT ws."day", ws."cat", ws."ch", ws."sub", ws."q", ws."act", COALESCE(c."mcp", 0) AS "mcp", c."msrc",
         CASE WHEN COALESCE(c."seg", '') <> 'personal' THEN COALESCE(a."tier", 'Unassigned') ELSE 'Unassigned' END AS "tier",
         CASE WHEN c."seg" IN ('personal', 'academic') THEN c."seg"
              WHEN c."seg" IS NULL THEN 'unknown' ELSE 'non_personal' END AS "dseg"
  FROM ws
  LEFT JOIN c ON c."wid" = ws."wid"
  LEFT JOIN a ON a."dom" = c."dom"
)

SELECT 'cur' AS "b", '' AS "d", "cat", "ch", "sub", "tier", "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
GROUP BY "cat", "ch", "sub", "tier", "q"
UNION ALL
SELECT 'prev' AS "b", '' AS "d", "cat", "ch", "sub", "tier", "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
GROUP BY "cat", "ch", "sub", "tier", "q"
UNION ALL
SELECT 'qtd' AS "b", '' AS "d", "cat", "ch", "sub", "tier", "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-01' AND DATE '2026-12-10'
GROUP BY "cat", "ch", "sub", "tier", "q"
UNION ALL
SELECT 'wk' AS "b", '' AS "d", "cat", "ch", "sub", "tier", "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-30' AND DATE '2026-12-06'
GROUP BY "cat", "ch", "sub", "tier", "q"
UNION ALL
SELECT 'pwk' AS "b", '' AS "d", "cat", "ch", "sub", "tier", "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-23' AND DATE '2026-11-29'
GROUP BY "cat", "ch", "sub", "tier", "q"
UNION ALL
SELECT 'dom:cur' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", '' AS "tier", "dseg" AS "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
GROUP BY "dseg"
UNION ALL
SELECT 'dom:prev' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", '' AS "tier", "dseg" AS "q", COUNT(*) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
GROUP BY "dseg"
UNION ALL
SELECT 'x:cur:activated' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", '' AS "tier", '' AS "q", SUM(CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN "act" ELSE 0 END) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
UNION ALL
SELECT 'x:cur:matured', '', '', '', '', '', '', SUM(CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN 1 ELSE 0 END)
FROM base WHERE "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
UNION ALL
SELECT 'm:cur', "msrc", '', '', '', '', '', COUNT(*)
FROM base WHERE "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' AND "mcp" = 1 GROUP BY "msrc"
UNION ALL
SELECT 'x:cur:visitors', '', '', '', '', '', '', COUNT(DISTINCT "ANONYMOUS_ID")
FROM DBT.PROD.MARKETING_PAGEVIEWS
WHERE "SITE" IN ('marketing_website', 'signup') AND CAST("TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
  AND COALESCE("TIMEZONE", '') NOT LIKE 'Asia/%' AND COALESCE("TIMEZONE", '') NOT IN ('UTC', 'Etc/UTC')
UNION ALL
SELECT 'x:cur:paid', '', '', '', '', '', '', COUNT(DISTINCT "WORKSPACE_ID")
FROM DBT.PROD.CUSTOMERS
WHERE "FIRST_GTM_MOTION" = 'PLG' AND CAST("FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-11-12' AND DATE '2026-11-25'
UNION ALL
SELECT 'x:prev:activated' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", '' AS "tier", '' AS "q", SUM(CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN "act" ELSE 0 END) AS "n"
FROM base WHERE "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
UNION ALL
SELECT 'x:prev:matured', '', '', '', '', '', '', SUM(CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN 1 ELSE 0 END)
FROM base WHERE "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
UNION ALL
SELECT 'm:prev', "msrc", '', '', '', '', '', COUNT(*)
FROM base WHERE "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' AND "mcp" = 1 GROUP BY "msrc"
UNION ALL
SELECT 'x:prev:visitors', '', '', '', '', '', '', COUNT(DISTINCT "ANONYMOUS_ID")
FROM DBT.PROD.MARKETING_PAGEVIEWS
WHERE "SITE" IN ('marketing_website', 'signup') AND CAST("TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
  AND COALESCE("TIMEZONE", '') NOT LIKE 'Asia/%' AND COALESCE("TIMEZONE", '') NOT IN ('UTC', 'Etc/UTC')
UNION ALL
SELECT 'x:prev:paid', '', '', '', '', '', '', COUNT(DISTINCT "WORKSPACE_ID")
FROM DBT.PROD.CUSTOMERS
WHERE "FIRST_GTM_MOTION" = 'PLG' AND CAST("FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-11'
UNION ALL
SELECT 'sot:now' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", a."tier", '' AS "q", COUNT(*) AS "n"
FROM c JOIN a ON a."dom" = c."dom"
WHERE c."created" BETWEEN DATE '2026-11-01' AND DATE '2026-12-10' AND COALESCE(c."seg", '') <> 'personal' AND a."tier" IN ('Tier 1', 'Tier 2', 'Tier 3')
GROUP BY a."tier"
UNION ALL
SELECT 'sot:wk' AS "b", '' AS "d", '' AS "cat", '' AS "ch", '' AS "sub", a."tier", '' AS "q", COUNT(*) AS "n"
FROM c JOIN a ON a."dom" = c."dom"
WHERE c."created" BETWEEN DATE '2026-11-01' AND DATE '2026-12-03' AND COALESCE(c."seg", '') <> 'personal' AND a."tier" IN ('Tier 1', 'Tier 2', 'Tier 3')
GROUP BY a."tier"
UNION ALL
SELECT 'sot:day' AS "b", CAST(c."created" AS string) AS "d", '' AS "cat", '' AS "ch", '' AS "sub", '' AS "tier", '' AS "q", COUNT(*) AS "n"
FROM c JOIN a ON a."dom" = c."dom"
WHERE c."created" BETWEEN DATE '2026-11-01' AND DATE '2026-12-10' AND COALESCE(c."seg", '') <> 'personal' AND a."tier" IN ('Tier 1', 'Tier 2', 'Tier 3')
GROUP BY c."created"
UNION ALL
SELECT 'day' AS "b", CAST("day" AS string) AS "d", '' AS "cat",
       CASE WHEN "ch" = 'unattributable' THEN 'unattributable' ELSE '' END AS "ch",
       '' AS "sub", '' AS "tier", "q", COUNT(*) AS "n"
FROM base WHERE ("day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25') OR ("day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11') OR ("day" BETWEEN DATE '2026-11-01' AND DATE '2026-12-10')
GROUP BY "day", CASE WHEN "ch" = 'unattributable' THEN 'unattributable' ELSE '' END, "q"
```

### A.3 Daily series for the chart metric picker (Q2)

Range: min(cur start, prev start) → max(cur end, prev end).

```sql
WITH ws AS (
  SELECT "WORKSPACE_ID" AS "wid",
         CAST("WORKSPACE_CREATED_AT_UTC" AS date) AS "day",
         COALESCE("BLENDED_ATTRIBUTION_CHANNEL_CATEGORY", 'undefined') AS "cat",
         COALESCE("BLENDED_ATTRIBUTION_CHANNEL", 'undefined') AS "ch",
         CASE WHEN "BLENDED_ATTRIBUTION_CHANNEL" = 'OAuth: MCP' THEN "BLENDED_ATTRIBUTION_SUBCHANNEL" ELSE '' END AS "sub",
         COALESCE("CUSTOMER_DOMAIN_QUALITY_SEGMENT", 'not available') AS "q",
         CASE WHEN "BINARY_ACTIVATED_WORKSPACE" = 1 AND "DAYS_TO_ACTIVATION" <= 7 THEN 1 ELSE 0 END AS "act"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION
  WHERE "ATTRIBUTION_WINDOW" = '90_days' AND "ATTRIBUTION_TYPE" = 'first_touch'
    AND CAST("WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-25'
), c AS (
  SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg",
         CAST(MIN("CREATED_AT_UTC") AS date) AS "created",
         MAX(COALESCE("BINARY_SOURCED_BY_MCP", 0)) AS "mcp", COALESCE(MIN(NULLIF("MCP_SOURCE", '')), 'unknown') AS "msrc"
  FROM DBT.PROD.CUSTOMERS
  GROUP BY "WORKSPACE_ID"
), a AS (
  SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier"
  FROM FIVETRAN.SALESFORCE.ACCOUNT
  WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL
  GROUP BY LOWER("DOMAIN_C")
), base AS (
  SELECT ws."day", ws."cat", ws."ch", ws."sub", ws."q", ws."act", COALESCE(c."mcp", 0) AS "mcp", c."msrc",
         CASE WHEN COALESCE(c."seg", '') <> 'personal' THEN COALESCE(a."tier", 'Unassigned') ELSE 'Unassigned' END AS "tier",
         CASE WHEN c."seg" IN ('personal', 'academic') THEN c."seg"
              WHEN c."seg" IS NULL THEN 'unknown' ELSE 'non_personal' END AS "dseg"
  FROM ws
  LEFT JOIN c ON c."wid" = ws."wid"
  LEFT JOIN a ON a."dom" = c."dom"
)
SELECT 'w' AS "k", CAST("day" AS string) AS "d", COUNT(*) AS "ws",
       SUM(CASE WHEN "q" = 'non-personal: high quality' THEN 1 ELSE 0 END) AS "hq", SUM(CASE WHEN "q" IN ('non-personal: high quality', 'non-personal: low quality') THEN 1 ELSE 0 END) AS "np",
       SUM(CASE WHEN "tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END) AS "t13", SUM(CASE WHEN "q" = 'non-personal: high quality' AND "tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END) AS "t13hq",
       SUM(CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN "act" ELSE 0 END) AS "act", CASE WHEN "day" <= DATEADD('day', -7, DATE '2026-12-10') THEN COUNT(*) ELSE 0 END AS "mat",
       0 AS "vis", 0 AS "paid"
FROM base GROUP BY "day"
UNION ALL SELECT 'v', CAST(CAST("TIMESTAMP_UTC" AS date) AS string), 0, 0, 0, 0, 0, 0, 0, COUNT(DISTINCT "ANONYMOUS_ID"), 0 FROM DBT.PROD.MARKETING_PAGEVIEWS
  WHERE "SITE" IN ('marketing_website', 'signup') AND CAST("TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-25'
    AND COALESCE("TIMEZONE", '') NOT LIKE 'Asia/%' AND COALESCE("TIMEZONE", '') NOT IN ('UTC', 'Etc/UTC')
  GROUP BY CAST("TIMESTAMP_UTC" AS date)
UNION ALL SELECT 'p', CAST(CAST("FIRST_INVOICE_UTC" AS date) AS string), 0, 0, 0, 0, 0, 0, 0, 0, COUNT(DISTINCT "WORKSPACE_ID") FROM DBT.PROD.CUSTOMERS
  WHERE "FIRST_GTM_MOTION" = 'PLG' AND CAST("FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-25'
  GROUP BY CAST("FIRST_INVOICE_UTC" AS date)
```

### A.4 Conversion (Q3)

```sql
WITH rng AS (SELECT '2026-11-12~2026-11-25' AS "lbl", DATE '2026-11-12' AS "rs", DATE '2026-11-25' AS "re" UNION ALL SELECT '2026-10-29~2026-11-11' AS "lbl", DATE '2026-10-29' AS "rs", DATE '2026-11-11' AS "re"),
se AS (
  SELECT s."SESSION_ID" AS "sid", s."ANONYMOUS_ID" AS "aid", s."SESSION_START_UTC" AS "ts", CAST(s."SESSION_START_UTC" AS date) AS "day",
         s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev",
         CASE WHEN s."WORKSPACE_STATUS" = 'no existing workspace' AND NOT (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "isnew",
         CASE WHEN (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "bot",
         COALESCE(NULLIF(c."IP_COUNTRY", ''), 'Unknown') AS "geo"
  FROM DBT.PROD.MARKETING_WEBSITE_SESSIONS s LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION c ON c."IP_ADDRESS" = s."IP_ADDRESS"
  WHERE CAST(s."SESSION_START_UTC" AS date) >= DATE '2026-10-29' AND CAST(s."SESSION_START_UTC" AS date) <= DATE '2026-12-10' AND s."SESSION_ASC_RANKER" = 1
),
ty AS (SELECT se.*, CASE WHEN se."site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN se."site" IN ('university') THEN 'University'
      WHEN se."host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN (se."p" LIKE '/skills%') THEN 'Marketplace'
      WHEN se."site" IN ('ploy-guides') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" = '/') THEN 'Homepage'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/pricing%') THEN 'Pricing'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/signup%' OR se."p" LIKE '/demo%' OR se."p" LIKE '/contact%' OR se."p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/claygent%' OR se."p" LIKE '/waterfall-enrichment%' OR se."p" LIKE '/signals%' OR se."p" LIKE '/ads%' OR se."p" LIKE '/audiences%' OR se."p" LIKE '/sequencer%' OR se."p" LIKE '/sculptor%' OR se."p" LIKE '/ai-formula%' OR se."p" LIKE '/clay-in-chatgpt%' OR se."p" LIKE '/sdr%' OR se."p" LIKE '/inbound-sdr%' OR se."p" LIKE '/changelog%' OR se."p" LIKE '/mcp%' OR se."p" LIKE '/agent%' OR se."p" LIKE '/account-agents%' OR se."p" LIKE '/workflows%' OR se."p" LIKE '/functions%' OR se."p" LIKE '/providers-signal%' OR se."p" LIKE '/forms%') THEN 'Product'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/integrations%') THEN 'Integrations'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/use-cases/%' OR se."p" LIKE '/clay-for-%' OR se."p" LIKE '/enterprise%' OR se."p" LIKE '/solutions%' OR se."p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/customers%' OR se."p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/blog%') THEN 'Blog'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/dossier%' OR se."p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/guides%') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/tools%' OR se."p" LIKE '/all-tools%') THEN 'Tools'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/glossary%') THEN 'Glossary'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/templates%' OR se."p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/webinar%' OR se."p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/jobs%' OR se."p" LIKE '/careers%' OR se."p" LIKE '/job-board%') THEN 'Careers'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/404%') THEN 'Not found (404)'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/about%' OR se."p" LIKE '/press%' OR se."p" LIKE '/partners%' OR se."p" LIKE '/legal%' OR se."p" LIKE '/privacy%' OR se."p" LIKE '/community%' OR se."p" LIKE '/slack-community%' OR se."p" LIKE '/clay-campus%' OR se."p" LIKE '/community-scholarship%' OR se."p" LIKE '/series-%' OR se."p" LIKE '/gift%' OR se."p" LIKE '/the-wheel%' OR se."p" LIKE '/faq%' OR se."p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END AS "lpt" FROM se),
neclk AS (
  SELECT DISTINCT ty."sid", k."ID" AS "kid", CASE k."BUTTON_TYPE" WHEN 'Self-serve' THEN 'self_serve' WHEN 'Contact Form' THEN 'demo' ELSE 'other' END AS "motion",
         CASE WHEN TRIM(LOWER(k."ELEMENT_LOCATION")) = 'pricing' THEN 'pricing_cards'
              WHEN NULLIF(TRIM(k."ELEMENT_LOCATION"), '') IS NULL THEN 'unknown'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) = 'navbar' THEN 'navbar'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%hero%' THEN 'hero'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%footer%' OR LOWER(TRIM(k."ELEMENT_LOCATION")) = 'cta_section' THEN 'footer'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) LIKE 'homepage%' THEN 'body'
              ELSE 'other' END AS "zone"
  FROM ty JOIN SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED k ON k."ANONYMOUS_ID" = ty."aid"
   AND k."TIMESTAMP" >= ty."ts" - INTERVAL '1 minute' AND k."TIMESTAMP" < ty."ts" + INTERVAL '1 day' AND k."TIMESTAMP" >= DATE '2026-10-29' - INTERVAL '1 day'
  WHERE ty."isnew" = 1
),
nesk AS (SELECT "sid", MAX(CASE WHEN "motion" = 'demo' THEN 1 ELSE 0 END) AS "dm", MAX(CASE WHEN "motion" = 'self_serve' THEN 1 ELSE 0 END) AS "ss" FROM neclk GROUP BY "sid"),
sx AS (
  SELECT ty."sid", ty."day", ty."lpt", ty."ch", ty."dev", ty."geo", CASE WHEN ty."site" = 'marketing_website' THEN ty."p" ELSE COALESCE(ty."site", 'unknown') || ':' || COALESCE(ty."p", '') END AS "p", ty."isnew", ty."bot",
         CASE WHEN nesk."sid" IS NULL THEN 0 ELSE 1 END AS "ck", COALESCE(nesk."dm", 0) AS "dm", COALESCE(nesk."ss", 0) AS "ss"
  FROM ty LEFT JOIN nesk ON nesk."sid" = ty."sid"
),
aw0 AS (
  SELECT b."SESSION_ID" AS "sid", b."WORKSPACE_ID" AS "wid", CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) AS "cday", b."WORKSPACE_CREATED_AT_UTC" AS "cts",
         CASE WHEN b."BINARY_CONVERTED_CUSTOMER" = 1 THEN CAST(b."FIRST_INVOICE_UTC" AS date) END AS "iday"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION b
  WHERE b."ATTRIBUTION_WINDOW" = 'unbounded' AND b."ATTRIBUTION_TYPE" = 'first_touch'
    AND (CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
      OR (b."BINARY_CONVERTED_CUSTOMER" = 1 AND CAST(b."FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'))
),
aw1 AS (
  SELECT aw0.*, s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev", s."SESSION_ID" AS "found",
         COALESCE(NULLIF(ip."IP_COUNTRY", ''), 'Unknown') AS "geo",
         CASE WHEN COALESCE(cu."seg", '') <> 'personal' AND ac."tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END AS "t"
  FROM aw0 LEFT JOIN DBT.PROD.MARKETING_WEBSITE_SESSIONS s ON s."SESSION_ID" = aw0."sid"
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION ip ON ip."IP_ADDRESS" = s."IP_ADDRESS"
  LEFT JOIN (SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg"
             FROM DBT.PROD.CUSTOMERS GROUP BY "WORKSPACE_ID") cu ON cu."wid" = aw0."wid"
  LEFT JOIN (SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier" FROM FIVETRAN.SALESFORCE.ACCOUNT
             WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL GROUP BY LOWER("DOMAIN_C")) ac ON ac."dom" = cu."dom"
),
aw AS (
  SELECT "cday", "iday", "t", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "geo" END AS "geo",
         CASE WHEN "found" IS NULL THEN 'No attributed session' ELSE CASE WHEN "site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN "site" IN ('university') THEN 'University'
      WHEN "host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN ("p" LIKE '/skills%') THEN 'Marketplace'
      WHEN "site" IN ('ploy-guides') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" = '/') THEN 'Homepage'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/pricing%') THEN 'Pricing'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/signup%' OR "p" LIKE '/demo%' OR "p" LIKE '/contact%' OR "p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/claygent%' OR "p" LIKE '/waterfall-enrichment%' OR "p" LIKE '/signals%' OR "p" LIKE '/ads%' OR "p" LIKE '/audiences%' OR "p" LIKE '/sequencer%' OR "p" LIKE '/sculptor%' OR "p" LIKE '/ai-formula%' OR "p" LIKE '/clay-in-chatgpt%' OR "p" LIKE '/sdr%' OR "p" LIKE '/inbound-sdr%' OR "p" LIKE '/changelog%' OR "p" LIKE '/mcp%' OR "p" LIKE '/agent%' OR "p" LIKE '/account-agents%' OR "p" LIKE '/workflows%' OR "p" LIKE '/functions%' OR "p" LIKE '/providers-signal%' OR "p" LIKE '/forms%') THEN 'Product'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/integrations%') THEN 'Integrations'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/use-cases/%' OR "p" LIKE '/clay-for-%' OR "p" LIKE '/enterprise%' OR "p" LIKE '/solutions%' OR "p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/customers%' OR "p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/blog%') THEN 'Blog'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/dossier%' OR "p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/guides%') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/tools%' OR "p" LIKE '/all-tools%') THEN 'Tools'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/glossary%') THEN 'Glossary'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/templates%' OR "p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/webinar%' OR "p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/jobs%' OR "p" LIKE '/careers%' OR "p" LIKE '/job-board%') THEN 'Careers'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/404%') THEN 'Not found (404)'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/about%' OR "p" LIKE '/press%' OR "p" LIKE '/partners%' OR "p" LIKE '/legal%' OR "p" LIKE '/privacy%' OR "p" LIKE '/community%' OR "p" LIKE '/slack-community%' OR "p" LIKE '/clay-campus%' OR "p" LIKE '/community-scholarship%' OR "p" LIKE '/series-%' OR "p" LIKE '/gift%' OR "p" LIKE '/the-wheel%' OR "p" LIKE '/faq%' OR "p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END END AS "lpt",
         CASE WHEN "found" IS NULL THEN 'No session' ELSE "ch" END AS "ch", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "dev" END AS "dev",
         CASE WHEN "found" IS NULL THEN '(no session)' ELSE CASE WHEN "site" = 'marketing_website' THEN "p" ELSE COALESCE("site", 'unknown') || ':' || COALESCE("p", '') END END AS "p"
  FROM aw1
),
sf AS (SELECT rng."lbl" AS "b", sx.* FROM sx JOIN rng ON sx."day" BETWEEN rng."rs" AND rng."re"),
u AS (
  SELECT sf."b", sf."lpt", sf."ch", sf."dev", sf."p", 1 AS "n", sf."isnew" AS "a", 0 AS "ws", sf."ck" AS "x", sf."dm" AS "c", sf."bot" AS "y", sf."ss" AS "z", 0 AS "cu",
         sf."geo", 0 AS "t" FROM sf
  UNION ALL
  SELECT rng."lbl", aw."lpt", aw."ch", aw."dev", aw."p", 0, 0,
         CASE WHEN aw."cday" BETWEEN rng."rs" AND rng."re" THEN 1 ELSE 0 END, 0, 0, 0, 0,
         CASE WHEN aw."iday" BETWEEN rng."rs" AND rng."re" THEN 1 ELSE 0 END,
         aw."geo", CASE WHEN aw."cday" BETWEEN rng."rs" AND rng."re" THEN aw."t" ELSE 0 END
  FROM aw JOIN rng ON aw."cday" BETWEEN rng."rs" AND rng."re" OR aw."iday" BETWEEN rng."rs" AND rng."re"
),
pa AS (SELECT "b", "lpt", "p", SUM("n") AS "n", SUM("a") AS "a", SUM("ws") AS "pp", SUM("x") AS "x", SUM("c") AS "c", SUM("y") AS "y", SUM("z") AS "z", SUM("cu") AS "q", SUM("t") AS "t" FROM u GROUP BY "b", "lpt", "p"),
pr AS (SELECT pa.*, ROW_NUMBER() OVER (PARTITION BY "b" ORDER BY "a" DESC, "p") AS "rk",
            ROW_NUMBER() OVER (PARTITION BY "b", "lpt" ORDER BY "a" DESC, "p") AS "rkt",
            ROW_NUMBER() OVER (PARTITION BY "b", "lpt" ORDER BY "pp" DESC, "a" DESC, "p") AS "rkw" FROM pa WHERE "a" >= 1 OR "pp" >= 1),
pth AS (SELECT pr.*, CASE WHEN ("a" >= 1 AND ("rk" <= 40 OR "rkt" <= 10)) OR ("pp" >= 1 AND "rkw" <= 5) THEN 1 ELSE 0 END AS "keep" FROM pr),
g0 AS (SELECT "b", "geo", SUM("a") + SUM("ws") AS "s" FROM u GROUP BY "b", "geo"),
gr AS (SELECT g0.*, ROW_NUMBER() OVER (PARTITION BY "b" ORDER BY "s" DESC, "geo") AS "rk" FROM g0),
gt AS (SELECT u."b", CASE WHEN gr."rk" <= 12 THEN u."geo" ELSE 'Other' END AS "g", u."lpt",
              SUM(u."n") AS "n", SUM(u."a") AS "a", SUM(u."ws") AS "ws", SUM(u."x") AS "x", SUM(u."c") AS "c", SUM(u."y") AS "y", SUM(u."z") AS "z", SUM(u."cu") AS "cu", SUM(u."t") AS "t"
       FROM u JOIN gr ON gr."b" = u."b" AND gr."geo" = u."geo"
       GROUP BY u."b", CASE WHEN gr."rk" <= 12 THEN u."geo" ELSE 'Other' END, u."lpt")
SELECT 'all' AS "k", "b", '' AS "d", SUM("n") AS "n", SUM("a") AS "a", SUM("ws") AS "p", SUM("x") AS "x", SUM("c") AS "c", SUM("y") AS "y", SUM("z") AS "z", SUM("cu") AS "q", SUM("t") AS "t"
FROM u GROUP BY "b"
UNION ALL
SELECT 'lx', "b", "lpt" || '|' || "ch", SUM("n"), SUM("a"), SUM("ws"), SUM("x"), SUM("c"), SUM("y"), SUM("z"), SUM("cu"), SUM("t") FROM u GROUP BY "b", "lpt", "ch"
UNION ALL
SELECT 'ld', "b", "lpt" || '|' || "dev", SUM("n"), SUM("a"), SUM("ws"), SUM("x"), SUM("c"), SUM("y"), SUM("z"), SUM("cu"), SUM("t") FROM u GROUP BY "b", "lpt", "dev"
UNION ALL
SELECT 'path', "b", "lpt" || '|' || "p", "n", "a", "pp", "x", "c", "y", "z", "q", "t" FROM pth WHERE "keep" = 1
UNION ALL
SELECT 'pathx', "b", "lpt", COUNT(*), SUM("a"), SUM("pp"), SUM("x"), SUM("c"), SUM(CASE WHEN "pp" >= 1 THEN 1 ELSE 0 END), SUM("z"), SUM("q"), SUM("t") FROM pth WHERE "keep" = 0 GROUP BY "b", "lpt"
UNION ALL
SELECT 'lz', rng."lbl", sx."lpt" || '|' || neclk."zone", COUNT(DISTINCT neclk."kid"), COUNT(DISTINCT neclk."sid"), 0, 0, 0, 0, 0, 0, 0
FROM neclk JOIN sx ON sx."sid" = neclk."sid" JOIN rng ON sx."day" BETWEEN rng."rs" AND rng."re"
GROUP BY rng."lbl", sx."lpt", neclk."zone"
UNION ALL
SELECT 'cta', rng."lbl", neclk."zone" || '|' || neclk."motion", COUNT(DISTINCT neclk."kid"), COUNT(DISTINCT neclk."sid"), 0, 0, 0, 0, 0, 0, 0
FROM neclk JOIN sx ON sx."sid" = neclk."sid" JOIN rng ON sx."day" BETWEEN rng."rs" AND rng."re"
GROUP BY rng."lbl", neclk."zone", neclk."motion"
UNION ALL
SELECT 'lcp', "b", "g" || '#' || LISTAGG("lpt" || '~' || CAST("n" AS string) || '~' || CAST("a" AS string) || '~' || CAST("ws" AS string) || '~' || CAST("x" AS string)
         || '~' || CAST("c" AS string) || '~' || CAST("y" AS string) || '~' || CAST("z" AS string) || '~' || CAST("cu" AS string) || '~' || CAST("t" AS string), '|'),
       0, 0, 0, 0, 0, 0, 0, 0, 0
FROM gt GROUP BY "b", "g"
```

### A.5 Conversion trend by page type (Q4)

From min(cur start, prev start) to `dataEnd`. Each row packs one day’s page types (see §18.6).

```sql
WITH se AS (
  SELECT s."SESSION_ID" AS "sid", s."ANONYMOUS_ID" AS "aid", s."SESSION_START_UTC" AS "ts", CAST(s."SESSION_START_UTC" AS date) AS "day",
         s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev",
         CASE WHEN s."WORKSPACE_STATUS" = 'no existing workspace' AND NOT (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "isnew",
         CASE WHEN (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "bot",
         COALESCE(NULLIF(c."IP_COUNTRY", ''), 'Unknown') AS "geo"
  FROM DBT.PROD.MARKETING_WEBSITE_SESSIONS s LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION c ON c."IP_ADDRESS" = s."IP_ADDRESS"
  WHERE CAST(s."SESSION_START_UTC" AS date) >= DATE '2026-10-29' AND CAST(s."SESSION_START_UTC" AS date) <= DATE '2026-12-10' AND s."SESSION_ASC_RANKER" = 1
),
ty AS (SELECT se.*, CASE WHEN se."site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN se."site" IN ('university') THEN 'University'
      WHEN se."host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN (se."p" LIKE '/skills%') THEN 'Marketplace'
      WHEN se."site" IN ('ploy-guides') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" = '/') THEN 'Homepage'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/pricing%') THEN 'Pricing'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/signup%' OR se."p" LIKE '/demo%' OR se."p" LIKE '/contact%' OR se."p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/claygent%' OR se."p" LIKE '/waterfall-enrichment%' OR se."p" LIKE '/signals%' OR se."p" LIKE '/ads%' OR se."p" LIKE '/audiences%' OR se."p" LIKE '/sequencer%' OR se."p" LIKE '/sculptor%' OR se."p" LIKE '/ai-formula%' OR se."p" LIKE '/clay-in-chatgpt%' OR se."p" LIKE '/sdr%' OR se."p" LIKE '/inbound-sdr%' OR se."p" LIKE '/changelog%' OR se."p" LIKE '/mcp%' OR se."p" LIKE '/agent%' OR se."p" LIKE '/account-agents%' OR se."p" LIKE '/workflows%' OR se."p" LIKE '/functions%' OR se."p" LIKE '/providers-signal%' OR se."p" LIKE '/forms%') THEN 'Product'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/integrations%') THEN 'Integrations'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/use-cases/%' OR se."p" LIKE '/clay-for-%' OR se."p" LIKE '/enterprise%' OR se."p" LIKE '/solutions%' OR se."p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/customers%' OR se."p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/blog%') THEN 'Blog'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/dossier%' OR se."p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/guides%') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/tools%' OR se."p" LIKE '/all-tools%') THEN 'Tools'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/glossary%') THEN 'Glossary'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/templates%' OR se."p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/webinar%' OR se."p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/jobs%' OR se."p" LIKE '/careers%' OR se."p" LIKE '/job-board%') THEN 'Careers'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/404%') THEN 'Not found (404)'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/about%' OR se."p" LIKE '/press%' OR se."p" LIKE '/partners%' OR se."p" LIKE '/legal%' OR se."p" LIKE '/privacy%' OR se."p" LIKE '/community%' OR se."p" LIKE '/slack-community%' OR se."p" LIKE '/clay-campus%' OR se."p" LIKE '/community-scholarship%' OR se."p" LIKE '/series-%' OR se."p" LIKE '/gift%' OR se."p" LIKE '/the-wheel%' OR se."p" LIKE '/faq%' OR se."p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END AS "lpt" FROM se),
neclk AS (
  SELECT DISTINCT ty."sid", k."ID" AS "kid", CASE k."BUTTON_TYPE" WHEN 'Self-serve' THEN 'self_serve' WHEN 'Contact Form' THEN 'demo' ELSE 'other' END AS "motion",
         CASE WHEN TRIM(LOWER(k."ELEMENT_LOCATION")) = 'pricing' THEN 'pricing_cards'
              WHEN NULLIF(TRIM(k."ELEMENT_LOCATION"), '') IS NULL THEN 'unknown'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) = 'navbar' THEN 'navbar'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%hero%' THEN 'hero'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%footer%' OR LOWER(TRIM(k."ELEMENT_LOCATION")) = 'cta_section' THEN 'footer'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) LIKE 'homepage%' THEN 'body'
              ELSE 'other' END AS "zone"
  FROM ty JOIN SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED k ON k."ANONYMOUS_ID" = ty."aid"
   AND k."TIMESTAMP" >= ty."ts" - INTERVAL '1 minute' AND k."TIMESTAMP" < ty."ts" + INTERVAL '1 day' AND k."TIMESTAMP" >= DATE '2026-10-29' - INTERVAL '1 day'
  WHERE ty."isnew" = 1
),
nesk AS (SELECT "sid", MAX(CASE WHEN "motion" = 'demo' THEN 1 ELSE 0 END) AS "dm", MAX(CASE WHEN "motion" = 'self_serve' THEN 1 ELSE 0 END) AS "ss" FROM neclk GROUP BY "sid"),
sx AS (
  SELECT ty."sid", ty."day", ty."lpt", ty."ch", ty."dev", ty."geo", CASE WHEN ty."site" = 'marketing_website' THEN ty."p" ELSE COALESCE(ty."site", 'unknown') || ':' || COALESCE(ty."p", '') END AS "p", ty."isnew", ty."bot",
         CASE WHEN nesk."sid" IS NULL THEN 0 ELSE 1 END AS "ck", COALESCE(nesk."dm", 0) AS "dm", COALESCE(nesk."ss", 0) AS "ss"
  FROM ty LEFT JOIN nesk ON nesk."sid" = ty."sid"
),
aw0 AS (
  SELECT b."SESSION_ID" AS "sid", b."WORKSPACE_ID" AS "wid", CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) AS "cday", b."WORKSPACE_CREATED_AT_UTC" AS "cts",
         CASE WHEN b."BINARY_CONVERTED_CUSTOMER" = 1 THEN CAST(b."FIRST_INVOICE_UTC" AS date) END AS "iday"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION b
  WHERE b."ATTRIBUTION_WINDOW" = 'unbounded' AND b."ATTRIBUTION_TYPE" = 'first_touch'
    AND (CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
      OR (b."BINARY_CONVERTED_CUSTOMER" = 1 AND CAST(b."FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'))
),
aw1 AS (
  SELECT aw0.*, s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev", s."SESSION_ID" AS "found",
         COALESCE(NULLIF(ip."IP_COUNTRY", ''), 'Unknown') AS "geo",
         CASE WHEN COALESCE(cu."seg", '') <> 'personal' AND ac."tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END AS "t"
  FROM aw0 LEFT JOIN DBT.PROD.MARKETING_WEBSITE_SESSIONS s ON s."SESSION_ID" = aw0."sid"
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION ip ON ip."IP_ADDRESS" = s."IP_ADDRESS"
  LEFT JOIN (SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg"
             FROM DBT.PROD.CUSTOMERS GROUP BY "WORKSPACE_ID") cu ON cu."wid" = aw0."wid"
  LEFT JOIN (SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier" FROM FIVETRAN.SALESFORCE.ACCOUNT
             WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL GROUP BY LOWER("DOMAIN_C")) ac ON ac."dom" = cu."dom"
),
aw AS (
  SELECT "cday", "iday", "t", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "geo" END AS "geo",
         CASE WHEN "found" IS NULL THEN 'No attributed session' ELSE CASE WHEN "site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN "site" IN ('university') THEN 'University'
      WHEN "host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN ("p" LIKE '/skills%') THEN 'Marketplace'
      WHEN "site" IN ('ploy-guides') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" = '/') THEN 'Homepage'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/pricing%') THEN 'Pricing'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/signup%' OR "p" LIKE '/demo%' OR "p" LIKE '/contact%' OR "p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/claygent%' OR "p" LIKE '/waterfall-enrichment%' OR "p" LIKE '/signals%' OR "p" LIKE '/ads%' OR "p" LIKE '/audiences%' OR "p" LIKE '/sequencer%' OR "p" LIKE '/sculptor%' OR "p" LIKE '/ai-formula%' OR "p" LIKE '/clay-in-chatgpt%' OR "p" LIKE '/sdr%' OR "p" LIKE '/inbound-sdr%' OR "p" LIKE '/changelog%' OR "p" LIKE '/mcp%' OR "p" LIKE '/agent%' OR "p" LIKE '/account-agents%' OR "p" LIKE '/workflows%' OR "p" LIKE '/functions%' OR "p" LIKE '/providers-signal%' OR "p" LIKE '/forms%') THEN 'Product'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/integrations%') THEN 'Integrations'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/use-cases/%' OR "p" LIKE '/clay-for-%' OR "p" LIKE '/enterprise%' OR "p" LIKE '/solutions%' OR "p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/customers%' OR "p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/blog%') THEN 'Blog'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/dossier%' OR "p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/guides%') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/tools%' OR "p" LIKE '/all-tools%') THEN 'Tools'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/glossary%') THEN 'Glossary'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/templates%' OR "p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/webinar%' OR "p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/jobs%' OR "p" LIKE '/careers%' OR "p" LIKE '/job-board%') THEN 'Careers'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/404%') THEN 'Not found (404)'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/about%' OR "p" LIKE '/press%' OR "p" LIKE '/partners%' OR "p" LIKE '/legal%' OR "p" LIKE '/privacy%' OR "p" LIKE '/community%' OR "p" LIKE '/slack-community%' OR "p" LIKE '/clay-campus%' OR "p" LIKE '/community-scholarship%' OR "p" LIKE '/series-%' OR "p" LIKE '/gift%' OR "p" LIKE '/the-wheel%' OR "p" LIKE '/faq%' OR "p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END END AS "lpt",
         CASE WHEN "found" IS NULL THEN 'No session' ELSE "ch" END AS "ch", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "dev" END AS "dev",
         CASE WHEN "found" IS NULL THEN '(no session)' ELSE CASE WHEN "site" = 'marketing_website' THEN "p" ELSE COALESCE("site", 'unknown') || ':' || COALESCE("p", '') END END AS "p"
  FROM aw1
),
w1 AS (
  SELECT DISTINCT ty."sid" FROM ty JOIN aw0 ON aw0."sid" = ty."sid"
  WHERE ty."isnew" = 1 AND aw0."cts" >= ty."ts" - INTERVAL '1 minute' AND aw0."cts" < ty."ts" + INTERVAL '1 day'
),
ud AS (
  SELECT sx."day", sx."lpt", 1 AS "n", sx."isnew" AS "a", 0 AS "ws", sx."ck" AS "x", sx."dm" AS "c", sx."bot" AS "y", sx."ss" AS "z", 0 AS "cu",
         CASE WHEN w1."sid" IS NULL THEN 0 ELSE 1 END AS "w"
  FROM sx LEFT JOIN w1 ON w1."sid" = sx."sid"
  UNION ALL SELECT "cday", "lpt", 0, 0, 1, 0, 0, 0, 0, 0, 0 FROM aw WHERE "cday" BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
  UNION ALL SELECT "iday", "lpt", 0, 0, 0, 0, 0, 0, 0, 1, 0 FROM aw WHERE "iday" BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
),
dt AS (SELECT "day", "lpt", SUM("n") AS "n", SUM("a") AS "a", SUM("ws") AS "p", SUM("x") AS "x", SUM("c") AS "c", SUM("y") AS "y", SUM("z") AS "z", SUM("cu") AS "q", SUM("w") AS "w"
  FROM ud GROUP BY "day", "lpt")
SELECT 'dayp' AS "k", CAST("day" AS string) AS "b",
       LISTAGG("lpt" || '~' || CAST("n" AS string) || '~' || CAST("a" AS string) || '~' || CAST("p" AS string) || '~' || CAST("x" AS string) || '~' || CAST("c" AS string)
         || '~' || CAST("y" AS string) || '~' || CAST("z" AS string) || '~' || CAST("q" AS string) || '~' || CAST("w" AS string), '|') AS "d"
FROM dt GROUP BY "day"
```

### A.6 Entry-page export (on click only)

In this example the selected types are `['Homepage']`. With no types selected, drop the `WHERE "lpt" IN (…)`.

```sql
WITH rng AS (SELECT '2026-11-12~2026-11-25' AS "lbl", DATE '2026-11-12' AS "rs", DATE '2026-11-25' AS "re" UNION ALL SELECT '2026-10-29~2026-11-11' AS "lbl", DATE '2026-10-29' AS "rs", DATE '2026-11-11' AS "re"),
se AS (
  SELECT s."SESSION_ID" AS "sid", s."ANONYMOUS_ID" AS "aid", s."SESSION_START_UTC" AS "ts", CAST(s."SESSION_START_UTC" AS date) AS "day",
         s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev",
         CASE WHEN s."WORKSPACE_STATUS" = 'no existing workspace' AND NOT (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "isnew",
         CASE WHEN (COALESCE(c."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(s."USER_ID"), '') IS NULL OR LOWER(s."USER_ID") <> UPPER(s."USER_ID"))) THEN 1 ELSE 0 END AS "bot",
         COALESCE(NULLIF(c."IP_COUNTRY", ''), 'Unknown') AS "geo"
  FROM DBT.PROD.MARKETING_WEBSITE_SESSIONS s LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION c ON c."IP_ADDRESS" = s."IP_ADDRESS"
  WHERE CAST(s."SESSION_START_UTC" AS date) >= DATE '2026-10-29' AND CAST(s."SESSION_START_UTC" AS date) <= DATE '2026-12-10' AND s."SESSION_ASC_RANKER" = 1
),
ty AS (SELECT se.*, CASE WHEN se."site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN se."site" IN ('university') THEN 'University'
      WHEN se."host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN (se."p" LIKE '/skills%') THEN 'Marketplace'
      WHEN se."site" IN ('ploy-guides') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" = '/') THEN 'Homepage'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/pricing%') THEN 'Pricing'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/signup%' OR se."p" LIKE '/demo%' OR se."p" LIKE '/contact%' OR se."p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/claygent%' OR se."p" LIKE '/waterfall-enrichment%' OR se."p" LIKE '/signals%' OR se."p" LIKE '/ads%' OR se."p" LIKE '/audiences%' OR se."p" LIKE '/sequencer%' OR se."p" LIKE '/sculptor%' OR se."p" LIKE '/ai-formula%' OR se."p" LIKE '/clay-in-chatgpt%' OR se."p" LIKE '/sdr%' OR se."p" LIKE '/inbound-sdr%' OR se."p" LIKE '/changelog%' OR se."p" LIKE '/mcp%' OR se."p" LIKE '/agent%' OR se."p" LIKE '/account-agents%' OR se."p" LIKE '/workflows%' OR se."p" LIKE '/functions%' OR se."p" LIKE '/providers-signal%' OR se."p" LIKE '/forms%') THEN 'Product'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/integrations%') THEN 'Integrations'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/use-cases/%' OR se."p" LIKE '/clay-for-%' OR se."p" LIKE '/enterprise%' OR se."p" LIKE '/solutions%' OR se."p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/customers%' OR se."p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/blog%') THEN 'Blog'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/dossier%' OR se."p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/guides%') THEN 'Guides'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/tools%' OR se."p" LIKE '/all-tools%') THEN 'Tools'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/glossary%') THEN 'Glossary'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/templates%' OR se."p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/webinar%' OR se."p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/jobs%' OR se."p" LIKE '/careers%' OR se."p" LIKE '/job-board%') THEN 'Careers'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/404%') THEN 'Not found (404)'
      WHEN se."site" = 'marketing_website' AND (se."p" LIKE '/about%' OR se."p" LIKE '/press%' OR se."p" LIKE '/partners%' OR se."p" LIKE '/legal%' OR se."p" LIKE '/privacy%' OR se."p" LIKE '/community%' OR se."p" LIKE '/slack-community%' OR se."p" LIKE '/clay-campus%' OR se."p" LIKE '/community-scholarship%' OR se."p" LIKE '/series-%' OR se."p" LIKE '/gift%' OR se."p" LIKE '/the-wheel%' OR se."p" LIKE '/faq%' OR se."p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END AS "lpt" FROM se),
neclk AS (
  SELECT DISTINCT ty."sid", k."ID" AS "kid", CASE k."BUTTON_TYPE" WHEN 'Self-serve' THEN 'self_serve' WHEN 'Contact Form' THEN 'demo' ELSE 'other' END AS "motion",
         CASE WHEN TRIM(LOWER(k."ELEMENT_LOCATION")) = 'pricing' THEN 'pricing_cards'
              WHEN NULLIF(TRIM(k."ELEMENT_LOCATION"), '') IS NULL THEN 'unknown'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) = 'navbar' THEN 'navbar'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%hero%' THEN 'hero'
              WHEN LOWER(k."ELEMENT_LOCATION") LIKE '%footer%' OR LOWER(TRIM(k."ELEMENT_LOCATION")) = 'cta_section' THEN 'footer'
              WHEN LOWER(TRIM(k."ELEMENT_LOCATION")) LIKE 'homepage%' THEN 'body'
              ELSE 'other' END AS "zone"
  FROM ty JOIN SEGMENT.MARKETING_WEBSITE.CONVERSION_BUTTON_CLICKED k ON k."ANONYMOUS_ID" = ty."aid"
   AND k."TIMESTAMP" >= ty."ts" - INTERVAL '1 minute' AND k."TIMESTAMP" < ty."ts" + INTERVAL '1 day' AND k."TIMESTAMP" >= DATE '2026-10-29' - INTERVAL '1 day'
  WHERE ty."isnew" = 1
),
nesk AS (SELECT "sid", MAX(CASE WHEN "motion" = 'demo' THEN 1 ELSE 0 END) AS "dm", MAX(CASE WHEN "motion" = 'self_serve' THEN 1 ELSE 0 END) AS "ss" FROM neclk GROUP BY "sid"),
sx AS (
  SELECT ty."sid", ty."day", ty."lpt", ty."ch", ty."dev", ty."geo", CASE WHEN ty."site" = 'marketing_website' THEN ty."p" ELSE COALESCE(ty."site", 'unknown') || ':' || COALESCE(ty."p", '') END AS "p", ty."isnew", ty."bot",
         CASE WHEN nesk."sid" IS NULL THEN 0 ELSE 1 END AS "ck", COALESCE(nesk."dm", 0) AS "dm", COALESCE(nesk."ss", 0) AS "ss"
  FROM ty LEFT JOIN nesk ON nesk."sid" = ty."sid"
),
aw0 AS (
  SELECT b."SESSION_ID" AS "sid", b."WORKSPACE_ID" AS "wid", CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) AS "cday", b."WORKSPACE_CREATED_AT_UTC" AS "cts",
         CASE WHEN b."BINARY_CONVERTED_CUSTOMER" = 1 THEN CAST(b."FIRST_INVOICE_UTC" AS date) END AS "iday"
  FROM DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION b
  WHERE b."ATTRIBUTION_WINDOW" = 'unbounded' AND b."ATTRIBUTION_TYPE" = 'first_touch'
    AND (CAST(b."WORKSPACE_CREATED_AT_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'
      OR (b."BINARY_CONVERTED_CUSTOMER" = 1 AND CAST(b."FIRST_INVOICE_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-12-10'))
),
aw1 AS (
  SELECT aw0.*, s."SITE" AS "site", SPLIT_PART(SPLIT_PART(SPLIT_PART(LOWER(COALESCE(s."URL", '')), '://', 2), '/', 1), '?', 1) AS "host", CASE WHEN LOWER(s."PATH") IN ('/fr', '/en', '/es', '/de') THEN '/'
              WHEN LOWER(s."PATH") LIKE '/fr/%' OR LOWER(s."PATH") LIKE '/en/%' OR LOWER(s."PATH") LIKE '/es/%' OR LOWER(s."PATH") LIKE '/de/%' THEN SUBSTR(LOWER(s."PATH"), 4)
              ELSE LOWER(s."PATH") END AS "p",
         COALESCE(NULLIF(s."CHANNEL", ''), 'Unknown') AS "ch", CASE WHEN s."PLATFORM" = 'Windows' THEN 'Windows' WHEN s."PLATFORM" IN ('macOS', 'Mac OS X') THEN 'macOS'
              WHEN s."PLATFORM" = 'Linux' THEN 'Linux' WHEN s."PLATFORM" IN ('iOS', 'Android') THEN 'Mobile' WHEN s."PLATFORM" IS NULL OR s."PLATFORM" = '' THEN 'Unknown' ELSE 'Other' END AS "dev", s."SESSION_ID" AS "found",
         COALESCE(NULLIF(ip."IP_COUNTRY", ''), 'Unknown') AS "geo",
         CASE WHEN COALESCE(cu."seg", '') <> 'personal' AND ac."tier" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END AS "t"
  FROM aw0 LEFT JOIN DBT.PROD.MARKETING_WEBSITE_SESSIONS s ON s."SESSION_ID" = aw0."sid"
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION ip ON ip."IP_ADDRESS" = s."IP_ADDRESS"
  LEFT JOIN (SELECT "WORKSPACE_ID" AS "wid", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg"
             FROM DBT.PROD.CUSTOMERS GROUP BY "WORKSPACE_ID") cu ON cu."wid" = aw0."wid"
  LEFT JOIN (SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier" FROM FIVETRAN.SALESFORCE.ACCOUNT
             WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL GROUP BY LOWER("DOMAIN_C")) ac ON ac."dom" = cu."dom"
),
aw AS (
  SELECT "cday", "iday", "t", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "geo" END AS "geo",
         CASE WHEN "found" IS NULL THEN 'No attributed session' ELSE CASE WHEN "site" IN ('signup', 'login') THEN 'Conversion pages'
      WHEN "site" IN ('university') THEN 'University'
      WHEN "host" IN ('marketplace.clay.com') THEN 'Marketplace'
      WHEN ("p" LIKE '/skills%') THEN 'Marketplace'
      WHEN "site" IN ('ploy-guides') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" = '/') THEN 'Homepage'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/pricing%') THEN 'Pricing'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/signup%' OR "p" LIKE '/demo%' OR "p" LIKE '/contact%' OR "p" LIKE '/quote%') THEN 'Conversion pages'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/claygent%' OR "p" LIKE '/waterfall-enrichment%' OR "p" LIKE '/signals%' OR "p" LIKE '/ads%' OR "p" LIKE '/audiences%' OR "p" LIKE '/sequencer%' OR "p" LIKE '/sculptor%' OR "p" LIKE '/ai-formula%' OR "p" LIKE '/clay-in-chatgpt%' OR "p" LIKE '/sdr%' OR "p" LIKE '/inbound-sdr%' OR "p" LIKE '/changelog%' OR "p" LIKE '/mcp%' OR "p" LIKE '/agent%' OR "p" LIKE '/account-agents%' OR "p" LIKE '/workflows%' OR "p" LIKE '/functions%' OR "p" LIKE '/providers-signal%' OR "p" LIKE '/forms%') THEN 'Product'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/integrations%') THEN 'Integrations'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/use-cases/%' OR "p" LIKE '/clay-for-%' OR "p" LIKE '/enterprise%' OR "p" LIKE '/solutions%' OR "p" LIKE '/gtm-engineering%') THEN 'Solutions & use cases'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/customers%' OR "p" LIKE '/customer-%') THEN 'Customer stories'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/blog%') THEN 'Blog'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/dossier%' OR "p" LIKE '/number-of-employees%') THEN 'Dossier'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/guides%') THEN 'Guides'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/tools%' OR "p" LIKE '/all-tools%') THEN 'Tools'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/glossary%') THEN 'Glossary'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/templates%' OR "p" LIKE '/claybooks%') THEN 'Templates/Claybooks'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/webinar%' OR "p" LIKE '/livestreams%') THEN 'Webinars & livestreams'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/jobs%' OR "p" LIKE '/careers%' OR "p" LIKE '/job-board%') THEN 'Careers'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/404%') THEN 'Not found (404)'
      WHEN "site" = 'marketing_website' AND ("p" LIKE '/about%' OR "p" LIKE '/press%' OR "p" LIKE '/partners%' OR "p" LIKE '/legal%' OR "p" LIKE '/privacy%' OR "p" LIKE '/community%' OR "p" LIKE '/slack-community%' OR "p" LIKE '/clay-campus%' OR "p" LIKE '/community-scholarship%' OR "p" LIKE '/series-%' OR "p" LIKE '/gift%' OR "p" LIKE '/the-wheel%' OR "p" LIKE '/faq%' OR "p" LIKE '/experts%') THEN 'Company & community' ELSE 'Other' END END AS "lpt",
         CASE WHEN "found" IS NULL THEN 'No session' ELSE "ch" END AS "ch", CASE WHEN "found" IS NULL THEN 'Unknown' ELSE "dev" END AS "dev",
         CASE WHEN "found" IS NULL THEN '(no session)' ELSE CASE WHEN "site" = 'marketing_website' THEN "p" ELSE COALESCE("site", 'unknown') || ':' || COALESCE("p", '') END END AS "p"
  FROM aw1
),
sf AS (SELECT rng."lbl" AS "b", sx.* FROM sx JOIN rng ON sx."day" BETWEEN rng."rs" AND rng."re"),
u AS (
  SELECT sf."b", sf."lpt", sf."ch", sf."dev", sf."p", 1 AS "n", sf."isnew" AS "a", 0 AS "ws", sf."ck" AS "x", sf."dm" AS "c", sf."bot" AS "y", sf."ss" AS "z", 0 AS "cu",
         sf."geo", 0 AS "t" FROM sf
  UNION ALL
  SELECT rng."lbl", aw."lpt", aw."ch", aw."dev", aw."p", 0, 0,
         CASE WHEN aw."cday" BETWEEN rng."rs" AND rng."re" THEN 1 ELSE 0 END, 0, 0, 0, 0,
         CASE WHEN aw."iday" BETWEEN rng."rs" AND rng."re" THEN 1 ELSE 0 END,
         aw."geo", CASE WHEN aw."cday" BETWEEN rng."rs" AND rng."re" THEN aw."t" ELSE 0 END
  FROM aw JOIN rng ON aw."cday" BETWEEN rng."rs" AND rng."re" OR aw."iday" BETWEEN rng."rs" AND rng."re"
),
pg AS (SELECT "lpt", "p", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "a" ELSE 0 END) AS "a", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "a" ELSE 0 END) AS "a_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "ws" ELSE 0 END) AS "ws", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "ws" ELSE 0 END) AS "ws_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "cu" ELSE 0 END) AS "cu", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "cu" ELSE 0 END) AS "cu_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "t" ELSE 0 END) AS "t", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "t" ELSE 0 END) AS "t_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "x" ELSE 0 END) AS "x", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "x" ELSE 0 END) AS "x_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "c" ELSE 0 END) AS "c", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "c" ELSE 0 END) AS "c_prev", SUM(CASE WHEN "b" = '2026-11-12~2026-11-25' THEN "z" ELSE 0 END) AS "z", SUM(CASE WHEN "b" = '2026-10-29~2026-11-11' THEN "z" ELSE 0 END) AS "z_prev"
       FROM u WHERE "lpt" IN ('Homepage') GROUP BY "lpt", "p")
SELECT * FROM pg WHERE "a" + "ws" + "cu" + "a_prev" + "ws_prev" + "cu_prev" > 0
ORDER BY "ws" DESC, "a" DESC, "p" LIMIT 10000
```

### A.7 Tier 4 aggregates (Q5)

```sql
WITH rng AS (SELECT '2026-11-12~2026-11-25' AS "lbl", DATE '2026-11-12' AS "rs", DATE '2026-11-25' AS "re" UNION ALL SELECT '2026-10-29~2026-11-11' AS "lbl", DATE '2026-10-29' AS "rs", DATE '2026-11-11' AS "re"),
tp AS (SELECT tp."ACCOUNT_ID" AS "aid", LOWER(tp."ACCOUNT_DOMAIN") AS "dom", CAST(tp."TOUCHPOINT_TIMESTAMP_UTC" AS date) AS "day",
         tp."TOUCHPOINT_TYPE_REPORTING" AS "tt", tp."ACCOUNT_SALES_TIER_CURRENT" AS "tnow"
  FROM DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL tp
  WHERE tp."ACCOUNT_SALES_TIER" = 'Tier 4' AND tp."ACCOUNT_ID" IS NOT NULL AND COALESCE(tp."ACCOUNT_IS_AGGREGATOR", false) = false
    AND CAST(tp."TOUCHPOINT_TIMESTAMP_UTC" AS date) >= DATE '2026-04-01'),
cu AS (
  SELECT LOWER("DOMAIN") AS "cdom", COUNT(DISTINCT "WORKSPACE_ID") AS "nws", MIN("CREATED_AT_UTC") AS "ws0", MAX("CREATED_AT_UTC") AS "ws1",
         MAX(CASE WHEN "FIRST_ACTIVATION_UTC" IS NOT NULL THEN 1 ELSE 0 END) AS "act",
         MAX(CASE WHEN "FIRST_INVOICE_UTC" IS NOT NULL AND COALESCE("BINARY_CURRENT_CUSTOMER", 0) = 1 THEN 1 ELSE 0 END) AS "paying",
         SUM(CASE WHEN COALESCE("BINARY_CURRENT_CUSTOMER", 0) = 1 THEN COALESCE("ARR", 0) ELSE 0 END) AS "arr",
         MAX("LATEST_PLAN_CLEAN") AS "plan", SUM(COALESCE("N_CREDITS_SPENT_28D", 0)) AS "cred28", MAX(COALESCE("N_DAYS_ACTIVE_28D", 0)) AS "days28",
         MAX(COALESCE("PQL_PRED_PROB_14D", 0)) AS "pql", SUM(COALESCE("N_BILLING_MODAL_OPENS_28D", 0)) AS "modal28"
  FROM DBT.PROD.CUSTOMERS
  WHERE "CUSTOMER_DOMAIN_SEGMENT" = 'other' AND "DOMAIN" LIKE '%.%' AND LOWER("DOMAIN") NOT IN ('clay.com', 'clay.run', 'clayhq.com')
  GROUP BY LOWER("DOMAIN")
),
op AS (SELECT "ACCOUNT_ID" AS "oaid", CAST(MAX("OPP_STAGE_TWO_ENTER_TIMESTAMP") AS date) AS "s2last" FROM DBT.PROD.INT_OPPORTUNITY_SOURCE_TOUCHPOINT_MAP
       WHERE "IS_NEW_BUSINESS_OPPORTUNITY" = 'yes' AND "IS_S2_OPP" = 1 GROUP BY "ACCOUNT_ID"),
coh AS (SELECT rng."lbl" AS "b", '' AS "d", tp."aid", MIN(tp."dom") AS "dom", MIN(tp."day") AS "d0", MAX(tp."tnow") AS "tnow"
        FROM tp JOIN rng ON tp."day" BETWEEN rng."rs" AND rng."re" GROUP BY rng."lbl", tp."aid"),
fst AS (SELECT tp."aid", MIN(tp."dom") AS "dom", MIN(tp."day") AS "d0", MAX(tp."tnow") AS "tnow" FROM tp WHERE tp."day" >= DATE '2026-04-01' GROUP BY tp."aid"),
mo AS (SELECT 'mo' AS "b", SUBSTR(CAST("d0" AS string), 1, 7) AS "d", "aid", "dom", "d0", "tnow" FROM fst)
SELECT 'tp' AS "k", rng."lbl" AS "b", COALESCE(tp."tt", 'Other') AS "d", COUNT(*) AS "n", COUNT(DISTINCT tp."aid") AS "a", 0 AS "p", 0 AS "x", 0 AS "c", 0 AS "y", 0 AS "z"
FROM tp JOIN rng ON tp."day" BETWEEN rng."rs" AND rng."re" GROUP BY rng."lbl", COALESCE(tp."tt", 'Other')
UNION ALL
SELECT 'mv', o.* FROM (SELECT coh."b", coh."d", COUNT(*) AS "n",
         SUM(CASE WHEN cu."cdom" IS NOT NULL THEN 1 ELSE 0 END) AS "a",
         SUM(CASE WHEN CAST(cu."ws1" AS date) >= coh."d0" THEN 1 ELSE 0 END) AS "p",
         SUM(COALESCE(cu."act", 0)) AS "x", SUM(COALESCE(cu."paying", 0)) AS "c",
         SUM(CASE WHEN coh."tnow" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END) AS "y",
         SUM(CASE WHEN op."s2last" >= coh."d0" THEN 1 ELSE 0 END) AS "z"
  FROM coh LEFT JOIN cu ON cu."cdom" = coh."dom" LEFT JOIN op ON op."oaid" = coh."aid"
  GROUP BY coh."b", coh."d") o
UNION ALL
SELECT 'mo', o.* FROM (SELECT mo."b", mo."d", COUNT(*) AS "n",
         SUM(CASE WHEN cu."cdom" IS NOT NULL THEN 1 ELSE 0 END) AS "a",
         SUM(CASE WHEN CAST(cu."ws1" AS date) >= mo."d0" THEN 1 ELSE 0 END) AS "p",
         SUM(COALESCE(cu."act", 0)) AS "x", SUM(COALESCE(cu."paying", 0)) AS "c",
         SUM(CASE WHEN mo."tnow" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN 1 ELSE 0 END) AS "y",
         SUM(CASE WHEN op."s2last" >= mo."d0" THEN 1 ELSE 0 END) AS "z"
  FROM mo LEFT JOIN cu ON cu."cdom" = mo."dom" LEFT JOIN op ON op."oaid" = mo."aid"
  GROUP BY mo."b", mo."d") o
```

### A.8 Tier 4 accounts to nurture (Q6)

```sql
WITH tp AS (
  SELECT tp."ACCOUNT_ID" AS "aid", tp."ACCOUNT_NAME" AS "name", LOWER(tp."ACCOUNT_DOMAIN") AS "dom", tp."ACCOUNT_EMPLOYEE_SIZE" AS "emp",
         tp."ACCOUNT_INDUSTRY" AS "ind", tp."ACCOUNT_REGION" AS "reg", tp."ACCOUNT_SALES_TIER_CURRENT" AS "tnow",
         CAST(tp."TOUCHPOINT_TIMESTAMP_UTC" AS date) AS "day", tp."TOUCHPOINT_TYPE_REPORTING" AS "tt", tp."TOUCHPOINT_TYPE" AS "ty",
         ROW_NUMBER() OVER (PARTITION BY tp."ACCOUNT_ID" ORDER BY tp."TOUCHPOINT_TIMESTAMP_UTC" DESC) AS "rn"
  FROM DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL tp
  WHERE tp."ACCOUNT_SALES_TIER" = 'Tier 4' AND tp."ACCOUNT_ID" IS NOT NULL AND COALESCE(tp."ACCOUNT_IS_AGGREGATOR", false) = false
    AND CAST(tp."TOUCHPOINT_TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-06-13' AND DATE '2026-12-10'
),
ac AS (
  SELECT "aid", MAX(CASE WHEN "rn" = 1 THEN "name" END) AS "name", MAX(CASE WHEN "rn" = 1 THEN "dom" END) AS "dom", MAX("emp") AS "emp",
         MAX(CASE WHEN "rn" = 1 THEN "ind" END) AS "ind", MAX(CASE WHEN "rn" = 1 THEN "reg" END) AS "reg", MAX(CASE WHEN "rn" = 1 THEN "tnow" END) AS "tnow",
         COUNT(*) AS "ntp", MAX("day") AS "last", MAX(CASE WHEN "rn" = 1 THEN "tt" END) AS "lastType",
         MAX(CASE WHEN "ty" IN ('Demo Form Fill', 'Contact Us Form Fill', 'Paid Ads Demo Form Fill') THEN 1 ELSE 0 END) AS "demo"
  FROM tp GROUP BY "aid"
),
cu AS (
  SELECT LOWER("DOMAIN") AS "cdom", COUNT(DISTINCT "WORKSPACE_ID") AS "nws", MIN("CREATED_AT_UTC") AS "ws0", MAX("CREATED_AT_UTC") AS "ws1",
         MAX(CASE WHEN "FIRST_ACTIVATION_UTC" IS NOT NULL THEN 1 ELSE 0 END) AS "act",
         MAX(CASE WHEN "FIRST_INVOICE_UTC" IS NOT NULL AND COALESCE("BINARY_CURRENT_CUSTOMER", 0) = 1 THEN 1 ELSE 0 END) AS "paying",
         SUM(CASE WHEN COALESCE("BINARY_CURRENT_CUSTOMER", 0) = 1 THEN COALESCE("ARR", 0) ELSE 0 END) AS "arr",
         MAX("LATEST_PLAN_CLEAN") AS "plan", SUM(COALESCE("N_CREDITS_SPENT_28D", 0)) AS "cred28", MAX(COALESCE("N_DAYS_ACTIVE_28D", 0)) AS "days28",
         MAX(COALESCE("PQL_PRED_PROB_14D", 0)) AS "pql", SUM(COALESCE("N_BILLING_MODAL_OPENS_28D", 0)) AS "modal28"
  FROM DBT.PROD.CUSTOMERS
  WHERE "CUSTOMER_DOMAIN_SEGMENT" = 'other' AND "DOMAIN" LIKE '%.%' AND LOWER("DOMAIN") NOT IN ('clay.com', 'clay.run', 'clayhq.com')
  GROUP BY LOWER("DOMAIN")
),
sc AS (
  SELECT ac.*, COALESCE(cu."nws", 0) AS "nws", CAST(cu."ws1" AS date) AS "wsLast", COALESCE(cu."act", 0) AS "act", COALESCE(cu."paying", 0) AS "paying",
         COALESCE(cu."arr", 0) AS "arr", cu."plan", COALESCE(cu."cred28", 0) AS "cred28", COALESCE(cu."days28", 0) AS "days28",
         COALESCE(cu."pql", 0) AS "pql", COALESCE(cu."modal28", 0) AS "modal28",
         CASE WHEN COALESCE(ac."emp", 0) >= 200 THEN 30 WHEN ac."emp" >= 50 THEN 22 WHEN ac."emp" >= 20 THEN 14 WHEN ac."emp" >= 10 THEN 8 ELSE 3 END AS "sSize",
         ac."demo" * 20 + CASE WHEN ac."ntp" >= 3 THEN 10 WHEN ac."ntp" = 2 THEN 5 ELSE 0 END AS "sIntent",
         COALESCE(cu."act", 0) * 15 + CASE WHEN COALESCE(cu."days28", 0) >= 5 THEN 10 ELSE 0 END + COALESCE(cu."paying", 0) * 10 AS "sProduct"
  FROM ac LEFT JOIN cu ON cu."cdom" = ac."dom"
  WHERE ac."tnow" = 'Tier 4'
)
SELECT "aid", "name", "dom", "emp", "ind", "reg", "ntp", CAST("last" AS string) AS "last", "lastType", "demo", "nws", CAST("wsLast" AS string) AS "wsLast",
       "act", "paying", "arr", "plan", "cred28", "days28", "pql", "modal28", "sSize", "sIntent", "sProduct", "sSize" + "sIntent" + "sProduct" AS "score"
FROM sc ORDER BY "score" DESC, "emp" DESC NULLS LAST, "last" DESC LIMIT 400
```

### A.9 Page-type rules (CRO)

Rules are checked **in order; the first match wins**.
- `site` = `MARKETING_WEBSITE_SESSIONS.SITE`.
- `host` = the session URL’s host.
- `path` = the entry path, lower-cased, with `/fr`, `/en`, `/es`, `/de` prefixes stripped.
- Patterns are SQL `LIKE`. “clay.com only” rules also require `site = 'marketing_website'`.

| # | Type | Match |
|---|---|---|
| 1 | Conversion pages | site ∈ `signup`, `login` |
| 2 | University | site = `university` |
| 3 | Marketplace | host = `marketplace.clay.com` |
| 4 | Marketplace | path LIKE `/skills%` (any site) |
| 5 | Guides | site = `ploy-guides` |
| 6 | Homepage | clay.com only: path = `/` |
| 7 | Pricing | clay.com only: `/pricing%` |
| 8 | Conversion pages | clay.com only: `/signup%`, `/demo%`, `/contact%`, `/quote%` |
| 9 | Product | clay.com only: `/claygent%`, `/waterfall-enrichment%`, `/signals%`, `/ads%`, `/audiences%`, `/sequencer%`, `/sculptor%`, `/ai-formula%`, `/clay-in-chatgpt%`, `/sdr%`, `/inbound-sdr%`, `/changelog%`, `/mcp%`, `/agent%`, `/account-agents%`, `/workflows%`, `/functions%`, `/providers-signal%`, `/forms%` |
| 10 | Integrations | clay.com only: `/integrations%` |
| 11 | Solutions & use cases | clay.com only: `/use-cases/%`, `/clay-for-%`, `/enterprise%`, `/solutions%`, `/gtm-engineering%` |
| 12 | Customer stories | clay.com only: `/customers%`, `/customer-%` |
| 13 | Blog | clay.com only: `/blog%` |
| 14 | Dossier | clay.com only: `/dossier%`, `/number-of-employees%` |
| 15 | Guides | clay.com only: `/guides%` |
| 16 | Tools | clay.com only: `/tools%`, `/all-tools%` |
| 17 | Glossary | clay.com only: `/glossary%` |
| 18 | Templates/Claybooks | clay.com only: `/templates%`, `/claybooks%` |
| 19 | Webinars & livestreams | clay.com only: `/webinar%`, `/livestreams%` |
| 20 | Careers | clay.com only: `/jobs%`, `/careers%`, `/job-board%` |
| 21 | Not found (404) | clay.com only: `/404%` |
| 22 | Company & community | clay.com only: `/about%`, `/press%`, `/partners%`, `/legal%`, `/privacy%`, `/community%`, `/slack-community%`, `/clay-campus%`, `/community-scholarship%`, `/series-%`, `/gift%`, `/the-wheel%`, `/faq%`, `/experts%` |
| — | Other | everything else (Ploy campaign sites, `/lp/` pages, data tests, certification sites…) |
| — | No attributed session | workspaces whose attributed session isn’t in the sessions table |

**Canonical order** (for the multiselect and tie-breaks): Homepage, Pricing, Conversion pages, Product, Integrations,
Solutions & use cases, Customer stories, Blog, Dossier, Guides, University, Marketplace, Tools, Glossary,
Templates/Claybooks, Webinars & livestreams, Careers, Company & community, Not found (404), Other, No attributed
session.
