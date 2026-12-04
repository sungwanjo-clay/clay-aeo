/**
 * Company detail panel (VC and Partners → Companies → click a row): one live Sigma query per company, by domain.
 * Runs through the viewer's Clay Sigma connector; nothing is stored. Rows come back labelled by k:
 *
 *   acct  Salesforce Account(s) on the domain (FIVETRAN.SALESFORCE.ACCOUNT.DOMAIN_C), most recently active first:
 *         owner, GTME and growth strategist (USER names), HQ, sales tier, account stage, last activity.
 *         HQ = the Shipping address when it has a city, else Billing (Billing is often a stale enrichment:
 *         1mind showed Billing "NH, United Kingdom" and Shipping "San Francisco").
 *   tp    Lead touchpoints on the account domain, newest first, from DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL:
 *         the same dbt model the Inbound lead trail dashboard reads for its "dbt channel" step (one row per
 *         touchpoint: form fill, webinar, event, partner referral), with contact, channel, offer, qualification at the
 *         time, owners, and the sourced opp and GTME meeting dbt ties to it.
 *   act   Latest completed Salesforce Tasks on the account (emails, calls, Gong steps). Excluded, as in the lead trail:
 *         routing tasks, [Gong In] replies and [Sales @ In] calendar responses (they aren't touches).
 *   opp   Opportunities on the account (DBT.PROD.OPPORTUNITIES), open first, then newest.
 *   uc    Use cases from Josh's dbt use-case model (DBT.PROD.USECASE_WORKSPACE_ADOPTION_DAILY, the table behind the
 *         EGS use case feature adoption app): for the company's workspaces (DBT.PROD.CUSTOMERS.DOMAIN = the domain),
 *         each use case with binary_adopted = 1 on at least one day in the last 90 days: days seen, first observed
 *         date (scores made on or before the day only), last day seen, workspaces, and its pillar from USECASE_REGISTRY.
 *   cov   Scoring coverage for the same workspaces and 90 days (USECASE_WORKSPACE_ACTIVITY_DAILY): workspaces matched,
 *         active days, average share of active assets scored, last active day. A use case missing on a day with
 *         unscored assets means "not seen", not "not used".
 */
import { SIGMA } from '../sigma'

const t = (id: string) => `"connection"."${id}"`
export const DETAIL_T = {
  accounts: SIGMA.accounts,                            // FIVETRAN.SALESFORCE.ACCOUNT
  users: 'cf36e4f8-106c-41e6-be04-2b22cb9ac7f1',       // FIVETRAN.SALESFORCE.USER
  touchpoints: '4d8a7488-9cde-4f4f-b451-a712f4e83183', // DBT.PROD.INT_SLG_TOUCHPOINT_FUNNEL_DETAIL
  tasks: '5b2b9189-36a7-44c0-91f6-f742e05fcc45',       // FIVETRAN.SALESFORCE.TASK
  opps: '0489820c-3212-4f40-adda-c37780f1ec43',        // DBT.PROD.OPPORTUNITIES
  customers: SIGMA.customers,                          // DBT.PROD.CUSTOMERS
  adoption: '3c520298-987f-4383-83be-e0bc8a734ccd',    // DBT.PROD.USECASE_WORKSPACE_ADOPTION_DAILY
  activity: 'cc2b6670-31b1-403c-a53a-8e903d34094e',    // DBT.PROD.USECASE_WORKSPACE_ACTIVITY_DAILY
  registry: 'dc71b719-a80d-4034-89c7-6fc121fb4445',    // DBT.PROD.USECASE_REGISTRY
} as const

export const TP_LIMIT = 40
export const ACT_LIMIT = 15
export const OPP_LIMIT = 8
export const UC_DAYS = 90

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

/** 13 text columns after k and ord, so every section fits one UNION ALL. */
const COLS = 13
const pad = (vals: string[]) => [...vals, ...Array(COLS - vals.length).fill('NULL')].map((v, i) => `${v} AS "c${i + 1}"`).join(', ')
const s = (x: string) => `CAST(${x} AS text)`

export function detailSql(domains: string[]): string {
  const ds = [...new Set(domains.map(d => d.trim().toLowerCase()))].filter(d => DOMAIN_RE.test(d))
  if (!ds.length) throw new Error('no valid domain')
  const inList = ds.map(d => `'${d}'`).join(', ')
  return `WITH acct AS (
  SELECT a."ID" AS "id", a."NAME" AS "name", uo."NAME" AS "owner", ug."NAME" AS "gtme", us."NAME" AS "gs",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_CITY" ELSE a."BILLING_CITY" END AS "city",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_STATE" ELSE a."BILLING_STATE" END AS "state",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN a."SHIPPING_COUNTRY" ELSE a."BILLING_COUNTRY" END AS "country",
    CASE WHEN a."SHIPPING_CITY" IS NOT NULL THEN 'Shipping' WHEN a."BILLING_CITY" IS NOT NULL THEN 'Billing' ELSE NULL END AS "hq_src",
    a."SALES_TIER_C" AS "tier", a."ACCOUNT_STAGE_C" AS "stage", a."TYPE" AS "type", a."LAST_ACTIVITY_DATE" AS "last_act",
    ROW_NUMBER() OVER (ORDER BY a."LAST_ACTIVITY_DATE" DESC NULLS LAST, a."CREATED_DATE") AS "rn"
  FROM ${t(DETAIL_T.accounts)} a
  LEFT JOIN ${t(DETAIL_T.users)} uo ON uo."ID" = a."OWNER_ID"
  LEFT JOIN ${t(DETAIL_T.users)} ug ON ug."ID" = a."GTME_C"
  LEFT JOIN ${t(DETAIL_T.users)} us ON us."ID" = a."GROWTH_STRATEGIST_C"
  WHERE a."IS_DELETED" = false AND LOWER(a."DOMAIN_C") IN (${inList})
),
ws AS (
  SELECT DISTINCT CAST(c."WORKSPACE_ID" AS text) AS "wid" FROM ${t(DETAIL_T.customers)} c WHERE LOWER(c."DOMAIN") IN (${inList})
),
tp AS (
  SELECT f.*, ROW_NUMBER() OVER (ORDER BY f."TOUCHPOINT_TIMESTAMP_UTC" DESC) AS "rn"
  FROM ${t(DETAIL_T.touchpoints)} f WHERE LOWER(f."ACCOUNT_DOMAIN") IN (${inList})
),
act AS (
  SELECT k."ACTIVITY_DATE" AS "d", k."SUBJECT" AS "subject", k."TASK_SUBTYPE" AS "subtype", uk."NAME" AS "owner",
    ROW_NUMBER() OVER (ORDER BY k."ACTIVITY_DATE" DESC NULLS LAST, k."CREATED_DATE" DESC) AS "rn"
  FROM ${t(DETAIL_T.tasks)} k
  LEFT JOIN ${t(DETAIL_T.users)} uk ON uk."ID" = k."OWNER_ID"
  WHERE k."IS_DELETED" = false AND k."STATUS" = 'Completed' AND k."ACCOUNT_ID" IN (SELECT "id" FROM acct)
    AND (k."TYPE" IS NULL OR k."TYPE" <> 'Routing')
    AND (k."SUBJECT" IS NULL OR (k."SUBJECT" NOT LIKE '[Gong In]%' AND k."SUBJECT" NOT LIKE '[Sales @ In]%' AND k."SUBJECT" NOT LIKE 'Routing Triggered%'))
),
opp AS (
  SELECT o.*, ROW_NUMBER() OVER (ORDER BY CASE WHEN o."IS_CLOSED" THEN 1 ELSE 0 END, o."CREATED_DATE" DESC) AS "rn"
  FROM ${t(DETAIL_T.opps)} o WHERE o."ACCOUNT_ID" IN (SELECT "id" FROM acct)
),
uc AS (
  SELECT u."USE_CASE" AS "use_case", MAX(u."DISPLAY_NAME") AS "label", MAX(r."PILLAR") AS "pillar", COUNT(DISTINCT u."ACTIVITY_DATE") AS "days",
    MIN(u."FIRST_OBSERVED_ADOPTED_DATE") AS "first_obs", MAX(u."ACTIVITY_DATE") AS "last_seen", COUNT(DISTINCT u."WORKSPACE_ID") AS "n_ws"
  FROM ${t(DETAIL_T.adoption)} u
  LEFT JOIN ${t(DETAIL_T.registry)} r ON r."USE_CASE" = u."USE_CASE"
  WHERE CAST(u."WORKSPACE_ID" AS text) IN (SELECT "wid" FROM ws) AND u."BINARY_ADOPTED" = 1
    AND u."ACTIVITY_DATE" >= CURRENT_DATE - INTERVAL '${UC_DAYS} days'
  GROUP BY 1
),
cov AS (
  SELECT (SELECT COUNT(*) FROM ws) AS "n_ws", COUNT(DISTINCT v."ACTIVITY_DATE") AS "days", AVG(v."SHARE_ASSETS_SCORED") AS "share", MAX(v."ACTIVITY_DATE") AS "last_day"
  FROM ${t(DETAIL_T.activity)} v
  WHERE CAST(v."WORKSPACE_ID" AS text) IN (SELECT "wid" FROM ws) AND v."ACTIVITY_DATE" >= CURRENT_DATE - INTERVAL '${UC_DAYS} days'
)
SELECT 'acct' AS "k", "rn" AS "ord", ${pad([s('"id"'), s('"name"'), s('"owner"'), s('"gtme"'), s('"gs"'),
    s('"city"'), s('"state"'), s('"country"'), s('"hq_src"'), s('"tier"'), s('"stage"'), s('"type"'), s('"last_act"')])} FROM acct WHERE "rn" <= 3
UNION ALL
SELECT 'tp', "rn", ${pad([s('"TOUCHPOINT_TIMESTAMP_UTC"'), s('"CONTACT_NAME"'), s('"CONTACT_JOB_LEVEL"'), s('"TOUCHPOINT_TYPE"'),
    s(`COALESCE(NULLIF("SFDC_OFFER_NAME", 'not applicable'), "EXTERNAL_PLATFORM_OFFER_NAME", "CAMPAIGN_NAME")`), s('"DIRECT_CHANNEL"'),
    s('"QUALIFICATION_STATUS_AT_TOUCHPOINT"'), s('"CONTACT_OWNER_NAME"'), s('"OPP_CURRENT_STAGE_VALUE"'), s('"MEETING_AFTER_BOOKED_DATE"'),
    s('"MEETING_AFTER_OWNER_NAME"'), s('"PARTNER_NAME"'), s('"TOUCHPOINT_SUBTYPE"')])} FROM tp WHERE "rn" <= ${TP_LIMIT}
UNION ALL
SELECT 'act', "rn", ${pad([s('"d"'), s('"subject"'), s('"subtype"'), s('"owner"')])} FROM act WHERE "rn" <= ${ACT_LIMIT}
UNION ALL
SELECT 'opp', "rn", ${pad([s('"CREATED_DATE"'), s('"NAME"'), s('"STAGE_NAME"'), s('"AMOUNT"'), s('"TYPE"'), s('"CLOSE_DATE"'),
    s('"IS_CLOSED"'), s('"IS_WON"'), s('"GTM_ENGINEER"'), s('"OWNER_ROLE"')])} FROM opp WHERE "rn" <= ${OPP_LIMIT}
UNION ALL
SELECT 'uc', 0, ${pad([s('uc."label"'), s('uc."days"'), s('uc."first_obs"'), s('uc."last_seen"'), s('uc."n_ws"'),
    s('uc."pillar"')])} FROM uc
UNION ALL
SELECT 'cov', 0, ${pad([s('cov."n_ws"'), s('cov."days"'), s('cov."share"'), s('cov."last_day"')])} FROM cov`
}

export type DetailAccount = { id: string; name: string; owner: string | null; gtme: string | null; gs: string | null
  city: string | null; state: string | null; country: string | null; hqSource: string | null; tier: string | null; stage: string | null; type: string | null; lastActivity: string | null }
export type DetailTouch = { at: string; contact: string | null; level: string | null; type: string | null; offer: string | null; channel: string | null
  qualification: string | null; contactOwner: string | null; oppStage: string | null; meetingAt: string | null; meetingOwner: string | null; partner: string | null; subtype: string | null }
export type DetailActivity = { at: string | null; subject: string | null; kind: string | null; owner: string | null }
export type DetailOpp = { createdAt: string | null; name: string | null; stage: string | null; amount: number | null; type: string | null
  closeDate: string | null; closed: boolean; won: boolean; gtme: string | null; ownerRole: string | null }
export type DetailUseCase = { label: string; days: number; firstObserved: string | null; lastSeen: string | null; workspaces: number; pillar: string | null }
export type CompanyDetail = {
  accounts: DetailAccount[]; touches: DetailTouch[]; activities: DetailActivity[]; opps: DetailOpp[]; useCases: DetailUseCase[]
  coverage: { workspaces: number; activeDays: number; shareScored: number | null; lastActive: string | null } | null
}

/** Values Salesforce/dbt use for "nothing here". */
const BLANK = new Set(['', 'null', 'unknown', 'undefined', 'not applicable', 'no campaign', 'none'])
const txt = (v: unknown): string | null => (v == null || BLANK.has(String(v).trim().toLowerCase()) ? null : String(v).trim())
const day = (v: unknown): string | null => { const x = txt(v); return x ? x.slice(0, 10) : null }
const numOf = (v: unknown): number | null => { const x = txt(v); if (x == null) return null; const n = Number(x); return Number.isFinite(n) ? n : null }
const bool = (v: unknown) => String(v).toLowerCase() === 'true'
/** Salesforce placeholder users aren't owners. */
const person = (v: unknown): string | null => { const x = txt(v); return x && /integration user/i.test(x) ? null : x }

export function parseDetail(payload: { columns?: string[]; rows?: unknown[][] } | null | undefined): CompanyDetail {
  const out: CompanyDetail = { accounts: [], touches: [], activities: [], opps: [], useCases: [], coverage: null }
  const cols = (payload?.columns ?? []).map(c => c.toLowerCase())
  const ix = (n: string) => cols.indexOf(n)
  const k = ix('k'); const ord = ix('ord')
  if (k < 0) return out
  const c = (row: unknown[], i: number) => row[ix(`c${i}`)]
  const rows = [...(payload?.rows ?? [])].sort((a, b) => Number(a[ord] ?? 0) - Number(b[ord] ?? 0))
  for (const r of rows) {
    switch (r[k]) {
      case 'acct': out.accounts.push({ id: String(c(r, 1)), name: txt(c(r, 2)) ?? '', owner: person(c(r, 3)), gtme: person(c(r, 4)), gs: person(c(r, 5)),
        city: txt(c(r, 6)), state: txt(c(r, 7)), country: txt(c(r, 8)), hqSource: txt(c(r, 9)), tier: txt(c(r, 10)), stage: txt(c(r, 11)), type: txt(c(r, 12)), lastActivity: day(c(r, 13)) }); break
      case 'tp': out.touches.push({ at: String(c(r, 1) ?? ''), contact: txt(c(r, 2)), level: txt(c(r, 3)), type: txt(c(r, 4)), offer: txt(c(r, 5)), channel: txt(c(r, 6)),
        qualification: txt(c(r, 7)), contactOwner: person(c(r, 8)), oppStage: txt(c(r, 9)), meetingAt: day(c(r, 10)), meetingOwner: person(c(r, 11)), partner: txt(c(r, 12)), subtype: txt(c(r, 13)) }); break
      case 'act': out.activities.push({ at: day(c(r, 1)), subject: txt(c(r, 2)), kind: txt(c(r, 3)), owner: person(c(r, 4)) }); break
      case 'opp': out.opps.push({ createdAt: day(c(r, 1)), name: txt(c(r, 2)), stage: txt(c(r, 3)), amount: numOf(c(r, 4)), type: txt(c(r, 5)), closeDate: day(c(r, 6)),
        closed: bool(c(r, 7)), won: bool(c(r, 8)), gtme: person(c(r, 9)), ownerRole: txt(c(r, 10)) }); break
      case 'uc': { const label = txt(c(r, 1)); if (label) out.useCases.push({ label, days: numOf(c(r, 2)) ?? 0, firstObserved: day(c(r, 3)), lastSeen: day(c(r, 4)), workspaces: numOf(c(r, 5)) ?? 0, pillar: txt(c(r, 6)) }); break }
      case 'cov': out.coverage = { workspaces: numOf(c(r, 1)) ?? 0, activeDays: numOf(c(r, 2)) ?? 0, shareScored: numOf(c(r, 3)), lastActive: day(c(r, 4)) }; break
    }
  }
  out.useCases.sort((a, b) => b.days - a.days || a.label.localeCompare(b.label))
  return out
}
