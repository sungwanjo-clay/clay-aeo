/**
 * Conversion view model. Pure: Sigma rows (sql.ts), already relabelled to cur / prev for the range rows, in;
 * render-ready numbers out. "New visitors" are first-ever sessions that aren't likely bots and had no workspace;
 * workspaces and new customers are the blended attribution model's (unbounded window, first touch), by the landing
 * page of their attributed session; CTA clicks are within 1 day of the first visit.
 *
 * Every cut is kept by page type, so the section's page-type filter applies to all of it: tiles, channels, devices,
 * entry pages, CTA zones and the trend (`cut(view, types)`).
 */
import { addDays, type ISODate } from '../dates'
import { b, chg, code, driverPara, ratePara, type Block, type Insight, type Item, type Para } from '../insights'
import { PAGE_TYPES } from './pageTypes'

type Row = { k: string; b: string; d: string; n: number; a: number; p: number; x: number; c: number; y: number; z: number; q: number; w: number; t: number }
/** croTrendSql packs a day's page types into one row (k 'dayp'); expand to one 'day' row per page type. */
export function unpackTrend(rows: Row[]): Row[] {
  return rows.flatMap(r => r.k !== 'dayp' ? [r] : r.d.split('|').filter(Boolean).map(t => {
    const f = t.split('~'), n = (i: number) => Number(f[i]) || 0
    return { k: 'day', b: r.b, d: f[0], n: n(1), a: n(2), p: n(3), x: n(4), c: n(5), y: n(6), z: n(7), q: n(8), w: n(9), t: 0 }
  }))
}
/** croSql packs a range × country's page types into one row (k 'lcp', d "country#packed"); expand to 'lc' rows, d = type|country. */
export function unpackCountries(rows: Row[]): Row[] {
  return rows.flatMap(r => {
    if (r.k !== 'lcp') return [r]
    const i = r.d.indexOf('#'), geo = r.d.slice(0, i)
    return r.d.slice(i + 1).split('|').filter(Boolean).map(t => {
      const f = t.split('~'), n = (j: number) => Number(f[j]) || 0
      return { k: 'lc', b: r.b, d: `${f[0]}|${geo}`, n: n(1), a: n(2), p: n(3), x: n(4), c: n(5), y: n(6), z: n(7), q: n(8), w: 0, t: n(9) }
    })
  })
}
export function parseCroRows(payload: unknown): Row[] {
  const t = payload as { columns: string[]; rows: unknown[][] }
  if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error('Unexpected Sigma response shape')
  const ix = Object.fromEntries(t.columns.map((c, i) => [String(c).toLowerCase(), i]))
  const s = (r: unknown[], c: string) => String(r[ix[c]] ?? '')
  const n = (r: unknown[], c: string) => Number(r[ix[c]] ?? 0) || 0
  return t.rows.map(r => ({ k: s(r, 'k'), b: s(r, 'b'), d: s(r, 'd'), n: n(r, 'n'), a: n(r, 'a'), p: n(r, 'p'), x: n(r, 'x'), c: n(r, 'c'), y: n(r, 'y'), z: n(r, 'z'), q: n(r, 'q'), w: n(r, 'w'), t: n(r, 't') }))
}

/** One segment's entry funnel for a period. */
/** customers: of the converted, workspaces that have paid since (first invoice at any time up to now). */
export type Seg = { entries: number; newVisitors: number; converted: number; customers: number; clickers: number; demo: number; selfServe: number; bots: number
  /** New visitors whose first session created a workspace within 24 h (trend rows only; 0 elsewhere). */
  w1: number
  /** Of `converted`, workspaces on a non-personal domain whose Salesforce account is Tier 1–3. */
  tier13: number }
const zero = (): Seg => ({ entries: 0, newVisitors: 0, converted: 0, customers: 0, clickers: 0, demo: 0, selfServe: 0, bots: 0, w1: 0, tier13: 0 })
const seg = (r?: Row): Seg => ({ entries: r?.n ?? 0, newVisitors: r?.a ?? 0, converted: r?.p ?? 0, customers: r?.q ?? 0, clickers: r?.x ?? 0, demo: r?.c ?? 0, selfServe: r?.z ?? 0, bots: r?.y ?? 0, w1: r?.w ?? 0, tier13: r?.t ?? 0 })
const plus = (a: Seg, x: Seg): Seg => ({ entries: a.entries + x.entries, newVisitors: a.newVisitors + x.newVisitors, converted: a.converted + x.converted,
  customers: a.customers + x.customers, clickers: a.clickers + x.clickers, demo: a.demo + x.demo, selfServe: a.selfServe + x.selfServe, bots: a.bots + x.bots, w1: a.w1 + x.w1, tier13: a.tier13 + x.tier13 })
export const rate = (n: number, d: number) => (d > 0 ? n / d : null)
export const convRate = (s: Seg) => rate(s.converted, s.newVisitors)
export const tierShare = (s: Seg) => rate(s.tier13, s.converted)
export const conv1d = (s: Seg) => rate(s.w1, s.newVisitors)
export const ctr = (s: Seg) => rate(s.clickers, s.newVisitors)
export const demoShare = (s: Seg) => rate(s.demo, s.demo + s.selfServe)
export const botShare = (s: Seg) => rate(s.bots, s.entries)

export type SegRow = { id: string; label: string; type?: string; cur: Seg; prev: Seg
  /** The "other pages" remainder in the entry-page table: always listed last. */
  rest?: boolean }
export const ZONE_LABEL: Record<string, string> = { hero: 'Hero', navbar: 'Navbar', body: 'Page body', footer: 'Footer', pricing_cards: 'Pricing plan cards', unknown: 'Not tagged', other: 'Other' }

type Cell = { type: string; key: string; cur: Seg; prev: Seg }
type Click = { type: string; zone: string; cur: { clicks: number; clickers: number }; prev: { clicks: number; clickers: number } }
export type DayRow = { day: ISODate; type: string; s: Seg }

export type CroData = {
  all: { cur: Seg; prev: Seg }
  byChannel: Cell[]; byDevice: Cell[]; paths: Cell[]; zones: Click[]
  /** Per page type, its pages not listed in `paths`, summed, with how many pages that is (empty in older saved copies). */
  pathRest: { type: string; cur: Seg; prev: Seg; pages: { cur: number; prev: number }; wsPages: { cur: number; prev: number } }[]
  /** By IP country (top countries per range, the rest 'Other'); empty in copies saved before it existed. */
  byCountry: Cell[]
  /** Zone × motion, all page types (motion isn't kept by page type). */
  cta: { zone: string; motion: string; cur: { clicks: number; clickers: number }; prev: { clicks: number; clickers: number } }[]
  /** Daily trend by page type (separate query; null until it loads). */
  days: DayRow[] | null
  /** Last day whose CTA-click window (1 day after the visit) has closed. */
  complete: ISODate
}

function cells(rows: Row[], k: string): Cell[] {
  const m = new Map<string, Cell>()
  for (const r of rows.filter(r => r.k === k && (r.b === 'cur' || r.b === 'prev'))) {
    const i = r.d.indexOf('|'); const type = r.d.slice(0, i), key = r.d.slice(i + 1)
    const x = m.get(r.d) ?? { type, key, cur: zero(), prev: zero() }
    x[r.b as 'cur' | 'prev'] = seg(r)
    m.set(r.d, x)
  }
  return [...m.values()]
}

export function buildCro(payload: unknown, trendPayload: unknown | null, dataEnd: ISODate): CroData {
  const rows = unpackCountries(parseCroRows(payload))
  const all = rows.filter(r => r.k === 'all')
  const zones = new Map<string, Click>()
  for (const r of rows.filter(r => r.k === 'lz' && (r.b === 'cur' || r.b === 'prev'))) {
    const i = r.d.indexOf('|'); const type = r.d.slice(0, i), zone = r.d.slice(i + 1)
    const x = zones.get(r.d) ?? { type, zone, cur: { clicks: 0, clickers: 0 }, prev: { clicks: 0, clickers: 0 } }
    x[r.b as 'cur' | 'prev'] = { clicks: r.n, clickers: r.a }
    zones.set(r.d, x)
  }
  const cta = new Map<string, CroData['cta'][number]>()
  for (const r of rows.filter(r => r.k === 'cta' && (r.b === 'cur' || r.b === 'prev'))) {
    const [zone, motion] = r.d.split('|')
    const x = cta.get(r.d) ?? { zone, motion, cur: { clicks: 0, clickers: 0 }, prev: { clicks: 0, clickers: 0 } }
    x[r.b as 'cur' | 'prev'] = { clicks: r.n, clickers: r.a }
    cta.set(r.d, x)
  }
  const rest = new Map<string, CroData['pathRest'][number]>()
  for (const r of rows.filter(r => r.k === 'pathx' && (r.b === 'cur' || r.b === 'prev'))) {
    const x = rest.get(r.d) ?? { type: r.d, cur: zero(), prev: zero(), pages: { cur: 0, prev: 0 }, wsPages: { cur: 0, prev: 0 } }
    const k = r.b as 'cur' | 'prev'
    // pathx carries the page counts in n and y; the rest of the row is a normal segment.
    x[k] = { ...seg(r), entries: 0, bots: 0 }; x.pages[k] = r.n; x.wsPages[k] = r.y
    rest.set(r.d, x)
  }
  const days = trendPayload ? unpackTrend(parseCroRows(trendPayload)).filter(r => r.k === 'day').map(r => ({ day: r.b.slice(0, 10) as ISODate, type: r.d, s: seg(r) })) : null
  return {
    all: { cur: seg(all.find(r => r.b === 'cur')), prev: seg(all.find(r => r.b === 'prev')) },
    byChannel: cells(rows, 'lx'), byDevice: cells(rows, 'ld'), byCountry: cells(rows, 'lc'), paths: cells(rows, 'path'), pathRest: [...rest.values()], zones: [...zones.values()],
    cta: [...cta.values()].sort((a, c) => c.cur.clicks - a.cur.clicks),
    days, complete: addDays(dataEnd, -1),
  }
}

/** Entry-page label: the SQL prefixes paths on other sites with the site id; show where the page lives instead. */
export function pathLabel(type: string, key: string): string {
  if (!key) return '/'
  const i = key.indexOf(':')
  if (i < 0 || key.startsWith('/')) return key
  const site = key.slice(0, i), path = key.slice(i + 1) || '/'
  if (type === 'Marketplace') return `marketplace.clay.com${path === '/' ? '' : path}`
  if (site === 'ploy-guides') return `clay.com${path}`
  if (site === 'university') return `university.clay.com${path === '/' ? '' : path}`
  if (site === 'signup' || site === 'login') return `app.clay.com/${site}${path === '/' ? '' : path}`
  return key
}

/** Sum cells over the selected page types, grouped by their key (channel, device or path). */
function rollup(cs: Cell[], types: Set<string> | null, label = (k: string) => k): SegRow[] {
  const m = new Map<string, SegRow>()
  for (const c of cs) {
    if (types && !types.has(c.type)) continue
    const x = m.get(c.key) ?? { id: c.key, label: label(c.key), type: c.type, cur: zero(), prev: zero() }
    x.cur = plus(x.cur, c.cur); x.prev = plus(x.prev, c.prev)
    m.set(c.key, x)
  }
  return [...m.values()].sort((a, c) => c.cur.newVisitors - a.cur.newVisitors)
}

/** The section's numbers for a page-type selection (null = all page types). */
export type CroCut = {
  total: { cur: Seg; prev: Seg }
  landing: SegRow[]; channels: SegRow[]; devices: SegRow[]; countries: SegRow[]; paths: SegRow[]
  /** How the selection's workspaces spread over its entry pages: pages with a workspace, and the top page's count. Null without pathx rows. */
  spread: { workspaces: number; pagesWithWs: number; topPage: number; listed: number; otherPages: number } | null
  zones: { zone: string; cur: { clicks: number; clickers: number }; prev: { clicks: number; clickers: number }; ss: number | null; demo: number | null }[]
}
export function cut(v: CroData, selected: string[] | null): CroCut {
  const types = selected && selected.length ? new Set(selected) : null
  // Page types: always every type (the table is where you pick them).
  const landing = rollup(v.byChannel.map(c => ({ ...c, key: c.type })), null)
  const order = new Map(PAGE_TYPES.map((t, i) => [t, i]))
  landing.sort((a, c) => c.cur.newVisitors - a.cur.newVisitors || (order.get(a.id as never) ?? 99) - (order.get(c.id as never) ?? 99))
  const channels = rollup(v.byChannel, types), devices = rollup(v.byDevice, types), countries = rollup(v.byCountry, types)
  const total = types ? channels.reduce((a, r) => ({ cur: plus(a.cur, r.cur), prev: plus(a.prev, r.prev) }), { cur: zero(), prev: zero() }) : v.all
  const zm = new Map<string, CroCut['zones'][number]>()
  for (const z of v.zones) {
    if (types && !types.has(z.type)) continue
    const x = zm.get(z.zone) ?? { zone: z.zone, cur: { clicks: 0, clickers: 0 }, prev: { clicks: 0, clickers: 0 }, ss: types ? null : 0, demo: types ? null : 0 }
    x.cur.clicks += z.cur.clicks; x.cur.clickers += z.cur.clickers; x.prev.clicks += z.prev.clicks; x.prev.clickers += z.prev.clickers
    zm.set(z.zone, x)
  }
  if (!types) for (const c of v.cta) { const x = zm.get(c.zone); if (x) { if (c.motion === 'demo') x.demo! += c.cur.clicks; else if (c.motion === 'self_serve') x.ss! += c.cur.clicks } }
  const paths: SegRow[] = v.paths.filter(p => !types || types.has(p.type)).map(p => ({ id: `${p.type}|${p.key}`, label: pathLabel(p.type, p.key), type: p.type, cur: p.cur, prev: p.prev }))
    .sort((a, c) => c.cur.newVisitors - a.cur.newVisitors)
  // The pages not listed, summed into one row, so the table adds up to the selection's totals.
  const rests = v.pathRest.filter(r => !types || types.has(r.type))
  let spread: CroCut['spread'] = null
  if (v.pathRest.length) {
    const other = rests.reduce((a, r) => ({ cur: plus(a.cur, r.cur), prev: plus(a.prev, r.prev), pages: a.pages + r.pages.cur, ws: a.ws + r.wsPages.cur }), { cur: zero(), prev: zero(), pages: 0, ws: 0 })
    if (other.pages > 0) paths.push({ id: '#rest', rest: true, type: types && types.size === 1 ? [...types][0] : 'Several',
      label: `Other ${types && types.size === 1 ? [...types][0] + ' ' : ''}pages (${other.pages.toLocaleString('en-US')} pages, ${other.ws.toLocaleString('en-US')} with a workspace)`, cur: other.cur, prev: other.prev })
    const listedWs = paths.filter(p => !p.rest && p.cur.converted > 0)
    spread = { workspaces: paths.reduce((a, p) => a + p.cur.converted, 0), pagesWithWs: listedWs.length + other.ws,
      topPage: Math.max(0, ...listedWs.map(p => p.cur.converted)), listed: paths.length - (other.pages > 0 ? 1 : 0), otherPages: other.pages }
  }
  return { total, landing, channels, devices, countries, paths, spread, zones: [...zm.values()].sort((a, c) => c.cur.clicks - a.cur.clicks) }
}

/** Daily (or weekly) series per selected page type. */
/** One period of the Page types chart: its days, the comparison period's matching days, and both by page type. */
export type TrendPoint = {
  k: ISODate; start: ISODate; end: ISODate; days: number; partial: boolean
  /** All days of the period; `closed` = only days whose 1-day CTA / signup window has closed (≤ v.complete). */
  cur: Record<string, { all: Seg; closed: Seg }>
  prev: Record<string, { all: Seg; closed: Seg }> | null; pStart: ISODate | null; pEnd: ISODate | null
}

/**
 * The daily trend over the selected dates, bucketed like the Workspaces chart (lib/plg/compute.ts buildCumulative):
 * every day from `from` to `to`, by day, Monday-week or calendar month, with periods the range cuts short kept and
 * flagged `partial` (labelled by their first day in range). The comparison period lines up day by day: day k of the
 * comparison goes in the same period as day k of the current range, so both lines always cover the same number of
 * days.
 */
export function trend(v: CroData, types: string[], grain: 'day' | 'week' | 'month', [from, to]: [ISODate, ISODate], prevRange?: [ISODate, ISODate] | null): TrendPoint[] {
  if (!v.days) return []
  const byDay = new Map<string, Map<string, Seg>>()
  for (const r of v.days) { if (!types.includes(r.type)) continue; const m = byDay.get(r.day) ?? byDay.set(r.day, new Map()).get(r.day)!; m.set(r.type, plus(m.get(r.type) ?? zero(), r.s)) }
  const monday = (d: ISODate) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10) as ISODate }
  const key = (d: ISODate) => (grain === 'week' ? monday(d) : grain === 'month' ? `${d.slice(0, 7)}-01` as ISODate : d)
  const span = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) + 1
  const full = (k: ISODate) => (grain === 'day' ? 1 : grain === 'week' ? 7 : new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate())
  const n = span(from, to), pn = prevRange ? span(prevRange[0], prevRange[1]) : 0
  const add = (rec: Record<string, { all: Seg; closed: Seg }>, d: ISODate) => {
    for (const t of types) {
      const s = byDay.get(d)?.get(t); if (!s) continue
      const x = rec[t] ?? (rec[t] = { all: zero(), closed: zero() })
      x.all = plus(x.all, s); if (d <= v.complete) x.closed = plus(x.closed, s)
    }
  }
  const out: TrendPoint[] = []
  for (let i = 0; i < n; i++) {
    const d = addDays(from, i), k = key(d)
    let pt = out[out.length - 1]
    if (!pt || pt.k !== k) { pt = { k, start: d, end: d, days: 0, partial: false, cur: {}, prev: prevRange ? {} : null, pStart: null, pEnd: null }; out.push(pt) }
    pt.end = d; pt.days++; add(pt.cur, d)
    if (prevRange && i < pn) { const pd = addDays(prevRange[0], i); pt.pStart ??= pd; pt.pEnd = pd; add(pt.prev!, pd) }
  }
  for (const pt of out) pt.partial = pt.days < full(pt.k)
  return out
}
/** First day the loaded trend covers (a saved copy may start after the selected range). */
export const trendStart = (v: CroData) => (v.days?.length ? v.days.reduce((a, r) => (r.day < a ? r.day : a), v.days[0].day) : null)

/** What moved for Conversion (lib/plg/insights.ts rules), for the selection. */
export function croInsight(c: CroCut): Insight {
  const { cur, prev } = c.total
  if (!cur.newVisitors && !prev.newVisitors) return { headline: [], drivers: [], emerging: [], anomalies: [], goals: [], empty: 'No new visitors in either period.' }
  const conv = (rows: SegRow[]): Item[] => rows.map(r => ({ label: r.label, cur: r.cur.converted, prev: r.prev.converted }))
  const visits = (rows: SegRow[]): Item[] => rows.map(r => ({ label: r.label, cur: r.cur.newVisitors, prev: r.prev.newVisitors }))
  const drivers: (Para | Block)[] = []
  const d1 = driverPara('Workspaces (attribution model)', 'workspaces', { cur: cur.converted, prev: prev.converted }, conv(c.landing), { minVolume: 10, noun: 'page types' })
  if (d1) drivers.push(d1)
  const d2 = driverPara('New visitors', 'visitors', { cur: cur.newVisitors, prev: prev.newVisitors }, visits(c.landing), { minVolume: 100, noun: 'page types' })
  if (d2) drivers.push(d2)
  const r1 = ratePara('Workspaces per new visitor', { cur: cur.converted, prev: prev.converted, noun: 'workspaces' }, { cur: cur.newVisitors, prev: prev.newVisitors, noun: 'new visitors' }, 500)
  const r2 = ratePara('CTA click-through', { cur: cur.clickers, prev: prev.clickers, noun: 'clickers' }, { cur: cur.newVisitors, prev: prev.newVisitors, noun: 'new visitors' }, 500)
  for (const r of [r1, r2]) if (r) drivers.push(r)
  const ds = demoShare(cur), dps = demoShare(prev)
  if (ds != null && dps != null && Math.abs(ds - dps) >= 0.02)
    drivers.push([b('CTA mix'), ' ', chg((ds - dps) * 100, 'pp', true), ` · demo is now ${(ds * 100).toFixed(0)}% of CTA clickers (${cur.demo.toLocaleString('en-US')} demo vs ${cur.selfServe.toLocaleString('en-US')} self-serve).`])
  const emerging: Para[] = []
  for (const r of c.paths) {
    if (emerging.length >= 3) break
    const cr = convRate(r.cur), pr = convRate(r.prev)
    if (r.cur.newVisitors >= 200 && cr != null && (pr == null || r.prev.newVisitors < 50 || cr >= pr * 2) && r.cur.converted >= 20)
      emerging.push([code(r.label), `: ${r.cur.newVisitors.toLocaleString('en-US')} new visitors converting at ${(cr * 100).toFixed(1)}%${pr != null && r.prev.newVisitors >= 50 ? ` (was ${(pr * 100).toFixed(1)}%)` : ''}.`])
  }
  const anomalies: Para[] = []
  const bs = botShare(cur), bps = botShare(prev)
  if (bs != null && bps != null && Math.abs(bs - bps) >= 0.1)
    anomalies.push([`Likely-bot share of entry sessions moved `, chg((bs - bps) * 100, 'pp', false), ` to ${(bs * 100).toFixed(0)}%. Bots are excluded from new visitors, but a swing this size usually means some unflagged bot traffic is still in the denominator.`])
  for (const r of c.devices) if (r.cur.newVisitors >= 200 && r.cur.converted === 0 && anomalies.length < 3)
    anomalies.push([code(r.label), `: ${r.cur.newVisitors.toLocaleString('en-US')} new visitors and no attributed workspaces. Either signup is broken there or the attribution model can't link these visitors to a workspace.`])
  const nf = c.landing.find(r => r.id === 'Not found (404)')
  if (nf && nf.cur.newVisitors >= 500) anomalies.push([code('Not found (404)'), `: ${nf.cur.newVisitors.toLocaleString('en-US')} new visitors landed on a missing page this period. Broken inbound links are a direct conversion leak.`])
  return { headline: [], drivers, emerging, anomalies, goals: [] }
}

/**
 * The Export CSV of Top entry pages: one line per page from croPathsExportSql, with the same rates as the table.
 * Returns the CSV and whether Sigma's row limit cut the list (the query asks for one row more than it keeps).
 */
export function croPathsCsv(payload: unknown, max: number): { csv: string; rows: number; truncated: boolean } {
  const t = payload as { columns: string[]; rows: unknown[][] }
  if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error('Unexpected Sigma response shape')
  const ix = Object.fromEntries(t.columns.map((c, i) => [String(c).toLowerCase(), i]))
  const s = (r: unknown[], c: string) => String(r[ix[c]] ?? '')
  const n = (r: unknown[], c: string) => Number(r[ix[c]] ?? 0) || 0
  const esc = (v: unknown) => { const x = v == null ? '' : String(v); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x }
  const ratio = (a: number, b: number, dp = 4) => (b > 0 ? (a / b).toFixed(dp) : '')
  const head = ['entry_page', 'page_type', 'path_key', 'new_visitors', 'new_visitors_prev', 'workspaces', 'workspaces_prev', 'new_customers', 'new_customers_prev',
    'ws_per_visitor', 'ws_per_visitor_prev', 'tier1_3_workspaces', 'tier1_3_share', 'cta_clickers', 'cta_ctr', 'demo_clickers', 'self_serve_clickers']
  const rows = t.rows.slice(0, max)
  const lines = rows.map(r => {
    const type = s(r, 'lpt'), p = s(r, 'p')
    const a = n(r, 'a'), ap = n(r, 'a_prev'), ws = n(r, 'ws'), wp = n(r, 'ws_prev'), tt = n(r, 't'), x = n(r, 'x')
    return [pathLabel(type, p), type, p, a, ap, ws, wp, n(r, 'cu'), n(r, 'cu_prev'), ratio(ws, a), ratio(wp, ap), tt, ratio(tt, ws), x, ratio(x, a), n(r, 'c'), n(r, 'z')].map(esc).join(',')
  })
  return { csv: [head.join(','), ...lines].join('\n') + '\n', rows: rows.length, truncated: t.rows.length > max }
}
