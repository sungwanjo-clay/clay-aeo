/**
 * Creator roster: one row per YouTube channel we track in the GTM / cold email / AI lead-gen niche, with its Clay
 * signals, so the program team can see who already talks about or links to Clay and the tab can auto-add them.
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/creator-roster.mjs <out dir> --creators <creators.json> [--scan <scan.json>]
 *       [--names <names.json>] [--prev <roster.json>]
 *
 * Channels come from (any of):
 *   program     the program sheet's YouTube placements (youtube/creators)
 *   scan        the weekly niche scan's tracked channels (youtube/scan → tracked: found by 2+ seed searches)
 *   named       channel names given in names.json (["Mark Colgan", …]; e.g. creators a research doc names), resolved
 *               with one YouTube channel search each (100 quota units); ids already in prev are reused
 *   prev        rows from the last roster (so a channel never drops off because one source skipped a week)
 *
 * Per channel, from its newest 50 uploads: subscribers, median views (long-form 3 min+, newest 5 excluded, 10+ needed,
 * the Content insights baseline), uploads in the last 90 days, last upload, and the Clay signals:
 *   clayTitles  uploads whose title names Clay (\bclay\b, clay.com, claygent)
 *   clayLinks   uploads whose description links to Clay (clay.com, clay.run or ?via=)
 *   tokens      the ?via= affiliate tokens seen, normalised like lib/plg/creators/sql.ts
 *   lastClay    newest upload with either signal
 *
 * status (first match):
 *   Brand        a vendor's own channel (Clay, Instantly, Apollo…: BRANDS below). Tracked for the niche scan, not a creator.
 *   Program      has a placement in the program sheet
 *   Affiliate    links to Clay with a ?via= token (they earn on Clay signups): first in line to recruit
 *   Talks Clay   names or links Clay in 1+ of the newest 50 uploads, no affiliate token
 *   Niche        in the niche, no Clay signal in the newest 50 uploads
 *   Too small    under 100 subscribers (kept so the scan can watch them grow), unless in the program
 * decision / notes: the team's call per channel from the roster sheet's Creators tab (creators.json → decisions).
 * Writes <out>/roster.json (youtube/roster) and <out>/roster.csv. Quota: about 3 units per channel plus 100 per named search.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
const outDir = args[0]
const opt = k => { const i = args.indexOf(`--${k}`); return i > 0 ? args[i + 1] : null }
if (!outDir || !opt('creators')) { console.error('usage: creator-roster.mjs <out dir> --creators <creators.json> [--scan s.json] [--names n.json] [--prev roster.json]'); process.exit(2) }
const readJson = f => (f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null)
const creators = readJson(opt('creators')), scan = readJson(opt('scan')), names = readJson(opt('names')) ?? [], prev = readJson(opt('prev'))
mkdirSync(outDir, { recursive: true })

/** Vendor channels: tools in the niche posting about their own product. */
const BRANDS = ['clay', 'clay originals', 'instantly', 'apollo', 'apollo.io', 'lemlist', 'smartlead', 'saleshandy', 'wiza', 'salesforge', 'glencoco', 'leadbase', 'heyreach', 'lavender', 'outreach', 'salesloft', 'hubspot', 'zoominfo', 'seamless.ai', 'lusha', 'reply.io', 'woodpecker', 'expandi', 'phantombuster', 'n8n', 'make', 'zapier', 'clearbit', 'hunter', 'snov.io', 'findymail', 'mailscale', 'crustdata', 'inframail', 'apollo.io']

const tr = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: process.env.YOUTUBE_CLIENT_ID ?? '', client_secret: process.env.YOUTUBE_CLIENT_SECRET ?? '', refresh_token: process.env.YOUTUBE_REFRESH_TOKEN ?? '', grant_type: 'refresh_token' }),
})
if (!tr.ok) { console.error(`YouTube token refresh failed (${tr.status})`); process.exit(1) }
const at = (await tr.json()).access_token
let units = 0
async function get(path, cost = 1) {
  units += cost
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}`, { headers: { authorization: `Bearer ${at}` } })
  if (!r.ok) throw new Error(`${path.split('?')[0]} ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}
const secs = iso => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso ?? '') ?? []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) }
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null }
/** Clay the product, not pottery: clay.com / Claygent, or "Clay" next to a GTM word. */
const GTM = /\b(gtm|lead|leads|enrich\w*|outbound|cold|email|sales|prospect\w*|apollo|n8n|claude|crm|table|waterfall|agency|signals?|workflow|automation|engineer\w*|b2b|linkedin|scrap\w*)\b/i
const POTTERY = /\b(pot|pots|pottery|ceramics?|sculpt\w*|handmade|polymer|diy|kiln|wheel|glaze)\b/i
const clayTitle = t => /clay\.com|claygent/i.test(t ?? '') || (/\bclay\b/i.test(t ?? '') && GTM.test(t ?? '') && !POTTERY.test(t ?? ''))
/** A link to Clay itself (clay.com, clay.run or the clay.link short links sponsors get), not any ?via= link (many tools use Rewardful-style ?via= tokens). */
const CLAY_URL = /https?:\/\/(?:www\.)?(?:app\.)?clay\.(?:com|run|link)\b[^\s)\]"'<>]*/gi
/** Or any URL on a line that names Clay ("Try Clay: https://bit.ly/…"): creators often use their own shortener. */
const clayLink = d => (d ?? '').match(CLAY_URL) != null || (d ?? '').split('\n').some(l => /\bclay\b/i.test(l) && /https?:\/\//i.test(l))
const viaTokens = d => ((d ?? '').match(CLAY_URL) ?? []).map(u => /[?&]via(?:=|%3d)([^\s&?%#]+)/i.exec(u)?.[1]?.trim().toLowerCase()).filter(Boolean)

// 1. Sources.
const src = new Map() // channelId → Set(source)
const tag = (id, s) => { if (!id) return; if (!src.has(id)) src.set(id, new Set()); src.get(id).add(s) }
const program = new Map() // channelId → {creator, fit, agency, status, placements, tokens}
for (const p of creators.placements ?? []) {
  const v = p.vid && creators.videos?.[p.vid]
  if (!v) continue
  tag(v.channelId, 'program')
  const g = program.get(v.channelId) ?? { creator: p.creator, fit: p.fit, agency: p.agency, status: p.status, placements: 0, tokens: new Set(), lastLive: null }
  g.placements++; if (p.token) g.tokens.add(p.token)
  if ((p.live ?? '') > (g.lastLive ?? '')) Object.assign(g, { lastLive: p.live, fit: p.fit ?? g.fit, agency: p.agency ?? g.agency, status: p.status ?? g.status })
  program.set(v.channelId, g)
}
for (const id of scan?.tracked ?? []) tag(id, 'scan')
for (const r of prev?.rows ?? []) for (const s of r.sources) tag(r.id, s)

// 2. Named channels: reuse an id we already know by title, else one search each.
const known = new Map()
for (const r of prev?.rows ?? []) known.set(r.name.toLowerCase(), r.id)
for (const [id, c] of Object.entries(scan?.channels ?? {})) known.set(String(c.t).trim().toLowerCase(), id)
for (const [id, c] of Object.entries(creators.channels ?? {})) known.set(c.title.toLowerCase(), id)
const unresolved = []
for (const n of names) {
  const hit = [...known.entries()].find(([t]) => t === n.toLowerCase()) ?? [...known.entries()].find(([t]) => t.includes(n.toLowerCase()))
  if (hit) { tag(hit[1], 'named'); continue }
  try {
    const j = await get(`search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(n)}`, 100)
    const id = j.items?.[0]?.snippet?.channelId
    if (id) tag(id, 'named'); else unresolved.push(n)
  } catch (e) { unresolved.push(`${n} (${e.message.slice(0, 60)})`) }
}

// 3. Channel facts and the newest 50 uploads.
const ids = [...src.keys()]
const ch = {}
for (let i = 0; i < ids.length; i += 50) {
  const j = await get(`channels?part=snippet,statistics,contentDetails&id=${ids.slice(i, i + 50).join(',')}`)
  for (const c of j.items ?? []) ch[c.id] = c
}
const now = Date.now(), rows = []
for (const id of ids) {
  const c = ch[id]
  if (!c) continue
  let up = []
  try {
    const pl = await get(`playlistItems?part=contentDetails&maxResults=50&playlistId=${c.contentDetails.relatedPlaylists.uploads}`)
    const vids = (pl.items ?? []).map(x => x.contentDetails.videoId)
    if (vids.length) up = (await get(`videos?part=snippet,contentDetails,statistics&id=${vids.join(',')}`)).items ?? []
  } catch (e) { console.warn(`${c.snippet.title}: ${e.message.slice(0, 120)}`) }
  up.sort((a, b) => b.snippet.publishedAt.localeCompare(a.snippet.publishedAt))
  const long = up.filter(v => secs(v.contentDetails.duration) >= 180).slice(5).map(v => +v.statistics.viewCount || 0)
  const sig = up.filter(v => clayTitle(v.snippet.title) || clayLink(v.snippet.description))
  const tokens = [...new Set(up.flatMap(v => viaTokens(v.snippet.description)))]
  const name = c.snippet.title.trim(), g = program.get(id), s = [...src.get(id)]
  const brand = BRANDS.includes(name.toLowerCase()) || BRANDS.includes(name.toLowerCase().replace(/\s*(hq|official|app|\.io)$/, ''))
  const subs = +c.statistics.subscriberCount || 0
  const status = brand ? 'Brand' : g ? 'Program' : subs < 100 ? 'Too small' : tokens.length ? 'Affiliate' : sig.length ? 'Talks Clay' : 'Niche'
  rows.push({
    id, name, url: c.snippet.customUrl ? `https://www.youtube.com/${c.snippet.customUrl}` : `https://www.youtube.com/channel/${id}`,
    status, sources: s, subs: +c.statistics.subscriberCount || null, median: long.length >= 10 ? median(long) : null,
    uploads90: up.filter(v => now - Date.parse(v.snippet.publishedAt) <= 90 * 864e5).length, lastUpload: up[0]?.snippet.publishedAt.slice(0, 10) ?? null,
    clayTitles: up.filter(v => clayTitle(v.snippet.title)).length, clayLinks: up.filter(v => clayLink(v.snippet.description)).length, checked: up.length, tokens,
    lastClay: sig[0] ? { vid: sig[0].id, title: sig[0].snippet.title, date: sig[0].snippet.publishedAt.slice(0, 10) } : null,
    program: g ? { creator: g.creator, fit: g.fit, agency: g.agency, status: g.status, placements: g.placements, tokens: [...g.tokens], lastLive: g.lastLive } : null,
    firstSeen: prev?.rows?.find(r => r.id === id)?.firstSeen ?? new Date().toISOString().slice(0, 10),
    decision: creators.decisions?.[id]?.decision ?? null, notes: creators.decisions?.[id]?.notes ?? null,
  })
}
const order = { Program: 0, Affiliate: 1, 'Talks Clay': 2, Niche: 3, Brand: 4, 'Too small': 5 }
rows.sort((a, b) => order[a.status] - order[b.status] || (b.clayLinks + b.clayTitles) - (a.clayLinks + a.clayTitles) || (b.median ?? 0) - (a.median ?? 0))
const roster = { builtAt: new Date().toISOString(), units, unresolved, rows }
writeFileSync(resolve(outDir, 'roster.json'), JSON.stringify(roster))

const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const head = ['Channel', 'Status', 'Channel ID', 'Channel URL', 'Subscribers', 'Median views (long-form)', 'Uploads last 90 days', 'Last upload',
  'Clay in title (of newest 50)', 'Clay link in description (of newest 50)', 'Affiliate tokens seen', 'Latest Clay video', 'Latest Clay video date',
  'Program creator', 'Program fit tier', 'Program agency', 'Program status', 'Program placements', 'Program tokens', 'Found by', 'First seen']
const csv = [head, ...rows.map(r => [r.name, r.status, r.id, r.url, r.subs, r.median, r.uploads90, r.lastUpload, r.clayTitles, r.clayLinks, r.tokens.join(' '),
  r.lastClay ? `https://www.youtube.com/watch?v=${r.lastClay.vid}` : '', r.lastClay?.date, r.program?.creator, r.program?.fit, r.program?.agency, r.program?.status,
  r.program?.placements, r.program?.tokens.join(' '), r.sources.join(' + '), r.firstSeen])].map(r => r.map(q).join(',')).join('\n')
writeFileSync(resolve(outDir, 'roster.csv'), csv + '\n')
const n = s => rows.filter(r => r.status === s).length
console.log(`${rows.length} channels: ${n('Program')} program, ${n('Affiliate')} affiliate, ${n('Talks Clay')} talk about Clay, ${n('Niche')} niche, ${n('Brand')} brands, ${n('Too small')} too small · ${units} quota units${unresolved.length ? ` · unresolved: ${unresolved.join(', ')}` : ''} → ${outDir}`)
