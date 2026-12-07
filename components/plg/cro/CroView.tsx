'use client'

import { useMemo, useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CRO, CRO_EXPORT_MAX, croPathsExportSql } from '@/lib/plg/cro/sql'
import { PAGE_TYPES } from '@/lib/plg/cro/pageTypes'
import { ZONE_LABEL, botShare, croPathsCsv, convRate, conv1d, croInsight, ctr, cut, demoShare, rate, tierShare, trend, trendStart, type CroCut, type CroData, type Seg, type SegRow } from '@/lib/plg/cro/compute'
import { mondayOf, type ISODate } from '@/lib/plg/dates'
import WhatMoved from '../WhatMoved'
import SectionBar, { Chip, MultiSelect } from '../SectionBar'
import { Card, Def, Delta, Eyebrow, H2, InfoTip, Segmented, T, deltaColor, fmtInt, fmtPct, fmtPctSigned, fmtPp } from '../ui'

const mono = { fontFamily: T.mono } as const
const th = 'px-3 py-2.5 text-[12px] font-medium uppercase whitespace-nowrap'
const head = { color: T.muted, letterSpacing: '0.12em', fontFamily: T.mono, borderBottom: `1px solid ${T.border}` } as const
const num = 'px-3 py-2.5 text-right whitespace-nowrap'
const rel = (c: number, p: number) => (p ? (c - p) / p : null)
const PP = ({ c, p }: { c: number | null; p: number | null }) => {
  if (c == null || p == null) return <span style={{ color: T.faint }}>–</span>
  const d = (c - p) * 100
  return <span style={{ ...mono, color: deltaColor(Math.abs(d) < 0.05 ? 0 : d) }}>{fmtPp(Math.abs(d) < 0.05 ? 0 : d)}</span>
}
const DEFAULT_TREND = ['Homepage']
const QUICK = ['Homepage', 'Pricing', 'Blog', 'University', 'Dossier']
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x))

function Tile({ label, value, tip, children, muted }: { label: string; value: string; tip?: React.ReactNode; children: React.ReactNode; muted?: boolean }) {
  return (
    <div className="rounded-[22px] p-5 flex flex-col gap-2" style={{ background: T.tile }}>
      <div className="flex items-center gap-2"><Eyebrow>{label}</Eyebrow>{tip && <InfoTip label={`About ${label}`}>{tip}</InfoTip>}</div>
      <p className="text-[34px] leading-none" style={{ ...mono, color: muted ? T.muted : T.ink }}>{value}</p>
      <p className="text-[14px] leading-snug" style={{ color: T.ink }}>{children}</p>
    </div>
  )
}
const ppLine = (c: number | null, p: number | null) => <><PP c={c} p={p} /> <span style={{ color: T.muted }}>vs period before ({fmtPct(p, 1)})</span></>

/** Conversion deep dive: every table, chart and tile follows the page-type filter in the section's sticky bar. */
export default function CroView({ v, loading, range = null, grain = 'week', trendError = null, dataEnd = null, query, onExport }: {
  v: CroData; loading?: boolean; range?: Ranges | null; grain?: Grain; trendError?: string | null
  /** For the entry-page export: the data end, a live Sigma query, and a way to save a file. */
  dataEnd?: ISODate | null; query?: (sql: string) => Promise<unknown>; onExport?: (filename: string, csv: string) => Promise<void>
}) {
  const [types, setTypes] = useState<string[]>([])
  const [geo, setGeo] = useState<'device' | 'country'>('device')
  const toggle = (t: string) => setTypes(x => (x.includes(t) ? x.filter(y => y !== t) : [...x, t]))
  const base = useMemo(() => cut(v, []), [v])
  const c = useMemo(() => (types.length ? cut(v, types) : base), [v, types, base])
  const insight = useMemo(() => croInsight(c), [c])
  const { cur, prev } = c.total
  const counts = new Map(base.landing.map(r => [r.id, r.cur.newVisitors]))
  const tierReady = v.all.cur.tier13 + v.all.prev.tier13 > 0
  const scope = types.length ? (types.length <= 3 ? types.join(' + ') : `${types.length} page types`) : 'All pages'
  return (
    <div className="flex flex-col gap-6 sm:gap-8 transition-opacity" style={{ opacity: loading ? 0.55 : 1 }} aria-busy={loading}>
      <SectionBar label="Page type filter">
        <span className="text-[12px] uppercase mr-1" style={{ color: T.muted, letterSpacing: '0.12em', fontFamily: T.mono }}>Page type</span>
        <Chip on={!types.length} onClick={() => setTypes([])}>All pages</Chip>
        {QUICK.map(q => <Chip key={q} on={sameSet(types, [q])} onClick={() => setTypes([q])}>{q}</Chip>)}
        <MultiSelect label="All page types" value={types} onChange={setTypes}
          options={PAGE_TYPES.filter(t => counts.has(t)).map(t => ({ id: t, label: t, n: counts.get(t) }))} />
        <span className="text-[13px] sm:ml-auto" style={{ color: T.muted }}>Showing <b style={{ color: T.ink }}>{scope}</b></span>
      </SectionBar>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-5">
        <Tile label="New visitors" value={fmtInt(cur.newVisitors)}
          tip={<Def d="First-ever sessions from people with no workspace yet, by the page type they entered on." src="MARKETING_WEBSITE_SESSIONS" note="Likely bots (crawler IP, no Clay user id) are left out." />}>
          <Delta value={rel(cur.newVisitors, prev.newVisitors)}>{fmtPctSigned(rel(cur.newVisitors, prev.newVisitors))}</Delta> <span style={{ color: T.muted }}>vs period before</span>
        </Tile>
        <Tile label="Workspaces per new visitor" value={fmtPct(convRate(cur), 1)}
          tip={<Def d="Workspaces created in the period ÷ new visitors in the period. Workspaces are the attribution model’s, by the landing page of their first-touch session." src="FCT_PLG_WORKSPACE_BLENDED_ATTRIBUTION (unbounded) · MARKETING_WEBSITE_SESSIONS" note="Two counts from the same dates, not one cohort: a workspace’s first visit can be older." />}>
          {fmtInt(cur.converted)} workspaces · {ppLine(convRate(cur), convRate(prev))}
        </Tile>
        <Tile label="CTA click-through" value={fmtPct(ctr(cur), 1)}>
          {fmtInt(cur.clickers)} clickers · {ppLine(ctr(cur), ctr(prev))}
        </Tile>
        <Tile label="Demo share of CTA clicks" value={fmtPct(demoShare(cur), 0)}
          tip={<Def d="Demo clickers ÷ demo plus self-serve clickers." src="CONVERSION_BUTTON_CLICKED · button type" />}>
          {fmtInt(cur.demo)} demo · {fmtInt(cur.selfServe)} self-serve · <PP c={demoShare(cur)} p={demoShare(prev)} />
        </Tile>
        <Tile label="Likely-bot share" value={fmtPct(botShare(cur), 0)} muted
          tip={<Def d="Share of first-ever sessions flagged as likely bots and excluded from every other number here." src="MARKETING_IP_CRAWLER_CLASSIFICATION" />}>
          {fmtInt(cur.bots)} of {fmtInt(cur.entries)} entries · <PP c={botShare(cur)} p={botShare(prev)} />
        </Tile>
      </div>

      <WhatMoved insight={{ ...insight, title: 'What moved · conversion' }} />

      <Trend v={v} types={types.length ? types.slice(0, 6) : DEFAULT_TREND} defaulted={!types.length} more={types.length > 6} range={range} grain={grain} trendError={trendError} />

      <SegTable title="By page type" sub="Where new visitors first land. Click a row to add it to the filter." rows={base.landing} total={base.total}
        selected={types} onPick={toggle} tierReady={tierReady} />

      <div className="grid gap-6 sm:gap-8 grid-cols-1 2xl:grid-cols-2">
        <SegTable title="By channel" sub={`Channel of the first session · ${scope}.`} rows={c.channels} compact tierReady={tierReady} />
        <SegTable title={geo === 'device' ? 'By device' : 'By country'} labelHead={geo === 'device' ? 'Device' : 'Country'} compact tierReady={tierReady}
          sub={geo === 'device' ? `Operating system of the first session · ${scope}.`
            : `IP country of the first session (workspaces: of their attributed session); each period’s top ${CRO.topCountries}, the rest in Other · ${scope}.`}
          rows={geo === 'device' ? c.devices : c.countries}
          emptyText={geo === 'country' && !v.byCountry.length ? 'Countries arrive with the next daily refresh (this saved copy predates them), or connect Clay Sigma to load them now.' : undefined}
          switcher={<Segmented ariaLabel="Breakdown" value={geo} onChange={setGeo} options={[{ id: 'device', label: 'Device' }, { id: 'country', label: 'Country' }]} />} />
      </div>

      <SegTable key={types.length ? 'typed' : 'all'} title="Top entry pages" tierReady={tierReady}
        sub={`The 40 entry pages with the most new visitors, plus each page type’s top 10 by new visitors and top ${CRO.topPathsByWorkspaces} by workspaces; every other page is summed in the last row, so the table adds up to ${types.length ? 'the selected page types' : 'the whole site'} · ${scope}. Export all pages for the full list.${types.length ? ' Sorted by workspaces.' : ''}`}
        rows={c.paths} paths total={types.length && c.spread ? c.total : undefined} totalLabel={types.length ? (types.length === 1 ? `All ${types[0]} pages` : 'Selected page types') : undefined}
        defaultSort={types.length ? 'ws' : 'visitors'} note={types.length ? spreadNote(c.spread) : null}
        switcher={<ExportPages types={types} range={range} dataEnd={dataEnd} query={query} onExport={onExport} />} />

      <CtaZones c={c} filtered={types.length > 0} scope={scope} />
    </div>
  )
}

/** Downloads every entry page for the selected page types (one live query, run only on click). */
function ExportPages({ types, range, dataEnd, query, onExport }: { types: string[]; range: Ranges | null; dataEnd: ISODate | null
  query?: (sql: string) => Promise<unknown>; onExport?: (filename: string, csv: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const ready = !!(query && onExport && range && dataEnd)
  const why = !query ? 'Needs a live Clay Sigma connection (this view is the saved copy)' : !onExport ? 'Downloads aren’t available in this view' : 'Waiting for the date range'
  const run = async () => {
    if (!ready || busy) return
    setBusy(true); setMsg({ text: 'Querying every entry page… this can take up to a minute.' })
    try {
      const out = croPathsCsv(await query!(croPathsExportSql(range!.cur, range!.prev, types, dataEnd!)), CRO_EXPORT_MAX)
      const slug = types.length ? types.map(t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).join('+') : 'all-pages'
      await onExport!(`entry-pages-${slug}-${range!.cur[0]}_${range!.cur[1]}.csv`, out.csv)
      setMsg({ text: `Downloaded ${fmtInt(out.rows)} pages${out.truncated ? ` — capped at Sigma’s row limit (sorted by workspaces, then new visitors); pick fewer page types for the rest` : ''}.` })
    } catch (e) {
      setMsg({ text: `Export failed: ${e instanceof Error ? e.message : 'cancelled or unavailable'}.`, bad: true })
    } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col items-end gap-1 max-w-[320px] shrink-0">
      <button type="button" onClick={run} disabled={!ready || busy}
        title={ready ? `Every ${types.length ? 'selected-type ' : ''}entry page with current and previous period numbers, not just the top rows` : why}
        className="rounded-full px-4 py-2 text-[14px] font-medium whitespace-nowrap"
        style={{ background: ready && !busy ? T.ink : '#EFEEEA', color: ready && !busy ? '#fff' : T.faint }}>{busy ? 'Exporting…' : 'Export all pages (CSV)'}</button>
      {msg && <span className="text-[12px] text-right" style={{ color: msg.bad ? T.neg : T.muted }}>{msg.text}</span>}
    </div>
  )
}

type SortKey = 'label' | 'visitors' | 'visD' | 'ws' | 'wsD' | 'cust' | 'custD' | 'conv' | 'convD' | 'tier' | 'ctr' | 'demo'
/** Change vs the period before, as a sortable value (null when there's nothing to compare against). */
const chgOf = (c: number, p: number) => rel(c, p)
function Chg({ c, p }: { c: number; p: number }) {
  const r = chgOf(c, p)
  return r == null ? <span style={{ color: T.faint }}>–</span> : <span style={{ ...mono, color: deltaColor(r) }}>{fmtPctSigned(r, 0)}</span>
}
function SegTable({ title, sub, rows, total, compact, paths, selected, onPick, tierReady = true, switcher, labelHead, emptyText, totalLabel, defaultSort = 'visitors', note }: {
  title: string; sub: string; rows: SegRow[]; total?: { cur: Seg; prev: Seg }; compact?: boolean; paths?: boolean; selected?: string[]; onPick?: (id: string) => void
  totalLabel?: string; defaultSort?: SortKey; note?: React.ReactNode
  /** Tier 1–3 counts are in this copy (older saved copies predate them). */
  tierReady?: boolean
  /** Rendered beside the title (e.g. a Device | Country switch). */
  switcher?: React.ReactNode
  /** Column header for the label column (defaults to the title without "By "). */
  labelHead?: string
  emptyText?: string
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: defaultSort, dir: defaultSort === 'label' ? 1 : -1 })
  const [all, setAll] = useState(false)
  const totalVisitors = total?.cur.newVisitors ?? rows.reduce((a, r) => a + r.cur.newVisitors, 0)
  const val = (r: SegRow): number | string | null => {
    switch (sort.key) {
      case 'label': return r.label.toLowerCase()
      case 'visitors': return r.cur.newVisitors
      case 'visD': return chgOf(r.cur.newVisitors, r.prev.newVisitors)
      case 'ws': return r.cur.converted
      case 'wsD': return chgOf(r.cur.converted, r.prev.converted)
      case 'cust': return r.cur.customers
      case 'custD': return chgOf(r.cur.customers, r.prev.customers)
      case 'conv': return convRate(r.cur)
      case 'convD': { const a = convRate(r.cur), b = convRate(r.prev); return a == null || b == null ? null : a - b }
      case 'tier': return tierReady ? tierShare(r.cur) : null
      case 'ctr': return ctr(r.cur)
      case 'demo': return demoShare(r.cur)
    }
  }
  // Rows with nothing to compare sort last in either direction.
  const sorted = [...rows].sort((a, b) => { if (a.rest !== b.rest) return a.rest ? 1 : -1; const x = val(a), y = val(b); return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x < y ? -1 : x > y ? 1 : 0) * sort.dir })
  // The "other pages" row stays visible when the list is cut to 25.
  const restRow = sorted.find(r => r.rest)
  const shown = paths && !all ? [...sorted.filter(r => !r.rest).slice(0, 25), ...(restRow ? [restRow] : [])] : sorted
  const S = (k: SortKey, label: string, right = true, tip?: string) => {
    const on = sort.key === k
    return <th key={k} title={tip} className={`${th} ${right ? 'text-right' : 'text-left'} sticky top-0 z-10`} style={{ background: '#fff' }}>
      <button type="button" className="uppercase inline-flex items-center gap-1" style={{ color: on ? T.ink : T.muted, letterSpacing: 'inherit' }}
        onClick={() => setSort({ key: k, dir: on ? (sort.dir === 1 ? -1 : 1) : right ? -1 : 1 })}>{label}<span aria-hidden style={{ opacity: on ? 1 : 0.35 }}>{on ? (sort.dir === 1 ? '↑' : '↓') : '↕'}</span></button>
    </th>
  }
  const cell = { ...mono }
  return (
    <Card className="p-5 sm:p-8 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1 flex-1 min-w-[280px]"><H2>{title}</H2><p className="text-[15px]" style={{ color: T.muted }}>{sub}</p></div>
        {switcher}
      </div>
      {note && <p className="text-[14px] rounded-xl px-4 py-3" style={{ background: T.tile, color: T.ink }}>{note}</p>}
      {!rows.length ? <p className="text-[15px]" style={{ color: T.muted }}>{emptyText ?? 'No new visitors for this selection.'}</p> :
      <div className={`overflow-auto rounded-xl ${paths ? 'max-h-[620px]' : ''}`} style={{ border: `1px solid ${T.border}` }}>
        <table className={`w-full ${compact ? 'min-w-[980px]' : 'min-w-[1180px]'} text-[14px]`} style={{ color: T.ink }}>
          <thead><tr style={head}>
            {S('label', paths ? 'Entry page' : labelHead ?? title.replace('By ', ''), false)}
            {paths && <th className={`${th} text-left sticky top-0`} style={{ background: '#fff' }}>Type</th>}
            {S('visitors', 'New visitors')}
            {S('visD', 'Δ', true, 'New visitors: change vs the period before')}
            {!compact && <th className={`${th} text-right sticky top-0`} style={{ background: '#fff' }}>Share</th>}
            {S('ws', 'Workspaces', true, 'Workspaces created in the period whose first-touch session (blended attribution model, unbounded window) landed here')}
            {S('wsD', 'Δ', true, 'Workspaces: change vs the period before')}
            {S('cust', 'New customers', true, 'Workspaces whose first invoice is in the period (blended attribution model, unbounded window), by their first-touch landing page')}
            {S('custD', 'Δ', true, 'New customers: change vs the period before')}
            {S('conv', 'WS / visitor', true, 'Workspaces ÷ new visitors, both in the period')}
            {S('convD', 'Δ', true, 'Change in workspaces per new visitor vs the period before, in percentage points')}
            {S('tier', 'Tier 1–3 share', true, tierReady ? 'Of these workspaces, the share on a non-personal email domain whose Salesforce account is Tier 1, 2 or 3. Sort by it to find pages that convert high-quality signups.' : 'Arrives with the next daily refresh (this saved copy predates it).')}
            {S('ctr', 'CTA CTR')}
            {!compact && S('demo', 'Demo share')}
          </tr></thead>
          <tbody>
            {shown.map(r => {
              const on = !!selected?.includes(r.id)
              return (
                <tr key={r.id} onClick={onPick ? () => onPick(r.id) : undefined} aria-selected={onPick ? on : undefined}
                  className={onPick ? 'cursor-pointer hover:bg-[#FAF9F6]' : undefined}
                  style={{ borderBottom: `1px solid ${T.border}`, background: on ? '#E8F6F8' : r.rest ? '#FAF9F6' : undefined }}>
                  <td className="px-3 py-2.5">{paths ? (r.rest ? <span style={{ color: T.muted, fontStyle: 'italic' }}>{r.label}</span> : <span style={mono}>{r.label}</span>) : <>{onPick && <span aria-hidden style={{ color: on ? T.ink : T.faint }}>{on ? '● ' : '○ '}</span>}{r.label}</>}</td>
                  {paths && <td className="px-3 py-2.5 text-[13px]" style={{ color: T.muted }}>{r.type}</td>}
                  <td className={num} style={cell}>{fmtInt(r.cur.newVisitors)}</td>
                  <td className={num}><Chg c={r.cur.newVisitors} p={r.prev.newVisitors} /></td>
                  {!compact && <td className={num} style={{ ...mono, color: T.muted }}>{fmtPct(rate(r.cur.newVisitors, totalVisitors), 1)}</td>}
                  <td className={num} style={cell}>{fmtInt(r.cur.converted)}</td>
                  <td className={num}><Chg c={r.cur.converted} p={r.prev.converted} /></td>
                  <td className={num} style={cell}>{fmtInt(r.cur.customers)}</td>
                  <td className={num}><Chg c={r.cur.customers} p={r.prev.customers} /></td>
                  <td className={num} style={cell}>{fmtPct(convRate(r.cur), 1)}</td>
                  <td className={num}><PP c={convRate(r.cur)} p={convRate(r.prev)} /></td>
                  <td className={num} style={cell} title={tierReady ? `${fmtInt(r.cur.tier13)} of ${fmtInt(r.cur.converted)} workspaces` : undefined}>{tierReady ? fmtPct(tierShare(r.cur), 0) : '–'}</td>
                  <td className={num} style={cell}>{fmtPct(ctr(r.cur), 1)}</td>
                  {!compact && <td className={num} style={cell}>{fmtPct(demoShare(r.cur), 0)}</td>}
                </tr>
              )
            })}
            {total && (
              <tr style={{ background: '#F7F6F2', fontWeight: 600 }}>
                <td className="px-3 py-2.5">{totalLabel ?? 'All page types'}</td>
                {paths && <td className="px-3 py-2.5" />}
                <td className={num} style={cell}>{fmtInt(total.cur.newVisitors)}</td>
                <td className={num}><Chg c={total.cur.newVisitors} p={total.prev.newVisitors} /></td>
                <td className={num} style={cell}>100%</td>
                <td className={num} style={cell}>{fmtInt(total.cur.converted)}</td>
                <td className={num}><Chg c={total.cur.converted} p={total.prev.converted} /></td>
                <td className={num} style={cell}>{fmtInt(total.cur.customers)}</td>
                <td className={num}><Chg c={total.cur.customers} p={total.prev.customers} /></td>
                <td className={num} style={cell}>{fmtPct(convRate(total.cur), 1)}</td>
                <td className={num}><PP c={convRate(total.cur)} p={convRate(total.prev)} /></td>
                <td className={num} style={cell}>{tierReady ? fmtPct(tierShare(total.cur), 0) : '–'}</td>
                <td className={num} style={cell}>{fmtPct(ctr(total.cur), 1)}</td>
                {!compact && <td className={num} style={cell}>{fmtPct(demoShare(total.cur), 0)}</td>}
              </tr>
            )}
          </tbody>
        </table>
      </div>}
      {paths && sorted.filter(r => !r.rest).length > 25 && (
        <button type="button" onClick={() => setAll(a => !a)} className="self-start rounded-full px-4 py-1.5 text-[14px]" style={{ border: `1px solid ${T.border}`, background: '#fff', color: T.ink }}>
          {all ? 'Show top 25' : `Show all ${sorted.filter(r => !r.rest).length}`}
        </button>
      )}
    </Card>
  )
}

/** One line on how concentrated the selection's workspaces are: a few pages, or a long tail. */
function spreadNote(s: CroCut['spread']): React.ReactNode {
  if (!s || !s.workspaces) return null
  const share = s.topPage / s.workspaces
  if (s.pagesWithWs >= 10 && share < 0.1)
    return <><b>Long tail:</b> {fmtInt(s.workspaces)} workspaces came from {fmtInt(s.pagesWithWs)} different pages, and no page brought more than {fmtInt(s.topPage)}. No single page drives it; judge the page type as a whole.</>
  return <><b>{fmtInt(s.workspaces)} workspaces</b> from {fmtInt(s.pagesWithWs)} {s.pagesWithWs === 1 ? 'page' : 'pages'}; the top page brought {fmtInt(s.topPage)} ({fmtPct(share, 0)}).</>
}

function CtaZones({ c, filtered, scope }: { c: CroCut; filtered: boolean; scope: string }) {
  const tot = c.zones.reduce((a, z) => a + z.cur.clicks, 0)
  return (
    <Card className="p-5 sm:p-8 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <H2>CTA clicks by page zone</H2>
        <p className="text-[15px]" style={{ color: T.muted }}>Conversion-button clicks by new visitors within a day of their first visit, by where the button sits · {scope}.{filtered && ' The self-serve and demo split is shown for all pages only.'}</p>
      </div>
      {!c.zones.length ? <p className="text-[15px]" style={{ color: T.muted }}>No CTA clicks for this selection.</p> :
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[14px]" style={{ color: T.ink }}>
          <thead><tr style={head}>
            <th className={`${th} text-left`}>Zone</th><th className={`${th} text-right`}>Clicks</th><th className={`${th} text-right`}>Share</th>
            <th className={`${th} text-right`}>Change</th>{!filtered && <><th className={`${th} text-right`}>Self-serve</th><th className={`${th} text-right`}>Demo</th></>}
          </tr></thead>
          <tbody>{c.zones.map(z => (
            <tr key={z.zone} style={{ borderBottom: `1px solid ${T.border}` }}>
              <td className="px-3 py-2.5">{ZONE_LABEL[z.zone] ?? z.zone}</td>
              <td className={num} style={mono}>{fmtInt(z.cur.clicks)}</td>
              <td className={num} style={{ ...mono, color: T.muted }}>{fmtPct(rate(z.cur.clicks, tot), 1)}</td>
              <td className={num} style={{ ...mono, color: deltaColor(rel(z.cur.clicks, z.prev.clicks)) }}>{fmtPctSigned(rel(z.cur.clicks, z.prev.clicks), 0)}</td>
              {!filtered && <><td className={num} style={mono}>{fmtInt(z.ss)}</td><td className={num} style={mono}>{fmtInt(z.demo)}</td></>}
            </tr>))}</tbody>
        </table>
      </div>}
    </Card>
  )
}

type Metric = 'ws' | 'cust' | 'visits' | 'visitors' | 'conv' | 'conv1d' | 'ctr' | 'demo'
const METRIC: Record<Metric, { label: string; f: (s: Seg) => number | null; fmt: (n: number) => string }> = {
  ws: { label: 'New workspaces', f: s => s.converted, fmt: n => fmtInt(n) },
  cust: { label: 'New customers', f: s => s.customers, fmt: n => fmtInt(n) },
  visits: { label: 'Visits (first sessions, bots excluded)', f: s => s.entries - s.bots, fmt: n => fmtInt(n) },
  visitors: { label: 'New visitors', f: s => s.newVisitors, fmt: n => fmtInt(n) },
  conv: { label: 'Workspaces per new visitor', f: s => convRate(s), fmt: n => fmtPct(n, 1) },
  conv1d: { label: 'Workspace 1-day conversion rate', f: s => conv1d(s), fmt: n => fmtPct(n, 2) },
  ctr: { label: 'CTA click-through', f: s => ctr(s), fmt: n => fmtPct(n, 1) },
  demo: { label: 'Demo share of CTA clickers', f: s => demoShare(s), fmt: n => fmtPct(n, 0) },
}
const LINE = ['#2F5BEA', '#C2410C', '#1F8A4C', '#7C3AED', '#B45309', '#0E7490']
type Grain = 'day' | 'week' | 'month'
type Ranges = { cur: [ISODate, ISODate]; prev: [ISODate, ISODate] }
function Trend({ v, types, defaulted, more, range, grain, trendError }: { v: CroData; types: string[]; defaulted: boolean; more: boolean; range: Ranges | null; grain: Grain; trendError: string | null }) {
  const [m, setM] = useState<Metric>('ws')
  const cur = range?.cur ?? null, prev = range?.prev ?? null
  // Comparison line only with one page type: two dashed lines per type would be unreadable.
  const withPrev = types.length === 1 && !!prev
  // CTA and 1-day metrics only count days whose 24-hour window has closed (through the day before the data end).
  const windowed = m === 'ctr' || m === 'demo' || m === 'conv1d'
  const pts = useMemo(() => (cur ? trend(v, types, grain, cur, withPrev ? prev : null) : []), [v, types, grain, cur?.[0], cur?.[1], prev?.[0], prev?.[1], withPrev])
  const data = useMemo(() => {
    const val = (x?: { all: Seg; closed: Seg }) => (x ? METRIC[m].f(windowed ? x.closed : x.all) : null)
    return pts.map(pt => ({ k: pt.k, ...Object.fromEntries(types.map(t => [t, val(pt.cur[t])])), ...(withPrev ? { prev: pt.pStart ? val(pt.prev?.[types[0]]) : null } : {}) }))
  }, [pts, types, m, windowed, withPrev])
  const fmtD = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', grain === 'month' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const span = (a: string, b: string) => (a === b ? fmtDay(a) : `${fmtDay(a)} – ${fmtDay(b)}`)
  const byK = new Map(pts.map(p => [p.k, p]))
  const tickOf = (k: string) => { const p = byK.get(k as ISODate); return p ? (grain === 'month' ? fmtD(p.k) : fmtDay(p.start)) : fmtD(k) }
  const near = (d: ISODate) => (grain === 'week' ? mondayOf(d) : grain === 'month' ? `${d.slice(0, 7)}-01` : d)
  const det = near(CRO.detectionChange as ISODate)
  const showDetection = data.some(p => p.k < det) && data.some(p => p.k > det)
  const start = trendStart(v)
  const short = !!(cur && start && start > (withPrev ? [cur[0], prev![0]].sort()[0] : cur[0]))
  const partials = pts.filter(p => p.partial)
  const gl = grain === 'day' ? 'Daily' : grain === 'week' ? 'Weekly (Mon–Sun)' : 'Monthly'
  const dot = (props: { cx?: number; cy?: number; payload?: { k: string }; stroke?: string }) => {
    const p = props.payload && byK.get(props.payload.k as ISODate)
    if (!p?.partial || props.cx == null || props.cy == null) return <g />
    return <circle cx={props.cx} cy={props.cy} r={4} fill="#fff" stroke={props.stroke} strokeWidth={2} />
  }
  return (
    <Card className="p-5 sm:p-8 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <H2>Page types over time</H2>
          <p className="text-[15px]" style={{ color: T.muted }}>
            {defaulted ? 'Homepage, the biggest entry point; pick page types in the bar above to compare others. ' : more ? 'The first 6 selected page types. ' : ''}
            {gl}, {cur ? `${span(cur[0], cur[1])}` : 'the selected dates'}{withPrev && prev ? `; the dashed line is ${span(prev[0], prev[1])}, lined up day by day` : '; pick a single page type to see the comparison period'}. {partials.length ? `Hollow dots are part periods (${partials.map(p => span(p.start, p.end)).join(', ')}), so their counts cover fewer days. ` : ''}{windowed ? `This metric needs a closed 24-hour window, so it counts days through ${fmtDay(v.complete)}. ` : ''}
            Workspaces by created day, new customers by first-invoice day, visitors by first-visit day. 1-day conversion rate: new visitors whose first session created a workspace within 24 hours, by first-visit day, so it doesn’t mix cohorts like workspaces per new visitor does.
          </p>
        </div>
        <select aria-label="Metric" value={m} onChange={e => setM(e.target.value as Metric)} className="rounded-full px-3 py-1.5 text-[14px]" style={{ border: `1px solid ${T.border}`, background: '#fff', color: T.ink }}>
          {(Object.keys(METRIC) as Metric[]).map(k => <option key={k} value={k}>{METRIC[k].label}</option>)}
        </select>
      </div>
      {trendError ? <p className="text-[15px]" style={{ color: T.neg }}>This chart’s data didn’t pass its check, so it isn’t shown ({trendError.replace(/^Data check failed: /, '')}). The rest of Conversion is unaffected.</p>
        : !v.days ? <p className="text-[15px]" style={{ color: T.muted }}>Loading the trend…</p>
        : m === 'conv1d' && !v.days.some(r => r.s.w1 > 0) ? <p className="text-[15px]" style={{ color: T.muted }}>The 1-day conversion rate isn’t in this saved copy yet; it arrives with the next daily refresh (or connect Clay Sigma to load it now).</p>
        : !data.length ? <p className="text-[15px]" style={{ color: T.muted }}>No data for these page types and dates.</p> :
      <div className="h-[320px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 16, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={T.barTrack} vertical={false} />
            <XAxis dataKey="k" tickFormatter={tickOf} tick={{ fontSize: 12, fill: T.muted }} minTickGap={24} />
            <YAxis tickFormatter={n => METRIC[m].fmt(n)} tick={{ fontSize: 12, fill: T.muted }} width={56} />
            <Tooltip formatter={(n, name) => [METRIC[m].fmt(Number(n)), String(name)]}
              labelFormatter={l => { const p = byK.get(String(l) as ISODate); if (!p) return String(l); const c = `${span(p.start, p.end)}${p.partial ? ` (${p.days} of ${grain === 'week' ? 7 : 'the month\u2019s'} days)` : ''}`; return withPrev && p.pStart ? `${c} vs ${span(p.pStart, p.pEnd!)}` : c }} />
            <Legend />
            {showDetection && <ReferenceLine x={det} stroke={T.faint} strokeDasharray="2 3" label={{ value: 'Workspace detection change', position: 'insideTopRight', fontSize: 11, fill: T.muted }} />}
            {types.map((t, i) => <Line key={t} type="monotone" dataKey={t} name={t} stroke={LINE[i % LINE.length]} strokeWidth={2} dot={data.length <= 2 ? true : dot} connectNulls />)}
            {withPrev && <Line type="monotone" dataKey="prev" name={`${types[0]}, comparison period`} stroke="#9A968E" strokeWidth={2} strokeDasharray="5 4" dot={dot} connectNulls />}
          </LineChart>
        </ResponsiveContainer>
      </div>}
      {short && <p className="text-[13px]" style={{ color: T.muted }}>This copy of the trend starts {fmtD(start!)}, so earlier days in these dates aren’t shown.</p>}
      {showDetection && <p className="text-[13px]" style={{ color: T.muted }}>On {fmtDay(CRO.detectionChange)} prior-workspace detection widened, so more first-time visitors count as existing users and the new-visitor denominator shrinks from then on.</p>}
    </Card>
  )
}
