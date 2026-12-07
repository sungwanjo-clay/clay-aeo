/**
 * Named account lists for the VC and Partners tab's quick filters, from the "Q4 Startup SLG" sheet:
 *   top20     ← tab "Top 20" (company names; domains from "Name (domain)", the previous list, or the extended tab)
 *   extended  ← tab "Extended list Dec7 " (column A company, column B website; rows without a website skipped)
 * lists.json is the copy built into the page; the bi-weekly routine (docs/portfolio-lists.md) writes a newer copy to
 * db `portfolio/lists`, which wins when present. buildLists() turns the two tabs into a list. A few entries carry a
 * second domain where the sheet and our portfolio spell the same company differently (ALIASES).
 *
 * Membership is by domain only. Matching by name pairs the wrong companies (Factory → factory.com, Zipline → zipline.com).
 */
import LISTS_JSON from './lists.json'
import type { CompanyRow, Counts } from './data'

export type ListId = 'top20' | 'extended'
export type ListEntry = { name: string; domains: string[] }
export type Lists = Record<ListId, ListEntry[]>
/** The copy built into the page (fallback when db `portfolio/lists` is missing or malformed). */
export const LISTS: Lists = { top20: (LISTS_JSON as any).top20, extended: (LISTS_JSON as any).extended }
export const LIST_LABEL: Record<ListId, string> = { top20: 'Top 20', extended: 'Extended List' }
export const LIST_IDS: ListId[] = ['top20', 'extended']
/** Where each list comes from in the sheet. */
export const LIST_TAB: Record<ListId, string> = { top20: 'Top 20', extended: 'Extended list Dec7 ' }

/** Same company, two spellings (sheet vs portfolio): every entry with one of these gets both. */
export const ALIASES: string[][] = [['supabase.io', 'supabase.com'], ['crosbylegal.com', 'crosby.ai'], ['corp.town.com', 'town.com']]
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/
/** A website cell as a bare lowercase host, or null when it isn't one ("-", blank, text). */
export function bareDomain(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0]
  return DOMAIN.test(s) ? s : null
}
const withAliases = (d: string) => ALIASES.find(a => a.includes(d)) ? [d, ...ALIASES.find(a => a.includes(d))!.filter(x => x !== d)] : [d]
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/** db `portfolio/lists` as Lists, or null when it isn't a usable copy. */
export function listsFromDoc(doc: unknown): Lists | null {
  const d = doc as Partial<Lists> | null
  const ok = (xs: unknown) => Array.isArray(xs) && xs.length > 0 && xs.every((e: any) => typeof e?.name === 'string' && Array.isArray(e.domains) && e.domains.length && e.domains.every((x: unknown) => typeof x === 'string' && DOMAIN.test(x)))
  return d && ok(d.top20) && ok(d.extended) ? { top20: d.top20!, extended: d.extended! } : null
}

export type ListsBuild = { lists: Lists; skipped: string[]; unresolved: string[]; problems: string[]
  diff: Record<ListId, { added: string[]; removed: string[] }> }
/**
 * Builds both lists from the sheet tabs (values as the Sheets API returns them, header row first) and compares them
 * with `prev`. Problems (wrong header, too few rows, more than 30% of a list removed at once) mean: don't write.
 * Top 20 names resolve to domains by "Name (domain)", then the previous Top 20, then the extended tab, then the
 * previous extended list; a name that resolves nowhere is listed in `unresolved` and left out.
 */
export function buildLists(top20Values: unknown[][], extValues: unknown[][], prev: Lists): ListsBuild {
  const problems: string[] = [], skipped: string[] = [], unresolved: string[] = []
  const h = (extValues[0] ?? []).map(x => norm(String(x ?? '')))
  if (h[0] !== 'company' || h[1] !== 'website') problems.push(`extended tab header is "${h.slice(0, 2).join(' | ')}", expected "Company | Website"`)
  if (norm(String(top20Values[0]?.[0] ?? '')) !== 'company') problems.push('Top 20 tab header is not "Company"')
  const extended: ListEntry[] = [], seen = new Set<string>()
  for (const r of extValues.slice(1)) {
    const name = String(r?.[0] ?? '').trim()
    if (!name) continue
    const d = bareDomain(r?.[1])
    if (!d) { skipped.push(name); continue }
    if (seen.has(d)) continue
    withAliases(d).forEach(x => seen.add(x))
    extended.push({ name, domains: withAliases(d) })
  }
  const byName = (xs: ListEntry[]) => new Map(xs.map(e => [norm(e.name), e.domains]))
  const pTop = byName(prev.top20), ext = byName(extended), pExt = byName(prev.extended)
  const top20: ListEntry[] = []
  for (const r of top20Values.slice(1)) {
    const cell = String(r?.[0] ?? '').trim()
    if (!cell || cell.startsWith('*')) continue
    const m = cell.match(/^(.*?)\s*\(([^)]+)\)\s*$/)
    const name = (m ? m[1] : cell).trim()
    const explicit = m ? bareDomain(m[2]) : null
    const domains = explicit ? withAliases(explicit) : pTop.get(norm(name)) ?? ext.get(norm(name)) ?? pExt.get(norm(name))
    if (!domains) { unresolved.push(name); continue }
    top20.push({ name, domains })
  }
  if (extended.length < 50) problems.push(`extended tab has only ${extended.length} companies with a website`)
  if (top20.length < 10) problems.push(`Top 20 tab resolved only ${top20.length} companies`)
  const lists: Lists = { top20, extended }
  const diff = {} as ListsBuild['diff']
  for (const id of LIST_IDS) {
    const key = (e: ListEntry) => e.domains[0]
    const now = new Set(lists[id].flatMap(e => e.domains)), before = new Set(prev[id].flatMap(e => e.domains))
    const added = lists[id].filter(e => !e.domains.some(x => before.has(x))).map(e => `${e.name} (${key(e)})`)
    const removed = prev[id].filter(e => !e.domains.some(x => now.has(x))).map(e => `${e.name} (${key(e)})`)
    diff[id] = { added, removed }
    if (prev[id].length && removed.length > 0.3 * prev[id].length && removed.length > 5) problems.push(`${LIST_LABEL[id]}: ${removed.length} of ${prev[id].length} companies would be removed`)
  }
  return { lists, skipped, unresolved, problems, diff }
}

/**
 * The list's companies as table rows: the portfolio row when one of the entry's domains is in the portfolio,
 * otherwise a placeholder row (not in the portfolio, so no snapshot numbers; the detail panel still works by domain).
 */
export function listRows(id: ListId, companies: CompanyRow[], lists: Lists = LISTS): { rows: CompanyRow[]; inPortfolio: number } {
  const byDomain = new Map<string, CompanyRow>()
  for (const r of companies) if (r.domain) byDomain.set(r.domain.toLowerCase(), r)
  const seen = new Set<string>()
  const rows: CompanyRow[] = []
  let inPortfolio = 0
  for (const e of lists[id]) {
    const hit = e.domains.map(d => byDomain.get(d)).find(Boolean)
    if (hit) {
      if (seen.has(hit.id)) continue
      seen.add(hit.id); rows.push(hit); inPortfolio++
      continue
    }
    rows.push({
      id: `list:${e.domains[0]}`, name: e.name, domain: e.domains[0], firms: [], cuts: [], inDenominator: false,
      notCountedReason: 'not_in_portfolio', lookup: null, hasWorkspace: null, workspaces: null, everPaid: null, payingNow: null,
      redemption: 'not_connected', eligibleToDate: false, stage: null, lastRoundAt: null,
    })
  }
  return { rows, inPortfolio }
}

/** Domains to look a company up by: its own, plus the list's alternate spelling when it has one. */
export function lookupDomains(r: CompanyRow, lists: Lists = LISTS): string[] {
  const d = r.domain?.toLowerCase()
  if (!d) return []
  const out = new Set([d])
  for (const id of LIST_IDS) for (const e of lists[id]) if (e.domains.includes(d)) e.domains.forEach(x => out.add(x))
  return [...out]
}

/** Strip numbers for a list: the same rules as the weekly totals, over the list's counted companies (no week-on-week delta). */
export function countsOf(rows: CompanyRow[]): Counts {
  const c = rows.filter(r => r.inDenominator)
  const n = (f: (r: CompanyRow) => boolean) => c.filter(f).length
  return {
    portfolio: c.length, with_workspace: n(r => r.hasWorkspace === true), no_exact_match: n(r => r.hasWorkspace === false),
    workspace_unknown: n(r => r.hasWorkspace === null), ever_paid: n(r => r.everPaid === true), paying_now: n(r => r.payingNow === true),
    paying_unknown: n(r => r.hasWorkspace === true && r.payingNow == null), eligible_to_date: n(r => r.eligibleToDate),
    redeemed: n(r => r.redemption === 'redeemed'), redemption_connected: c.some(r => r.redemption !== 'not_connected'),
    paying_arr_usd: c.reduce((s, r) => s + (r.payingArr ?? 0), 0),
    churned: n(r => r.everPaid === true && r.payingNow === false),
    churned_arr_usd: c.reduce((s, r) => s + (r.payingNow ? 0 : (r.churnedArr ?? 0)), 0),
  }
}
