// partner-verify: checks a partner's startup-program code for the Startup Offer Application workflow (Clay).
//
// Clay POSTs {program, code, email, submission_id} with header x-portfolio-key. This function:
//   1. checks the key (public.partner_key_ok), the inputs and the partner's token (secret PARTNER_TOKEN_<PROGRAM>);
//   2. claims the code (public.partner_claim): known outcomes come straight back, otherwise it gets a short lease;
//   3. calls the partner, records the answer (public.partner_record) and returns one outcome to Clay.
// The code and the token are never logged or stored; the database keeps only the code's SHA-256.
//
// Always answers 200 with {outcome, credits, applicant_message, attempts}, except 401 (bad key) and 400 (not JSON).
// Outcomes: valid | invalid | invalid_format | invalid_email | already_redeemed | other_recipient | needs_review |
//           retry | config_error | not_configured

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>
export interface Deps {
  rpc: Rpc
  fetch: typeof fetch
  env: (name: string) => string | undefined
  timeoutMs?: number
}

type Claim = {
  action: 'done' | 'call'; outcome?: string; verifier?: string; offer_id?: string; endpoint?: string
  redemption_id?: string; lease_id?: string; prior_status?: string; attempts?: number
  credits?: number; invalid_message?: string
}
type Verdict = { outcome: string; status: string | null; http: number | null }

const PROGRAM = /^[a-z][a-z0-9_]{1,30}$/
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const TOKEN = /^[0-9a-f]{64}$/
// deno-lint-ignore no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// OpenAI Startup Program: POST {offer_id, code, partner_token, redemption_id}. Only 200 with valid:true is a redemption.
async function openaiApi(c: Claim, code: string, token: string, deps: Deps): Promise<Verdict> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? 15000)
  let res: Response
  try {
    res = await deps.fetch(c.endpoint!, {
      method: 'POST', signal: ctl.signal, redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offer_id: c.offer_id, code, partner_token: token, redemption_id: c.redemption_id }),
    })
  } catch {
    // Timeout or network error: OpenAI may or may not have recorded it. Same redemption ID next time.
    return { outcome: 'retry', status: 'error', http: null }
  } finally {
    clearTimeout(timer)
  }
  let body: unknown = null
  try { body = await res.json() } catch { /* not JSON */ }
  const valid = (body as { valid?: unknown } | null)?.valid
  if (res.status === 200 && valid === true) return { outcome: 'valid', status: 'valid', http: 200 }
  if (res.status === 200 && valid === false) {
    // After an attempt we couldn't read, "not valid" may mean our own earlier attempt redeemed it.
    return c.prior_status === 'error'
      ? { outcome: 'needs_review', status: 'review', http: 200 }
      : { outcome: 'invalid', status: 'invalid', http: 200 }
  }
  if (res.status === 200 || res.status === 429 || res.status >= 500) return { outcome: 'retry', status: 'error', http: res.status }
  return { outcome: 'config_error', status: null, http: res.status }   // 400/401/403/404/422...: not redeemed
}

const VERIFIERS: Record<string, (c: Claim, code: string, token: string, deps: Deps) => Promise<Verdict>> = {
  openai_api: openaiApi,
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

    if (!PROGRAM.test(program)) return reply({ outcome: 'not_configured', attempts: 0 })
    if (code.length < 16 || code.length > 2048 || CONTROL.test(code)) return reply({ outcome: 'invalid_format', attempts: 0 })
    if (!EMAIL.test(email)) return reply({ outcome: 'invalid_email', attempts: 0 })
    const token = deps.env(`PARTNER_TOKEN_${program.toUpperCase()}`) ?? ''
    if (!TOKEN.test(token)) return reply({ outcome: 'not_configured', attempts: 0 })

    const hash = await sha256Hex(code)
    let c: Claim
    try {
      c = await deps.rpc('partner_claim', { p_program: program, p_code_hash: hash, p_email: email, p_submission_id: submissionId }) as Claim
    } catch {
      return reply({ outcome: 'retry', attempts: 0 })   // database unavailable; nothing was sent to the partner
    }
    const extra = { credits: c.credits ?? null, applicant_message: c.invalid_message ?? null, attempts: c.attempts ?? 0 }
    if (c.action !== 'call') return reply({ outcome: c.outcome ?? 'retry', ...extra })

    const verify = VERIFIERS[c.verifier ?? '']
    const v: Verdict = verify ? await verify(c, code, token, deps) : { outcome: 'not_configured', status: null, http: null }
    let recorded = false
    try {
      const r = await deps.rpc('partner_record', {
        p_program: program, p_code_hash: hash, p_lease_id: c.lease_id, p_outcome: v.outcome, p_status: v.status, p_http_status: v.http,
      }) as { recorded?: boolean }
      recorded = r?.recorded === true
    } catch { recorded = false }
    // A verified code is delivered even if saving the result failed; the response says so for the reviewer.
    return reply({ outcome: v.outcome, ...extra, recorded })
  }
}
