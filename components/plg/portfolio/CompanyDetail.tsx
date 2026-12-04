'use client'

/**
 * The expanded row of a company in the VC and Partners Companies table, read live from Sigma by domain:
 *   Account    — Salesforce account owner, GTM engineer, growth strategist, HQ (shipping address, else billing), tier, stage
 *   Use cases  — what its Clay workspaces are scored on in the last 90 days (dbt USECASE_WORKSPACE_ADOPTION_DAILY,
 *                the model behind the EGS use-case adoption Streamlit); workspaces joined by CUSTOMERS.DOMAIN
 *   Trail      — touchpoints from the first form fill to the latest (dbt INT_SLG_TOUCHPOINT_FUNNEL_DETAIL, the same
 *                model as the inbound lead trail dashboard), then the latest completed rep activity and opportunities
 */
import { useEffect, useState } from 'react'
import { T, fmtInt, fmtPct } from '../ui'
import { detailSql, parseDetail, type CompanyDetail as Detail, type DetailTouch, UC_DAYS } from '@/lib/plg/portfolio/detail'

export type QueryFn = (sql: string) => Promise<{ columns?: string[]; rows?: unknown[][] } | null | undefined>

const mono = { fontFamily: T.mono } as const
const cache = new Map<string, Promise<Detail>>()
const fmtDay = (d: string | null | undefined) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '–'
const fmtUsd = (n: number | null) => n == null ? '–' : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`
const PILLAR: Record<string, string> = {
  data_foundation: 'Data foundation', crm_health: 'CRM health', rep_enablement: 'Rep enablement', marketing: 'Marketing', outbound: 'Outbound', inbound: 'Inbound',
}
const pillarLabel = (p: string | null) => (p ? PILLAR[p] ?? p.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) : 'Other')

function Label({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] uppercase" style={{ ...mono, color: T.muted, letterSpacing: '0.12em' }}>{children}</p>
}
function Fact({ k, v, sub }: { k: string; v: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <Label>{k}</Label>
      <p className="text-[15px] font-semibold truncate">{v ?? <span style={{ color: T.faint, fontWeight: 400 }}>–</span>}</p>
      {sub && <p className="text-[12px]" style={{ color: T.muted }}>{sub}</p>}
    </div>
  )
}
function Section({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-[18px] p-4 flex flex-col gap-3 min-w-0" style={{ background: '#fff', border: `1px solid ${T.border}` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-[15px] font-semibold">{title}</p>{note && <span className="text-[12px]" style={{ ...mono, color: T.muted }}>{note}</span>}</div>
      {children}
    </section>
  )
}

/** A form fill is where a trail starts; everything else is a later touch. */
const isForm = (t: DetailTouch) => /form/i.test(t.type ?? '')
function Touch({ t, last }: { t: DetailTouch; last: boolean }) {
  const meta = [t.channel, t.subtype, t.partner && `partner ${t.partner}`].filter(Boolean).join(' · ')
  return (
    <li className="relative pl-6 pb-4">
      {!last && <span aria-hidden className="absolute left-[5px] top-3 bottom-0 w-px" style={{ background: T.border }} />}
      <span aria-hidden className="absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full" style={{ background: isForm(t) ? T.pos : '#fff', border: `2px solid ${T.pos}` }} />
      <p className="text-[12px]" style={{ ...mono, color: T.muted }}>{fmtDay(t.at)} · {t.type ?? 'Touchpoint'}</p>
      {t.offer && <p className="text-[14px] font-semibold leading-snug">{t.offer}</p>}
      <p className="text-[13px]" style={{ color: T.ink }}>
        {t.contact ?? 'Unknown contact'}{t.level ? <span style={{ color: T.muted }}> · {t.level}</span> : null}
        {t.qualification ? <span style={{ color: T.muted }}> · {t.qualification}</span> : null}
      </p>
      {meta && <p className="text-[12px]" style={{ color: T.muted }}>{meta}</p>}
      {(t.meetingAt || t.oppStage) && (
        <p className="text-[12px] mt-0.5" style={{ color: T.ink }}>
          {t.meetingAt && <>Meeting booked {fmtDay(t.meetingAt)}{t.meetingOwner ? ` with ${t.meetingOwner}` : ''}</>}
          {t.meetingAt && t.oppStage ? ' · ' : ''}{t.oppStage && <>Opp: {t.oppStage}</>}
        </p>
      )}
    </li>
  )
}

export default function CompanyDetail({ domains, query, name }: { domains: string[]; query?: QueryFn; name: string }) {
  const key = domains.join(',')
  const [state, setState] = useState<{ key: string; d?: Detail; err?: string } | null>(null)
  useEffect(() => {
    if (!query || !domains.length) return
    let live = true
    let p = cache.get(key)
    if (!p) { p = query(detailSql(domains)).then(parseDetail); cache.set(key, p); p.catch(() => cache.delete(key)) }
    p.then(d => { if (live) setState({ key, d }) }, e => { if (live) setState({ key, err: String(e?.message ?? e) }) })
    return () => { live = false }
  }, [key, query]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!domains.length) return <p className="text-[14px]" style={{ color: T.muted }}>No domain, so there’s nothing to look up in Salesforce or Clay.</p>
  if (!query) return <p className="text-[14px]" style={{ color: T.muted }}>Account details load live from Sigma, which isn’t connected in this view.</p>
  if (!state || state.key !== key) return <p className="text-[14px]" style={{ color: T.muted }}>Loading {name} from Salesforce and Clay…</p>
  if (state.err || !state.d) return <p className="text-[14px]" style={{ color: T.neg }}>Couldn’t load the account details. {state.err}</p>

  const d = state.d
  const a = d.accounts[0]
  const hq = a ? [a.city, a.state, a.country && a.country !== 'United States' ? a.country : null].filter(Boolean).join(', ') : ''
  const trail = [...d.touches].reverse()            // oldest first: from the first form fill down to the latest touch
  const firstForm = trail.find(isForm)
  const groups = new Map<string, typeof d.useCases>()
  for (const u of d.useCases) { const g = pillarLabel(u.pillar); groups.set(g, [...(groups.get(g) ?? []), u]) }
  const cov = d.coverage

  return (
    <div className="flex flex-col gap-4 py-2" style={{ color: T.ink }}>
      <div className="rounded-[18px] p-4 grid gap-4 grid-cols-2 md:grid-cols-4 xl:grid-cols-7" style={{ background: '#fff', border: `1px solid ${T.border}` }}>
        <Fact k="Account owner" v={a?.owner} sub={a ? a.name : 'No Salesforce account on this domain'} />
        <Fact k="GTM engineer" v={a?.gtme} />
        <Fact k="Growth strategist" v={a?.gs} />
        <Fact k="HQ" v={hq || null} sub={a?.hqSource ? `Salesforce ${a.hqSource.toLowerCase()} address` : undefined} />
        <Fact k="Sales tier" v={a?.tier} />
        <Fact k="Account stage" v={a?.stage ?? a?.type} />
        <Fact k="Last activity" v={a?.lastActivity ? fmtDay(a.lastActivity) : null}
          sub={d.accounts.length > 1 ? `${d.accounts.length - 1} more Salesforce account${d.accounts.length > 2 ? 's' : ''} on this domain` : undefined} />
      </div>

      <div className="grid gap-4 grid-cols-1 xl:grid-cols-[1.1fr_1fr_1fr]">
        <Section title="Use cases in Clay" note={`last ${UC_DAYS} days`}>
          {!cov || !cov.workspaces ? <p className="text-[14px]" style={{ color: T.muted }}>No Clay workspace on this domain.</p>
            : !d.useCases.length ? <p className="text-[14px]" style={{ color: T.muted }}>
                {cov.activeDays ? 'No use case scored as adopted yet.' : `No scored activity in the last ${UC_DAYS} days.`} Not seen doesn’t mean not used: only assets the model can read get scored.</p>
            : [...groups.entries()].map(([g, us]) => (
              <div key={g} className="flex flex-col gap-1.5">
                <Label>{g}</Label>
                <ul className="flex flex-col gap-1">
                  {us.map(u => (
                    <li key={u.label} className="flex items-center gap-3 text-[14px]">
                      <span className="flex-1 min-w-0 truncate" title={u.label}>{u.label}</span>
                      <span className="h-1.5 w-16 rounded-full overflow-hidden shrink-0" style={{ background: T.barTrack }} aria-hidden>
                        <span className="block h-full" style={{ width: `${Math.min(100, (u.days / UC_DAYS) * 100)}%`, background: T.pos }} />
                      </span>
                      <span className="text-[12px] whitespace-nowrap text-right shrink-0" style={{ ...mono, color: T.muted }} title={`Adopted on ${u.days} of the last ${UC_DAYS} days; last seen ${fmtDay(u.lastSeen)}`}>
                        {u.days}d · since {fmtDay(u.firstObserved)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          {cov && cov.workspaces > 0 && (
            <p className="text-[12px]" style={{ color: T.muted }}>
              {fmtInt(cov.workspaces)} workspace{cov.workspaces === 1 ? '' : 's'} on this domain · scored activity on {fmtInt(cov.activeDays)} of {UC_DAYS} days
              {cov.shareScored != null ? <> · {fmtPct(cov.shareScored, 0)} of assets scored</> : null}. “Since” is the first day the model saw it, not when they started.
            </p>
          )}
        </Section>

        <Section title="Touchpoint trail" note={trail.length ? `${trail.length} touch${trail.length === 1 ? '' : 'es'}${firstForm ? ` · first form ${fmtDay(firstForm.at)}` : ''}` : undefined}>
          {trail.length ? <ol className="max-h-[420px] overflow-auto pr-1" style={{ overscrollBehavior: 'contain' }}>{trail.map((t, i) => <Touch key={i} t={t} last={i === trail.length - 1} />)}</ol>
            : <p className="text-[14px]" style={{ color: T.muted }}>No marketing touchpoints on this domain.</p>}
        </Section>

        <div className="flex flex-col gap-4 min-w-0">
          <Section title="Latest rep activity" note="completed, newest first">
            {d.activities.length ? (
              <ul className="flex flex-col gap-2 max-h-[260px] overflow-auto pr-1" style={{ overscrollBehavior: 'contain' }}>
                {d.activities.map((x, i) => (
                  <li key={i} className="text-[13px] leading-snug">
                    <span style={{ ...mono, color: T.muted }}>{fmtDay(x.at)}{x.kind ? ` · ${x.kind}` : ''}</span>
                    <p className="truncate" title={x.subject ?? undefined}>{(x.subject ?? '(no subject)').replace(/^\[[^\]]+\]:?\s*/, '')}</p>
                    {x.owner && <p className="text-[12px]" style={{ color: T.muted }}>{x.owner}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-[14px]" style={{ color: T.muted }}>No completed rep activity on the Salesforce account.</p>}
          </Section>
          <Section title="Opportunities" note={d.opps.length ? 'open first' : undefined}>
            {d.opps.length ? (
              <ul className="flex flex-col gap-2">
                {d.opps.map((o, i) => (
                  <li key={i} className="text-[13px] leading-snug flex justify-between gap-3">
                    <span className="min-w-0">
                      <p className="font-semibold truncate">{o.name ?? 'Opportunity'}</p>
                      <p className="text-[12px]" style={{ color: T.muted }}>{[o.type, `created ${fmtDay(o.createdAt)}`, o.gtme].filter(Boolean).join(' · ')}</p>
                    </span>
                    <span className="text-right whitespace-nowrap">
                      <p style={{ color: o.won ? T.pos : o.closed ? T.muted : T.ink, fontWeight: o.closed ? 400 : 600 }}>{o.stage ?? '–'}</p>
                      <p className="text-[12px]" style={{ ...mono, color: T.muted }}>{o.amount ? fmtUsd(o.amount) : ''}{o.closeDate ? ` · ${fmtDay(o.closeDate)}` : ''}</p>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[14px]" style={{ color: T.muted }}>No opportunities on the Salesforce account.</p>}
          </Section>
        </div>
      </div>
      <p className="text-[12px]" style={{ color: T.faint }}>Live from Salesforce and dbt via Sigma, looked up by {domains.join(' / ')}. Touchpoints use the same model as the inbound lead trail dashboard.</p>
    </div>
  )
}
