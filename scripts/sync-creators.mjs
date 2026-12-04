/**
 * Builds the Content insights tab's creator documents from the program's placement list (scripts/creators-from-sheet.py)
 * plus public YouTube Data API metadata, and writes them for this page's db:
 *
 *   dist/creators/creators.json         → youtube/creators         placements, video + channel metadata, daily snapshots
 *   dist/creators/creators-thumbs-<i>.json → youtube/creators-thumbs-<i>  320×180 thumbnails as data: URIs, ~240 KB parts
 *                                        (the count is in creators.json → thumbParts)
 *
 *   YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN (any read-only token can read public videos)
 *   NODE_USE_ENV_PROXY=1 node scripts/sync-creators.mjs <export.json | creators.json> [tags.json] [--prev creators.json] [--force]
 *
 * With a sheet export, --prev (the current youtube/creators) guards the import: it exits 3 and writes nothing when the
 * sheet lists under 70% of the current placements (an emptied filter, deleted rows, the wrong tab), unless --force.
 *
 * Two inputs:
 *   export.json    a fresh export of the program sheet (scripts/creators-from-sheet.py): the placement list is replaced
 *                  and listAt (when the list last came from the sheet) is now.
 *   creators.json  the current youtube/creators document (the daily refresh): the same placement list and listAt are
 *                  kept, and only the YouTube side (views, channel baselines, thumbnails, new videos) is refreshed. No
 *                  sheet needed, so the tab stays current between sheet imports.
 *
 * Candidates: each program channel's newest 50 uploads are checked; an upload not in the list, published on or after
 * that channel's first program go-live, whose description links to Clay (clay.com or ?via=) is listed in `candidates`
 * ({vid, creator, title, live, token, views, known}: token is the description's ?via= value, normalised like
 * lib/plg/creators/sql.ts; known = the token is already on a sheet row). They are NOT counted as placements: many
 * creators keep a standing affiliate link in every description, so a Clay link alone doesn't make a sponsored video.
 * The tab lists them for the program team to add to the sheet. A brand-new creator's channel isn't known here; their
 * token still shows under the tab's unmapped tokens (from the warehouse).
 *
 * Per video: title, channel, publish date, length, views / likes / comments, description signals (chapters, where the
 * first Clay link sits, how many links), and the channel's median views over its recent long-form uploads (3 min+,
 * newest 5 excluded, the same baseline as Eric's demand map) so a sponsored video can be read as a multiple of its
 * channel's normal. tags.json (optional) is the hand-checked theme of each program video ({videoId: themeId}, ids in
 * lib/plg/creators/themes.ts), copied through as is; untagged videos fall back to the title rules.
 * Quota: about 3 units per channel and 1 per 50 videos.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = k => { const i = argv.indexOf(k); return i < 0 ? null : argv.splice(i, k === '--force' ? 1 : 2)[1] ?? true }
const prevFile = flag('--prev'), force = !!flag('--force')
const [exportFile, tagsFile] = argv
if (!exportFile) { console.error('usage: node scripts/sync-creators.mjs <export.json> [tags.json]'); process.exit(2) }
const src = JSON.parse(readFileSync(exportFile, 'utf8'))
const fromDoc = !!src.videos // a previous youtube/creators document, not a sheet export
const listAt = fromDoc ? (src.listAt ?? src.fetchedAt) : new Date().toISOString()
const placements = src.placements
if (!fromDoc && prevFile && existsSync(prevFile) && !force) {
  const was = JSON.parse(readFileSync(prevFile, 'utf8')).placements?.length ?? 0
  if (placements.length < 0.7 * was) { console.error(`refused: the sheet lists ${placements.length} placements, the dashboard has ${was} (under 70%). Check the sheet, or rerun with --force if rows were removed on purpose.`); process.exit(3) }
}
const prevDoc = !fromDoc && prevFile && existsSync(prevFile) ? JSON.parse(readFileSync(prevFile, 'utf8')) : null
const outDir = resolve(import.meta.dirname, '../dist/creators')
mkdirSync(outDir, { recursive: true })

const tr = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: process.env.YOUTUBE_CLIENT_ID ?? '', client_secret: process.env.YOUTUBE_CLIENT_SECRET ?? '', refresh_token: process.env.YOUTUBE_REFRESH_TOKEN ?? '', grant_type: 'refresh_token' }),
})
if (!tr.ok) { console.error(`YouTube token refresh failed (${tr.status})`); process.exit(1) }
const at = (await tr.json()).access_token
async function get(path) {
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}`, { headers: { authorization: `Bearer ${at}` } })
  if (!r.ok) throw new Error(`${path.split('?')[0]} ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}
const secs = iso => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso ?? '') ?? []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) }
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null }

/** A line linking to Clay: clay.com / clay.run, Clay's clay.link short links, a ?via= link, or any URL on a line that names
 * Clay ("Try Clay: https://bit.ly/…" — many creators use their own link shortener). */
const clayUrlLine = l => /clay\.(?:com|run|link)\b|[?&]via=/i.test(l) || (/\bclay\b/i.test(l) && /https?:\/\//i.test(l))
/** What the description does: chapters, where the first Clay link sits (line number), how many links. */
function describe(desc) {
  const lines = (desc ?? '').split('\n')
  const chapters = lines.filter(l => /^\s*\(?\d{1,2}:\d{2}(:\d{2})?\)?\s/.test(l)).length
  const clayLine = lines.findIndex(clayUrlLine)
  const links = (desc?.match(/https?:\/\//g) ?? []).length
  return { chapters, clayLine: clayLine < 0 ? null : clayLine + 1, links, chars: (desc ?? '').length }
}

const meta = v => ({
  title: v.snippet.title, channelId: v.snippet.channelId, channel: v.snippet.channelTitle, published: v.snippet.publishedAt.slice(0, 10),
  secs: secs(v.contentDetails.duration), views: +v.statistics.viewCount || 0, likes: +v.statistics.likeCount || 0, comments: +v.statistics.commentCount || 0,
  ...describe(v.snippet.description),
})
/** The ?via= token of the first Clay link in a description, normalised like tokSql. */
function viaToken(desc) {
  const m = /[?&]via(?:=|%3d)([^\s&?%#)\]"'<>]+)/i.exec(desc ?? '')
  return m ? m[1].trim().toLowerCase().replace(/[.,;:!]+$/, '') : '' // "?via=abc." at the end of a sentence
}
const clayLink = desc => (desc ?? '').split('\n').some(clayUrlLine)
/** The first Clay link's URL (lowercased, no trailing punctuation): lets the review list spot a shortener link reused across videos. */
const clayUrl = desc => {
  const line = (desc ?? '').split('\n').find(clayUrlLine) ?? ''
  const m = /https?:\/\/[^\s)\]"'<>]+/i.exec(line) ?? /(?:clay\.(?:com|run|link)\b[^\s)\]"'<>]*)/i.exec(line)
  return m ? m[0].toLowerCase().replace(/[.,;:!]+$/, '') : ''
}

const vids = [...new Set(placements.filter(p => p.platform === 'YouTube' && p.vid).map(p => p.vid))]
const videos = {}
for (let i = 0; i < vids.length; i += 50) {
  const j = await get(`videos?part=snippet,contentDetails,statistics&id=${vids.slice(i, i + 50).join(',')}`)
  for (const v of j.items ?? []) videos[v.id] = meta(v)
}
const missing = vids.filter(v => !videos[v])
if (missing.length) console.warn(`${missing.length} videos not returned (private or deleted): ${missing.join(', ')}`)

// Each channel's creator name and first program go-live, for candidates.
const byChannel = {}
for (const p of placements) {
  const v = p.vid && videos[p.vid]
  if (!v) continue
  const c = (byChannel[v.channelId] ??= { creator: p.creator, first: p.live ?? v.published })
  const live = p.live ?? v.published
  if (live < c.first) c.first = live
}
const sheetTokens = new Set(placements.map(p => p.token).filter(Boolean))
const candidates = []

// Channel baselines: subscribers, and median views of recent long-form uploads (3 min+, newest 5 excluded).
const channels = {}
for (const id of [...new Set(Object.values(videos).map(v => v.channelId))]) {
  try {
    const c = (await get(`channels?part=snippet,statistics,contentDetails&id=${id}`)).items?.[0]
    if (!c) continue
    const ups = await get(`playlistItems?part=contentDetails&maxResults=50&playlistId=${c.contentDetails.relatedPlaylists.uploads}`)
    const ids = (ups.items ?? []).map(x => x.contentDetails.videoId)
    const st = ids.length ? (await get(`videos?part=contentDetails,statistics,snippet&id=${ids.join(',')}`)).items ?? [] : []
    const known = new Set(placements.map(p => p.vid))
    const b = byChannel[id]
    for (const v of st) {
      if (!b || known.has(v.id) || v.snippet.publishedAt.slice(0, 10) < b.first || !clayLink(v.snippet.description)) continue
      const token = viaToken(v.snippet.description)
      candidates.push({ vid: v.id, creator: b.creator, title: v.snippet.title, live: v.snippet.publishedAt.slice(0, 10), token, link: clayUrl(v.snippet.description), views: +v.statistics.viewCount || 0, known: sheetTokens.has(token) })
    }
    const longform = st.filter(v => secs(v.contentDetails.duration) >= 180).sort((a, b) => b.snippet.publishedAt.localeCompare(a.snippet.publishedAt))
    const base = longform.slice(5).map(v => +v.statistics.viewCount || 0)
    channels[id] = { title: c.snippet.title, subs: +c.statistics.subscriberCount || null, videos: +c.statistics.videoCount || null, median: base.length >= 10 ? median(base) : null, sample: base.length }
  } catch (e) { console.warn(`channel ${id}: ${e.message}`) }
}

const thumbs = {}
for (const id of vids) {
  try {
    const r = await fetch(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`)
    if (r.ok) thumbs[id] = `data:${r.headers.get('content-type') ?? 'image/jpeg'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`
  } catch { /* host not allowed */ }
}

const fetchedAt = new Date().toISOString()
// Thumbnails in parts of at most ~240 KB each: youtube/creators-thumbs-<i>.
const parts = [{}]
let size = 0
for (const [id, uri] of Object.entries(thumbs)) {
  if (size + uri.length > 240_000 && Object.keys(parts.at(-1)).length) { parts.push({}); size = 0 }
  parts.at(-1)[id] = uri; size += uri.length
}
// Hand-checked themes live on the dashboard document, not in the sheet: keep them across sheet imports.
const tags = tagsFile && existsSync(tagsFile) ? JSON.parse(readFileSync(tagsFile, 'utf8')) : (src.tags ?? prevDoc?.tags ?? null)
candidates.sort((a, b) => b.live.localeCompare(a.live))
const doc = { fetchedAt, listAt, sheetAsOf: fromDoc ? src.sheetAsOf ?? null : src.asOf ?? null, placements, candidates, decisions: src.decisions ?? {}, daily: src.daily, videos, channels, tags, thumbParts: parts.length }
const body = JSON.stringify(doc)
if (body.length > 900_000) { console.error(`creators document is ${(body.length / 1024).toFixed(0)} KB, over the cap`); process.exit(1) }
writeFileSync(resolve(outDir, 'creators.json'), body)
parts.forEach((p, i) => writeFileSync(resolve(outDir, `creators-thumbs-${i}.json`), JSON.stringify({ fetchedAt, part: i, parts: parts.length, thumbs: p })))
console.log(`${fromDoc ? 'refresh' : 'sheet import'}: ${placements.length} placements, ${candidates.length} newer Clay-linked videos on creators' channels not in the sheet, ${Object.keys(videos).length} videos, ${Object.keys(channels).length} channels (${Object.values(channels).filter(c => c.median).length} with a median), ${Object.keys(thumbs).length} thumbnails in ${parts.length} parts → dist/creators (${(body.length / 1024).toFixed(0)} KB)`)
