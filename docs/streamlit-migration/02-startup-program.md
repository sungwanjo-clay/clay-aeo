# PLG dashboard → Streamlit: **Startup program** tab, view 1 of 2: **Startup Offer Program**

> **For Cursor.** This document, together with the PDF export of this view, is the full spec for rebuilding the
> **Startup Offer Program** view of the PLG Weekly Metrics dashboard in Streamlit. The result must match the current
> dashboard 1:1: the same numbers, copy, layout, colors, fonts, toggles and interactions.
>
> - **Read `01-workspaces.md` first.** This view reuses everything shared from it: the stack (§1), design system (§2),
>   formatting (§3), page shell and header (§4–5), filters (§6), the sticky filter bar and section bars (§7), banners
>   and loading states (§8), data end (§9), the “What moved” engine (§12) and the Sources panel (§16.2). This doc only
>   lists what is different or new. A reference like **W§7.1** means section 7.1 of `01-workspaces.md`.
> - The Startup program tab has **two views behind one toggle**: Startup Offer Program (this doc) and VC and Partners
>   (`03-vc-and-partners.md`). The toggle is specified here (§3) and reused there.
> - **PDF** = what it looks like. **This doc** = how it behaves, where every number comes from, and the exact copy. If
>   they disagree on logic or wording, this doc wins. If they disagree on look, the PDF wins.
> - Quoted UI copy is verbatim. Keep the typographic characters (`’ – − · ↳ ↑ ↓ ↕ ÷ →`).
> - Code paths (`lib/plg/startup/compute.ts`, `components/plg/startup/StartupView.tsx`, `lib/plg/startup/sql.ts`) refer
>   to the current React codebase (repo `clay-aeo`). If you can read it, it is the reference for anything unclear here.

---

## Contents

1. [What this view is](#1-what-this-view-is)
2. [Page shell: header, tab bar, filters](#2-page-shell)
3. [The program toggle (shared with VC and Partners)](#3-the-program-toggle)
4. [Data model and definitions](#4-data-model-and-definitions)
5. [Page order](#5-page-order)
6. [KPI tiles](#6-kpi-tiles)
7. [Progress chart](#7-progress-chart)
8. [Rate cards](#8-rate-cards)
9. [What moved](#9-what-moved)
10. [Funnel](#10-funnel)
11. [Tiers and why workspaces didn’t qualify](#11-tiers-and-reasons)
12. [Paid campaigns](#12-paid-campaigns)
13. [After redemption: enablement](#13-enablement)
14. [Footer, Sources panel, loading and errors](#14-footer-sources-loading-errors)
15. [Configuration constants](#15-configuration-constants)
16. [Acceptance checklist](#16-acceptance-checklist)
- [Appendix B: SQL (Snowflake)](#appendix-b-sql-snowflake)

---

## 1. What this view is

The inbound funnel of the startup offer page **www.clay.com/clay-for-startups**: who visited it, how many of those
visitors went on to create a Clay workspace, how good those workspaces are (Salesforce tier), whether they activate and
pay, and which paid campaigns drove them. The offer itself hasn’t been sent yet, so every step that depends on it
(applications, eligibility, offer emails, redemption, enablement) is shown as **Not connected**, with a tooltip saying
what is missing. Nothing is ever substituted for a missing source.

One Snowflake query (B.1) feeds the whole view. It runs for the dashboard’s current and comparison ranges and returns
labelled aggregate rows only, never per-person data.

---

## 2. Page shell

Same shell as Workspaces (W§4–6), with these differences:

| Element | Startup Offer Program |
|---|---|
| Eyebrow | `PLG weekly metrics · Startup program · Owner Jenny` |
| H1 | `Startup Offer Program` |
| Sub | `clay.com/clay-for-startups · no offer sent yet` |
| Freshness pill | Same as W§5 (`Data through … · refreshed …`). It describes the dashboard’s data end (W§9), which this view also uses |
| Preset label | Shown, as on Workspaces |
| Tab bar | Active option is **Startup program** (`#E8F6F8`). Both views of this tab highlight the same option. Enable this option (W§5 renders unmigrated tabs disabled) |
| Restatement banner | **Not shown** (Workspaces only) |
| Program toggle | Shown directly under the tab bar (§3) |
| Filter card | Shown, identical to W§6.5. It drives this view’s ranges |
| Sticky filter bar | Shown, identical to W§7.1, **without jump links** (this view has no section anchors) |
| Health banner | Same as W§8.2 |
| Neutral notice | Same as W§4 (shown under the filters when there is one) |
| Sources panel | Collapsed at the bottom, §14 |

Order, top to bottom: header → tab bar → program toggle → sticky filter bar (fixed overlay) → filter card → health
banner → notice → view content (§5) → Sources and SQL panel.

**Routing.** The view is addressed as `#startup` (or `?tab=startup`). The old hash `#startup` must keep working.

**Ranges.** `cur` and `prev` are exactly the Workspaces tab’s current and comparison ranges (W§6.2–6.3, W§10.2:
`summaries.cur` / `summaries.prev`). Grain does nothing on this view (the progress chart is always daily).

---

## 3. The program toggle

A two-option radio switch under the tab bar that flips between the two views of the Startup program tab. It is not a
second tab in the tab bar.

**Look.**
- Container: `role="radiogroup"`, `aria-label="Program view"`. Inline grid with **two equal columns**, radius 16px,
  padding 4px, background `#EFEEEA`. Full width on mobile, **460px** from `sm`. Aligned left (`self-start`).
- A sliding white thumb behind the active option: absolutely positioned, `top 4px; bottom 4px; left 4px;
  width calc(50% − 4px)`, radius 12px, background `#FFFFFF`, shadow `0 1px 3px rgba(0,0,0,0.08)`. It slides with
  `transform: translateX(0%)` (left) or `translateX(100%)` (right), `transition: transform 200ms`.
- Each option is a button (`role="radio"`, `aria-checked`), radius 12px, padding 10px 16px, left-aligned text, above the
  thumb (`z-index` 10). Two lines:
  - label: 15px, weight 600, `ink` when active, `muted` when not;
  - sub: 12px, `faint`.
- Focus: a visible focus ring (`focus-visible`), no outline otherwise.

| Position | Label | Sub | Opens |
|---|---|---|---|
| left | `Startup Offer Program` | `clay.com/clay-for-startups` | this view (`#startup`) |
| right | `VC and Partners` | `VC and accelerator portfolios` | `03-vc-and-partners.md` (`#portfolio`) |

**Behaviour.** Clicking an option switches the view and updates the URL (`#startup` / `#portfolio`, or
`?tab=startup` / `?tab=portfolio`). The tab bar keeps **Startup program** highlighted in both cases. Switching views
keeps the dashboard filters (they only apply to this view; VC and Partners has its own controls).

**Streamlit.** Build it as an HTML component, or as `st.radio(horizontal=True)` restyled with CSS so it matches the
PDF exactly (two-line labels, sliding thumb). A plain `st.radio` look is not acceptable. Persist the choice in
`st.query_params["tab"]`.

---

## 4. Data model and definitions

### 4.1 Tables (warehouse paths)

| Use | Table |
|---|---|
| Startup page visits | `DBT.PROD.MARKETING_PAGEVIEWS` |
| Bot filter | `DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION` |
| Visitor → workspace | `DBT.PROD.COOKIE_TO_WORKSPACE_RELATIONSHIP` |
| Workspace domain, segment, first invoice, current customer | `DBT.PROD.CUSTOMERS` |
| Salesforce tier | `FIVETRAN.SALESFORCE.ACCOUNT` |
| Activation | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` |

### 4.2 Definitions

**Visit.** A page view on `SITE = 'marketing_website'` with `PATH` in `/clay-for-startups` or `/fr/clay-for-startups`,
on a day in `cur` or `prev`. Likely bots are excluded with the same rule as the CRO section (W§14.0): drop a page view
when its IP has `BINARY_BOT_EXCLUSION = 1` **and** it has no Clay user id (`USER_ID` blank, or containing letters:
Clay user ids are numeric). **Visits**
= distinct visitor cookies (`ANONYMOUS_ID`) per range. A visitor’s **first visit day** `d0` is their earliest visit day
inside that range.

**Identified visitor → workspace.** A visitor is linked to every workspace their cookie later signed in to
(`COOKIE_TO_WORKSPACE_RELATIONSHIP`), **only if the cookie maps to at most 3 workspaces** (more = Clay staff or an
agency; those visitors are never identified). Workspaces on Clay’s own domains (`clay.com`, `clay.run`, `clayhq.com`)
are dropped.

**New workspace.** A linked workspace created on or after the visitor’s `d0` and **within 30 days** of it
(`created ≤ d0 + 30`). Only new workspaces count anywhere in this view.

**Class of a workspace** (one per workspace, checked in this order):

| # | Class | Rule |
|---|---|---|
| 1 | `Invalid or missing domain` | `CUSTOMERS.DOMAIN` blank or has no `.` |
| 2 | `Personal email` | `CUSTOMER_DOMAIN_SEGMENT = 'personal'` |
| 3 | `Tier 1` … `Tier 4` | the domain’s Salesforce `SALES_TIER_C` (best tier = `MIN` per lower-cased `DOMAIN_C`, non-deleted accounts), joined only for non-personal segments: the Workspaces tier rule (W§10.3) |
| 4 | `Academic` | segment `academic` |
| 5 | `No Salesforce account` | everything else |

**Tier 1–3 signup domain** (labelled `MQAL` in the code; this is **not** the SLG hand-raise MQAL): a distinct Tier 1–3
company domain among new workspaces. Two workspaces from one company count once.

**Activated.** `BINARY_ACTIVATED_WORKSPACE = 1` and `DAYS_TO_ACTIVATION ≤ 7` on the workspace’s row in
`FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` with `ATTRIBUTION_WINDOW = '90_days'` and `ATTRIBUTION_TYPE = 'first_touch'`.
The golden table: 1 basic + 2 advanced enrichments in one table, within 7 days. (No “matured” filter here, unlike
Workspaces.)

**Paying.** `CUSTOMERS.FIRST_INVOICE_UTC` is not null. **Paying and still active** additionally needs
`BINARY_CURRENT_CUSTOMER = 1` (computed, not shown).

**Channel** of a visitor = the channel of their **first page view in the range** (earliest timestamp), checked in this
order:

| # | Channel | Rule (all text lower-cased; `ref` = `REFERRER`, `raw` = `REFERRER_RAW`, `src` = `UTM_SOURCE`, `med` = `UTM_MEDIUM`) |
|---|---|---|
| 1 | `Paid ads` | `GCLID`, `FBCLID` or `LI_CLICK_ID` set; or `med` in `cpc, ppc, paid, paid_social, paidsocial, display, paid-social` or contains `paid`; or `ref` contains `ads` |
| 2 | `Perk & VC platforms` | `src` or `raw` contains any of `perkbook, startupperks, getproven, supabird, joinsecret, perks, ycombinator, bookface, founderpass` |
| 3 | `Email` | `med` contains `email`, or is `lifecycle` / `newsletter` |
| 4 | `AI assistants` | `ref` or `src` contains `chatgpt, perplexity, claude, gemini, copilot` |
| 5 | `Search` | `ref` in `google, bing, duckduckgo, search.yahoo, yahoo, ecosia, brave` |
| 6 | `Social` | `ref` in `twitter, linkedin, facebook, youtube, reddit, instagram`, or `raw` contains `t.co/`, `linkedin.`, `youtube.`, `reddit.` |
| 7 | `Clay site (internal links)` | `raw` contains `clay.com` |
| 8 | `Other sites` | `ref = 'other'`, or `raw` or `src` non-empty |
| 9 | `Direct` | everything else |

**Paid campaign** of a page view (only paid page views have one):
- Platform: `Google` (gclid), `Meta` (fbclid), `LinkedIn` (LinkedIn click id). Otherwise, when `med` is paid (rule 1):
  `Google` / `LinkedIn` / `Meta` (`src` contains `facebook`, `meta` or `instagram`) by `src`, else `src` itself, else
  `other paid`.
- Campaign: lower-cased `UTM_CAMPAIGN`, or `(no campaign)` when blank.
- A visitor counts once per platform × campaign they arrived through in the range.

### 4.3 What the query returns (B.1)

One table, columns `k, b, d, n, a, p, x, c`. `b` is `cur` or `prev`. Rows by kind `k`:

| `k` | `d` | `n` | `a` | `p` | `x` | `c` |
|---|---|---|---|---|---|---|
| `vis` | `''` | visitors | identified visitors (linked to any workspace, new or not) | 0 | 0 | 0 |
| `cls` | class (§4.2) | distinct domains (business classes only) | identified visitors | new workspaces | new and activated | new and paying |
| `ws` | `''` | new workspaces | activated | paying | paying and still active | eligible (always 0: not connected) |
| `mqn` | `Tier 1` / `Tier 2` / `Tier 3` | Tier 1–3 signup domains | new workspaces | 0 | 0 | 0 |
| `cmp` | `platform|campaign` | visitors | Tier 1–3 signup domains | new workspaces | 0 | 0 |
| `chn` | channel | visitors | Tier 1–3 signup domains | new workspaces | activated | paying |
| `dv` | day | visitors that day | 0 | 0 | 0 | 0 |
| `dw` | first visit day `d0` | new workspaces | activated | Tier 1–3 signup domains | 0 | 0 |
| `cday` | `day|platform|campaign` | visitors | 0 | 0 | 0 | 0 |

`cday` is returned but nothing on the page shows it today; keep it in the query so the SQL matches, and ignore it.

### 4.4 The view model (per range `T` = cur, `P` = prev)

| Field | From |
|---|---|
| `visits`, `identified` | `vis.n`, `vis.a` |
| `newWs`, `activated`, `paid` | `ws.n`, `ws.a`, `ws.p` |
| `tiers[Tier 1..3]` | `{mqal: mqn.n, people: cls.a, newWs: cls.p}` for that tier |
| `mqal` | sum of the three `tiers.mqal` |
| `newWsT13` | sum of the three `tiers.newWs` |
| `reasons` | for `Tier 4, No Salesforce account, Personal email, Academic, Invalid or missing domain`: `cls.p` (new workspaces); keep only > 0; sort descending |
| `channels` | `chn` rows |
| `campaigns` | `cmp` rows split on the first `|` into platform and campaign; sorted by visits descending |
| `days.cur` / `days.prev` | one point per calendar day of the range (inclusive): `visits` from `dv`, `newWs`, `activated`, `mqal` from `dw` (0 when missing) |
| `beforeLaunch` | `cur.end < 2026-07-01` |

`rate(t, k, p)` = `t[k] / t[p]`, or null when `t[p] < 1`.

---

## 5. Page order

A column, gap 24px / 32px from `sm`. The whole content fades to **opacity 0.55** (`aria-busy`) while a new result for
changed filters is loading; the previous result stays on screen until then.

1. KPI tiles (§6)
2. Progress chart (§7)
3. Rate cards (§8)
4. What moved (§9)
5. Funnel (§10)
6. Tiers and reasons (§11)
7. Paid campaigns (§12)
8. After redemption: enablement (§13)
9. Footnote (§14)

**No-data state.** When `beforeLaunch` or `T.visits < 1`, the KPI row is a single tile (§6), and the progress chart
and rate cards are not rendered. The other sections still render with whatever the query returned.

---

## 6. KPI tiles

Grid: 1 column, 2 from `sm`, 4 from `xl`, gap 16px.

**Tile.** Radius 22px, background `tile`, padding 24px, gap 12px.
- Header row: eyebrow + optional InfoTip (W§2.4) with `aria-label` `About {label}`.
- Value: mono, **40px**, line-height 1, `ink`. A muted tile’s value is **22px**, `faint`, line-height tight.
- Body: 15px, `ink`, snug line height.

**Change line** (`dl(cur, prev)`): `{Delta} vs previous period`, where Delta is `fmtPctSigned((cur − prev) / prev)`
colored by sign (W§3); `–` in `zero` color when `prev = 0`.

| # | Label | Value | Body | InfoTip (Def: definition / Source / note) |
|---|---|---|---|---|
| 1 | `Tier 1–3 signup domains` | `fmtInt(T.mqal)` | `{dl(T.mqal, P.mqal)}` | `Distinct Tier 1–3 company domains among new workspaces from startup-page visitors. Two workspaces from one company count once.` / `CUSTOMERS domain → Salesforce tier` |
| 2 | `Total new workspaces` | `fmtInt(T.newWs)` | `{dl(T.newWs, P.newWs)}`, line break, `{fmtInt(T.newWsT13)}` (mono) ` at Tier 1–3` | `Workspaces created within 30 days of a startup-page visit, all tiers and emails.` / `Visitor cookie → workspace (COOKIE_TO_WORKSPACE_RELATIONSHIP)` |
| 3 | `Redemptions` | `Not connected` (muted) | `Not connected until the offer launches` | `Workspaces that applied the startup discount.` / `Stripe promo-code redemptions` / `Not connected until the offer launches.` |
| 4 | `Eligible workspaces` | `Not connected` (muted) | `Source not hooked up yet` | `New workspaces from verified Seed or Series A, VC-backed companies (net-new workspace).` / `Eligibility workflow’s weekly snapshot` / `Not in Snowflake yet.` |

**“Not connected”** everywhere on this view: italic, `faint`, with a native tooltip (`title`) giving the reason. Tile
3’s reason: `No offer sent yet; promo-code redemptions aren’t connected`. Tile 4’s: `Eligibility source isn’t in
Snowflake yet`.

**No-data tile** (replaces the four, grid of 1 column): label `No program data`, value `–` (40px), body
`The startup program launched 2026-07-01. Pick a later range.` (the ISO date as written).

---

## 7. Progress chart

A card with a metric picker, the same component the VC and Partners view uses. **Card** padding 20px / 32px, gap 16px.

**Header row** (wraps, space between, gap 12px):
- Left: H2 `Progress`; under it the metric’s summary line (15px `muted`, 4px top margin).
- Right: a label `Metric` (15px `muted`, gap 12px) and a select (radius 12px, padding 8px 12px, 15px mono `ink`, white,
  1px `border`). The first metric is selected by default. The choice is per viewer and not in the URL.

**Chart** (height 240px; Plotly line chart):
- Margins: top 8, right 12, bottom 0, left 0.
- Horizontal gridlines only, `#ECEAE5`. X axis line `#D9D6CF`, no tick marks. Ticks 12px mono `muted`; x labels
  `fmtShort` (`Nov 4`), thinned so they stay ≥ 24px apart, always keeping the first and last. Y axis: no line, 56px
  wide, ticks formatted with the metric’s formatter (`fmtInt` here).
- **This period**: solid line `pos` `#2F5BEA`, width 2. Dots (radius 4) only when there are ≤ 12 points; a hovered
  point gets radius 5.
- **Previous period**: dashed `4 4` line `#7A7770`, width 2, no dots. Aligned **point by point**: the i-th day of
  `prev` is drawn at the i-th day of `cur`. Drawn only if the metric has any previous values.
- Gaps are connected. No animation.
- Hover: one tooltip, 13px mono, radius 12px, 1px `border`. Title `{cur label}` or `{cur label} (previous: {prev
  label})`. Rows `This period: {value}` and `Previous period: {value}`, `no data` for nulls.

**Footer row** (space between, gap 12px): a legend when the previous line is shown (two swatches, each a 24×6 line in
the series style, then 14px `ink` text: `This period`, `Previous period`), and the metric’s note on the right (13px
`muted`).

**Empty state** (no value in any point): the 240px area shows the metric’s empty text centred, 15px, `faint`, italic,
padding 0 24px.

**Metrics** (in select order). The summary for each count is `{total, mono ink} in this range · {dl(total, prevTotal)}`.

| id | Option label | Points (cur and prev) | Totals for the summary | Note |
|---|---|---|---|---|
| `visits` | `Visits` | `days[].visits` | `T.visits`, `P.visits` | `Unique visitors to the startup page each day.` |
| `newWs` | `New workspaces` | `days[].newWs` | `T.newWs`, `P.newWs` | `By the visitor’s first visit day; a workspace counts if created within 30 days of it.` |
| `mqal` | `Tier 1–3 signup domains` | `days[].mqal` | `T.mqal`, `P.mqal` | `Tier 1–3 company domains with a new workspace, by first visit day.` |
| `activated` | `Activated workspaces` | `days[].activated` | `T.activated`, `P.activated` | `New workspaces that built a golden table within 7 days, by first visit day.` |
| `redemptions` | `Redemptions` | none | summary is `Not connected` (italic `faint`) | empty text: `Redemptions: Not connected. They appear here once the startup discount launches and promo-code redemptions are in Snowflake.` |

Empty text for the four count metrics (only if a day series is missing): `Daily numbers arrive with the next refresh of
this view.`

Note that daily `newWs`, `activated` and `mqal` are bucketed by the visitor’s **first visit day**, so the daily points
for those three need not add up to the range totals (a domain can appear on two days).

---

## 8. Rate cards

Grid: 1 column, 2 from `sm`, 4 from `xl`, gap 16px. Not rendered in the no-data state.

**Card.** Card (white, 1px `border`, radius 22px), padding 20px, gap 8px:
1. eyebrow: the label;
2. value: mono **32px**, line-height 1, `ink`: `fmtPct(r, dp)`, where `dp` = 2 when `r < 0.1`, else 1. A not-connected
   card shows `Not connected` at 20px instead, value color `faint`;
3. 14px `muted`:
   - both rates known: `{pp change} vs previous period ({fmtPct(prev, dp(prev))})`, where the pp change is
     `fmtPp((r − pr) × 100)` in mono colored by sign (no flat clamp here);
   - not connected: the description (row 4 is then omitted);
   - otherwise: `– vs previous period`;
4. 12px `faint`: the description (connected cards only).

| # | Label | Rate | Description | Not connected reason |
|---|---|---|---|---|
| 1 | `Application rate` | – | `Applications ÷ visits` | `Typeform responses aren’t in Snowflake` |
| 2 | `Visit → workspace` | `newWs / visits` | `New workspaces ÷ visits` | |
| 3 | `Tier 1–3 share` | `newWsT13 / newWs` | `Tier 1–3 workspaces ÷ new workspaces` | |
| 4 | `Email open rate` | – | `Email opens ÷ email sends` | `Lifecycle email events aren’t in Snowflake yet` |
| 5 | `Email click-through rate` | – | `Email clicks ÷ email opens` | `Lifecycle email events aren’t in Snowflake yet` |
| 6 | `Redemption rate` | – | `Redeemed ÷ eligible workspaces offered` | `No offer sent yet` |
| 7 | `Activation rate` | `activated / newWs` | `Activated ÷ new workspaces` | |
| 8 | `Paid rate` | `paid / newWs` | `Paying ÷ new workspaces` | |

---

## 9. What moved

The shared card (W§12.1–12.3) with this view’s content. The card’s optional note (14px `muted`, under the H2) is the
low-volume note below.

**Empty** (both periods have 0 visits): `No startup-page visits in either period.`

**Low-volume note** (when `max(T.newWs, P.newWs) < 20`):
`Small numbers: {T.newWs} new workspaces this period and {P.newWs} the period before, so one or two workspaces move every share and rate. A longer date range reads more reliably.`

**Headline lines** (inside `All metrics vs the period before`), with `r(n, d)` = `n/d` or null when `d < 1`:
- `headlineLine('Visits', T.visits, P.visits)`
- `headlineLine('New workspaces', T.newWs, P.newWs)`
- `headlineLine('Tier 1–3 signup domains', T.mqal, P.mqal)`
- `headlineLine('Visit → workspace', r(T.newWs, T.visits), r(P.newWs, P.visits), rate)`
- `headlineLine('Activation rate', r(T.activated, T.newWs), r(P.activated, P.newWs), rate)`
- `headlineLine('Paid rate', r(T.paid, T.newWs), r(P.paid, P.newWs), rate)`

A headline whose current value is null reads **`{label}`**`: not connected` (the value as a mono code run).

**Items by channel** (`byCh(f)`): one item per channel in either period, `cur` = `f(T channel)`, `prev` =
`f(P channel)`, 0 when missing. `hasCh` = either period has `chn` rows (always true with B.1).

**Drivers, in order** (omit any that is null):
1. `driverPara('New workspaces', 'workspaces', {T.newWs, P.newWs}, byCh(newWs))`, with its note set to
   `volumeVsRate(new workspaces, visits, 'visit → workspace')` (below).
2. If `T.mqal` or `P.mqal`: `driverPara('Tier 1–3 signup domains', 'domains', {T.mqal, P.mqal}, byCh(mqal))`. Its note:
   `By tier: {Tier n prev → cur, …}.` listing only tiers with a non-zero value in either period, e.g.
   `By tier: Tier 1 2 → 3, Tier 3 4 → 1.`
3. `driverPara('Visits', 'visits', {T.visits, P.visits}, byCh(visits), {minVolume: 3})`. If at least two channels have
   ≥ 20 visits this period, its note is
   `Visit → workspace by channel: {ch} {rate}, {ch} {rate}, {ch} {rate} (channels with 20+ visits).` with the top three
   by rate (names as mono code runs, rates `pct`).
4. `ratePara('Activation rate', {activated, 'activated workspaces'}, {newWs, 'new workspaces'})` (default `minDen` 20).
5. If `T.paid` or `P.paid`: `ratePara('Paid rate', {paid, 'paying workspaces'}, {newWs, 'new workspaces'})`.

Fallback when there are no channel rows (old cached results only): items for (1) are the tiers’ new workspaces plus
the reasons; items for (2) are the three tiers; items for (3) are the paid campaigns plus a rest item
`Unpaid traffic (organic, direct, referral)` = total − campaigns. With B.1 this never happens; implement it only if
cheap.

**`volumeVsRate(out, inp, rateName)`** (new here; a one-line paragraph that splits a change into volume and conversion):
- Null if `inp.prev = 0`, `inp.cur = 0`, or `out.cur = out.prev`.
- `pr = out.prev / inp.prev`, `cr = out.cur / inp.cur`; volume part `vol = (inp.cur − inp.prev) × pr`; rate part
  `rt = inp.cur × (cr − pr)`. Signed numbers read `+12` / `−3` (U+2212), rounded.
- `rateMove` = `{rateName} rose|fell from {pct(pr)} to {pct(cr)}`.
- Visits unchanged → `Why: visits held at {n}, so all of it is conversion: {rateMove}.`
- `|cr − pr| < 0.0005` → `Why: conversion held at {pct(cr)}, so all of it is volume: visits went from {prev} to {cur}.`
- Otherwise → `Why: more|fewer visits ({prev} → {cur}) account for {vol} workspaces and the {rateMove} for {rt}: mostly volume|mostly conversion.`
  (`mostly volume` when `|vol| ≥ |rt|`.)

**Emerging signals** (up to 2), over this period’s campaigns in visits order. The campaign name is
`{platform} · {campaign}` or `{platform} · no campaign`, shown as a mono code run:
- `x.visits ≥ 20` and (no visits before, or ≥ 5× before):
  `{name}: {visits} visits this period (vs {before}); {newWs} new workspaces, {mqal} Tier 1–3 domains.` With no visits
  before, `(vs …)` reads `(new)`.

**Anomalies**, for each campaign with no visits before, when `T.visits ≥ 50` and the campaign has ≥ 80% of the
period’s visits:
`{name} brought {share}% of this period’s visits ({visits}) and had none the period before, with {newWs} new workspaces. Traffic this concentrated from one new source is often bot or misfiring ad traffic.`

Thousands separators on all visit counts in these sentences.

---

## 10. Funnel

**Card**, padding 20px / 32px, gap 16px. H2 `Funnel`, then (15px `muted`):
`Each count, then its step rate on its own row. Counts change in %, rates in percentage points (pp). Steps without a source read “Not connected” (hover for what’s missing).`

Table, min width 700px, scrolling horizontally on small screens (bleeds −20px on mobile). Columns: `Step` (left),
`This period`, `Period before`, `Change` (right).

**Rows.** Each stage starts with a header row: one cell across all columns, 12px uppercase mono `muted`, letter-spacing
0.12em, padding 20px top, 4px bottom. Then, per step, a **count row**, followed by a **rate row** when the step has a
rate label:
- Count row: padding 12px; label weight 600; definition under it (13px `muted`).
- Rate row: background `#FAF9F6`, padding 8px (left 32px); label 14px, prefixed `↳ ` in `faint`; definition 13px
  `muted`.
- Every row has a 1px `border` bottom.
- Numbers mono; `Period before` in `muted`. Counts `fmtInt`, rates `fmtPct(v, dp)` with `dp` as in §8.
- `Change`: counts `fmtPctSigned((cur − prev) / prev)`; rates the pp difference with `fmtPp`, clamped to `0.0pp` when
  `|pp| < 0.05`. Colored by sign. `–` when either side is null (or prev = 0 for counts).
- A not-connected row shows `Not connected` (italic `faint`, `title` = reason) in `This period` and leaves `Period
  before` and `Change` empty.

| Stage | Row | Kind | Value | Definition (second line) | Not connected reason |
|---|---|---|---|---|---|
| `Site` | `Visits` | count | `visits` | `Snowflake · MARKETING_PAGEVIEWS (www.clay.com/clay-for-startups)` | |
| | `Applications` | count | – | `Typeform` | `Applications come in through a Typeform (clayhq.typeform.com/to/CD561moL) whose responses aren’t in Snowflake yet` |
| | `↳ Application rate` | rate | – | `Applications ÷ visits` | same as Applications |
| `Workspaces` | `Total new workspaces (all tiers)` | count | `newWs` | `Snowflake · CUSTOMERS · created within 30 days of the visit` | |
| | `↳ Visit → workspace` | rate | `newWs / visits` | `Total new workspaces (all tiers) ÷ visits` | |
| | `New workspaces (Tier 1–3)` | count | `newWsT13` | `Snowflake · CUSTOMERS → Salesforce sales tier` | |
| | `↳ Share of all new workspaces` | rate | `newWsT13 / newWs` | `New workspaces (Tier 1–3) ÷ total new workspaces (all tiers)` | |
| | `Eligible workspaces` | count | – | `Startup Offer Eligibility · verified Seed or Series A, VC-backed, net-new workspace` | `Eligibility comes from the eligibility workflow’s weekly snapshot in Snowflake, which isn’t hooked up yet` |
| | `↳ Share of all new workspaces` | rate | – | `Eligible ÷ total new workspaces` | same as Eligible |
| `Email` | `Email sends` | count | – | `Lifecycle (Inflection) · offer emails sent` | `No offer sent yet, and lifecycle email isn’t in Snowflake` |
| | `Email opens` | count | – | `Lifecycle (Inflection) · offer emails opened` | same |
| | `↳ Email open rate` | rate | – | `Email opens ÷ email sends` | same |
| | `Email clicks` | count | – | `Lifecycle (Inflection) · clicks in offer emails` | same |
| | `↳ Email click-through rate` | rate | – | `Email clicks ÷ email opens` | same |
| `Outcome` | `Offer redeemed` | count | – | `Stripe discount applied` | `No offer sent yet` |
| | `↳ Redemption rate` | rate | – | `Redeemed ÷ eligible workspaces offered` | `No offer sent yet` |
| | `Activated workspaces` | count | `activated` | `Snowflake · golden table (1 basic + 2 advanced enrichments in one table) within 7 days` | |
| | `↳ Activation rate` | rate | `activated / newWs` | `Activated workspaces ÷ total new workspaces (all tiers)` | |
| | `Paying workspaces` | count | `paid` | `Snowflake · CUSTOMERS first invoice (the discounted price once the offer launches)` | |
| | `↳ Paid rate` | rate | `paid / newWs` | `Paying workspaces ÷ total new workspaces (all tiers)` | |

The `↳` in the Row column is the prefix, not part of the label.

---

## 11. Tiers and reasons

Two cards side by side from `xl` (columns `3fr` and `2fr`, gap 24px), stacked below.

### 11.1 `Tier 1–3 signup domains and new workspaces by tier`

Card padding 20px / 32px, gap 16px. Sub (15px `muted`):
`Tier 1–3 signup domains = Tier 1–3 company domains with a new workspace (not an SLG MQAL). Share = the tier’s new workspaces ÷ all new workspaces.`

Table, min width 620px. One row per tier (`Tier 1`, `Tier 2`, `Tier 3`):

| Column | Value |
|---|---|
| `Tier` (left) | tier name, weight 600 |
| `T1–3 domains` | `fmtInt(tier.mqal)` |
| `New WS` | `fmtInt(tier.newWs)` |
| `Redeemed` | `Not connected` (reason `No offer sent yet`) |
| `Share of new WS` | a bar and the percentage: a 120×10px rounded track `#E7E5E0` with a `pos` fill of width `share / max share × 100%` (max over the three tiers), then `fmtPct(share)` (mono, min width 48px, right-aligned). Share = `tier.newWs / T.newWs` |
| `Δ share` | `fmtPp((share − prevShare) × 100)` mono colored by sign; `–` when either is null |

### 11.2 `Why new workspaces didn’t qualify`

Card padding 20px / 32px, gap 16px. Sub (15px `muted`): `{n, mono} new workspaces weren’t at a Tier 1–3 domain.` where
`n` = sum of the reasons.

Then one row per reason (non-zero only, largest first), gap 10px. Row grid: `minmax(140px, 190px) 1fr 48px`, gap 12px,
15px `ink`:
- reason name;
- a 12px rounded track `#E7E5E0` with a `#A8A49C` fill of width `people / largest × 100%`;
- the count, right-aligned mono.

Reason order when tied: `Tier 4`, `No Salesforce account`, `Personal email`, `Academic`, `Invalid or missing domain`.

---

## 12. Paid campaigns

**Card**, padding 20px / 32px, gap 16px. H2 `Paid campaigns`, then (15px `muted`):
`The tiles’ metrics for each paid campaign. Judge campaigns on Tier 1–3 signup domains and new workspaces, not visits alone; spend and cost columns need ad spend in Snowflake. Select a campaign for its numbers vs the period before.`

**Section bar** (in-card variant, W§7.2: sticky at `top: var(--plg-sticky)`, background `card`, bleeds to the card
edges), labelled `Filter campaigns`. One chip (W§2.4) per filter, single-select, each followed by its count at 60%
opacity:

| Chip | Matches |
|---|---|
| `All campaigns` | every campaign |
| `Google` / `Meta` / `LinkedIn` | that platform |
| `Other paid` | any other platform |
| `Drove workspaces` | `newWs > 0` |
| `Drove Tier 1–3 domains` | `mqal > 0` |

Counts are over this period’s campaigns. Default: `All campaigns`.

**Table**, min width 900px. Sortable headers (below). Columns:

| Header | Sort key | Value |
|---|---|---|
| `Campaign` (left) | name, A–Z | a button: the campaign, or `No campaign name` for `(no campaign)`. Weight 600, mono, wraps anywhere (`break-all`), underline on hover |
| `Platform` (left) | platform | platform |
| `Visits` | visits | `fmtInt` |
| `Visit → workspace` | rate | `fmtPct(newWs / visits, 1)` |
| `New workspaces` | newWs | `fmtInt` |
| `T1–3 domains` | mqal | `fmtInt` |
| `Spend` | – | `Not connected` (reason `No ad spend table in Snowflake`) |
| `Cost / T1–3 domain` | – | `–` in `faint` |

**Sorting** (same behaviour as the VC and Partners and Media tables):
- Header buttons are uppercase and show `↑` / `↓` on the active column and a faint `↕` (35% opacity) on the others.
  The active header text is `ink`, others `muted`. Set `aria-sort`.
- Clicking the active column flips it. Clicking a new column sorts numbers high to low first, text (Campaign,
  Platform) A to Z first.
- Nulls sort last. Default: Visits, high to low.

**Expanding a row.** Clicking a campaign name toggles it open (one at a time). The open row and its detail row have
background `#E8F6F8`; the open row loses its bottom border. The detail row spans all columns (padding 0 12px 16px) and
holds four stats in a wrapping row (gap 32px × 12px, each min width 110px):
- label: 12px uppercase mono `muted`, letter-spacing 0.1em;
- value: 20px mono;
- change: 12px `muted`, `{fmtPctSigned(change), colored} vs before`, against the same platform × campaign in the
  previous period (`–` when it had none).

Stats: `Visits`, `New workspaces`, `Tier 1–3 domains` (each with a change), and `Visit → workspace` (`fmtPct`, no
change line).

**Empty:** `No paid-click visits to the page in this range.`, or `No paid-click visits to the page in this range for this filter.`
when a filter other than All is on (14px `muted`, spanning all columns).

**Footnote** (13px `muted`): `Paid = a gclid, fbclid or LinkedIn click id, or a paid utm_medium.`

**Streamlit.** The sortable, expandable table needs the bidirectional component from W§18.4 (or `st.dataframe` with
`on_select="rerun"` plus a detail block under the table, if the look can be matched). The chip bar is the in-card sticky
section bar from W§7.3.

---

## 13. Enablement

**Card**, padding 20px / 32px, gap 16px. H2 `After redemption: enablement`, then (15px `muted`):
`Each workspace that redeems the offer gets a series of educational emails with videos and lessons. These show whether the emails get opened and how much of the material each redeemer completes.`

Table, min width 640px. Columns `Metric` (left), `This period` (right), `Definition` (left). Every value is
`Not connected` with its reason as the tooltip. Metric weight 600; definition 14px `muted`.

| Metric | Definition | Not connected reason |
|---|---|---|
| `Enablement emails sent` | `Educational emails sent after a workspace redeems the offer` | `The enablement series isn’t built yet; sends will come from Lifecycle (Inflection)` |
| `Email open rate` | `Enablement emails opened ÷ sent` | `Lifecycle email events aren’t in Snowflake yet` |
| `Email click-through rate` | `Clicks to the material ÷ opens` | `Lifecycle email events aren’t in Snowflake yet` |
| `Material completed` | `Share of the videos and lessons sent that each redeemer finished, averaged across redeemers` | `Needs a completion source for the videos (watch progress) and lessons` |
| `Redeemers who finished everything` | `Redeemed workspaces that completed every piece sent` | `Needs the same completion source` |

---

## 14. Footer, Sources, loading, errors

**Footnote** at the end of the view (14px `muted`):
`Partner penetration and portfolio companies: switch to **VC and Partners** at the top of this tab.` (“VC and
Partners” in bold.)

**Sources and SQL panel** (collapsed, same component as W§16.2) with these rows (columns `DATA`, `SOURCE`, `NOTES`):

| Data | Source | Notes |
|---|---|---|
| `Startup page visits` | `DBT.PROD.MARKETING_PAGEVIEWS, DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION` | `marketing_website, /clay-for-startups (and /fr/), likely bots excluded; paid platform from click ids and utm_medium` |
| `Visitor → workspace` | `DBT.PROD.COOKIE_TO_WORKSPACE_RELATIONSHIP` | `Visitors with at most 3 workspaces; created within 30 days of the first visit` |
| `Domain, first invoice, current customer` | `DBT.PROD.CUSTOMERS` | `Clay’s own domains excluded` |
| `Tier (Tier 1–3 signup domains)` | `FIVETRAN.SALESFORCE.ACCOUNT` | `Tier 1–3 company domains among new workspaces (Marketing Q4 tile rule)` |
| `Activation` | `DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION` | `Golden table (1 basic + 2 advanced enrichments in one table) within 7 days` |

Query block: `Startup program query (current filters)` with the current B.1 text.

**Loading** (first load, nothing to show yet), 15px `muted`:
`Querying Snowflake for startup program traffic… first load takes 10–30 seconds.` (the current copy says “Sigma”;
reword it to the new source).

**Errors.** A query error shows one line in `neg`, 15px: `{title}: {body}` from the same error copy as Workspaces
(W§8.4). A result that can’t be parsed shows its message in `neg`. Wrap the view in its own error boundary named
`Startup Offer Program`.

**Caching.** Cache B.1 on its SQL text for 6 hours (W§1). The query depends only on `cur` and `prev`.

---

## 15. Configuration constants

```python
STARTUP = dict(
    page_paths=["/clay-for-startups", "/fr/clay-for-startups"],
    page_url="www.clay.com/clay-for-startups",
    apply_url="clayhq.typeform.com/to/CD561moL",
    max_workspaces_per_visitor=3,      # cookies mapped to more workspaces are never identified
    internal_domains=["clay.com", "clay.run", "clayhq.com"],
    new_window_days=30,                # workspace created within 30 days of the first visit
    launch="2026-07-01",               # ranges ending before this show the no-data tile
)
ACTIVATION_DAYS = 7
CHANNELS = ["Paid ads", "Perk & VC platforms", "Email", "AI assistants", "Search", "Social",
            "Clay site (internal links)", "Other sites", "Direct"]
PERK_SITES = ["perkbook", "startupperks", "getproven", "supabird", "joinsecret", "perks", "ycombinator",
              "bookface", "founderpass"]
NOT_QUALIFIED = ["Tier 4", "No Salesforce account", "Personal email", "Academic", "Invalid or missing domain"]
```

---

## 16. Acceptance checklist

**Numbers.** For one range (for example the example state in Appendix B), each tile, rate card, funnel row, tier row,
reason and campaign matches the current dashboard exactly. Tier 1–3 signup domains count domains, not workspaces.
The “Not connected” items stay “Not connected”: nothing is filled with zeros.

**Shell.** Tab bar highlights Startup program. The program toggle sits under it, 460px wide from `sm`, and its thumb
slides. The filter card and sticky filter bar work as on Workspaces, without jump links. No restatement banner.

**Sticky.** Scroll down: the compact filter bar appears; scroll into Paid campaigns: its chip bar sticks under the
compact bar and leaves with the card.

**Interactions.** The progress metric picker swaps the chart and summary; Redemptions shows its empty text. Campaign
chips filter and show counts; headers sort with the arrow rules; a campaign opens its four stats with changes.

**Copy.** Every quoted string above, including tooltips (InfoTips and the `title` of each “Not connected”).

---

## Appendix B: SQL (Snowflake)

The exact query the current page runs, with Sigma table ids replaced by warehouse paths and `DATE_ADD` by `DATEADD`.
It was generated for the same example state as `01-workspaces.md` Appendix A:

| Placeholder | Example value | How to compute |
|---|---|---|
| `cur` | `2026-11-12` → `2026-11-25` | the filters (custom dates in this example) |
| `prev` | `2026-10-29` → `2026-11-11` | W§6.3 (previous period) |
| page-view window | `2026-10-29` → `2026-11-25` | the earliest → latest of the four dates |
| `cur` / `prev` bucket | `CASE WHEN day BETWEEN cur THEN 'cur' WHEN day BETWEEN prev THEN 'prev' END` | rows outside both ranges are dropped |
| new-workspace window | `DATEADD('day', 30, fv."d0")` | 30 days after the first visit |
| activation | `"DAYS_TO_ACTIVATION" <= 7` | `ACTIVATION_DAYS` |

The bot rule is the shared one (W§14.0); the tier join is the Workspaces tier rule (non-personal segments only).

### B.1 Startup program (one query for the whole view)

```sql
WITH pv AS (
  SELECT p."ANONYMOUS_ID" AS "aid", CAST(p."TIMESTAMP_UTC" AS date) AS "day", p."TIMESTAMP_UTC" AS "ts", CASE WHEN p."GCLID" IS NOT NULL OR p."FBCLID" IS NOT NULL OR p."LI_CLICK_ID" IS NOT NULL OR LOWER(COALESCE(p."UTM_MEDIUM", '')) IN ('cpc', 'ppc', 'paid', 'paid_social', 'paidsocial', 'display', 'paid-social') OR LOWER(COALESCE(p."UTM_MEDIUM", '')) LIKE '%paid%' OR LOWER(COALESCE(p."REFERRER", '')) LIKE '%ads%' THEN 'Paid ads'
    WHEN LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%perkbook%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%startupperks%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%getproven%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%supabird%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%joinsecret%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%perks%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%ycombinator%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%bookface%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%founderpass%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%perkbook%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%startupperks%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%getproven%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%supabird%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%joinsecret%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%perks%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%ycombinator%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%bookface%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%founderpass%' THEN 'Perk & VC platforms'
    WHEN LOWER(COALESCE(p."UTM_MEDIUM", '')) LIKE '%email%' OR LOWER(COALESCE(p."UTM_MEDIUM", '')) IN ('lifecycle', 'newsletter') THEN 'Email'
    WHEN LOWER(COALESCE(p."REFERRER", '')) LIKE '%chatgpt%' OR LOWER(COALESCE(p."REFERRER", '')) LIKE '%perplexity%' OR LOWER(COALESCE(p."REFERRER", '')) LIKE '%claude%' OR LOWER(COALESCE(p."REFERRER", '')) LIKE '%gemini%' OR LOWER(COALESCE(p."REFERRER", '')) LIKE '%copilot%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%chatgpt%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%perplexity%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%claude%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%gemini%' OR LOWER(COALESCE(p."UTM_SOURCE", '')) LIKE '%copilot%' THEN 'AI assistants'
    WHEN LOWER(COALESCE(p."REFERRER", '')) IN ('google', 'bing', 'duckduckgo', 'search.yahoo', 'yahoo', 'ecosia', 'brave') THEN 'Search'
    WHEN LOWER(COALESCE(p."REFERRER", '')) IN ('twitter', 'linkedin', 'facebook', 'youtube', 'reddit', 'instagram') OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%t.co/%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%linkedin.%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%youtube.%' OR LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%reddit.%' THEN 'Social'
    WHEN LOWER(COALESCE(p."REFERRER_RAW", '')) LIKE '%clay.com%' THEN 'Clay site (internal links)'
    WHEN LOWER(COALESCE(p."REFERRER", '')) = 'other' OR LOWER(COALESCE(p."REFERRER_RAW", '')) <> '' OR LOWER(COALESCE(p."UTM_SOURCE", '')) <> '' THEN 'Other sites'
    ELSE 'Direct' END AS "ch",
         CASE WHEN p."GCLID" IS NOT NULL THEN 'Google' WHEN p."FBCLID" IS NOT NULL THEN 'Meta' WHEN p."LI_CLICK_ID" IS NOT NULL THEN 'LinkedIn'
              WHEN LOWER(COALESCE(p."UTM_MEDIUM", '')) IN ('cpc', 'ppc', 'paid', 'paid_social', 'paidsocial', 'display', 'paid-social') OR LOWER(COALESCE(p."UTM_MEDIUM", '')) LIKE '%paid%'
                THEN CASE WHEN LOWER(p."UTM_SOURCE") LIKE '%google%' THEN 'Google' WHEN LOWER(p."UTM_SOURCE") LIKE '%linkedin%' THEN 'LinkedIn'
                          WHEN LOWER(p."UTM_SOURCE") LIKE '%facebook%' OR LOWER(p."UTM_SOURCE") LIKE '%meta%' OR LOWER(p."UTM_SOURCE") LIKE '%instagram%' THEN 'Meta'
                          ELSE COALESCE(NULLIF(LOWER(p."UTM_SOURCE"), ''), 'other paid') END END AS "platform",
         COALESCE(NULLIF(LOWER(p."UTM_CAMPAIGN"), ''), '(no campaign)') AS "camp"
  FROM DBT.PROD.MARKETING_PAGEVIEWS p
  LEFT JOIN DBT.PROD.MARKETING_IP_CRAWLER_CLASSIFICATION bc ON bc."IP_ADDRESS" = p."IP_ADDRESS"
  WHERE p."SITE" = 'marketing_website' AND p."PATH" IN ('/clay-for-startups', '/fr/clay-for-startups') AND NOT (COALESCE(bc."BINARY_BOT_EXCLUSION", 0) = 1 AND (NULLIF(TRIM(p."USER_ID"), '') IS NULL OR LOWER(p."USER_ID") <> UPPER(p."USER_ID")))
    AND CAST(p."TIMESTAMP_UTC" AS date) BETWEEN DATE '2026-10-29' AND DATE '2026-11-25'
),
fv AS (SELECT "aid", CASE WHEN "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END AS "b", MIN("day") AS "d0" FROM pv WHERE CASE WHEN "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END IS NOT NULL GROUP BY "aid", CASE WHEN "day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN "day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END),
cu AS (
  SELECT "WORKSPACE_ID" AS "wid", MIN("CREATED_AT_UTC") AS "created", MIN(LOWER("DOMAIN")) AS "dom", MIN("CUSTOMER_DOMAIN_SEGMENT") AS "seg",
         MIN("FIRST_INVOICE_UTC") AS "first_inv", MAX("BINARY_CURRENT_CUSTOMER") AS "current"
  FROM DBT.PROD.CUSTOMERS GROUP BY "WORKSPACE_ID"
),
acct AS (
  SELECT LOWER("DOMAIN_C") AS "dom", MIN("SALES_TIER_C") AS "tier"
  FROM FIVETRAN.SALESFORCE.ACCOUNT WHERE "IS_DELETED" = false AND "DOMAIN_C" IS NOT NULL AND "SALES_TIER_C" IS NOT NULL
  GROUP BY LOWER("DOMAIN_C")
),
ck AS (
  SELECT c."ANONYMOUS_ID" AS "aid", c."WORKSPACE_ID" AS "wid", COUNT(*) OVER (PARTITION BY c."ANONYMOUS_ID") AS "nws"
  FROM DBT.PROD.COOKIE_TO_WORKSPACE_RELATIONSHIP c WHERE c."ANONYMOUS_ID" IN (SELECT "aid" FROM fv)
),
lw AS (
  SELECT DISTINCT fv."aid", fv."b", fv."d0", cu."wid", cu."dom",
         CASE WHEN cu."dom" IS NULL OR cu."dom" = '' OR cu."dom" NOT LIKE '%.%' THEN 'Invalid or missing domain'
              WHEN cu."seg" = 'personal' THEN 'Personal email'
              WHEN acct."tier" IS NOT NULL THEN acct."tier"
              WHEN cu."seg" = 'academic' THEN 'Academic' ELSE 'No Salesforce account' END AS "cls",
         CASE WHEN CAST(cu."created" AS date) >= fv."d0" AND CAST(cu."created" AS date) <= DATEADD('day', 30, fv."d0") THEN 1 ELSE 0 END AS "is_new",
         CASE WHEN b."BINARY_ACTIVATED_WORKSPACE" = 1 AND b."DAYS_TO_ACTIVATION" <= 7 THEN 1 ELSE 0 END AS "act",
         CASE WHEN cu."first_inv" IS NOT NULL THEN 1 ELSE 0 END AS "paid",
         CASE WHEN cu."first_inv" IS NOT NULL AND COALESCE(cu."current", 0) = 1 THEN 1 ELSE 0 END AS "active",
         0 AS "elig"
  FROM fv
  JOIN ck ON ck."aid" = fv."aid" AND ck."nws" <= 3
  JOIN cu ON cu."wid" = ck."wid" AND COALESCE(cu."dom", '') NOT IN ('clay.com', 'clay.run', 'clayhq.com')
  LEFT JOIN acct ON acct."dom" = cu."dom" AND COALESCE(cu."seg", '') <> 'personal'
  LEFT JOIN DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION b ON b."WORKSPACE_ID" = cu."wid" AND b."ATTRIBUTION_WINDOW" = '90_days' AND b."ATTRIBUTION_TYPE" = 'first_touch'
),
mq AS (SELECT DISTINCT "aid", "b", "dom" FROM lw WHERE "is_new" = 1 AND "cls" IN ('Tier 1', 'Tier 2', 'Tier 3')),
fc AS (SELECT "aid", "b", "ch" FROM (SELECT pv."aid", CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END AS "b", pv."ch", ROW_NUMBER() OVER (PARTITION BY pv."aid", CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END ORDER BY pv."ts") AS "rn"
  FROM pv pv WHERE CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END IS NOT NULL) x WHERE "rn" = 1),
pc AS (SELECT DISTINCT pv."aid", CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END AS "b", pv."platform", pv."camp" FROM pv pv WHERE pv."platform" IS NOT NULL AND CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END IS NOT NULL)
SELECT 'vis' AS "k", fv."b", '' AS "d", COUNT(DISTINCT fv."aid") AS "n", COUNT(DISTINCT lw."aid") AS "a", 0 AS "p", 0 AS "x", 0 AS "c"
FROM fv LEFT JOIN lw ON lw."aid" = fv."aid" AND lw."b" = fv."b" GROUP BY fv."b"
UNION ALL
SELECT 'cls', "b", "cls", COUNT(DISTINCT CASE WHEN "cls" NOT IN ('Personal email', 'Academic', 'Invalid or missing domain') THEN "dom" END), COUNT(DISTINCT "aid"),
       COUNT(DISTINCT CASE WHEN "is_new" = 1 THEN "wid" END), COUNT(DISTINCT CASE WHEN "is_new" = 1 AND "act" = 1 THEN "wid" END), COUNT(DISTINCT CASE WHEN "is_new" = 1 AND "paid" = 1 THEN "wid" END)
FROM lw GROUP BY "b", "cls"
UNION ALL
SELECT 'ws', "b", '', COUNT(DISTINCT "wid"), COUNT(DISTINCT CASE WHEN "act" = 1 THEN "wid" END), COUNT(DISTINCT CASE WHEN "paid" = 1 THEN "wid" END), COUNT(DISTINCT CASE WHEN "active" = 1 THEN "wid" END), COUNT(DISTINCT CASE WHEN "elig" = 1 THEN "wid" END)
FROM lw WHERE "is_new" = 1 GROUP BY "b"
UNION ALL
SELECT 'mqn', "b", "cls", COUNT(DISTINCT "dom"), COUNT(DISTINCT "wid"), 0, 0, 0
FROM lw WHERE "is_new" = 1 AND "cls" IN ('Tier 1', 'Tier 2', 'Tier 3') GROUP BY "b", "cls"
UNION ALL
SELECT 'cmp', pc."b", pc."platform" || '|' || pc."camp", COUNT(DISTINCT pc."aid"), COUNT(DISTINCT mq."dom"), COUNT(DISTINCT CASE WHEN lw."is_new" = 1 THEN lw."wid" END), 0, 0
FROM pc LEFT JOIN mq ON mq."aid" = pc."aid" AND mq."b" = pc."b" LEFT JOIN lw ON lw."aid" = pc."aid" AND lw."b" = pc."b"
GROUP BY pc."b", pc."platform", pc."camp"
UNION ALL
SELECT 'chn', fc."b", fc."ch", COUNT(DISTINCT fc."aid"), COUNT(DISTINCT mq."dom"), COUNT(DISTINCT CASE WHEN lw."is_new" = 1 THEN lw."wid" END),
       COUNT(DISTINCT CASE WHEN lw."is_new" = 1 AND lw."act" = 1 THEN lw."wid" END), COUNT(DISTINCT CASE WHEN lw."is_new" = 1 AND lw."paid" = 1 THEN lw."wid" END)
FROM fc LEFT JOIN mq ON mq."aid" = fc."aid" AND mq."b" = fc."b" LEFT JOIN lw ON lw."aid" = fc."aid" AND lw."b" = fc."b"
GROUP BY fc."b", fc."ch"
UNION ALL
SELECT 'dv', CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END, CAST(pv."day" AS string), COUNT(DISTINCT pv."aid"), 0, 0, 0, 0
FROM pv pv WHERE CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END IS NOT NULL GROUP BY CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END, CAST(pv."day" AS string)
UNION ALL
SELECT 'cday', CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END, CAST(pv."day" AS string) || '|' || pv."platform" || '|' || pv."camp", COUNT(DISTINCT pv."aid"), 0, 0, 0, 0
FROM pv pv WHERE pv."platform" IS NOT NULL AND CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END IS NOT NULL GROUP BY CASE WHEN pv."day" BETWEEN DATE '2026-11-12' AND DATE '2026-11-25' THEN 'cur' WHEN pv."day" BETWEEN DATE '2026-10-29' AND DATE '2026-11-11' THEN 'prev' END, pv."day", pv."platform", pv."camp"
UNION ALL
SELECT 'dw', "b", CAST("d0" AS string), COUNT(DISTINCT "wid"), COUNT(DISTINCT CASE WHEN "act" = 1 THEN "wid" END),
       COUNT(DISTINCT CASE WHEN "cls" IN ('Tier 1', 'Tier 2', 'Tier 3') THEN "dom" END), 0, 0
FROM lw WHERE "is_new" = 1 GROUP BY "b", CAST("d0" AS string)
```
