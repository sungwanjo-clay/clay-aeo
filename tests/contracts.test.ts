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
import { croSql, croTrendSql } from '@/lib/plg/cro/sql'
import { validate } from '@/lib/plg/contracts'
import { addDays, type ISODate } from '@/lib/plg/dates'
import { fiscalQuarter, fiscalYearStart } from '@/lib/plg/fiscal'
import { presetRange } from '@/lib/plg/range'
import { DEFAULT_QUARTERS } from '@/lib/plg/config'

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

console.log(`${checks - fails} of ${checks} checks passed`)
process.exit(fails ? 1 : 0)
