#!/usr/bin/env node
/**
 * Content insights documents → the AEO Supabase project (plg_docs_put), so the PLG Weekly Metrics Streamlit app can
 * read them from Snowflake (the dbt_clay supabase_aeo pipeline copies them to DLT.SUPABASE_AEO.PLG_DOCS daily).
 * Run it right after the same documents are written to the artifact; it writes the same files.
 *
 *   node scripts/push-docs.mjs creators <dir>            dir/creators-thumbs-<i>.json (i < thumbParts), then dir/creators.json
 *   node scripts/push-docs.mjs scan <scan.json> <thumbs>  thumbs/scan-thumbs-<i>.json (i < thumbParts), then scan.json
 *   node scripts/push-docs.mjs roster <roster.json>
 *   node scripts/push-docs.mjs backfill <dir>             every youtube document in an ArtifactData listing folder
 *
 * Env (or files of the same name in PORTFOLIO_SECRETS_DIR): AEO_SUPABASE_URL, AEO_SUPABASE_KEY (the publishable key)
 * and PLG_DOCS_WRITE_KEY (from the setup SQL). Thumbnail parts go first and each header document last, so a reader
 * never sees a header pointing at parts that aren't written. Exit 2: usage or a missing secret. Exit 3: a file is
 * missing or unreadable, or Supabase refused a write; documents after it are not written.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [mode, a, b] = process.argv.slice(2)
const usage = 'usage: push-docs.mjs creators <dir> | scan <scan.json> <thumbs dir> | roster <roster.json> | backfill <dir>'
if (!mode || !a || (mode === 'scan' && !b) || !['creators', 'scan', 'roster', 'backfill'].includes(mode)) {
  console.error(usage); process.exit(2)
}

function secret(name) {
  const v = process.env[name] || (process.env.PORTFOLIO_SECRETS_DIR && existsSync(join(process.env.PORTFOLIO_SECRETS_DIR, name))
    ? readFileSync(join(process.env.PORTFOLIO_SECRETS_DIR, name), 'utf8') : '')
  if (!v.trim()) { console.error(`missing ${name} (env or PORTFOLIO_SECRETS_DIR/${name})`); process.exit(2) }
  return v.trim()
}
const URL_ = secret('AEO_SUPABASE_URL').replace(/\/$/, ''), KEY = secret('AEO_SUPABASE_KEY'), WRITE = secret('PLG_DOCS_WRITE_KEY')

function fail(msg) { console.error(msg); process.exit(3) }
function read(path) {
  if (!existsSync(path)) fail(`missing ${path}`)
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch (e) { fail(`${path}: not JSON (${e.message})`) }
}

/** [key, file] pairs: a header's thumbnail parts first, the header last. */
function withThumbs(key, headerPath, thumbsDir, prefix) {
  const header = read(headerPath)
  const parts = Number(header.thumbParts || 0)
  return [...Array.from({ length: parts }, (_, i) => [`${key}-thumbs-${i}`, join(thumbsDir, `${prefix}-thumbs-${i}.json`)]),
    [key, headerPath]]
}

let plan
if (mode === 'creators') plan = withThumbs('youtube/creators', join(a, 'creators.json'), a, 'creators')
else if (mode === 'scan') plan = withThumbs('youtube/scan', a, b, 'scan')
else if (mode === 'roster') plan = [['youtube/roster', a]]
else {
  const files = new Set(readdirSync(a).filter(f => f.endsWith('.json')))
  plan = []
  for (const doc of ['creators', 'scan']) if (files.has(`${doc}.json`)) plan.push(...withThumbs(`youtube/${doc}`, join(a, `${doc}.json`), a, doc))
  if (files.has('roster.json')) plan.push(['youtube/roster', join(a, 'roster.json')])
  if (!plan.length) fail(`${a}: no creators.json, scan.json or roster.json`)
}

const docs = plan.map(([key, path]) => [key, read(path)])
for (const [key, data] of docs) if (!data || typeof data !== 'object' || Array.isArray(data)) fail(`${key}: not a JSON object`)

async function put(key, data) {
  const body = JSON.stringify({ p_key: WRITE, p_docs: [{ key, data }] })
  for (let attempt = 1; ; attempt++) {
    let status = 0, text = ''
    try {
      const r = await fetch(`${URL_}/rest/v1/rpc/plg_docs_put`, {
        method: 'POST', body,
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      })
      if (r.ok) return
      status = r.status; text = (await r.text()).slice(0, 200)
    } catch (e) { text = e.message }
    // A refused key or document fails at once; timeouts, rate limits and network errors are retried.
    if ((status >= 400 && status < 500 && status !== 429) || attempt >= 4) fail(`${key}: not written (HTTP ${status || 'error'} ${text})`)
    await new Promise(res => setTimeout(res, 1000 * attempt))
  }
}

for (const [key, data] of docs) await put(key, data)
console.log(`plg_docs: wrote ${docs.length} document(s): ${docs.map(([k]) => k).join(', ')}`)
