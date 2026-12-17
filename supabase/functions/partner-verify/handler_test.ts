/// <reference lib="deno.ns" />
// End-to-end test of migration 015 + supabase/functions/partner-verify against a local Postgres and a fake partner API.
// Usage: supabase/test/015_test.sh <workdir>   (sets PGHOST/PGPORT and applies the migration first)
import { makeHandler } from './handler.ts'

const ARGS: Record<string, string[]> = {
  partner_key_ok: ['p_key'],
  partner_program: ['p_program'],
  partner_claim: ['p_program', 'p_claim_key', 'p_email', 'p_submission_id', 'p_code_hash'],
  partner_record: ['p_program', 'p_claim_key', 'p_lease_id', 'p_outcome', 'p_status', 'p_http_status'],
}
const CAST: Record<string, string> = { p_lease_id: '::uuid', p_http_status: '::int' }

async function psql(sql: string, vars: Record<string, string> = {}, role = 'service_role') {
  const args = ['-X', '-q', '-At', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1']
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  const p = new Deno.Command('psql', { args, stdin: 'piped', stdout: 'piped', stderr: 'piped' }).spawn()
  const w = p.stdin.getWriter(); await w.write(new TextEncoder().encode(`set role ${role};\n${sql}\n`)); await w.close()
  const o = await p.output()
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr).trim())
  return new TextDecoder().decode(o.stdout).trim()
}

async function rpc(fn: string, a: Record<string, unknown>) {
  const names = ARGS[fn]
  const j = JSON.stringify(a)
  const list = names.map((n) => `nullif(j->>'${n}', '')${CAST[n] ?? ''}`).join(', ')
  const out = await psql(`select coalesce(to_jsonb(public.${fn}(${list}))::text, 'null') from (select :'j'::jsonb j) s;`, { j })
  return JSON.parse(out)
}

// Fake partner API: answers per code from a script; records every request body.
const script: Record<string, Array<'timeout' | number | [number, unknown]>> = {}
const seen: Array<Record<string, unknown>> = []
const fakeFetch = (async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body)); seen.push(body)
  const step = (script[body.code] ?? []).shift() ?? [200, { valid: true }]
  if (step === 'timeout') throw new DOMException('aborted', 'AbortError')
  if (typeof step === 'number') return new Response('{}', { status: step })
  return new Response(typeof step[1] === 'string' ? step[1] : JSON.stringify(step[1]), { status: step[0] })
}) as typeof fetch

const TOKEN = 'ab'.repeat(32)
let tokenOn = true
let today = new Date('2027-01-15T12:00:00Z')
const h = makeHandler({ rpc, fetch: fakeFetch, env: (n) => (n === 'PARTNER_TOKEN_OPENAI' && tokenOn ? TOKEN : undefined), now: () => today })
const call = async (body: Record<string, unknown>, key = 'testkey') => {
  const r = await h(new Request('http://x/', { method: 'POST', headers: { 'x-portfolio-key': key }, body: JSON.stringify(body) }))
  return { http: r.status, ...(await r.json()) }
}
const code = (n: string) => `TESTCODE-${n}-0123456789abcdef`
const app = (c: string, email = 'ana@acme.io') => ({ program: 'openai', code: c, email, submission_id: 's-' + c.slice(9, 14) })

let fails = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`)
}
const o = async (b: Record<string, unknown>) => (await call(b)).outcome

// Before switching on.
check('not configured until enabled', await o(app(code('A'))), 'not_configured')
await psql(`update partners.programs set settings = settings || '{"offer_id": "clay-startups"}', credits = 777, enabled = true where program = 'openai';`, {}, 'postgres')
tokenOn = false
check('not configured without token', await o(app(code('A'))), 'not_configured')
tokenOn = true

check('bad key -> 401', (await call(app(code('A')), 'wrong')).http, 401)
check('short code', await o(app('short')), 'invalid_format')
check('control character', await o(app(code('A') + '\u200b')), 'invalid_format')
check('bad email', await o(app(code('A'), 'nope')), 'invalid_email')
check('unknown program', await o({ ...app(code('A')), program: 'acme' }), 'not_configured')

const v = await call(app(code('A')))
check('valid code', [v.outcome, v.credits, v.funding_research, v.recorded], ['valid', 777, false, true])
check('same person again: no new call', [await o(app(code('A'))), seen.length], ['already_redeemed', 1])
check('other email, same code', await o(app(code('A'), 'bob@other.io')), 'other_recipient')

script[code('B')] = ['timeout']
check('timeout -> retry', await o(app(code('B'))), 'retry')
check('retry succeeds', await o(app(code('B'))), 'valid')
const rids = seen.filter((s) => s.code === code('B')).map((s) => s.redemption_id)
check('retry reused the redemption ID', [rids.length, new Set(rids).size], [2, 1])

script[code('C')] = [[200, { valid: false }]]
const c1 = await call(app(code('C')))
check('invalid code + partner message', [c1.outcome, String(c1.applicant_message).startsWith("We couldn't verify")], ['invalid', true])
const before = seen.length
check('invalid again: no new call', [await o(app(code('C'))), seen.length - before], ['invalid', 0])

script[code('D')] = [503, [200, { valid: false }]]
check('503 -> retry', await o(app(code('D'))), 'retry')
check('then valid:false -> needs_review', await o(app(code('D'))), 'needs_review')
check('needs_review sticks', await o(app(code('D'))), 'needs_review')

script[code('E')] = [400, [200, { valid: true }]]
check('400 -> config_error', await o(app(code('E'))), 'config_error')
check('after fixing config: valid', await o(app(code('E'))), 'valid')

script[code('F')] = [[200, 'not json'], [200, { valid: 'true' }], 429]
check('malformed body -> retry', await o(app(code('F'))), 'retry')
check('string "true" -> retry', await o(app(code('F'))), 'retry')
check('429 -> retry', await o(app(code('F'))), 'retry')

// Concurrency: a held lease makes a second run back off instead of calling the partner.
await psql(`update partners.redemptions set lease_id = gen_random_uuid(), lease_until = now() + interval '30 seconds' where code_hash = encode(sha256(convert_to('${code('F')}', 'UTF8')), 'hex');`, {}, 'postgres')
const nF = seen.length
check('code in flight elsewhere -> retry, no call', [await o(app(code('F'))), seen.length - nF], ['retry', 0])
await psql(`update partners.redemptions set lease_until = now() - interval '1 second';`, {}, 'postgres')
check('expired lease -> calls again', await o(app(code('F'))), 'valid')

// Stale record (lease no longer ours) is ignored.
check('stale record ignored', (await rpc('partner_record', { p_program: 'openai', p_claim_key: 'code:' + 'a'.repeat(64), p_lease_id: crypto.randomUUID(), p_outcome: 'valid', p_status: 'valid' })).recorded, false)


// ---- Shared promo code partner (one claim per company domain) and a "none" partner.
await psql(`insert into partners.programs (program, verifier, credits, enabled, invalid_message, settings, rules) values
  ('acme', 'shared_code', 555, true, 'Wrong Acme code.', jsonb_build_object('code_hashes', jsonb_build_array(encode(extensions.digest(upper('ACME-LAUNCH'), 'sha256'), 'hex')), 'case_insensitive', true, 'expires_at', '2027-06-30', 'max_claims', 2), '{"funding_research": true}'),
  ('beta', 'none', 333, true, null, '{}', '{}');`, {}, 'postgres')
const nAcme = seen.length
const w = await call({ program: 'acme', code: 'nope', email: 'ana@acme.io' })
check('shared: wrong code -> invalid + message', [w.outcome, w.applicant_message], ['invalid', 'Wrong Acme code.'])
check('shared: wrong code leaves no record', await psql(`select count(*) from partners.redemptions where program = 'acme';`, {}, 'postgres'), '0')
const ok1 = await call({ program: 'acme', code: 'acme-launch', email: 'ana@acme.io' })
check('shared: right code (any case) -> valid, research rule', [ok1.outcome, ok1.credits, ok1.funding_research], ['valid', 555, true])
check('shared: same person again', await o({ program: 'acme', code: 'ACME-LAUNCH', email: 'ana@acme.io' }), 'already_redeemed')
check('shared: colleague at same company', await o({ program: 'acme', code: 'ACME-LAUNCH', email: 'bob@acme.io' }), 'other_recipient')
check('shared: another company', await o({ program: 'acme', code: 'ACME-LAUNCH', email: 'cy@other.io' }), 'valid')
check('shared: cap reached', await o({ program: 'acme', code: 'ACME-LAUNCH', email: 'di@third.io' }), 'limit_reached')
today = new Date('2027-07-01T00:00:00Z')
check('shared: expired', await o({ program: 'acme', code: 'ACME-LAUNCH', email: 'ed@fourth.io' }), 'expired')
today = new Date('2027-01-15T12:00:00Z')
check('shared: no partner calls', seen.length - nAcme, 0)
check('none: no code needed', await o({ program: 'beta', code: '', email: 'fay@five.io' }), 'valid')
check('none: one per company', await o({ program: 'beta', code: '', email: 'gus@five.io' }), 'other_recipient')
check('disabled partner', (await psql(`update partners.programs set enabled = false where program = 'beta';`, {}, 'postgres'), await o({ program: 'beta', email: 'hi@six.io' })), 'not_configured')

// What reached the partner, and what was stored.
check('request fields', [...new Set(seen.map((s) => Object.keys(s).sort().join(',')))], ['code,offer_id,partner_token,redemption_id'])
check('redemption IDs are 64 hex', seen.every((s) => /^[0-9a-f]{64}$/.test(String(s.redemption_id))), true)
check('no raw code stored', await psql(`select count(*) from partners.redemptions r where row_to_json(r)::text like '%TESTCODE%';`, {}, 'postgres'), '0')
check('anon cannot call claim', await psql(`select has_function_privilege('anon', 'public.partner_claim(text,text,text,text,text)', 'execute');`, {}, 'postgres'), 'f')
check('anon cannot read tables', await psql(`select has_table_privilege('anon', 'partners.redemptions', 'select');`, {}, 'postgres'), 'f')

console.log(fails ? `${fails} FAILED` : 'all passed')
if (fails) Deno.exit(1)
