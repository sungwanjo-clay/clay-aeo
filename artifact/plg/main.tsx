/**
 * claude.ai artifact entry for the PLG Workspaces dashboard.
 *
 * Data: the VIEWER's "Clay Sigma" connector (Snowflake via Sigma), one query
 * for the latest complete day + one aggregated query per filter state. Results
 * are cached by the platform (watchTool) so reopening is instant and refreshes
 * in the background.
 * Store (`db`): restatement log (weeks/<monday>) and optional goal overrides
 * (config/goals → { rows: GoalRow[] }).
 *
 * Build: node scripts/build-plg-artifact.mjs → dist/plg-artifact.html
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import DashboardView, { paramsFor, type DashboardTab, type Health } from '@/components/plg/DashboardView'
import SocialView, { ChannelPills, type SocialChannel } from '@/components/plg/social/SocialView'
import { buildSocial, channelFallbacks, parseSocialRows, taggedVideos, type SocialMode, type YtChannelDoc } from '@/lib/plg/social/compute'
import { CHANNELS } from '@/lib/plg/social/config'
import { socialSql } from '@/lib/plg/social/sql'
import StartupView from '@/components/plg/startup/StartupView'
import PortfolioView from '@/components/plg/portfolio/PortfolioView'
import type { CompanyRow, PortfolioData, PortfolioMeta, SourcesDoc } from '@/lib/plg/portfolio/data'
import { expandSources } from '@/lib/plg/portfolio/data'
import { listsFromDoc, type Lists } from '@/lib/plg/portfolio/lists'
import { checkAeo, type AeoData, type AeoMeta } from '@/lib/plg/aeo/data'
import { sampleAeo } from '@/lib/plg/aeo/sample'
import AeoView from '@/components/plg/aeo/AeoView'
import { buildStartup, parseStartupRows } from '@/lib/plg/startup/compute'
import { startupSql } from '@/lib/plg/startup/sql'
import type { FilterState } from '@/components/plg/FilterCard'
import { T } from '@/components/plg/ui'
import { resolveQuarters, type GoalRow, type Meta } from '@/lib/plg/compute'
import { DEFAULT_QUARTERS, GUARDRAILS } from '@/lib/plg/config'
import { addDays, mondayOf, todayUTC, type ISODate } from '@/lib/plg/dates'
import { assembleDashboard, planDashboard } from '@/lib/plg/plan'
import { SIGMA, dashboardSql, parseDashboardRows } from '@/lib/plg/sigma'
import { freshnessSql, pickDataEnd } from '@/lib/plg/freshness'
import { OFFLINE_COMBOS, comboQs, covers, relabel } from '@/lib/plg/offline'
import { dailySql, parseDaily, savedDailyRange } from '@/lib/plg/daily'
import { validate, type Name as ContractName } from '@/lib/plg/contracts'

/** Data contract gate (lib/plg/contracts.ts): a result that breaks it throws, so the section shows the problem instead of numbers. */
function guard<T>(name: ContractName, payload: T, keys: string[] = []): T {
  const r = validate(name, payload, keys)
  if (!r.ok) throw new Error(`Data check failed: ${r.problems.slice(0, 3).join('; ')}${r.problems.length > 3 ? ` (+${r.problems.length - 3} more)` : ''}`)
  return payload
}
import SourcesPanel from '@/components/plg/SourcesPanel'
import { aeoSources, creatorsSources, croSources, portfolioSources, socialSources, startupSources, tier4Sources, workspacesSources } from '@/lib/plg/sources'
import Tier4View from '@/components/plg/slg/Tier4View'
import { buildTier4, enrichTier4 } from '@/lib/plg/slg/compute'
import { tier4ListSql, tier4Sql } from '@/lib/plg/slg/tier4sql'
import CroView from '@/components/plg/cro/CroView'
import { buildCro } from '@/lib/plg/cro/compute'
import { croSql, croTrendSql } from '@/lib/plg/cro/sql'
import InsightsView from '@/components/plg/creators/InsightsView'
import { buildCreators, type CreatorsDoc, type RosterDoc } from '@/lib/plg/creators/compute'
import type { ScanDoc } from '@/lib/plg/creators/scan'
import { creatorsSql } from '@/lib/plg/creators/sql'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Mcp = any
type Db = any
declare global { interface Window { claude?: { use(name: string): Promise<any> } } }

const CACHE = { staleTime: 6 * 3600_000, gcTime: 7 * 24 * 3600_000 }
const UNCOVERED = 'The saved copy of this section only covers the default view (Last 7 days). Pick Last 7 days, or connect Clay Sigma in claude.ai Settings → Connectors to see these dates.'
const STORAGE_KEY = 'plg-filters'
const fmtDay = (d: ISODate) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

type Problem = { code: string; message: string } | null

/*
 * Saved default view. Viewers without a working Clay Sigma connection see the default "Last 7 days" view from a copy
 * kept in this page's db (collection `cache`, readable by everyone who can open the page, written by editors). It is
 * refreshed whenever someone with Sigma and edit access loads the default view. Any other range needs Sigma.
 */
/** `ranges`: set by the daily job's multi-view copy (lib/plg/offline.ts): the date ranges it computed. Absent = one view. */
type Cached = { key: string; payload: unknown; storedAt: number; dataEnd: ISODate; ranges?: string[] }
type CacheName = 'main' | 'social' | 'startup' | 'tier4' | 'tier4list' | 'cro' | 'crotrend' | 'creators' | 'daily'
const CACHE_NAMES: CacheName[] = ['main', 'social', 'startup', 'tier4', 'tier4list', 'cro', 'crotrend', 'creators', 'daily']
type Saved = Record<CacheName, Cached | null>
/** Section queries with their own saved copy (each loads only on its tab). */
type SecName = 'tier4' | 'tier4list' | 'cro' | 'crotrend' | 'creators' | 'daily'
const noSaved = (): Saved => ({ main: null, social: null, startup: null, tier4: null, tier4list: null, cro: null, crotrend: null, creators: null, daily: null })
const CACHE_PART = 200_000   // characters per db document (db documents are capped at 256 KB)
async function readCached(db: Db, name: string): Promise<Cached | null> {
  try {
    const h = await db.doc(`cache/${name}`).get()
    if (!h?.exists) return null
    const head = h.data() as { parts: number; key: string; storedAt: number; dataEnd: ISODate; ranges?: string[] }
    const parts = await Promise.all(Array.from({ length: head.parts }, (_, i) => db.doc(`cache/${name}-${i}`).get()))
    if (parts.some((x: any) => !x?.exists)) return null
    const payload = JSON.parse(parts.map((x: any) => x.data().s as string).join(''))
    return { key: head.key, payload, storedAt: head.storedAt, dataEnd: head.dataEnd, ranges: head.ranges }
  } catch { return null }
}
async function writeCached(db: Db, name: string, c: Cached): Promise<boolean> {
  try {
    const json = JSON.stringify(c.payload)
    const n = Math.max(1, Math.ceil(json.length / CACHE_PART))
    for (let i = 0; i < n; i++) await db.doc(`cache/${name}-${i}`).set({ s: json.slice(i * CACHE_PART, (i + 1) * CACHE_PART) })
    await db.doc(`cache/${name}`).set({ parts: n, key: c.key, storedAt: c.storedAt, dataEnd: c.dataEnd })   // header last: readers never see a half-written copy
    return true
  } catch { return false }   // viewers who can't edit the page can't write the copy
}

function problemCopy(p: NonNullable<Problem>): { title: string; body: string; canAllow?: boolean } {
  switch (p.code) {
    case 'no_runtime':
      return { title: 'Open this page in claude.ai', body: 'The dashboard reads Snowflake through your Clay Sigma connector, which is only available when the page is open in claude.ai while signed in.' }
    case 'server_not_connected':
    case 'server_not_found':
    case 'selection_required':
      return { title: 'Connect Clay Sigma', body: 'Add the Clay Sigma connector in claude.ai Settings → Connectors (or pick which one to use if you have several), then reload this page.' }
    case 'needs_reauth':
      return { title: 'Reconnect Clay Sigma', body: 'Your Sigma sign-in expired. Reconnect Clay Sigma in claude.ai Settings → Connectors, then reload.' }
    case 'not_in_manifest':
    case 'approval_required':
    case 'consent_required':
      return { title: 'Allow Clay Sigma for this page', body: 'This page needs your permission to run read-only Sigma queries with your account.', canAllow: true }
    case 'blocked_by_policy':
      return { title: 'Sigma is blocked for your account', body: 'Your organization’s policy blocks this connector tool. Ask a claude.ai admin.' }
    case 'tool_error':
      return { title: 'Sigma rejected the query', body: `${p.message} Check that your Sigma account can read DBT.PROD.FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION, DBT.PROD.CUSTOMERS and FIVETRAN.SALESFORCE.ACCOUNT.` }
    case 'server_unavailable':
      return { title: 'Sigma is not responding', body: 'Sigma or Snowflake did not answer in time. The page will show the last loaded numbers; try again in a minute.' }
    default:
      return { title: 'Could not load PLG metrics', body: p.message }
  }
}

function readSavedQs(): string {
  try { return localStorage.getItem(STORAGE_KEY) ?? '' } catch { return '' }
}
function saveQs(qs: string) {
  try { localStorage.setItem(STORAGE_KEY, qs) } catch { /* storage unavailable */ }
}

const emptyMeta = (dataEnd: ISODate, goals: GoalRow[], restatements: Meta['restatements']): Meta => ({
  min_day: null, max_day: dataEnd, last_ok_at: null, last_run: null,
  restatements, recon_mismatches: [], goals,
})

/** Compare closed-week totals with the stored log; record and return recent restatements. */
async function syncRestatements(db: Db, dataEnd: ISODate, recent: { d: ISODate; n: number }[]): Promise<Meta['restatements']> {
  const byWeek = new Map<ISODate, { n: number; days: number }>()
  for (const p of recent) {
    const wk = mondayOf(p.d)
    const w = byWeek.get(wk) ?? { n: 0, days: 0 }
    w.n += p.n; w.days += 1
    byWeek.set(wk, w)
  }
  const now = new Date().toISOString()
  const out: Meta['restatements'] = []
  for (const [wk, w] of byWeek) {
    if (w.days !== 7 || addDays(wk, 6) > dataEnd) continue // closed, fully covered weeks only
    const ref = db.doc(`weeks/${wk}`)
    try {
      const snap = await ref.get()
      const prev = snap.exists ? (snap.data() as { total: number; previous?: number; restatedAt?: string }) : null
      if (!prev) {
        await ref.set({ total: w.n, firstSeenAt: now, updatedAt: now })
      } else if (prev.total > 0 && Math.abs(w.n - prev.total) / prev.total > GUARDRAILS.restatementPct) {
        await ref.set({ total: w.n, previous: prev.total, restatedAt: now, updatedAt: now })
        out.push({ week_start: wk, old: prev.total, new: w.n, at: now })
      } else if (prev.restatedAt && prev.previous != null && Date.now() - Date.parse(prev.restatedAt) < 14 * 86_400_000) {
        out.push({ week_start: wk, old: prev.previous, new: prev.total, at: prev.restatedAt })
      }
    } catch {
      // Read-only viewers cannot write the log; skip silently.
    }
  }
  return out
}

function App() {
  const [qs, setQs] = useState(readSavedQs)
  const [mcp, setMcp] = useState<Mcp | null | undefined>(undefined)
  const [db, setDb] = useState<Db | null>(null)
  const [goals, setGoals] = useState<GoalRow[]>([])
  const [dataEnd, setDataEnd] = useState<ISODate | null>(null)
  const [result, setResult] = useState<{ key: string; payload: unknown; storedAt: number | null } | null>(null)
  const [problem, setProblem] = useState<Problem>(null)
  const [restatements, setRestatements] = useState<Meta['restatements']>([])
  const [attempt, setAttempt] = useState(0)
  // Saved default view (undefined = not read yet, null = none).
  const [saved, setSaved] = useState<Saved | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const [health, setHealth] = useState<Health | null | undefined>(undefined)
  // Social tab: routed on the hash (#social, #social-peter) so links can point at it.
  const readHash = (): { tab: DashboardTab; channel: SocialChannel } => {
    const h = typeof location !== 'undefined' ? location.hash.slice(1) : ''
    return h === 'social-peter' ? { tab: 'social', channel: 'peter' } : h === 'social-payton' ? { tab: 'social', channel: 'payton' } : h === 'social-eric' ? { tab: 'social', channel: 'eric' }
      : h === 'social' ? { tab: 'social', channel: 'all' } : h === 'startup' ? { tab: 'startup', channel: 'all' } : h === 'portfolio' ? { tab: 'portfolio', channel: 'all' } : h === 'insights' || h.startsWith('insights-idea=') ? { tab: 'insights', channel: 'all' } : h === 'aeo' ? { tab: 'aeo', channel: 'all' } : h === 'tier4' ? { tab: 'workspaces', channel: 'all' } : { tab: 'workspaces', channel: 'all' }
  }
  const [route, setRoute] = useState(readHash)
  const [yt, setYt] = useState<YtChannelDoc[] | null>(null)
  // Video thumbnails per channel (youtube/thumbs-<channelId>, data: URIs written by the YouTube sync).
  const [thumbs, setThumbs] = useState<Record<string, Record<string, string>>>({})
  // Portfolio tab: synced from the Supabase reporting views into db `portfolio/*` (undefined = loading, null = not synced).
  const [portfolio, setPortfolio] = useState<PortfolioData | null | undefined>(undefined)
  const [portfolioLists, setPortfolioLists] = useState<Lists | null>(null)
  // AI visibility: synced from the AEO Supabase project into db `aeo/*` (scripts/sync-aeo.mjs); sample data until then.
  const [aeo, setAeo] = useState<AeoData | null | undefined>(undefined)
  const [downloads, setDownloads] = useState<any>(null)
  // Content insights: the program's placement list + YouTube metadata (youtube/creators, written by scripts/sync-creators.mjs).
  const [creatorsDoc, setCreatorsDoc] = useState<CreatorsDoc | null | undefined>(undefined)
  // Creator roster (youtube/roster, scripts/creator-roster.mjs, weekly with the niche scan).
  const [rosterDoc, setRosterDoc] = useState<RosterDoc | null>(null)
  const [creatorThumbs, setCreatorThumbs] = useState<Record<string, string>>({})
  const [scanThumbs, setScanThumbs] = useState<Record<string, string>>({})
  const allThumbs = useMemo(() => ({ ...scanThumbs, ...creatorThumbs }), [scanThumbs, creatorThumbs])
  // The weekly niche scan (youtube/scan, scripts/niche-scan.mjs + niche-analyze.mjs); null when there isn't one yet.
  const [scanDoc, setScanDoc] = useState<ScanDoc | null>(null)
  const [socialResult, setSocialResult] = useState<{ key: string; payload: unknown } | null>(null)
  const [socialProblem, setSocialProblem] = useState<Problem>(null)
  // Peter defaults to per-video cohorts, All channels to calendar dates; each can switch.
  const [modes, setModes] = useState<Record<SocialChannel, SocialMode>>({ all: 'calendar', peter: 'calendar', payton: 'calendar', eric: 'calendar' })

  // Capabilities
  useEffect(() => {
    if (!window.claude?.use) { queueMicrotask(() => setMcp(null)); return }
    window.claude.use('mcp').then(m => setMcp(m ?? null)).catch(() => setMcp(null))
    window.claude.use('downloads').then(x => setDownloads(x ?? null)).catch(() => setDownloads(null))
    window.claude.use('db').then(async d => {
      if (!d) { setPortfolio(null); setAeo(sampleAeo()); setSaved(noSaved()); return }
      // AI visibility: the synced snapshot, or generated sample data (labelled) until the first sync.
      d.doc('aeo/meta').get().then(async (snap: any) => {
        if (!snap?.exists) { setAeo(sampleAeo()); return }
        const meta = snap.data() as AeoMeta
        const parts = await Promise.all(meta.slices.map(id => d.doc(`aeo/slice-${id}`).get().then((x: any) => [id, x?.exists ? x.data() : null] as const).catch(() => [id, null] as const)))
        const get = (k: string) => d.doc(k).get().then((x: any) => (x?.exists ? x.data() : null)).catch(() => null)
        const [urlParts, narrParts, info] = await Promise.all([
          meta.urls ? Promise.all(meta.slices.map(async id => [id, (await get(`aeo/urls-${id}`))?.u ?? null] as const)) : [],
          meta.narratives ? Promise.all(meta.slices.map(async id => [id, (await get(`aeo/narr-${id}`))?.t ?? null] as const)) : [],
          meta.urls ? get('aeo/urlinfo') : null,
        ])
        const out: AeoData = { meta, slices: Object.fromEntries(parts.filter(([, v]) => v)) as AeoData['slices'],
          urls: Object.fromEntries(urlParts.filter(([, v]) => v)), narr: Object.fromEntries(narrParts.filter(([, v]) => v)), urlInfo: info?.i ?? {} }
        setAeo(checkAeo(out) ? null : out)
      }).catch(() => setAeo(sampleAeo()))
      d.doc('portfolio/lists').get().then((x: any) => setPortfolioLists(x?.exists ? listsFromDoc(x.data()) : null)).catch(() => setPortfolioLists(null))
      d.doc('portfolio/meta').get().then(async (snap: any) => {
        if (!snap?.exists) { setPortfolio(null); return }
        const raw = snap.data() as PortfolioMeta
        const withSources = raw.sourcesDoc
          ? expandSources(raw, await d.doc('portfolio/sources').get().then((x: any) => (x?.exists ? (x.data() as SourcesDoc) : null)).catch(() => null))
          : raw
        // Firm rows live in their own documents once the header would outgrow the document cap (sync-portfolio.mjs).
        const meta = withSources.firmRowChunks
          ? { ...withSources, firmRows: (await Promise.all(Array.from({ length: withSources.firmRowChunks }, (_, i) =>
              d.doc(`portfolio/firmrows-${i}`).get().then((x: any) => (x?.exists ? (x.data()?.rows as PortfolioMeta['firmRows']) : [])).catch(() => [])))).flat() }
          : withSources
        const parts = await Promise.all(Array.from({ length: meta.companyChunks ?? 0 }, (_, i) =>
          d.doc(`portfolio/companies-${i}`).get().then((x: any) => (x?.exists ? (x.data()?.rows as CompanyRow[]) : [])).catch(() => [])))
        setPortfolio({ meta, companies: parts.flat() })
      }).catch(() => setPortfolio(null))
      setDb(d)
      Promise.all(CACHE_NAMES.map(n => readCached(d, n)))
        .then(xs => setSaved(Object.fromEntries(CACHE_NAMES.map((n, i) => [n, xs[i]])) as Saved)).catch(() => setSaved(noSaved()))
      d.doc('youtube/scan').get().then(async (x: any) => {
        const doc = x?.exists ? (x.data() as ScanDoc) : null
        setScanDoc(doc)
        // Niche thumbnails (scripts/niche-thumbs.mjs): this week's new videos and the ideas' source videos.
        if (!doc?.thumbParts) return
        const parts = await Promise.all(Array.from({ length: doc.thumbParts }, (_, i) => d.doc(`youtube/scan-thumbs-${i}`).get().then((y: any) => (y?.exists ? y.data()?.thumbs ?? {} : {})).catch(() => ({}))))
        setScanThumbs(Object.assign({}, ...parts))
      }).catch(() => setScanDoc(null))
      d.doc('youtube/creators').get().then(async (x: any) => {
        const doc = x?.exists ? (x.data() as CreatorsDoc) : null
        setCreatorsDoc(doc)
        if (!doc?.thumbParts) return
        const parts = await Promise.all(Array.from({ length: doc.thumbParts }, (_, i) => d.doc(`youtube/creators-thumbs-${i}`).get().then((y: any) => (y?.exists ? y.data()?.thumbs ?? {} : {})).catch(() => ({}))))
        setCreatorThumbs(Object.assign({}, ...parts))
      }).catch(() => setCreatorsDoc(null))
      d.doc('youtube/roster').get().then((x: any) => setRosterDoc(x?.exists ? (x.data() as RosterDoc) : null)).catch(() => setRosterDoc(null))
      Promise.all(CHANNELS.filter(c => c.youtubeId).map(c => d.doc(`youtube/thumbs-${c.youtubeId}`).get().then((x: any) => [c.id, x?.exists ? x.data()?.thumbs ?? null : null] as const).catch(() => [c.id, null] as const)))
        .then(xs => setThumbs(Object.fromEntries(xs.filter(([, t]) => t)) as Record<string, Record<string, string>>)).catch(() => {})
      Promise.all(CHANNELS.filter(c => c.youtubeId).map(c => d.doc(`youtube/${c.youtubeId}`).get().catch(() => null)))
        .then(snaps => setYt(snaps.filter(x => x?.exists).map(x => x.data() as YtChannelDoc)))
        .catch(() => setYt([]))
      // Daily health check verdict (scripts/health-check.mjs, written by the scheduled check).
      d.doc('config/health').get().then((x: any) => setHealth(x?.exists ? (x.data() as Health) : null)).catch(() => setHealth(null))
      try {
        const snap = await d.doc('config/goals').get()
        const rows = snap.exists ? (snap.data()?.rows as GoalRow[] | undefined) : undefined
        if (Array.isArray(rows)) setGoals(rows)
      } catch { /* no overrides */ }
    }).catch(() => {})
  }, [])

  const handleError = useCallback((e: any) => {
    const code = e?.code ?? 'upstream_error'
    setProblem({ code, message: e?.message ?? String(e) })
    // Authz denials retract data; transient errors keep last-good numbers.
    if (['needs_reauth', 'server_not_connected', 'blocked_by_policy', 'approval_required', 'not_in_manifest'].includes(code)) setResult(null)
  }, [])

  // Latest complete day (re-keys daily via today's date in the SQL).
  useEffect(() => {
    if (!mcp) return
    const input = { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: freshnessSql(todayUTC()) } }
    const unsub = mcp.watchTool(SIGMA.server, 'query', input, (ev: any) => {
      if (ev.type === 'error') return handleError(ev.error)
      const payload = ev.result?.payload as { columns?: string[]; rows?: unknown[][] } | undefined
      const f = payload?.columns && payload.rows ? pickDataEnd(payload, todayUTC()) : null
      if (f?.dataEnd) setDataEnd(f.dataEnd)
      else setProblem({ code: 'no_data', message: `No day has fully loaded in every source${f?.limitedBy.length ? ` (${f.limitedBy.join(', ')})` : ''}.` })
    }, { cache: CACHE })
    return unsub
  }, [mcp, handleError, attempt])

  const quarters = useMemo(() => resolveQuarters(DEFAULT_QUARTERS, goals), [goals])
  // No live data for this viewer: no connector, not allowed, any Sigma error, or no answer within 12 seconds (a pending
  // permission request can wait for minutes). Show the saved default view; live data replaces it if it arrives later.
  const [waitedOut, setWaitedOut] = useState(false)
  useEffect(() => { const t = setTimeout(() => setWaitedOut(true), 12_000); return () => clearTimeout(t) }, [])
  // The VC and Partners company rows read their account detail live, by domain.
  const portfolioQuery = useMemo(() => (mcp ? async (sql: string) => {
    const res = await mcp.callTool(SIGMA.server, 'query', { query: { type: 'connection', connectionId: SIGMA.connectionId, sql } })
    return (res as any)?.payload
  } : undefined), [mcp])
  const sigmaDown = mcp === null || (!result && (!!problem || waitedOut))
  const offline = sigmaDown && !!saved?.main
  const effEnd = offline ? saved!.main!.dataEnd : dataEnd
  // Offline: the daily job's copy covers every preset × comparison (any grain), computed with the default quarters.
  // A filter state it doesn't cover (custom dates) falls back to the default view.
  const savedQuarters = useMemo(() => resolveQuarters(DEFAULT_QUARTERS, []), [])
  const offlineCovers = useCallback((q: string) => {
    if (!saved?.main?.ranges) return q === ''
    const pl = planDashboard(new URLSearchParams(q), saved.main.dataEnd, savedQuarters)
    const sr = { cur: pl.summaries.cur, prev: pl.summaries.prev }
    // A copy without ranges is one view (the default) a page saved: it covers nothing else, so it can't stand in for other dates.
    const ok = (c: Cached | null | undefined) => !c || (c.ranges ? covers(c.ranges, sr) : q === '')
    return covers(saved.main.ranges, pl.summaries) && ok(saved.social) && ok(saved.startup)
  }, [saved, savedQuarters])
  const offlineQs = offline && offlineCovers(qs) ? qs : ''
  const plan = useMemo(() => (effEnd ? planDashboard(new URLSearchParams(offline ? offlineQs : qs), effEnd, offline ? savedQuarters : quarters) : null),
    [effEnd, qs, quarters, offline, offlineQs, savedQuarters])
  const sql = useMemo(() => (plan ? dashboardSql(plan) : null), [plan])
  const defaultSql = useMemo(() => (dataEnd ? dashboardSql(planDashboard(new URLSearchParams(''), dataEnd, quarters)) : null), [dataEnd, quarters])

  // Main query for the current filter state.
  useEffect(() => {
    if (!mcp || !sql) return
    const key = sql
    const input = { query: { type: 'connection', connectionId: SIGMA.connectionId, sql } }
    let retried = false
    const unsub = mcp.watchTool(SIGMA.server, 'query', input, (ev: any) => {
      if (ev.type === 'error') {
        if (ev.error?.retryable && !retried) {
          retried = true
          setTimeout(() => setAttempt(a => a + 1), (ev.error.retryAfterMs ?? 2000) + Math.random() * 1000)
        }
        return handleError(ev.error)
      }
      setProblem(null)
      setResult({ key, payload: ev.result?.payload, storedAt: ev.result?.cache?.storedAt ?? Date.now() })
    }, { cache: CACHE })
    return unsub
  }, [mcp, sql, handleError, attempt])

  // Parse once per result; assemble separately so restatement updates don't re-parse.
  /** The daily job's multi-view copy is never replaced by a single view the page loaded (it would lose the presets). */
  // The daily job's multi-range copy is never replaced by a single view this page loaded, unless it is more than 36 hours
  // old (the job stopped running). A copy one day behind the live data still covers every preset, which a single view doesn't.
  const keepSaved = (name: CacheName) => { const c = saved?.[name]; return !!c?.ranges && Date.now() - c.storedAt < 36 * 3600_000 }
  const offlineMain = useMemo(() => (offline && plan ? (saved!.main!.ranges ? relabel(saved!.main!.payload, plan.summaries) : saved!.main!.payload) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [offline, plan, saved?.main])
  const shownResult = offline ? { key: sql ?? '', payload: offlineMain, storedAt: saved!.main!.storedAt } : result
  const parsed = useMemo(() => {
    if (!plan || !shownResult) return null
    try { return { data: parseDashboardRows(guard('main', shownResult.payload, ['cur', 'prev']), plan), stale: !offline && shownResult.key !== sql } }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, shownResult?.payload, shownResult?.key, sql, offline])

  const view = useMemo(() => {
    if (!parsed || !plan || !effEnd) return null
    if ('error' in parsed) return { error: parsed.error }
    return { v: assembleDashboard(plan, emptyMeta(effEnd, goals, restatements), parsed.data!, 'sigma'), stale: parsed.stale }
  }, [parsed, plan, effEnd, goals, restatements])

  // Keep the saved default view current: when this viewer loads the default view live, store it (editors only;
  // other viewers' writes are refused and ignored).
  useEffect(() => {
    // saved === undefined: the saved copies haven't been read yet, so we can't tell whether writing would clobber one.
    if (!db || saved === undefined || !result || !dataEnd || offline || result.key !== defaultSql || keepSaved('main')) return
    const at = result.storedAt ?? Date.now()
    if (saved?.main && saved.main.storedAt >= at) return
    const c: Cached = { key: result.key, payload: result.payload, storedAt: at, dataEnd }
    writeCached(db, 'main', c).then(ok => { if (ok) setSaved(s => ({ ...(s ?? noSaved()), main: c })) })
  }, [db, result, dataEnd, defaultSql, offline, saved?.main])

  // Restatement log (only when fresh data for the current state arrives).
  const recent = parsed && 'data' in parsed && !parsed.stale ? parsed.data!.dailies.recent : null
  useEffect(() => {
    if (!db || !recent || !dataEnd) return
    let live = true
    syncRestatements(db, dataEnd, recent).then(r => { if (live) setRestatements(r) })
    return () => { live = false }
  }, [db, recent, dataEnd])

  const onChange = useCallback((patch: Partial<FilterState>) => {
    if (!view || !('v' in view) || !view.v) return
    const next = paramsFor(view.v, patch).toString()
    if (offline && !offlineCovers(next)) { setNotice('Custom dates need a Clay Sigma connection: every preset and comparison works without it. Connect Clay Sigma in claude.ai Settings → Connectors, then reload.'); return }
    setNotice(null)
    saveQs(next)
    setQs(next)
  }, [view, offline, offlineCovers])

  const allow = useCallback(async () => {
    if (!mcp) return
    try {
      await mcp.callTool(SIGMA.server, 'query', { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: freshnessSql(todayUTC()) } })
      setProblem(null)
      setAttempt(a => a + 1)
    } catch (e) { handleError(e) }
  }, [mcp, handleError])

  // ── Media properties tab ───────────────────────────────────────────────────────
  useEffect(() => {
    const onHash = () => setRoute(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((tab: DashboardTab, channel: SocialChannel) => {
    const hash = tab === 'social' ? (channel === 'all' ? '#social' : `#social-${channel}`) : tab === 'startup' ? '#startup' : tab === 'portfolio' ? '#portfolio' : tab === 'insights' ? '#insights' : tab === 'aeo' ? '#aeo' : ''
    try { history.replaceState(null, '', hash || location.pathname + location.search) } catch { /* sandboxed */ }
    setRoute({ tab, channel })
  }, [])
  const socialRanges = plan ? { cur: plan.summaries.cur, prev: plan.summaries.prev } : null
  // One query serves both sub-tabs; it waits for the YouTube documents (video → campaign lookup).
  const socialSqlText = useMemo(() => {
    if (!socialRanges || !dataEnd || route.tab !== 'social' || yt == null || offline) return null
    return socialSql({ cur: socialRanges.cur, prev: socialRanges.prev, tagged: taggedVideos(yt, dataEnd), fallbacks: channelFallbacks(yt, dataEnd) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialRanges?.cur[0], socialRanges?.cur[1], socialRanges?.prev[0], socialRanges?.prev[1], route.tab, yt, dataEnd, offline])
  useEffect(() => {
    if (!mcp || !socialSqlText) return
    const key = socialSqlText
    const input = { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: socialSqlText } }
    const unsub = mcp.watchTool(SIGMA.server, 'query', input, (ev: any) => {
      if (ev.type === 'error') { setSocialProblem({ code: ev.error?.code ?? 'upstream_error', message: ev.error?.message ?? '' }); return }
      setSocialProblem(null)
      setSocialResult({ key, payload: ev.result?.payload })
    }, { cache: CACHE })
    return unsub
  }, [mcp, socialSqlText])
  const socialShown = offline ? (saved?.social ? { key: '', payload: saved.social.ranges && socialRanges ? relabel(saved.social.payload, socialRanges) : saved.social.payload } : null) : socialResult
  const socialView = useMemo(() => {
    if (!socialShown || !socialRanges || !effEnd) return null
    try {
      return {
        s: buildSocial({ scope: route.channel, mode: modes[route.channel], cur: socialRanges.cur, prev: socialRanges.prev, dataEnd: effEnd,
          rows: parseSocialRows(guard('social', socialShown.payload)), yt: yt ?? [] }),
        stale: !offline && socialShown.key !== socialSqlText,
      }
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socialShown?.payload, yt, route.channel, modes, socialSqlText, effEnd, offline])

  // ── Startup program tab ──────────────────────────────────────────────────
  const startupSqlText = useMemo(() => (socialRanges && route.tab === 'startup' && !offline ? startupSql(socialRanges) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socialRanges?.cur[0], socialRanges?.cur[1], socialRanges?.prev[0], socialRanges?.prev[1], route.tab, offline])
  const [startupResult, setStartupResult] = useState<{ key: string; payload: unknown } | null>(null)
  const [startupProblem, setStartupProblem] = useState<Problem>(null)
  useEffect(() => {
    if (!mcp || !startupSqlText) return
    const key = startupSqlText
    const input = { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: startupSqlText } }
    const unsub = mcp.watchTool(SIGMA.server, 'query', input, (ev: any) => {
      if (ev.type === 'error') { setStartupProblem({ code: ev.error?.code ?? 'upstream_error', message: ev.error?.message ?? '' }); return }
      setStartupProblem(null)
      setStartupResult({ key, payload: ev.result?.payload })
    }, { cache: CACHE })
    return unsub
  }, [mcp, startupSqlText])
  const startupShown = offline ? (saved?.startup ? { key: '', payload: saved.startup.ranges && socialRanges ? relabel(saved.startup.payload, socialRanges) : saved.startup.payload } : null) : startupResult
  const startupView = useMemo(() => {
    if (!startupShown || !socialRanges || !effEnd) return null
    try {
      return { s: buildStartup({ cur: socialRanges.cur, prev: socialRanges.prev, dataEnd: effEnd, rows: parseStartupRows(guard('startup', startupShown.payload, ['cur'])) }), stale: !offline && startupShown.key !== startupSqlText }
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startupShown?.payload, startupSqlText, effEnd, offline])

  // ── Workspaces sections: Tier 4 hand-raisers and CRO ─────────────────────────
  // One query per piece; rows are labelled by range, so live and saved results go through the same relabel.
  const secRanges = socialRanges ? [socialRanges.cur, socialRanges.prev] : null
  const tier4Text = useMemo(() => (secRanges && route.tab === 'workspaces' && !offline ? tier4Sql(secRanges) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socialRanges?.cur[0], socialRanges?.cur[1], socialRanges?.prev[0], socialRanges?.prev[1], route.tab, offline])
  const croText = useMemo(() => (secRanges && dataEnd && route.tab === 'workspaces' && !offline ? croSql(secRanges, dataEnd) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socialRanges?.cur[0], socialRanges?.cur[1], socialRanges?.prev[0], socialRanges?.prev[1], dataEnd, route.tab, offline])
  // The Page types chart follows the date filter: from the earliest day of the current or comparison period.
  const trendFrom = socialRanges ? [socialRanges.cur[0], socialRanges.prev[0]].sort()[0] : null
  const croTrendText = useMemo(() => (dataEnd && trendFrom && route.tab === 'workspaces' && !offline ? croTrendSql(dataEnd, trendFrom) : null), [dataEnd, trendFrom, route.tab, offline])
  const tier4ListText = useMemo(() => (dataEnd && route.tab === 'workspaces' && !offline ? tier4ListSql(dataEnd) : null), [dataEnd, route.tab, offline])
  // Daily series for the cumulative chart's metric picker: this view's current and previous ranges.
  const dailyText = useMemo(() => {
    if (!plan || !dataEnd || route.tab !== 'workspaces' || offline) return null
    const [lo, hi] = savedDailyRange([plan])
    return dailySql(lo, hi, dataEnd)
  }, [plan, dataEnd, route.tab, offline])
  const creatorsText = useMemo(() => (dataEnd && route.tab === 'insights' && !offline ? creatorsSql(dataEnd) : null), [dataEnd, route.tab, offline])
  const [secRes, setSecRes] = useState<Partial<Record<SecName, { key: string; payload: unknown }>>>({})
  const [secProblem, setSecProblem] = useState<Partial<Record<SecName, Problem>>>({})
  useEffect(() => {
    if (!mcp) return
    const retried = new Set<string>()
    const unsubs = ([['tier4', tier4Text], ['tier4list', tier4ListText], ['cro', croText], ['crotrend', croTrendText], ['creators', creatorsText], ['daily', dailyText]] as const).filter(([, q]) => q).map(([name, q]) =>
      mcp.watchTool(SIGMA.server, 'query', { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: q } }, (ev: any) => {
        if (ev.type === 'error') { setSecProblem(x => ({ ...x, [name]: { code: ev.error?.code ?? 'upstream_error', message: ev.error?.message ?? '' } })); return }
        const payload = ev.result?.payload
        // Sigma occasionally answers a heavy query with no rows at all (seen on Quarter to date, Dec 3); the same
        // query run again returns the full result. Retry once before the section treats it as broken data.
        const empty = !!payload && Array.isArray(payload.rows) && payload.rows.length === 0
        if (empty && !retried.has(q!)) {
          retried.add(q!)
          mcp.callTool(SIGMA.server, 'query', { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: q } })
            .then((res: any) => { setSecProblem(x => ({ ...x, [name]: null })); setSecRes(x => ({ ...x, [name]: { key: q!, payload: res?.payload } })) })
            .catch((e: any) => setSecProblem(x => ({ ...x, [name]: { code: e?.code ?? 'upstream_error', message: e?.message ?? '' } })))
          return
        }
        setSecProblem(x => ({ ...x, [name]: null }))
        setSecRes(x => ({ ...x, [name]: { key: q!, payload } }))
      }, { cache: CACHE }))
    return () => unsubs.forEach(u => u())
  }, [mcp, tier4Text, tier4ListText, croText, croTrendText, creatorsText, dailyText])
  /** Section data: live, or the saved copy when it covers these dates (a single-view copy only covers the default view). */
  const pick = (name: SecName, text: string | null): { payload: unknown; stale: boolean } | { uncovered: true } | null => {
    if (offline) {
      const c = saved?.[name]
      if (!c) return null
      const ok = name === 'tier4list' || name === 'crotrend' || name === 'creators' || name === 'daily' || (c.ranges ? !!secRanges && covers(c.ranges, { cur: secRanges[0], prev: secRanges[1] }) : offlineQs === '')
      return ok ? { payload: c.payload, stale: false } : { uncovered: true }
    }
    const r = secRes[name]
    return r ? { payload: r.payload, stale: r.key !== text } : null
  }
  const croView = useMemo(() => {
    const r = pick('cro', croText)
    if (!r || !socialRanges || !effEnd) return null
    if ('uncovered' in r) return { error: UNCOVERED }
    const end = offline && saved?.cro ? saved.cro.dataEnd : effEnd
    const tr = pick('crotrend', croTrendText)
    // The trend is checked on its own: a bad trend only blanks the Page types chart, never the whole section. A live
    // trend must cover the dates it was asked for; the saved copy, its usual 150+ days.
    let trend: unknown = null, trendError: string | null = null
    if (tr && 'payload' in tr) {
      try { trend = guard('crotrend', tr.payload, !offline && trendFrom ? [`${trendFrom}~${effEnd}`] : []) } catch (e) { trendError = e instanceof Error ? e.message : String(e) }
    }
    try { return { v: buildCro(guard('cro', relabel(r.payload, socialRanges), ['cur', 'prev']), trend, end), stale: r.stale, trendError } } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secRes.cro, secRes.crotrend, saved?.cro, saved?.crotrend, offline, croText, croTrendText, effEnd, socialRanges?.cur[0], socialRanges?.prev[0], socialRanges?.cur[1], socialRanges?.prev[1]])
  const tier4View = useMemo(() => {
    const r = pick('tier4', tier4Text), l0 = pick('tier4list', tier4ListText)
    if (!r || !socialRanges) return null
    if ('uncovered' in r) return { error: UNCOVERED }
    const l = l0 && 'payload' in l0 ? l0 : null
    try {
      const v = buildTier4(guard('tier4', relabel(r.payload, socialRanges), ['cur']), l?.payload ? guard('tier4list', l.payload) : null)
      // Portfolio scrape enrichments (investors, stage, funding), matched on domain.
      if (v.accounts) v.accounts = enrichTier4(v.accounts, portfolio?.companies, portfolio?.meta.firms)
      return { v, stale: r.stale }
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secRes.tier4, secRes.tier4list, saved?.tier4, saved?.tier4list, offline, tier4Text, tier4ListText, portfolio, socialRanges?.cur[0], socialRanges?.prev[0], socialRanges?.cur[1], socialRanges?.prev[1]])

  const dailyView = useMemo(() => {
    const r = pick('daily', dailyText)
    if (!r || 'uncovered' in r) return null
    try { return parseDaily(guard('daily', r.payload)) } catch { return null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secRes.daily, saved?.daily, offline, dailyText])
  const creatorsView = useMemo(() => {
    const r = pick('creators', creatorsText)
    if (!r || !creatorsDoc || !effEnd) return null
    if ('uncovered' in r) return { error: UNCOVERED }
    const end = offline && saved?.creators ? saved.creators.dataEnd : effEnd
    try { return { v: buildCreators(creatorsDoc, guard('creators', r.payload), end, scanDoc, rosterDoc), stale: r.stale } } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secRes.creators, saved?.creators, offline, creatorsText, creatorsDoc, effEnd, scanDoc, rosterDoc])

  // Saved copies of the Media properties and Startup default views: written when this viewer loads them live in the
  // default range, and warmed in the background (at most every 12 h) once this viewer has shown it can write the copy.
  const isDefault = !offline && !!sql && sql === defaultSql
  const [canWrite, setCanWrite] = useState(false)
  useEffect(() => {
    if (!db || saved === undefined || !dataEnd || !isDefault) return
    const live: [CacheName, { key: string; payload: unknown } | null | undefined, string | null][] = [
      ['social', socialResult, socialSqlText], ['startup', startupResult, startupSqlText],
      ['tier4', secRes.tier4, tier4Text], ['tier4list', secRes.tier4list, tier4ListText], ['cro', secRes.cro, croText], ['crotrend', secRes.crotrend, croTrendText], ['creators', secRes.creators, creatorsText]]
    // Not 'daily': a live view covers only its own dates, and the saved copy must cover every preset (the warm job writes it).
    for (const [name, r, text] of live) {
      if (!r || r.key !== text) continue
      if (keepSaved(name)) continue
      const prev = saved?.[name]
      // Same query and saved in the last 6 hours: keep it. Otherwise replace it with this live result (this also corrects a
      // copy the daily job wrote, the next time someone with Sigma opens the tab).
      if (prev && prev.key === r.key && Date.now() - prev.storedAt < 6 * 3600_000) continue
      const c: Cached = { key: r.key, payload: r.payload, storedAt: Date.now(), dataEnd }
      writeCached(db, name, c).then(ok => { if (ok) { setCanWrite(true); setSaved(s => ({ ...(s ?? noSaved()), [name]: c })) } })
    }
  }, [db, dataEnd, isDefault, socialResult, startupResult, socialSqlText, startupSqlText, secRes, tier4Text, tier4ListText, croText, croTrendText, creatorsText, dailyText, saved])
  useEffect(() => {
    if (!db || !mcp || !dataEnd || !isDefault || !socialRanges || yt == null || saved === undefined) return
    let live = true
    ;(async () => {
      // Probe once: only editors can write the copy, so other viewers never spend Sigma queries warming it.
      const ok = canWrite || await db.doc('cache/probe').set({ at: Date.now() }).then(() => true).catch(() => false)
      if (!ok || !live) return
      setCanWrite(true)
      const due = (c: Cached | null) => !c || c.dataEnd !== dataEnd || Date.now() - c.storedAt > 12 * 3600_000
      const jobs: [CacheName, string][] = []
      if (due(saved.social ?? null) && route.tab !== 'social' && !keepSaved('social'))
        jobs.push(['social', socialSql({ cur: socialRanges.cur, prev: socialRanges.prev, tagged: taggedVideos(yt, dataEnd), fallbacks: channelFallbacks(yt, dataEnd) })])
      if (due(saved.startup ?? null) && route.tab !== 'startup' && !keepSaved('startup')) jobs.push(['startup', startupSql(socialRanges)])
      const sr = [socialRanges.cur, socialRanges.prev] as [ISODate, ISODate][]
      if (due(saved.tier4 ?? null) && route.tab !== 'workspaces' && !keepSaved('tier4')) jobs.push(['tier4', tier4Sql(sr)])
      if (due(saved.tier4list ?? null) && route.tab !== 'workspaces' && !keepSaved('tier4list')) jobs.push(['tier4list', tier4ListSql(dataEnd)])
      if (due(saved.cro ?? null) && route.tab !== 'workspaces' && !keepSaved('cro')) jobs.push(['cro', croSql(sr, dataEnd)])
      const [lo, hi] = savedDailyRange(OFFLINE_COMBOS.map(c => planDashboard(new URLSearchParams(comboQs(c.preset, c.compare)), dataEnd, savedQuarters)))
      if (due(saved.crotrend ?? null) && route.tab !== 'workspaces' && !keepSaved('crotrend')) jobs.push(['crotrend', croTrendSql(dataEnd, lo)])
      if (due(saved.creators ?? null) && route.tab !== 'insights' && !keepSaved('creators')) jobs.push(['creators', creatorsSql(dataEnd)])
      if (due(saved.daily ?? null) && !keepSaved('daily')) jobs.push(['daily', dailySql(lo, hi, dataEnd)])
      for (const [name, text] of jobs) {
        try {
          const res = await mcp.callTool(SIGMA.server, 'query', { query: { type: 'connection', connectionId: SIGMA.connectionId, sql: text } })
          const c: Cached = { key: text, payload: res?.payload, storedAt: Date.now(), dataEnd }
          if (live && await writeCached(db, name, c)) setSaved(s => ({ ...(s ?? noSaved()), [name]: c }))
        } catch { /* warming is best effort */ }
      }
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, mcp, dataEnd, isDefault, yt, saved === undefined])

  // "Sources and SQL": the exact SQL for the current filters, built the same way whether or not this viewer has Sigma.
  const sourcesFor = useMemo(() => {
    if (route.tab === 'portfolio') return portfolioSources()
    if (route.tab === 'aeo') return aeoSources(!!aeo?.meta.sample)
    if (route.tab === 'insights') return creatorsSources(effEnd ? creatorsSql(effEnd) : null)
    const sr = plan ? { cur: plan.summaries.cur, prev: plan.summaries.prev } : null
    if (route.tab === 'social') return socialSources(sr && effEnd && yt ? socialSql({ ...sr, tagged: taggedVideos(yt, effEnd), fallbacks: channelFallbacks(yt, effEnd) }) : null)
    if (route.tab === 'startup') return startupSources(sr ? startupSql(sr) : null)
    const ws = workspacesSources(sql, freshnessSql(todayUTC()), plan && effEnd ? dailySql(...savedDailyRange([plan]), effEnd) : null)
    const t4 = tier4Sources(sr ? tier4Sql([sr.cur, sr.prev]) : null, effEnd ? tier4ListSql(effEnd) : null)
    const cr = croSources(sr && effEnd ? croSql([sr.cur, sr.prev], effEnd) : null, effEnd ? croTrendSql(effEnd, sr ? [sr.cur[0], sr.prev[0]].sort()[0] : undefined) : null)
    return { sources: [...ws.sources, ...cr.sources, ...t4.sources], queries: [...ws.queries, ...cr.queries, ...t4.queries], notes: [...(ws.notes ?? []), ...(cr.notes ?? []), ...(t4.notes ?? [])] }
  }, [route.tab, plan, effEnd, yt, sql, aeo])

  const v = view && 'v' in view ? view.v : null
  if (!v) {
    // Still reading the saved copy: don't flash the "connect Sigma" error at viewers who will get the saved view.
    if (sigmaDown && saved === undefined) return <div className="px-4 py-10 sm:px-12" style={{ background: T.page, minHeight: '100vh' }}><p className="text-[16px]" style={{ color: T.muted }}>Loading…</p></div>
    const shown: Problem = mcp === null ? { code: 'no_runtime', message: '' } : problem
    const copy = shown ? problemCopy(shown) : null
    const parseErr = view && 'error' in view ? view.error : null
    return (
      <div className="px-4 py-10 sm:px-12" style={{ background: T.page, minHeight: '100vh' }}>
        <p className="text-[13px] uppercase mb-3" style={{ letterSpacing: '0.14em', color: T.muted, fontFamily: T.mono }}>PLG weekly metrics · Workspaces</p>
        <h1 className="text-[36px] sm:text-[52px] font-bold mb-6" style={{ color: T.ink, letterSpacing: '-0.04em' }}>New workspaces</h1>
        {copy || parseErr ? (
          <div className="max-w-[640px] rounded-2xl p-6 flex flex-col gap-3" style={{ background: T.tile, color: T.ink }}>
            <p className="text-[18px] font-bold">{copy?.title ?? 'The dashboard data failed a check'}</p>
            <p className="text-[15px] leading-relaxed">{copy?.body ?? parseErr}</p>
            {copy?.canAllow && (
              <button onClick={allow} className="self-start rounded-full px-5 py-2.5 text-[15px] font-medium focus:outline-none focus:ring-2"
                style={{ background: T.ink, color: '#fff' }}>Allow and load</button>
            )}
          </div>
        ) : (
          <p className="text-[16px]" style={{ color: T.muted }}>Querying Snowflake through Sigma… The first load takes 10–30 seconds; later visits open from cache.</p>
        )}
      </div>
    )
  }

  const stale = !!(view && 'stale' in view && view.stale)
  const socialPane = route.tab !== 'social' ? null
    : yt != null && yt.length === 0 ? <p className="text-[15px]" style={{ color: T.neg }}>No YouTube data synced yet. Run scripts/sync-youtube.mjs and store its output in this page’s youtube collection.</p>
    : socialProblem && !socialView ? <p className="text-[15px]" style={{ color: T.neg }}>{problemCopy(socialProblem).title}: {problemCopy(socialProblem).body}</p>
    : !socialView ? <p className="text-[15px]" style={{ color: T.muted }}>{offline ? 'No saved copy of this tab yet. It needs a Clay Sigma connection.' : 'Querying Sigma for YouTube traffic… first load takes 10–30 seconds.'}</p>
    : 'error' in socialView ? <p className="text-[15px]" style={{ color: T.neg }}>{socialView.error}</p>
    : <SocialView s={socialView.s} loading={socialView.stale} thumbs={route.channel === "all" ? Object.assign({}, ...Object.values(thumbs)) : thumbs[route.channel] ?? null} />
  const startupPane = route.tab !== 'startup' ? null
    : startupProblem && !startupView ? <p className="text-[15px]" style={{ color: T.neg }}>{problemCopy(startupProblem).title}: {problemCopy(startupProblem).body}</p>
    : !startupView ? <p className="text-[15px]" style={{ color: T.muted }}>{offline ? 'No saved copy of this tab yet. It needs a Clay Sigma connection.' : 'Querying Sigma for startup program traffic… first load takes 10–30 seconds.'}</p>
    : 'error' in startupView ? <p className="text-[15px]" style={{ color: T.neg }}>{startupView.error}</p>
    : <StartupView s={startupView.s} loading={startupView.stale} />
  const croPane = route.tab !== 'workspaces' ? null
    : secProblem.cro && !croView ? <p className="text-[15px]" style={{ color: T.neg }}>{problemCopy(secProblem.cro).title}: {problemCopy(secProblem.cro).body}</p>
    : !croView ? <p className="text-[15px]" style={{ color: T.muted }}>{offline ? 'No saved copy of this section yet. It needs a Clay Sigma connection.' : 'Querying Sigma for landing-page conversion… this one scans site sessions and can take up to a minute.'}</p>
    : 'error' in croView ? <p className="text-[15px]" style={{ color: T.neg }}>{croView.error}</p>
    : <CroView v={croView.v!} loading={croView.stale} range={socialRanges} grain={plan?.params.grain ?? 'week'} trendError={croView.trendError ?? null}
        dataEnd={effEnd ?? null} query={portfolioQuery}
        onExport={downloads ? async (filename, csv) => { await downloads.save({ filename, data: new Blob([csv], { type: 'text/csv' }) }) } : undefined} />
  const tier4Pane = route.tab !== 'workspaces' ? null
    : secProblem.tier4 && !tier4View ? <p className="text-[15px]" style={{ color: T.neg }}>{problemCopy(secProblem.tier4).title}: {problemCopy(secProblem.tier4).body}</p>
    : !tier4View ? <p className="text-[15px]" style={{ color: T.muted }}>{offline ? 'No saved copy of this section yet. It needs a Clay Sigma connection.' : 'Querying Sigma for Tier 4 hand-raisers… first load takes 10–30 seconds.'}</p>
    : 'error' in tier4View ? <p className="text-[15px]" style={{ color: T.neg }}>{tier4View.error}</p>
    : <Tier4View v={tier4View.v!} loading={tier4View.stale}
        onExport={downloads ? async (filename, csv) => { await downloads.save({ filename, data: new Blob([csv], { type: 'text/csv' }) }) } : undefined} />
  const insightsPane = route.tab !== 'insights' ? null
    : creatorsDoc === null ? <p className="text-[15px]" style={{ color: T.neg }}>The creator program list isn’t synced yet. Run scripts/creators-from-sheet.py and scripts/sync-creators.mjs and store the output in this page’s youtube collection.</p>
    : secProblem.creators && !creatorsView ? <p className="text-[15px]" style={{ color: T.neg }}>{problemCopy(secProblem.creators).title}: {problemCopy(secProblem.creators).body}</p>
    : !creatorsView ? <p className="text-[15px]" style={{ color: T.muted }}>{offline && !saved?.creators ? 'No saved copy of this tab yet. It needs a Clay Sigma connection.' : 'Querying Sigma for creator links… first load takes 10–30 seconds.'}</p>
    : 'error' in creatorsView ? <p className="text-[15px]" style={{ color: T.neg }}>{creatorsView.error}</p>
    : <InsightsView d={creatorsView.v!} thumbs={allThumbs} loading={creatorsView.stale}
        onDownload={downloads ? async (filename, text) => { await downloads.save({ filename, data: new Blob([text], { type: 'text/markdown' }) }) } : undefined} />
  return (
    <DashboardView
      insights={insightsPane}
      daily={dailyView}
      sources={<SourcesPanel key={route.tab} src={sourcesFor} />}
      tier4={tier4Pane}
      cro={croPane}
      health={health}
      tab={route.tab}
      aeo={route.tab === 'aeo' ? <AeoView data={aeo} db={db} /> : null}
      startup={startupPane}
      portfolio={route.tab === 'portfolio' ? <PortfolioView data={portfolio} query={portfolioQuery} lists={portfolioLists ?? undefined}
        onExport={downloads ? async (filename, csv) => { await downloads.save({ filename, data: new Blob([csv], { type: 'text/csv' }) }) } : undefined} /> : null}
      onTab={t => go(t, route.channel)}
      socialSubtitle={route.channel === 'peter' ? 'Peter Kang’s YouTube channel (@peterfromclay)'
        : route.channel === 'payton' ? 'Payton’s YouTube channel, Not My Business (@itsnotmybusiness)'
        : route.channel === 'eric' ? 'Eric Nowoslawski’s YouTube channel (@ericnowoslawski) · matched on his affiliate code, by channel'
        : 'YouTube channels · Peter Kang, Payton and Eric Nowoslawski, plus untagged YouTube traffic'}
      social={<div className="flex flex-col gap-6 sm:gap-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <ChannelPills value={route.channel} onChange={c => go('social', c)} />
        </div>
        {socialPane}
      </div>}
      v={v}
      loading={stale}
      error={offline ? null : problem && problem.code !== 'no_runtime' ? problemCopy(problem).title : null}
      notice={offline ? <span className="flex flex-wrap items-center gap-3">
        <span>{notice ?? (saved!.main!.ranges
          ? `Showing saved data through ${fmtDay(saved!.main!.dataEnd)}, refreshed every morning. Every preset, comparison and grain works without Sigma; custom dates need a Clay Sigma connection (claude.ai Settings → Connectors).`
          : `Showing the saved Last 7 days view (data through ${fmtDay(saved!.main!.dataEnd)}). Other dates, comparisons and grains need a Clay Sigma connection: add Clay Sigma in claude.ai Settings → Connectors, then reload.`)}</span>
        {problem && problemCopy(problem).canAllow && <button onClick={allow} className="rounded-full px-4 py-1.5 text-[14px] font-medium" style={{ background: T.ink, color: '#fff' }}>Allow Clay Sigma</button>}
      </span> : null}
      onChange={onChange}
      refreshedAt={offline ? saved!.main!.storedAt : result?.storedAt ?? null}
      sourceNote={offline ? 'Saved copy from the daily refresh (every preset and comparison), no Sigma needed.' : 'Live from Snowflake through your Clay Sigma connector. Cached up to 6 hours.'}
    />
  )
}

createRoot(document.getElementById('root')!).render(<App />)
