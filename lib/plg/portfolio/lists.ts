/**
 * Named account lists for the VC and Partners tab's quick filters, from the "Q4 Startup SLG" sheet:
 *   top20     ← tab "Top 20" (company names; domains taken from the other tabs of the same sheet)
 *   extended  ← tab "Extended list + cloud 100" (column A name, column B domain; the stray "Company / Website" row skipped)
 * Refresh by re-reading those tabs into lists.json. A few entries carry a second domain where the sheet and our
 * portfolio spell the same company differently (supabase.io / supabase.com).
 *
 * Membership is by domain only. Matching by name pairs the wrong companies (Factory → factory.com, Zipline → zipline.com).
 */
import LISTS_JSON from './lists.json'
import type { CompanyRow, Counts } from './data'

export type ListId = 'top20' | 'extended'
export type ListEntry = { name: string; domains: string[] }
export const LISTS: Record<ListId, ListEntry[]> = LISTS_JSON as Record<ListId, ListEntry[]>
export const LIST_LABEL: Record<ListId, string> = { top20: 'Top 20', extended: 'Extended + Cloud 100' }
export const LIST_IDS: ListId[] = ['top20', 'extended']

/**
 * The list's companies as table rows: the portfolio row when one of the entry's domains is in the portfolio,
 * otherwise a placeholder row (not in the portfolio, so no snapshot numbers; the detail panel still works by domain).
 */
export function listRows(id: ListId, companies: CompanyRow[]): { rows: CompanyRow[]; inPortfolio: number } {
  const byDomain = new Map<string, CompanyRow>()
  for (const r of companies) if (r.domain) byDomain.set(r.domain.toLowerCase(), r)
  const seen = new Set<string>()
  const rows: CompanyRow[] = []
  let inPortfolio = 0
  for (const e of LISTS[id]) {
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
export function lookupDomains(r: CompanyRow): string[] {
  const d = r.domain?.toLowerCase()
  if (!d) return []
  const out = new Set([d])
  for (const id of LIST_IDS) for (const e of LISTS[id]) if (e.domains.includes(d)) e.domains.forEach(x => out.add(x))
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
