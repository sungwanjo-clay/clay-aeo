// partner-verify: checks a partner program applicant for the Startup Offer Application workflow (Clay).
//
// Clay POSTs {program, code, email, submission_id} with header x-portfolio-key. This function:
//   1. checks the key (public.partner_key_ok) and reads the partner's card (public.partner_program);
//   2. runs the card's check type:
//        openai_api   single-use code checked with OpenAI (token: secret PARTNER_TOKEN_<PROGRAM>); one claim per code
//        shared_code  the code must match one of the card's code hashes; one claim per company domain
//        none         no code needed; one claim per company domain
//   3. claims (public.partner_claim), calls the partner if needed, records the answer (public.partner_record).
// Codes and tokens are never logged or stored; the database keeps only hashes.
//
// Always answers 200 with {outcome, credits, applicant_message, funding_research, attempts}, except 401 (bad key)
// and 400 (not JSON). Outcomes: valid | invalid | invalid_format | invalid_email | expired | already_redeemed |
// other_recipient | needs_review | limit_reached | retry | config_error | not_configured

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>
export interface Deps {
  rpc: Rpc
  fetch: typeof fetch
  env: (name: string) => string | undefined
  timeoutMs?: number
  now?: () => Date
}

type Card = {
  program: string; verifier: string; credits: number | null; enabled: boolean; invalid_message: string | null
  settings: Record<string, unknown>; rules: Record<string, unknown>
}
type Claim = { action: 'done' | 'call'; outcome?: string; redemption_id?: string; lease_id?: string; prior_status?: string; attempts?: number }
type Verdict = { outcome: string; status: string | null; http: number | null }
type Plan = { outcome: string } | { claimKey: string; codeHash: string | null; token?: string }
interface Verifier {
  plan(card: Card, code: string, domain: string, deps: Deps): Promise<Plan>
  verify(card: Card, claim: Claim, code: string, plan: Plan, deps: Deps): Promise<Verdict>
}

const PROGRAM = /^[a-z][a-z0-9_]{1,30}$/
const EMAIL = /^[^@\s]+@([^@\s]+\.[^@\s]+)$/
const TOKEN = /^[0-9a-f]{64}$/
const HASH = /^[0-9a-f]{64}$/
// deno-lint-ignore no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/
const OPENAI_ENDPOINT = 'https://api.openai.com/v1/startups/partner-verifications'

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const accepted: Verifier['verify'] = () => Promise.resolve({ outcome: 'valid', status: 'valid', http: null })

const VERIFIERS: Record<string, Verifier> = {
  // OpenAI Startup Program: POST {offer_id, code, partner_token, redemption_id}. Only 200 with valid:true redeems.
  openai_api: {
    async plan(card, code, _domain, deps) {
      if (code.length < 16 || code.length > 2048 || CONTROL.test(code)) return { outcome: 'invalid_format' }
      const token = deps.env(`PARTNER_TOKEN_${card.program.toUpperCase()}`) ?? ''
      const offer = String(card.settings.offer_id ?? '')
      const endpoint = String(card.settings.endpoint ?? OPENAI_ENDPOINT)
      if (!TOKEN.test(token) || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/.test(offer) || !endpoint.startsWith('https://')) {
        return { outcome: 'not_configured' }
      }
      const h = await sha256Hex(code)
      return { claimKey: `code:${h}`, codeHash: h, token }
    },
    async verify(card, c, code, plan, deps) {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15000)
      let res: Response
      try {
        res = await deps.fetch(String(card.settings.endpoint ?? OPENAI_ENDPOINT), {
          method: 'POST', signal: ctl.signal, redirect: 'manual', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ offer_id: card.settings.offer_id, code, partner_token: (plan as { token: string }).token, redemption_id: c.redemption_id }),
        })
      } catch {
        return { outcome: 'retry', status: 'error', http: null }   // timeout or network: same redemption ID next time
      } finally {
        clearTimeout(timer)
      }
      let body: unknown = null
      try { body = await res.json() } catch { /* not JSON */ }
      const valid = (body as { valid?: unknown } | null)?.valid
      if (res.status === 200 && valid === true) return { outcome: 'valid', status: 'valid', http: 200 }
      if (res.status === 200 && valid === false) {
        // After an attempt we couldn't read, "not valid" may mean our own earlier attempt redeemed it.
        return c.prior_status === 'error' ? { outcome: 'needs_review', status: 'review', http: 200 } : { outcome: 'invalid', status: 'invalid', http: 200 }
      }
      if (res.status === 200 || res.status === 429 || res.status >= 500) return { outcome: 'retry', status: 'error', http: res.status }
      return { outcome: 'config_error', status: null, http: res.status }
    },
  },
  // A copyable promo code. A wrong code leaves no record, so the applicant can try again with the right one.
  shared_code: {
    async plan(card, code, domain, deps) {
      if (!code || code.length > 200 || CONTROL.test(code)) return { outcome: 'invalid_format' }
      const hashes = Array.isArray(card.settings.code_hashes) ? card.settings.code_hashes.map(String).filter((h) => HASH.test(h)) : []
      if (!hashes.length) return { outcome: 'not_configured' }
      const h = await sha256Hex(card.settings.case_insensitive === false ? code : code.toUpperCase())
      if (!hashes.includes(h)) return { outcome: 'invalid' }
      const exp = card.settings.expires_at ? Date.parse(String(card.settings.expires_at) + 'T23:59:59Z') : NaN
      if (!Number.isNaN(exp) && (deps.now?.() ?? new Date()).getTime() > exp) return { outcome: 'expired' }
      return { claimKey: `domain:${domain}`, codeHash: h }
    },
    verify: accepted,
  },
  // Coming from the partner's page is enough.
  none: {
    plan(_card, _code, domain) { return Promise.resolve({ claimKey: `domain:${domain}`, codeHash: null }) },
    verify: accepted,
  },
}

export function makeHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return reply({ error: 'method not allowed' }, 405)
    let ok = false
    try { ok = (await deps.rpc('partner_key_ok', { p_key: req.headers.get('x-portfolio-key') ?? '' })) === true } catch { ok = false }
    if (!ok) return reply({ error: 'unauthorized' }, 401)

    let input: Record<string, unknown>
    try { input = await req.json() } catch { return reply({ error: 'body must be JSON' }, 400) }
    const program = String(input.program ?? '').trim().toLowerCase()
    const code = typeof input.code === 'string' ? input.code.trim() : ''
    const email = String(input.email ?? '').trim().toLowerCase()
    const submissionId = String(input.submission_id ?? '').slice(0, 200)
    const blank = { credits: null, applicant_message: null, funding_research: false, attempts: 0 }

    if (!PROGRAM.test(program)) return reply({ outcome: 'not_configured', ...blank })
    let card: Card | null
    try { card = await deps.rpc('partner_program', { p_program: program }) as Card | null } catch { return reply({ outcome: 'retry', ...blank }) }
    const verifier = card ? VERIFIERS[card.verifier] : undefined
    if (!card || !card.enabled || !(Number(card.credits) > 0) || !verifier) return reply({ outcome: 'not_configured', ...blank })
    const extra = { credits: card.credits, applicant_message: card.invalid_message, funding_research: card.rules?.funding_research === true }

    const m = EMAIL.exec(email)
    if (!m) return reply({ outcome: 'invalid_email', ...extra, attempts: 0 })
    const plan = await verifier.plan(card, code, m[1], deps)
    if ('outcome' in plan) return reply({ outcome: plan.outcome, ...extra, attempts: 0 })

    let c: Claim
    try {
      c = await deps.rpc('partner_claim', { p_program: program, p_claim_key: plan.claimKey, p_email: email, p_submission_id: submissionId, p_code_hash: plan.codeHash }) as Claim
    } catch {
      return reply({ outcome: 'retry', ...extra, attempts: 0 })   // database unavailable; nothing sent to the partner
    }
    if (c.action !== 'call') return reply({ outcome: c.outcome ?? 'retry', ...extra, attempts: c.attempts ?? 0 })

    const v = await verifier.verify(card, c, code, plan, deps)
    let recorded = false
    try {
      const r = await deps.rpc('partner_record', { p_program: program, p_claim_key: plan.claimKey, p_lease_id: c.lease_id, p_outcome: v.outcome, p_status: v.status, p_http_status: v.http }) as { recorded?: boolean }
      recorded = r?.recorded === true
    } catch { recorded = false }
    // A verified code is delivered even if saving the result failed; the response says so for the reviewer.
    return reply({ outcome: v.outcome, ...extra, attempts: c.attempts ?? 0, recorded })
  }
}
