/**
 * Builds the VC and Partners account lists from the extracted sheet tabs and compares them with the current copy.
 *
 *   npx tsx scripts/portfolio-lists.ts <tabs.json> <current.json | -> <out.json>
 *
 * tabs.json: scripts/portfolio-lists-extract.py output. current.json: db `portfolio/lists` as saved (or "-" for the
 * copy built into the page, lib/plg/portfolio/lists.json). out.json: the document to write to db `portfolio/lists`
 * ({top20, extended, source, builtAt}). Prints the changes; exit 3 (nothing written) when buildLists reports problems.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { LISTS, LIST_LABEL, LIST_TAB, buildLists, listsFromDoc } from '../lib/plg/portfolio/lists'

const [tabsPath, curPath, outPath] = process.argv.slice(2)
if (!tabsPath || !curPath || !outPath) { console.error('usage: portfolio-lists.ts <tabs.json> <current.json|-> <out.json>'); process.exit(2) }
const tabs = JSON.parse(readFileSync(tabsPath, 'utf8'))
const raw = curPath === '-' ? null : JSON.parse(readFileSync(curPath, 'utf8'))
const cur = listsFromDoc(raw?.data ?? raw) ?? LISTS
const b = buildLists(tabs.top20, tabs.extended, cur)
for (const id of ['top20', 'extended'] as const) {
  const d = b.diff[id]
  console.log(`${LIST_LABEL[id]}: ${b.lists[id].length} companies (was ${cur[id].length}); +${d.added.length} -${d.removed.length}`)
  if (d.added.length) console.log(`  added: ${d.added.join('; ')}`)
  if (d.removed.length) console.log(`  removed: ${d.removed.join('; ')}`)
}
if (b.skipped.length) console.log(`no website, left out: ${b.skipped.join('; ')}`)
if (b.unresolved.length) console.log(`Top 20 names with no domain, left out: ${b.unresolved.join('; ')}`)
if (b.problems.length) { console.log(`REFUSED: ${b.problems.join('; ')}`); process.exit(3) }
const changed = (['top20', 'extended'] as const).some(id => b.diff[id].added.length || b.diff[id].removed.length || b.lists[id].length !== cur[id].length)
writeFileSync(outPath, JSON.stringify({ ...b.lists, source: { top20: LIST_TAB.top20, extended: LIST_TAB.extended.trim() }, builtAt: new Date().toISOString() }, null, 1))
console.log(changed ? 'lists: changed' : 'lists: no change')
