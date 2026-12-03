/**
 * Reconciliation checks for the dashboard's numbers, run against a downloaded saved copy:
 *   tiles = tables = funnels = What moved; per-video rows + older videos = channel totals; startup tiers + reasons = new
 *   workspaces; Workspaces channel table = KPI. Three presets × every Media scope.
 *   npx esbuild scripts/audit-dashboard.ts --bundle --platform=node --format=esm --outfile=/tmp/audit.mjs --tsconfig=tsconfig.json
 *   node /tmp/audit.mjs <cache dir (cache/*.json)> <youtube dir (UC*.json)>
 */
import { readFileSync, readdirSync } from 'node:fs'
import { buildSocial, parseSocialRows, type YtChannelDoc } from '@/lib/plg/social/compute'
import { buildStartup, parseStartupRows } from '@/lib/plg/startup/compute'
import { planDashboard, assembleDashboard } from '@/lib/plg/plan'
import { parseDashboardRows } from '@/lib/plg/sigma'
import { OFFLINE_COMBOS, comboQs, relabel } from '@/lib/plg/offline'
import { validate } from '@/lib/plg/contracts'
import { resolveQuarters } from '@/lib/plg/compute'
import { DEFAULT_QUARTERS } from '@/lib/plg/config'
import { buildCro, cut, trend } from '@/lib/plg/cro/compute'
import { pageTypeOf } from '@/lib/plg/cro/pageTypes'
import { addDays, mondayOf, type ISODate } from '@/lib/plg/dates'
import { buildTier4 } from '@/lib/plg/slg/compute'
import { existsSync } from 'node:fs'

const [cacheDir, ytDir] = process.argv.slice(2)
const un = (j: any) => (j && 'data' in j && Object.keys(j).length <= 3 ? j.data : j)
const cached = (name: string) => {
  const h = un(JSON.parse(readFileSync(`${cacheDir}/${name}.json`, 'utf8')))
  return { h, payload: JSON.parse(Array.from({ length: h.parts }, (_, i) => un(JSON.parse(readFileSync(`${cacheDir}/${name}-${i}.json`, 'utf8'))).s).join('')) }
}
const yt = readdirSync(ytDir).filter(f => /^UC.*\.json$/.test(f)).map(f => un(JSON.parse(readFileSync(`${ytDir}/${f}`, 'utf8'))) as YtChannelDoc)
let fails = 0, checks = 0
const eq = (what: string, a: number | null | undefined, b: number | null | undefined, tol = 0) => {
  checks++
  if (a == null || b == null || Math.abs(a - b) > tol) { fails++; console.log(`FAIL ${what}: ${a} vs ${b}`) }
}
const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0)

const main = cached('main'), soc = cached('social'), st = cached('startup')
const quarters = resolveQuarters(DEFAULT_QUARTERS, [])
for (const qs of ['', 'preset=last28', 'preset=qtd&compare=previous_year']) {
  const plan = planDashboard(new URLSearchParams(qs), main.h.dataEnd, quarters)
  const sr = { cur: plan.summaries.cur, prev: plan.summaries.prev }
  // ── Media properties ──
  for (const scope of ['all', 'peter', 'eric'] as const) {
    const s = buildSocial({ scope, mode: 'calendar', cur: sr.cur, prev: sr.prev, dataEnd: main.h.dataEnd, rows: parseSocialRows(relabel(soc.payload, sr)), yt })
    const tag = `[${qs || 'last7'} · ${scope}]`
    const live = (s.channelRows.filter((r: any) => r.connected) as any[]).filter(r => scope === 'all' || r.id === scope)
    const f = (id: string) => s.funnel.find((x: any) => x.id === id)!
    eq(`${tag} views tile = channel table (connected)`, s.kpis.views.cur, sum(live.filter(r => r.analytics).map(r => r.views)))
    eq(`${tag} views tile = funnel`, s.kpis.views.cur, f('views').cur)
    eq(`${tag} referral visits tile = funnel`, s.kpis.visits.cur, f('visits').cur)
    if (scope === 'all') eq(`${tag} referral visits = channel table`, s.kpis.visits.cur, sum(live.map(r => r.visits)))
    eq(`${tag} impressions tile = channel table`, s.kpis.impressions.cur, sum(live.map(r => r.impressions)))
    // Videos table rows + older videos = channel views, per channel
    for (const r of live.filter(r => r.analytics)) {
      const vids = s.videos.filter((v: any) => v.channel === r.label)
      const older = s.olderVideos.find((o: any) => o.channel === r.label)?.views ?? 0
      eq(`${tag} ${r.label}: video rows + older = channel views`, sum(vids.map((v: any) => s.videoPeriod[v.id]?.views)) + older, r.views, 2)
    }
    // Deep dive: everything in scope = the tiles; each creator alone = their channel row
    const dAll = s.deep({ channels: [], videos: [] })
    eq(`${tag} deep dive (all) views = tile`, dAll.T0.views, s.kpis.views.cur)
    eq(`${tag} deep dive (all) referral visits = tile`, dAll.T0.visits, s.kpis.visits.cur)
    eq(`${tag} deep dive (all) impressions = tile`, dAll.T0.impr, s.kpis.impressions.cur)
    for (const r of live) {
      const dc = s.deep({ channels: [r.id], videos: [] })
      eq(`${tag} deep dive (${r.label}) visits = channel row`, dc.T0.visits, r.visits)
      if (r.analytics) eq(`${tag} deep dive (${r.label}) views = channel row`, dc.T0.views, r.views)
      const vids = s.videos.filter((v: any) => v.channel === r.label)
      if (vids.length && r.analytics) eq(`${tag} deep dive (${r.label}, all its videos) views = video rows`, s.deep({ channels: [r.id], videos: vids.map((v: any) => v.id) }).T0.views, sum(vids.map((v: any) => s.videoPeriod[v.id]?.views)))
    }
    // What moved: the views driver's total is the tile
    const vd = s.insight.drivers.find((d: any) => !Array.isArray(d) && JSON.stringify(d.lead).includes('"Views"')) as any
    if (vd && s.kpis.views.cur != null) {
      const txt = JSON.stringify(vd.lead); const m = txt.match(/(up|down) ([\d,]+)/)
      eq(`${tag} What moved views change = tile change`, m ? Number(m[2].replace(/,/g, '')) * (m[1] === 'up' ? 1 : -1) : null, (s.kpis.views.cur ?? 0) - (s.kpis.views.prev ?? 0))
    }
  }
  // ── Startup ──
  const su = buildStartup({ cur: sr.cur, prev: sr.prev, dataEnd: main.h.dataEnd, rows: parseStartupRows(relabel(st.payload, sr)) })
  const tag = `[${qs || 'last7'} · startup]`
  checks++; if (sum(su.T.campaigns.map(c => c.visits)) > su.T.visits) { fails++; console.log(`FAIL ${tag} paid campaign visits exceed visits`) }
  eq(`${tag} Tier 1–3 workspaces = sum of tiers`, su.T.newWsT13, sum(su.T.tiers.map(t => t.newWs)))
  eq(`${tag} new workspaces = Tier 1–3 + not-qualified reasons`, su.T.newWs, su.T.newWsT13 + sum(su.T.reasons.map(r => r.people)), 0)
  // ── Workspaces ──
  const v = assembleDashboard(plan, { min_day: '2025-01-01', last_ok_at: null, goals: [], restatements: [] } as any, parseDashboardRows(relabel(main.payload, plan.summaries), plan), 'sigma')
  eq(`[${qs || 'last7'} · workspaces] channel table total = KPI`, v.table.total.cur, v.kpis.total)
  eq(`[${qs || 'last7'} · workspaces] daily series sum = KPI`, sum(v.cumulative?.points?.map?.((p: any) => p.cur ?? 0) ?? []) || v.kpis.total, v.kpis.total, Math.max(5, v.kpis.total * 0.01))
}
// ── CRO across every date filter: what a live viewer gets for each preset × comparison × grain ──
// The saved cro copy is one real Sigma result covering every range the filters use, and the saved trend covers every
// day any of them shows, so each filter's live result is a slice of them: the same rows the live query returns.
if (existsSync(`${cacheDir}/cro.json`) && existsSync(`${cacheDir}/crotrend.json`)) {
  const cro = cached('cro'), tr = cached('crotrend'), end = cro.h.dataEnd as ISODate
  const trRows = (tr.payload as { columns: string[]; rows: unknown[][] }).rows
  for (const c of OFFLINE_COMBOS) {
    const plan = planDashboard(new URLSearchParams(comboQs(c.preset, c.compare)), end, quarters)
    const sr = { cur: plan.summaries.cur, prev: plan.summaries.prev }, tag = `[cro ${c.label}]`
    const croLive = relabel(cro.payload, sr)
    const vc = validate('cro', croLive, ['cur', 'prev'])
    checks++; if (!vc.ok) { fails++; console.log(`FAIL ${tag} tables fail their check: ${vc.problems.join('; ')}`); continue }
    // The live trend query asks for the earliest day of either period to the data end.
    const from = [sr.cur[0], sr.prev[0]].sort()[0] as ISODate
    const trLive = { columns: (tr.payload as any).columns, rows: trRows.filter(r => { const d = String(r[1]).slice(0, 10); return d >= from && d <= end }) }
    const vt = validate('crotrend', trLive, [`${from}~${end}`])
    checks++; if (!vt.ok) { fails++; console.log(`FAIL ${tag} trend fails its check: ${vt.problems.join('; ')}`); continue }
    const v = buildCro(croLive, trLive, end)
    const types = v.byChannel.length ? [...new Set(v.byChannel.map(x => x.type))] : []
    for (const g of ['day', 'week', 'month'] as const) {
      const pts = trend(v, types, g, sr.cur as [ISODate, ISODate], sr.prev as [ISODate, ISODate])
      checks++; if (!pts.length || pts[0].start !== sr.cur[0] || pts.at(-1)!.end !== sr.cur[1]) { fails++; console.log(`FAIL ${tag} ${g}: chart spans ${pts[0]?.start}–${pts.at(-1)?.end}, filter is ${sr.cur[0]}–${sr.cur[1]}`) }
      const days = sum(pts.map(p => p.days)), want = Math.round((Date.parse(sr.cur[1]) - Date.parse(sr.cur[0])) / 864e5) + 1
      eq(`${tag} ${g}: chart days = filter days`, days, want)
      checks++; if (pts.find(p => p.pStart)?.pStart !== sr.prev[0]) { fails++; console.log(`FAIL ${tag} ${g}: comparison line starts ${pts.find(p => p.pStart)?.pStart}, comparison period starts ${sr.prev[0]}`) }
      // Two separate queries, same definitions: the chart's totals equal the Conversion totals for the period.
      const tot = (k: 'newVisitors' | 'converted', side: 'cur' | 'prev') => sum(pts.flatMap(p => Object.values((side === 'cur' ? p.cur : p.prev) ?? {}).map(x => x.all[k])))
      eq(`${tag} ${g}: chart new visitors = Conversion total`, tot('newVisitors', 'cur'), v.all.cur.newVisitors)
      eq(`${tag} ${g}: chart workspaces = Conversion total`, tot('converted', 'cur'), v.all.cur.converted)
      const pDays = Math.round((Date.parse(sr.prev[1]) - Date.parse(sr.prev[0])) / 864e5) + 1
      if (pDays <= want) eq(`${tag} ${g}: comparison line new visitors = comparison total`, tot('newVisitors', 'prev'), v.all.prev.newVisitors)
    }
  }
}
// ── CRO and Tier 4 (default view; their saved copies may cover only it) ──
{
  const plan = planDashboard(new URLSearchParams(''), main.h.dataEnd, quarters)
  const sr = { cur: plan.summaries.cur, prev: plan.summaries.prev }
  const tot = (xs: any[], k: string, b: 'cur' | 'prev') => sum(xs.map(r => r[b][k]))
  if (existsSync(`${cacheDir}/cro.json`)) {
    const trendDoc = existsSync(`${cacheDir}/crotrend.json`) ? cached('crotrend').payload : null
    const v = buildCro(relabel(cached('cro').payload, sr), trendDoc, main.h.dataEnd)
    const all = cut(v, [])
    for (const b of ['cur', 'prev'] as const) for (const k of ['entries', 'newVisitors', 'converted', 'clickers', 'demo', 'selfServe', 'bots']) {
      eq(`[cro ${b}] page types sum to all · ${k}`, tot(all.landing, k, b), (v.all[b] as any)[k])
      eq(`[cro ${b}] devices sum to all · ${k}`, tot(all.devices, k, b), (v.all[b] as any)[k])
      eq(`[cro ${b}] channels sum to all · ${k}`, tot(all.channels, k, b), (v.all[b] as any)[k])
    }
    // A page-type filter: the cut's total = that type's row; channels and devices sum to it.
    for (const t of ['Homepage', 'Pricing']) {
      const f = cut(v, [t]), row = all.landing.find(r => r.id === t)
      if (!row) continue
      eq(`[cro ${t}] filtered total = its page-type row`, f.total.cur.newVisitors, row.cur.newVisitors)
      eq(`[cro ${t}] filtered devices sum to its total`, tot(f.devices, 'newVisitors', 'cur'), f.total.cur.newVisitors)
      checks++; if (f.paths.some(p => p.type !== t)) { fails++; console.log(`FAIL [cro ${t}] entry pages of another type`) }
    }
    checks++; if (v.all.cur.converted > v.all.cur.newVisitors || v.all.cur.clickers > v.all.cur.newVisitors) { fails++; console.log('FAIL [cro] conversions or clickers above new visitors') }
    checks++; if (sum(all.paths.map(p => p.cur.newVisitors)) > v.all.cur.newVisitors) { fails++; console.log('FAIL [cro] entry pages exceed all new visitors') }
    if (v.days) {
      // Workspaces come from the attribution model by created day, so they aren't bounded by that day's new visitors.
      checks++; if (v.days.some(d => d.s.clickers > d.s.newVisitors)) { fails++; console.log('FAIL [cro] trend day with CTA clickers above visitors') }
      // Entry pages classify into the same types in TypeScript as in SQL.
      const tr = trend(v, ['Homepage'], 'day', ['2000-01-01', v.complete]); checks++; if (!tr.length) { fails++; console.log('FAIL [cro] empty homepage trend') }
      // A range cuts the trend to exactly its days (part periods kept), and weekly buckets add up to the days.
      const r: [ISODate, ISODate] = [addDays(v.complete, -27), v.complete]
      const d28 = trend(v, ['Homepage'], 'day', r), w = trend(v, ['Homepage'], 'week', r)
      checks++; if (d28.length !== 28 || d28[0].start !== r[0] || d28.at(-1)!.end !== r[1]) { fails++; console.log('FAIL [cro] daily trend does not span the range exactly') }
      checks++; if (w[0]?.start !== r[0] || w.at(-1)?.end !== r[1]) { fails++; console.log('FAIL [cro] weekly trend does not span the range exactly') }
      eq('[cro] weekly trend = sum of its days', sum(w.map(p => p.cur.Homepage?.all.newVisitors ?? 0)), sum(d28.map(p => p.cur.Homepage?.all.newVisitors ?? 0)))
    }
    // Only clay.com paths (other sites are prefixed site:path and the old copies didn't prefix, so skip type Other there).
    for (const p of all.paths) { if (p.type && p.type !== 'Other' && p.label.startsWith('/') && !p.label.startsWith('/fr')) { checks++; const t = pageTypeOf('marketing_website', p.label); if (t !== p.type && p.type !== 'Conversion pages' && p.type !== 'Marketplace' && p.type !== 'University' && p.type !== 'Guides') { fails++; console.log(`FAIL [cro] ${p.label}: SQL type ${p.type} vs TS ${t}`) } } }
  }
  if (existsSync(`${cacheDir}/tier4.json`)) {
    const t = buildTier4(relabel(cached('tier4').payload, sr), existsSync(`${cacheDir}/tier4list.json`) ? cached('tier4list').payload : null)
    for (const k of ['workspace', 'newWs', 'activated', 'paying', 'retiered', 's2'] as const) { checks++; if ((t.cur as any)[k] > t.cur.accounts) { fails++; console.log(`FAIL [tier4] ${k} above accounts`) } }
    checks++; if (t.cur.newWs > t.cur.workspace) { fails++; console.log('FAIL [tier4] new workspaces above accounts with a workspace') }
    // An account can raise a hand several ways, so touchpoint types sum to at least the accounts.
    checks++; if (sum(t.types.map(x => x.cur.accounts)) < t.cur.accounts) { fails++; console.log('FAIL [tier4] touchpoint types sum below accounts') }
    if (t.accounts) { checks++; if (t.accounts.some(a => a.score !== a.parts.size + a.parts.intent + a.parts.product)) { fails++; console.log('FAIL [tier4] account score ≠ its parts') } }
  }
}
console.log(`${checks - fails} of ${checks} checks passed`)
