"""Add the OpenAI Startup Program branch to the Startup Offer Application DRAFT (workspace 859539).

Applications from clay.com/for/openai (program=openai) skip the funding research: after the existing-customer
check clears, the OpenAI code is redeemed through Supabase (public.openai_redeem_h, migration 015), which calls
OpenAI's partner verification API. The partner token never enters Clay. Never publishes. Saves created ids to built.json."""
import json, os, subprocess, sys

E = os.path.dirname(os.path.abspath(__file__))
W = 'wf_0tpjdxuD4gZZaHxiSyb'
INPUT, VALIDATE, DECIDE = 'wfn_0tpjdxukVvP7JFWt6g2', 'wfn_0tpjdxuotmFYFy9728y', 'wfn_0tpjdxuV7S6mMtHuwdY'
BILLING, GOOGLE, COLLECT, APPREQ = 'wfn_0tpjdxus7N5Y3mXyefj', 'wfn_0tpjdxuKPHhS9HNXWGq', 'wfn_0tpjdxuURENjvoVHNUk', 'wfn_0tpjdxuAKgrF4Q4pFm8'
RPC = 'https://erfisyzlrwzdgcafscmz.supabase.co/rest/v1/rpc/openai_redeem_h'
STATE = os.path.join(E, 'built.json')
st = json.load(open(STATE)) if os.path.exists(STATE) else {}


def clay(*a, inp=None):
    args = ['/root/.local/bin/clay', *a]
    if inp is not None:
        args += ['--input', json.dumps(inp)]
    p = subprocess.run(args, capture_output=True, text=True)
    try:
        return json.loads(p.stdout or p.stderr)
    except Exception:
        return {'raw': (p.stdout + p.stderr)[:500]}


def save():
    json.dump(st, open(STATE, 'w'), indent=1)


def need(r, what):
    if 'error' in r or 'raw' in r:
        print('FAILED', what, json.dumps(r)[:600]); save(); sys.exit(1)
    bad = [u for u in (r.get('appliedUpdates') or []) if not u.get('success')]
    if bad:
        print('PARTIAL', what, json.dumps(bad)[:600]); save(); sys.exit(1)
    print('ok', what)
    return r


def node(i):
    return clay('workflows', 'nodes', 'get', W, i)['node']


def create(key, spec):
    if key not in st:
        r = need(clay('workflows', 'nodes', 'create', W, inp=spec), 'create ' + key)
        st[key] = r.get('resourceId') or r.get('nodeId'); save()
    return st[key]


def code(name):
    return open(os.path.join(E, 'code', name)).read()


def ref(src, path, typ='string'):
    return {'type': typ, 'sourceNodeId': src, 'sourcePath': path}


# 1. Webhook fields from the /for/openai page. The code is never stored by Ploy; Clay passes it straight to Supabase.
t = node(INPUT)
new = {k: {'type': 'string'} for k in ('first_name', 'last_name', 'openai_code', 'program')}
need(clay('workflows', 'nodes', 'update', W, INPUT, inp={
    'inputSchema': dict(t['inputSchema'], properties=dict(t['inputSchema']['properties'], **new)),
    'outputSchema': dict(t['outputSchema'], properties=dict(t['outputSchema']['properties'], **new))}), 'webhook fields')

# 2. Intake: OpenAI applications use the work-email domain as the company.
v = node(VALIDATE)
if 'program' not in v['inputSchema']['properties']:
    props = dict(v['inputSchema']['properties'], program=ref(INPUT, '$.program'))
    need(clay('workflows', 'nodes', 'update', W, VALIDATE, inp={'inputSchema': dict(v['inputSchema'], properties=props)}), 'intake inputs')
    out = dict(v['outputSchema']); out['properties'] = dict(out.get('properties') or {}, program={'type': 'string'})
    need(clay('workflows', 'nodes', 'update', W, VALIDATE, inp={'outputSchema': out}), 'intake outputs')
if '_pre_openai_handler' not in v['code']:
    need(clay('workflows', 'nodes', 'update', W, VALIDATE, inp={'code': v['code'].rstrip() + '\n' + code('validate_openai.py')}), 'intake code')

# 3. After the billing check clears: OpenAI applications go to the code check, everyone else to funding research.
cond = create('is_openai', {'name': 'OpenAI code submitted?', 'nodeType': 'conditional',
    'description': 'Applications from the OpenAI Startup Program page are verified with their OpenAI code instead of funding research.',
    'incomingEdges': [{'sourceNode': BILLING, 'ruleId': 'clear', 'ruleName': 'Billing check cleared; continue screening'}]})
need(clay('workflows', 'nodes', 'update', W, cond, inp={'inputSchema': {'type': 'object', 'properties': {'program': ref(VALIDATE, '$.program')}}}), 'branch input')
need(clay('workflows', 'nodes', 'update', W, cond, inp={'conditionalMode': 'rules', 'rulesConditionalConfig': {'rules': [
    {'id': 'openai', 'name': 'OpenAI Startup Program application', 'condition': {'type': 'GroupOp', 'combinationMode': 'And',
     'items': [{'type': 'BinOp', 'value': 'openai', 'dataPath': ['program'], 'operator': 'Equal'}]}}]}}), 'branch rules')
need(clay('workflows', 'nodes', 'update', W, GOOGLE, inp={'incomingEdges': [{'sourceNode': cond, 'isDefaultRoute': True}]}), 'rewire funding research')

# 4. Build the Supabase request body.
prep = create('prepare', {'name': 'Prepare OpenAI redemption', 'nodeType': 'code',
    'description': 'Packs the OpenAI code, work email and submission ID for the Supabase redemption function.',
    'incomingEdges': [{'sourceNode': cond, 'ruleId': 'openai', 'ruleName': 'OpenAI Startup Program application'}]})
need(clay('workflows', 'nodes', 'update', W, prep, inp={'inputSchema': {'type': 'object', 'properties': {
    'openai_code': ref(INPUT, '$.openai_code'), 'work_email': ref(VALIDATE, '$.work_email'),
    'submission_id': ref(VALIDATE, '$.submission_id')}}}), 'prepare inputs')
need(clay('workflows', 'nodes', 'update', W, prep, inp={'outputSchema': {'type': 'object', 'required': ['body_json'], 'properties': {
    'body_json': {'type': 'string'}, 'code_present': {'type': 'boolean'}}}}), 'prepare outputs')
need(clay('workflows', 'nodes', 'update', W, prep, inp={'code': code('prepare.py')}), 'prepare code')


def redeem_tool(key, name, after):
    i = create(key, {'name': name, 'nodeType': 'tool',
        'description': 'Calls Supabase, which redeems the code with OpenAI (token held in Supabase Vault) and records the outcome by code hash. Safe to repeat: the same redemption ID is reused.',
        'incomingEdges': after,
        'tools': [{'toolType': 'clay_action', 'actionPackageId': '4299091f-3cd3-4d68-b198-0143575f471d', 'actionKey': 'http-api-v2',
                   'appAccountId': 'aa_0tore08wzWtkqfFEVTw', 'inputMappingConfig': {
                       'url': {'type': 'static', 'value': RPC}, 'method': {'type': 'static', 'value': 'POST'},
                       'body': {'type': 'reference', 'expression': '{{body_json}}'},
                       'shouldRetry': {'type': 'static', 'value': True}, 'followRedirects': {'type': 'static', 'value': False},
                       'returnResponseMetadata': {'type': 'static', 'value': False}}}]})
    n = node(i)
    props = dict((n.get('inputSchema') or {}).get('properties') or {}, body_json={'sourceNodeId': prep, 'sourcePath': '$.body_json'})
    need(clay('workflows', 'nodes', 'update', W, i, inp={'inputSchema': dict(n.get('inputSchema') or {'type': 'object'}, properties=props)}), key + ' inputs')
    return i


# 5. Redeem, and try once more a minute later if OpenAI was busy or timed out.
t1 = redeem_tool('redeem1', 'Redeem OpenAI code (Supabase)', [{'sourceNode': prep}])
rc = create('retry_cond', {'name': 'OpenAI asked to retry?', 'nodeType': 'conditional',
    'description': 'OpenAI was busy or did not answer in time. Wait a minute and try again with the same redemption ID.',
    'incomingEdges': [{'sourceNode': t1}]})
need(clay('workflows', 'nodes', 'update', W, rc, inp={'inputSchema': {'type': 'object', 'properties': {'outcome': ref(t1, '$.result.outcome')}}}), 'retry input')
need(clay('workflows', 'nodes', 'update', W, rc, inp={'conditionalMode': 'rules', 'rulesConditionalConfig': {'rules': [
    {'id': 'retry', 'name': 'Retry', 'condition': {'type': 'GroupOp', 'combinationMode': 'And',
     'items': [{'type': 'BinOp', 'value': 'retry', 'dataPath': ['outcome'], 'operator': 'Equal'}]}}]}}), 'retry rules')
wait = create('wait', {'name': 'Wait 1 minute', 'nodeType': 'delay', 'delay': 1, 'delayUnit': 'minutes',
    'incomingEdges': [{'sourceNode': rc, 'ruleId': 'retry', 'ruleName': 'Retry'}]})
t2 = redeem_tool('redeem2', 'Redeem OpenAI code again (Supabase)', [{'sourceNode': wait}])

# 6. One result, whichever path ran.
mg = create('merge', {'name': 'OpenAI redemption result', 'nodeType': 'merge',
    'description': 'The outcome of the second attempt if there was one, otherwise the first.',
    'incomingEdges': [{'sourceNode': rc, 'isDefaultRoute': True}, {'sourceNode': t2}]})
need(clay('workflows', 'nodes', 'update', W, mg, inp={
    'inputSchema': {'type': 'object', 'properties': {'outcome': {'type': 'string'}}},
    'outputSchema': {'type': 'object', 'required': [], 'properties': {'outcome': {'type': 'string'}}},
    'mergeInputMappingConfig': {'outcome': {'type': 'coalesce', 'candidates': [
        {'type': 'reference', 'expression': '{{second}}', 'sourceBindings': {'second': {'sourceNodeId': t2, 'sourcePath': '$.result.outcome'}}},
        {'type': 'reference', 'expression': '{{first}}', 'sourceBindings': {'first': {'sourceNodeId': t1, 'sourcePath': '$.result.outcome'}}}]}}}), 'merge config')

# 7. Screening record, shaped like the other screening steps.
dec = create('decision', {'name': 'OpenAI redemption decision', 'nodeType': 'code',
    'description': 'Verified code: accept at the OpenAI tier. Invalid code: reject. Anything uncertain: manual review.',
    'incomingEdges': [{'sourceNode': mg}]})
dprops = {'outcome': ref(mg, '$.outcome')}
for k in ('application_key', 'submission_id', 'company_name', 'work_email', 'domain', 'source'):
    dprops[k] = ref(VALIDATE, '$.' + k)
for k, typ in (('customer_check_status', 'string'), ('customer_check_decision', 'string'), ('customer_check_reason', 'string'),
               ('customer_lookup_valid', 'boolean'), ('customer_match_counts', 'object'), ('customer_lookup_table', 'string'),
               ('customer_checked_at_utc', 'string'), ('customer_lookup_scope', 'string'), ('customer_billing_evidence', 'object'),
               ('continue_research', 'boolean')):
    dprops[k] = ref(DECIDE, '$.' + k, typ)
need(clay('workflows', 'nodes', 'update', W, dec, inp={'inputSchema': {'type': 'object', 'properties': dprops}}), 'decision inputs')
need(clay('workflows', 'nodes', 'update', W, dec, inp={'outputSchema': {'type': 'object', 'required': ['decision', 'delivery_screening_json'], 'properties': {
    'decision': {'type': 'string'}, 'decision_reasons': {'type': 'array', 'items': {'type': 'string'}},
    'monthly_credits_candidate': {'type': 'number'}, 'openai_redemption_outcome': {'type': 'string'},
    'redemption_confirmed': {'type': 'boolean'}, 'delivery_screening_json': {'type': 'string'}}}}), 'decision outputs')
credits = os.environ.get('OPENAI_OFFER_CREDITS', '')  # the agreed monthly credits; kept out of the repo
assert credits.isdigit(), 'set OPENAI_OFFER_CREDITS'
need(clay('workflows', 'nodes', 'update', W, dec, inp={'code': code('decision.py').replace('__OPENAI_CREDITS__', credits)}), 'decision code')

# 8. Into the shared screening record.
c = node(COLLECT)
edges = [e for e in c['incomingEdges'] if e.get('sourceNode') != dec] + [{'sourceNode': dec}]
mc = c['mergeInputMappingConfig']
cands = [x for x in mc['screening_record']['candidates'] if 'openai_record' not in x['sourceBindings']]
cands.append({'type': 'reference', 'expression': '{{openai_record}}', 'sourceBindings': {'openai_record': {'sourceNodeId': dec, 'sourcePath': '$.delivery_screening_json'}}})
need(clay('workflows', 'nodes', 'update', W, COLLECT, inp={'incomingEdges': edges,
     'mergeInputMappingConfig': dict(mc, screening_record=dict(mc['screening_record'], candidates=cands))}), 'collect wiring')

# 9. Applicant-facing text for an invalid code.
a = node(APPREQ)
anchor = "    s=' '.join(str(x) for x in reasons).lower()\n"
line = "    if 'openai_code_invalid' in s:return \"We couldn't verify your OpenAI Startup Program code. Please check you copied the whole code from the OpenAI benefits portal and submit the form again.\"\n"
if line not in a['code']:
    assert a['code'].count(anchor) == 1, 'public_reason anchor not found'
    need(clay('workflows', 'nodes', 'update', W, APPREQ, inp={'code': a['code'].replace(anchor, anchor + line)}), 'rejection text')

save()
print(json.dumps(st))
print(json.dumps(clay('workflows', 'graph', 'validate', W))[:2500])
