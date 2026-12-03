/**
 * Data contracts for every query result the dashboard shows, live or saved. A result that breaks its contract is
 * reported, never rendered as if it were real: the page shows the problem on that section, the daily refresh refuses to
 * store it over a good copy (scripts/refresh-cache.mjs pack), and the health check raises it (scripts/health-check.mjs).
 *
 * A contract checks shape (columns, row kinds), coverage (a row for every date range the copy claims to cover) and
 * invariants that can only fail when something upstream broke (conversions > visitors, negative counts, a day with no
 * visitors at all). Ranges are labels "<start>~<end>" (lib/plg/offline.ts).
 */
export type Name = 'main' | 'social' | 'startup' | 'tier4' | 'tier4list' | 'cro' | 'crotrend' | 'creators' | 'daily'
export type Verdict = { ok: boolean; problems: string[]; rows: number }

type Tbl = { columns: unknown[]; rows: unknown[][] }
const isTbl = (x: unknown): x is Tbl => !!x && Array.isArray((x as Tbl).columns) && Array.isArray((x as Tbl).rows)

/** Ranges that start on or after `from` (data that exists only since then). Keys without dates (cur, prev) are kept. */
const since = (ranges: string[], from: string) => ranges.filter(r => !r.includes('~') || r.split('~')[0] >= from)

/**
 * `ranges`: the labels the copy covers (saved-copy header). For a live single-view result pass the labels of the
 * view's own ranges, or nothing to skip coverage checks.
 */
export function validate(name: Name, payload: unknown, ranges: string[] = []): Verdict {
  const problems: string[] = []
  if (!isTbl(payload)) return { ok: false, problems: ['not a {columns, rows} result'], rows: 0 }
  const cols = payload.columns.map(c => String(c).toLowerCase())
  const ix = (c: string) => cols.indexOf(c)
  const need = (cs: string[]) => { const miss = cs.filter(c => ix(c) < 0); if (miss.length) problems.push(`missing columns ${miss.join(', ')}`); return !miss.length }
  const rows = payload.rows
  if (!rows.length) problems.push('no rows')
  // Sigma caps a query result at 10,000 rows and drops the rest without an error.
  if (rows.length >= 10000) problems.push(`${rows.length} rows: the result hit Sigma's 10,000-row limit and is truncated`)
  const v = (r: unknown[], c: string) => r[ix(c)]
  const num = (r: unknown[], c: string) => Number(v(r, c) ?? 0)
  const str = (r: unknown[], c: string) => String(v(r, c) ?? '')
  const negative = (cs: string[]) => {
    const bad = rows.filter(r => cs.some(c => ix(c) >= 0 && num(r, c) < 0)).length
    if (bad) problems.push(`${bad} rows with negative counts`)
  }
  const nonNum = (cs: string[]) => {
    const bad = rows.filter(r => cs.some(c => ix(c) >= 0 && v(r, c) != null && !Number.isFinite(Number(v(r, c))))).length
    if (bad) problems.push(`${bad} rows with non-numeric counts`)
  }

  switch (name) {
    case 'main': {
      if (!need(['b', 'n'])) break
      nonNum(['n']); negative(['n'])
      // Every range has visitors (x:<label>:visitors) and at least one new-workspace row (<label>).
      const vis = new Map(rows.filter(r => str(r, 'b').startsWith('x:') && str(r, 'b').endsWith(':visitors')).map(r => [str(r, 'b').slice(2, -9), num(r, 'n')]))
      const ws = new Set(rows.map(r => str(r, 'b')))
      for (const l of ranges) {
        if (!(vis.get(l)! > 0)) problems.push(`no visitors for ${l}`)
        if (!ws.has(l)) problems.push(`no new workspaces for ${l}`)
      }
      break
    }
    case 'social': {
      if (!need(['k', 'b'])) break
      if (!rows.some(r => str(r, 'k') === 'vis')) problems.push('no visitor rows')
      break
    }
    case 'startup': {
      if (!need(['k', 'b', 'd', 'n', 'a', 'p', 'x', 'c'])) break
      nonNum(['n', 'a', 'p', 'x', 'c']); negative(['n', 'a', 'p', 'x', 'c'])
      const vis = new Map(rows.filter(r => str(r, 'k') === 'vis').map(r => [str(r, 'b'), r]))
      // The startup page went live 2026-07-01; earlier ranges legitimately have no visits.
      for (const l of since(ranges, '2026-07-01')) if (!(num(vis.get(l) ?? [], 'n') > 0)) problems.push(`no startup-page visits for ${l}`)
      for (const r of rows.filter(r => str(r, 'k') === 'ws')) if (num(r, 'a') > num(r, 'n') || num(r, 'p') > num(r, 'n')) problems.push(`activated or paid above new workspaces (${str(r, 'b')})`)
      break
    }
    case 'tier4': {
      if (!need(['k', 'b', 'd', 'n', 'a', 'p', 'x', 'c', 'y', 'z'])) break
      nonNum(['n', 'a', 'p', 'x', 'c', 'y', 'z']); negative(['n', 'a', 'p', 'x', 'c', 'y', 'z'])
      const mv = new Map(rows.filter(r => str(r, 'k') === 'mv').map(r => [str(r, 'b'), r]))
      for (const l of since(ranges, '2026-02-01')) if (!(num(mv.get(l) ?? [], 'n') > 0)) problems.push(`no Tier 4 accounts for ${l}`)
      for (const [l, r] of mv) for (const c of ['a', 'p', 'x', 'c', 'y', 'z']) if (num(r, c) > num(r, 'n')) { problems.push(`${c} above accounts for ${l}`); break }
      if (!rows.some(r => str(r, 'k') === 'mo')) problems.push('no monthly cohorts')
      break
    }
    case 'tier4list': {
      if (!need(['aid', 'name', 'dom', 'score', 'ntp', 'last'])) break
      if (rows.length < 50) problems.push(`only ${rows.length} accounts (expected hundreds)`)
      const ids = new Set(rows.map(r => str(r, 'aid')))
      if (ids.size !== rows.length) problems.push('duplicate accounts')
      if (rows.some(r => num(r, 'score') < 0 || num(r, 'score') > 100)) problems.push('score outside 0–100')
      break
    }
    case 'crotrend': {
      // One row per day with every page type packed in d (k 'dayp'), or the older one row per day × page type.
      if (!need(['k', 'b', 'd'])) break
      type T = { b: string; d: string; n: number; a: number; p: number; x: number; q: number; w: number }
      const packed = rows.some(r => str(r, 'k') === 'dayp')
      if (!packed && !need(['n', 'a', 'p', 'x', 'q'])) break
      const R: T[] = packed
        ? rows.flatMap(r => str(r, 'd').split('|').filter(Boolean).map(t => {
            const f = t.split('~')
            return { b: str(r, 'b'), d: f[0], n: Number(f[1]), a: Number(f[2]), p: Number(f[3]), x: Number(f[4]), q: Number(f[8]), w: Number(f[9] ?? 0) }
          }))
        : rows.map(r => ({ b: str(r, 'b'), d: str(r, 'd'), n: num(r, 'n'), a: num(r, 'a'), p: num(r, 'p'), x: num(r, 'x'), q: num(r, 'q'), w: num(r, 'w') }))
      if (R.some(r => [r.n, r.a, r.p, r.x, r.q, r.w].some(x => !Number.isFinite(x)))) problems.push('non-numeric counts')
      if (R.some(r => [r.n, r.a, r.p, r.x, r.q, r.w].some(x => x < 0))) problems.push('negative counts')
      const days = new Set(R.map(r => r.b.slice(0, 10)))
      // A live trend covers the dates asked for (pass them as one "from~to" range); a saved copy with no range must
      // hold at least 150 days. Up to 2 days may be missing (the data end's own day, a quiet day).
      const want = ranges.find(r => r.includes('~'))
      if (want) {
        const [from, to] = want.split('~'), span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1
        const inside = [...days].filter(d => d >= from && d <= to).length
        if (inside < span - 2) problems.push(`trend covers ${inside} of the ${span} days asked for (${from} to ${to})`)
      } else if (days.size < 150) problems.push(`trend covers only ${days.size} days`)
      const hp = new Map<string, number>()
      for (const r of R) if (r.d === 'Homepage') hp.set(r.b.slice(0, 10), r.a)
      const empty = [...days].filter(d => !(hp.get(d)! > 0))
      if (empty.length > 2) problems.push(`days with no new homepage visitors: ${empty.slice(0, 5).join(', ')}`)
      if (R.some(r => r.x > r.a)) problems.push('a day with CTA clickers above new visitors')
      if (R.some(r => r.w > r.a)) problems.push('a day with 1-day workspaces above new visitors')
      const wsDays = new Set(R.filter(r => r.p > 0).map(r => r.b.slice(0, 10)))
      if (wsDays.size < days.size - 2) problems.push(`days with no workspaces: ${days.size - wsDays.size}`)
      break
    }
    case 'creators': {
      if (!need(['k', 'tok', 'wk', 'n1', 'n2', 'n3', 'n4', 'n5'])) break
      nonNum(['n1', 'n2', 'n3', 'n4', 'n5']); negative(['n1', 'n2', 'n3', 'n4', 'n5'])
      if (!rows.some(r => str(r, 'k') === 'v')) problems.push('no affiliate visitor rows')
      if (!rows.some(r => str(r, 'k') === 'w')) problems.push('no affiliate workspace rows')
      const ws = rows.filter(r => str(r, 'k') === 'w')
      if (ws.some(r => num(r, 'n2') > num(r, 'n1') || num(r, 'n5') > num(r, 'n1') || num(r, 'n4') > num(r, 'n1') || num(r, 'n3') > num(r, 'n4')))
        problems.push('a token-week with Tier 1–3, matured, activated or paid above its workspaces')
      const weeks = new Set(rows.map(r => str(r, 'wk').slice(0, 10)))
      if (weeks.size < 8) problems.push(`only ${weeks.size} weeks of affiliate data`)
      break
    }
    case 'daily': {
      const ms = ['ws', 'hq', 'np', 't13', 't13hq', 'act', 'mat', 'vis', 'paid']
      if (!need(['k', 'd', ...ms])) break
      nonNum(ms); negative(ms)
      const w = rows.filter(r => str(r, 'k') === 'w'), v = rows.filter(r => str(r, 'k') === 'v')
      if (w.length < 7) problems.push(`only ${w.length} days of workspaces`)
      if (!v.length) problems.push('no daily visitor rows')
      const bad = w.find(r => num(r, 'hq') > num(r, 'np') || num(r, 'np') > num(r, 'ws') || num(r, 't13hq') > num(r, 't13') || num(r, 't13') > num(r, 'ws') || num(r, 'act') > num(r, 'mat') || num(r, 'mat') > num(r, 'ws'))
      if (bad) problems.push(`impossible counts on ${str(bad, 'd').slice(0, 10)} (a subset above its whole)`)
      if (w.length > 20 && w.every(r => num(r, 'ws') <= 1)) problems.push('workspaces are 0 or 1 on every day')
      if (v.some(r => num(r, 'vis') === 0)) problems.push('a day with no visitors')
      break
    }
    case 'cro': {
      if (!need(['k', 'b', 'd', 'n', 'a', 'p', 'x', 'c', 'y', 'z', 'q'])) break
      nonNum(['n', 'a', 'p', 'x', 'c', 'y', 'z', 'q']); negative(['n', 'a', 'p', 'x', 'c', 'y', 'z', 'q'])
      const all = new Map(rows.filter(r => str(r, 'k') === 'all').map(r => [str(r, 'b'), r]))
      for (const l of ranges) {
        const r = all.get(l)
        if (!r || !(num(r, 'a') > 0)) { problems.push(`no new visitors for ${l}`); continue }
        if (num(r, 'x') > num(r, 'a')) problems.push(`more CTA clickers than new visitors for ${l}`)
        if (num(r, 'a') > num(r, 'n')) problems.push(`more new visitors than entry sessions for ${l}`)
      }
      if (!rows.some(r => str(r, 'k') === 'lx')) problems.push('no page type × channel rows')
      // Workspaces come from the attribution model: every range has some, and most have a first-touch session.
      for (const l of ranges) { const r = all.get(l); if (r && !(num(r, 'p') > 0)) problems.push(`no workspaces for ${l}`) }
      // Tier 1–3 workspaces are a subset of workspaces (copies before the t column skip this).
      if (ix('t') >= 0 && rows.some(r => str(r, 'k') !== 'lcp' && num(r, 't') > num(r, 'p'))) problems.push('a row with more Tier 1–3 workspaces than workspaces')
      // Captured visitors (first session → workspace within 24 h) are a subset of new visitors.
      if (ix('w') >= 0 && rows.some(r => str(r, 'k') !== 'lcp' && num(r, 'w') > num(r, 'a'))) problems.push('a row with more captured visitors than new visitors')
      // Countries (packed per range × country) add up to each range's new visitors and workspaces.
      const geo = rows.filter(r => str(r, 'k') === 'lcp')
      if (geo.length) for (const l of ranges) {
        const r = all.get(l); if (!r) continue
        let a = 0, p = 0
        for (const g of geo) if (str(g, 'b') === l) for (const t of str(g, 'd').split('#')[1]?.split('|') ?? []) { const f = t.split('~'); a += Number(f[2]) || 0; p += Number(f[3]) || 0 }
        if (a !== num(r, 'a') || p !== num(r, 'p')) problems.push(`countries don't add up for ${l} (new visitors ${a} vs ${num(r, 'a')}, workspaces ${p} vs ${num(r, 'p')})`)
      }
      break
    }
  }
  return { ok: problems.length === 0, problems, rows: rows.length }
}
