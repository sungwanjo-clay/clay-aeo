/**
 * Fast checks on what the dashboard sends to Sigma and how it judges what comes back. Run: npm run test:contracts
 *
 * 1. Every query the page and the daily refresh generate parses as SQL (a missing comma once broke the Conversion
 *    trend for a day: Sigma refused it and the refresh kept an old copy).
 * 2. The Conversion trend contract accepts a live trend that covers only the dates asked for (Last 7 days vs the
 *    previous period = 14 days), rejects one that falls short of them, and still demands 150+ days of a saved copy.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { defaults } from '../scripts/cache/default-sql'
import { croPathsExportSql, croSql, croTrendSql } from '@/lib/plg/cro/sql'
import { validate } from '@/lib/plg/contracts'
import { addDays, type ISODate } from '@/lib/plg/dates'
import { fiscalQuarter, fiscalYearStart } from '@/lib/plg/fiscal'
import { presetRange } from '@/lib/plg/range'
import { DEFAULT_QUARTERS } from '@/lib/plg/config'
import { buildCro, croPathsCsv, cut } from '@/lib/plg/cro/compute'
import { detailSql, parseDetail } from '@/lib/plg/portfolio/detail'
import { LISTS, buildLists, countsOf, listRows, listsFromDoc, lookupDomains } from '@/lib/plg/portfolio/lists'
import type { CompanyRow } from '@/lib/plg/portfolio/data'

const { Parser } = createRequire(import.meta.url)('node-sql-parser') as typeof import('node-sql-parser')
let fails = 0, checks = 0
const check = (what: string, ok: boolean, detail = '') => { checks++; if (!ok) { fails++; console.log(`FAIL ${what}${detail ? `: ${detail}` : ''}`) } }

// node-sql-parser speaks Postgres; Sigma adds a few spellings it doesn't know. Map them to equivalents first.
const sigmaToPg = (sql: string) => sql
  .replace(/ AS string\)/g, ' AS varchar)')
  .replace(/INTERVAL '(\d+) (day|minute|hour)s?'/g, (_, n, u) => `INTERVAL '${n}' ${u.toUpperCase()}`)
const parser = new Parser()
const parses = (name: string, sql: string) => {
  try { parser.astify(sigmaToPg(sql), { database: 'postgresql' }); check(`[sql] ${name} parses`, true) }
  catch (e) { check(`[sql] ${name} parses`, false, String((e as Error).message).slice(0, 200)) }
}

const end = '2026-11-30' as ISODate
const yt = mkdtempSync(join(tmpdir(), 'yt-'))
const saved = defaults(end, yt) as unknown as Record<string, unknown>
// Queries the parser can't read for reasons that aren't errors (Sigma-only syntax), each with why.
const SKIP: Record<string, string> = { social: "LIKE patterns built with || concatenation, which the parser doesn't accept" }
for (const [name, sql] of Object.entries(saved)) if (typeof sql === 'string' && /^\s*(WITH|SELECT)/i.test(sql) && !SKIP[name]) parses(`saved ${name}`, sql)
// The live page asks for the selected dates only.
const r7: [ISODate, ISODate] = [addDays(end, -6), end], p7: [ISODate, ISODate] = [addDays(end, -13), addDays(end, -7)]
parses('live cro (last 7 days)', croSql([r7, p7], end))
parses('live crotrend (last 7 days vs previous)', croTrendSql(end, p7[0]))
parses('live cro entry-page export (Dossier)', croPathsExportSql(r7, p7, ['Dossier'], end))
parses('live cro entry-page export (all pages)', croPathsExportSql(r7, p7, [], end))

// A packed trend payload (croTrendSql's shape) for the given days, every day with Homepage visitors and workspaces.
const trend = (from: ISODate, to: ISODate) => {
  const rows: unknown[][] = []
  for (let d = from; d <= to; d = addDays(d, 1)) rows.push(['dayp', `${d} 00:00:00`, 'Homepage~100~80~5~10~2~3~8~1~4|Pricing~40~30~2~5~1~1~4~0~1'])
  return { columns: ['k', 'b', 'd'], rows }
}
const live = validate('crotrend', trend(p7[0], end), [`${p7[0]}~${end}`])
check('[contract] live 14-day trend passes for the 14 days asked for', live.ok, live.problems.join('; '))
const short = validate('crotrend', trend(addDays(end, -3), end), [`${p7[0]}~${end}`])
check('[contract] a trend short of the dates asked for fails', !short.ok)
const savedShort = validate('crotrend', trend(p7[0], end))
check('[contract] a saved copy (no range) of 14 days fails', !savedShort.ok)
const savedLong = validate('crotrend', trend(addDays(end, -199), end))
check('[contract] a saved copy of 200 days passes', savedLong.ok, savedLong.problems.join('; '))

// 3. Fiscal calendar: Q1 Feb–Apr, Q2 May–Jul, Q3 Aug–Oct, Q4 Nov–Jan; the year starts Feb 1.
const fq = (d: string, label: string, start: string, end: string) => {
  const q = fiscalQuarter(d as ISODate)
  check(`[fiscal] ${d} is ${label} ${start}–${end}`, q.label === label && q.start === start && q.end === end, `${q.label} ${q.start}–${q.end}`)
}
fq('2026-02-01', 'Q1', '2026-02-01', '2026-04-30'); fq('2026-04-30', 'Q1', '2026-02-01', '2026-04-30')
fq('2026-05-01', 'Q2', '2026-05-01', '2026-07-31'); fq('2026-08-15', 'Q3', '2026-08-01', '2026-10-31')
fq('2026-11-01', 'Q4', '2026-11-01', '2027-01-31'); fq('2026-12-31', 'Q4', '2026-11-01', '2027-01-31')
fq('2027-01-31', 'Q4', '2026-11-01', '2027-01-31'); fq('2027-02-01', 'Q1', '2027-02-01', '2027-04-30')
check('[fiscal] year of Jan 15, 2027 starts Feb 1, 2026', fiscalYearStart('2027-01-15' as ISODate) === '2026-02-01')
check('[fiscal] year of Feb 1, 2027 starts Feb 1, 2027', fiscalYearStart('2027-02-01' as ISODate) === '2027-02-01')
for (const q of DEFAULT_QUARTERS) { const f = fiscalQuarter(q.start as ISODate); check(`[fiscal] configured goal quarter ${q.label} matches the fiscal calendar`, f.start === q.start && f.end === q.end && f.label === q.label, `${f.label} ${f.start}–${f.end}`) }
for (const [d, s0] of [['2026-12-01', '2026-11-01'], ['2027-01-20', '2026-11-01'], ['2027-03-10', '2027-02-01'], ['2026-09-30', '2026-08-01']] as const)
  check(`[fiscal] Quarter to date on ${d} starts ${s0}`, presetRange('qtd', d as ISODate, []).start === s0, presetRange('qtd', d as ISODate, []).start)
check('[fiscal] Year to date on Dec 1, 2026 starts Feb 1, 2026', presetRange('ytd', '2026-12-01' as ISODate, []).start === '2026-02-01')

// 4. VC and Partners: named lists and the company detail query.
{
  parses('portfolio company detail', detailSql(['example.com', 'example.io']))
  let threw = false; try { detailSql(["x.com') OR 1=1 --"]) } catch { threw = true }
  check('[detail] refuses a domain that is not a plain hostname', threw)
  check('[lists] Top 20 and Extended both loaded', LISTS.top20.length >= 20 && LISTS.extended.length >= 100, `${LISTS.top20.length} / ${LISTS.extended.length}`)
  check('[lists] every list domain is lowercase and bare', [...LISTS.top20, ...LISTS.extended].every(e => e.domains.length > 0 && e.domains.every(d => /^[a-z0-9.-]+\.[a-z]+$/.test(d))))
  const base: CompanyRow = { id: 'c1', name: 'Supabase', domain: 'supabase.com', firms: ['f1'], cuts: ['partnered'], inDenominator: true, lookup: 'ok' as CompanyRow['lookup'], hasWorkspace: true, workspaces: 2,
    everPaid: true, payingNow: true, redemption: 'not_connected', eligibleToDate: false, stage: null, lastRoundAt: null, payingArr: 1000 }
  const sup = LISTS.top20.find(e => e.domains.includes('supabase.com')) ? 'top20' : 'extended'
  const lr = listRows(sup, [base])
  check('[lists] a portfolio company matched by an alias domain is one row, not a placeholder', lr.inPortfolio === 1 && lr.rows.some(r => r.id === 'c1'))
  check('[lists] companies outside the portfolio become placeholder rows', lr.rows.filter(r => r.notCountedReason === 'not_in_portfolio').length === LISTS[sup].length - 1)
  check('[lists] lookupDomains adds the list alias', lookupDomains(base).includes('supabase.io'))
  {
    const ext = [['Company', 'Website'], ['Supabase', 'https://www.Supabase.io/'], ['No site', '-'], ...Array.from({ length: 60 }, (_, i) => [`Co ${i}`, `co${i}.com`])]
    const top = [['Company'], ['Supabase'], ['Instinct (instinct.co)'], ['Mystery'], [], ['*note']]
    const b = buildLists(top, ext, { top20: [], extended: [] })
    check('[lists build] website cleaned, alias added, rows without a website skipped', b.lists.extended[0].domains.join() === 'supabase.io,supabase.com' && b.skipped.join() === 'No site')
    check('[lists build] Top 20 resolves by explicit domain and by the extended tab; unknown names reported', b.lists.top20.map(e => e.domains[0]).join() === 'supabase.io,instinct.co' && b.unresolved.join() === 'Mystery')
    check('[lists build] too few Top 20 rows is a problem', b.problems.some(p => p.includes('Top 20')))
    const bad = buildLists(top, [['Name', 'Domain'], ...ext.slice(1)], LISTS)
    check('[lists build] wrong header and mass removal refused', bad.problems.some(p => p.includes('header')) && bad.problems.some(p => p.includes('removed')))
    check('[lists] db copy validated', listsFromDoc(LISTS) !== null && listsFromDoc({ top20: [{ name: 'x', domains: ['not a domain'] }], extended: LISTS.extended }) === null)
  }
  const ct = countsOf(lr.rows)
  check('[lists] strip counts only counted list members', ct.portfolio === 1 && ct.paying_now === 1 && ct.paying_arr_usd === 1000)
  const d = parseDetail({ columns: ['k', 'ord', ...Array.from({ length: 13 }, (_, i) => `c${i + 1}`)], rows: [
    ['acct', 1, '001', 'Acme', 'Integration User', 'Pat', null, 'San Francisco', 'California', 'United States', 'Shipping', 'Tier 2', 'Customer', 'Customer', '2026-12-01'],
    ['tp', 2, '2026-12-01 10:00:00', 'Lee', 'Manager', 'Webinar Form Fill', 'not applicable', 'Influencer: Internal', 'unknown', null, null, null, null, 'not applicable', 'Clay Website'],
    ['tp', 1, '2026-12-02 10:00:00', 'Lee', 'Manager', 'Demo Form Fill', 'Demo', 'Paid Ads: Meta', 'Sales Assist', null, null, '2026-12-03 00:00:00', 'Sam', null, null],
    ['uc', 0, 'TAM sourcing', '10', '2026-11-01', '2026-12-01', '1', 'data_foundation', null, null, null, null, null, null, null],
    ['uc', 0, 'CRM enrichment', '90', '2026-09-01', '2026-12-01', '1', null, null, null, null, null, null, null, null],
    ['cov', 0, '1', '90', '0.9', '2026-12-01', null, null, null, null, null, null, null, null, null],
  ] })
  check('[detail] placeholder owners are dropped, HQ kept', d.accounts[0]?.owner === null && d.accounts[0]?.gtme === 'Pat' && d.accounts[0]?.city === 'San Francisco')
  check('[detail] "not applicable" and "unknown" read as blank', d.touches.find(t => t.type === 'Webinar Form Fill')?.offer === null && d.touches.find(t => t.type === 'Webinar Form Fill')?.qualification === null)
  check('[detail] touches newest first, meeting date kept', d.touches[0]?.type === 'Demo Form Fill' && d.touches[0]?.meetingAt === '2026-12-03')
  check('[detail] use cases sorted by days adopted', d.useCases[0]?.label === 'CRM enrichment' && d.coverage?.workspaces === 1)
}

// 5. Conversion entry pages: the listed pages plus the "other pages" row add up to the page type.
{
  const cols = ['k', 'b', 'd', 'n', 'a', 'p', 'x', 'c', 'y', 'z', 'q', 't']
  const r = (k: string, b: string, d: string, n: number, a: number, p: number, y = 0) => [k, b, d, n, a, p, 0, 0, y, 0, 0, 0]
  const v = buildCro({ columns: cols, rows: [
    r('all', 'cur', '', 300, 250, 20), r('all', 'prev', '', 300, 250, 20),
    r('lx', 'cur', 'Dossier|Organic Search', 200, 180, 12), r('lx', 'cur', 'Blog|Organic Search', 100, 70, 8),
    r('path', 'cur', 'Dossier|/dossier/a', 30, 30, 1), r('path', 'cur', 'Dossier|/dossier/b', 0, 0, 1),
    r('pathx', 'cur', 'Dossier', 400, 150, 10, 10), r('path', 'cur', 'Blog|/blog/x', 70, 70, 8),
  ] }, null, '2026-12-06' as ISODate)
  const c = cut(v, ['Dossier'])
  const rest = c.paths.find(p => p.rest)
  check('[cro] other-pages row present for a page type', !!rest && /Other Dossier pages \(400 pages, 10 with a workspace\)/.test(rest.label), rest?.label)
  check('[cro] listed pages + other pages = the type’s workspaces', c.paths.reduce((a, p) => a + p.cur.converted, 0) === c.total.cur.converted, `${c.paths.reduce((a, p) => a + p.cur.converted, 0)} vs ${c.total.cur.converted}`)
  check('[cro] spread: 12 workspaces over 12 pages, top page 1', c.spread?.workspaces === 12 && c.spread?.pagesWithWs === 12 && c.spread?.topPage === 1, JSON.stringify(c.spread))
  check('[cro] older copy without pathx: no other row, no spread', cut(buildCro({ columns: cols, rows: [r('all', 'cur', '', 1, 1, 1), r('path', 'cur', 'Blog|/blog/x', 1, 1, 1)] }, null, '2026-12-06' as ISODate), ['Blog']).spread === null)
}

{
  let threw = false
  try { croPathsExportSql(['2026-11-30', '2026-12-06'] as [ISODate, ISODate], ['2026-11-23', '2026-11-29'] as [ISODate, ISODate], ["x') OR 1=1 --"], '2026-12-06' as ISODate) } catch { threw = true }
  check('[cro export] rejects an unknown page type', threw)
  const cols = ['lpt', 'p', 'a', 'a_prev', 'ws', 'ws_prev', 'cu', 'cu_prev', 't', 't_prev', 'x', 'x_prev', 'c', 'c_prev', 'z', 'z_prev']
  const row = (p: string) => ['Dossier', p, 10, 5, 2, 0, 1, 0, 1, 0, 4, 0, 1, 0, 3, 0]
  const out = croPathsCsv({ columns: cols, rows: [row('/dossier/a'), row('/dossier/b,"c"'), row('/dossier/d')] }, 2)
  const lines = out.csv.trim().split('\n')
  check('[cro export] keeps max rows and flags truncation', out.rows === 2 && out.truncated && lines.length === 3)
  check('[cro export] rates and quoting', lines[1].includes(',0.2000,') && lines[2].includes('"/dossier/b,""c"""'))
}

console.log(`${checks - fails} of ${checks} checks passed`)
process.exit(fails ? 1 : 0)
