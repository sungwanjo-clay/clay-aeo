"""Pass partner-page fields through Startups Program Intake (wf_0tpjgxsHbdFsWyc5MDm) to Startup Offer Application.

Partner pages post to the same intake webhook as /for/startups, with data.program (set by Ploy's server) and
data.code. This adds both to "Normalize submission" and to the "Startup Offer Application" call. The intake already
takes the company domain from the work email and builds full_name from first and last name.
Edits the DRAFT only; never publishes. Publish Startup Offer Application first, then this."""
import json, subprocess, sys

W = 'wf_0tpjgxsHbdFsWyc5MDm'
NORMALIZE, CALL = 'wfn_0tpjgylqbdhRnozTMfH', 'wfn_0tpjgyueQrQfsx2XBVo'


def clay(*a, inp=None):
    args = ['/root/.local/bin/clay', *a] + (['--input', json.dumps(inp)] if inp is not None else [])
    p = subprocess.run(args, capture_output=True, text=True)
    try:
        return json.loads(p.stdout or p.stderr)
    except Exception:
        return {'raw': (p.stdout + p.stderr)[:500]}


def need(r, what):
    if 'error' in r or 'raw' in r or any(not u.get('success') for u in (r.get('appliedUpdates') or [])):
        print('FAILED', what, json.dumps(r)[:600]); sys.exit(1)
    print('ok', what)


def node(i):
    return clay('workflows', 'nodes', 'get', W, i)['node']


n = node(NORMALIZE)
src = n['code']
anchor = "        'source': form_name or 'startup-offer',\n"
add = ("        'program': text(data.get('program')).lower() if re.fullmatch(r'[a-z][a-z0-9_]{1,30}', text(data.get('program')).lower()) else '',\n"
       "        'verification_code': data.get('code') if isinstance(data.get('code'), str) else '',\n")
if add not in src:
    assert src.count(anchor) == 1, 'normalize anchor not found'
    src = src.replace(anchor, anchor + add)
    need(clay('workflows', 'nodes', 'update', W, NORMALIZE, inp={'code': src}), 'normalize code')
out = dict(n.get('outputSchema') or {'type': 'object'})
out['properties'] = dict(out.get('properties') or {}, program={'type': 'string'}, verification_code={'type': 'string'})
need(clay('workflows', 'nodes', 'update', W, NORMALIZE, inp={'outputSchema': out}), 'normalize outputs')

c = node(CALL)
props = dict(c['inputSchema']['properties'],
             program={'type': 'string', 'sourceNodeId': NORMALIZE, 'sourcePath': '$.program'},
             verification_code={'type': 'string', 'sourceNodeId': NORMALIZE, 'sourcePath': '$.verification_code'})
need(clay('workflows', 'nodes', 'update', W, CALL, inp={'inputSchema': dict(c['inputSchema'], properties=props)}), 'pass to application')
print(json.dumps(clay('workflows', 'graph', 'validate', W))[:1500])
