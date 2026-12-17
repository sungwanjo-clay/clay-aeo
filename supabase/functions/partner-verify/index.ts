// Entry point. Deploy with JWT verification off: Clay authenticates with x-portfolio-key, checked in the handler.
import { makeHandler } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!res.ok) throw new Error(`${fn} failed: ${res.status}`)
  return await res.json()
}

Deno.serve(makeHandler({ rpc, fetch, env: (n) => Deno.env.get(n) }))
