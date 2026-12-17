"""Partner program branch for the Startup Offer Application DRAFT (workspace 859539). Idempotent; never publishes.

Partner pages (clay.com/for/<partner>) post to the same Startups Program Intake webhook as /for/startups, with
`program` set by Ploy's server. The intake passes `program` and the code (`verification_code`) to this function (see
patch_intake.py). After the existing-customer check clears, partner applications skip funding research: Clay calls the Supabase Edge Function `partner-verify`
(supabase/functions/partner-verify, data in migration 015), which holds each partner's token and checks the code.
Adding a partner needs a row in partners.programs and a page, not a change here. Ids are kept in built.json."""
import json, os, subprocess, sys

E = os.path.dirname(os.path.abspath(__file__))
W = 'wf_0tpjdxuD4gZZaHxiSyb'
INPUT, VALIDATE, DECIDE = 'wfn_0tpjdxukVvP7JFWt6g2', 'wfn_0tpjdxuotmFYFy9728y', 'wfn_0tpjdxuV7S6mMtHuwdY'
BILLING, GOOGLE, COLLECT, APPREQ = 'wfn_0tpjdxus7N5Y3mXyefj', 'wfn_0tpjdxuKPHhS9HNXWGq', 'wfn_0tpjdxuURENjvoVHNUk', 'wfn_0tpjdxuAKgrF4Q4pFm8'
FN = 'https://erfisyzlrwzdgcafscmz.supabase.co/functions/v1/dynamic-handler'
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


def upd(i, what, **fields):
    return need(clay('workflows', 'nodes', 'update', W, i, inp=fields), what)


def create(key, spec):
    if key not in st:
        r = need(clay('workflows', 'nodes', 'create', W, inp=spec), 'create ' + key)
        st[key] = r.get('resourceId') or r.get('nodeId'); save()
    return st[key]


def code(name):
    return open(os.path.join(E, 'code', name)).read()


def ref(src, path, typ='string'):
    return {'type': typ, 'sourceNodeId': src, 'sourcePath': path}


def obj(props, required=()):
    return {'type': 'object', 'required': list(required), 'properties': props}


# 1. Function inputs. The intake workflow (Startups Program Intake) passes `program` and `verification_code` from
#    partner pages; startup applications leave them empty. See patch_intake.py.
t = node(INPUT)
drop = ('first_name', 'last_name', 'openai_code')
add = {'program': {'type': 'string'}, 'verification_code': {'type': 'string'}}
def fields(sch):
    return dict({k: v for k, v in sch['properties'].items() if k not in drop}, **add)
upd(INPUT, 'function inputs', inputSchema=dict(t['inputSchema'], properties=fields(t['inputSchema'])),
    outputSchema=dict(t['outputSchema'], properties=fields(t['outputSchema'])))

# 2. Intake: partner applications use the work-email domain as the company.
v = node(VALIDATE)
upd(VALIDATE, 'intake inputs', inputSchema=dict(v['inputSchema'], properties=dict(v['inputSchema']['properties'], program=ref(INPUT, '$.program'))))
base = v['code'].split('\n\n# OpenAI Startup Program applications')[0].split('\n\n# Partner program applications')[0]
out = dict(v['outputSchema']); out['properties'] = dict(out.get('properties') or {}, program={'type': 'string'}, partner_application={'type': 'boolean'})
upd(VALIDATE, 'intake outputs', outputSchema=out)
upd(VALIDATE, 'intake code', code=base.rstrip() + '\n' + code('validate_partner.py'))

# 3. After the billing check clears: partner applications go to the code check, everyone else to funding research.
cond = create('is_openai', {'name': 'Partner code submitted?', 'nodeType': 'conditional',
    'incomingEdges': [{'sourceNode': BILLING, 'ruleId': 'clear', 'ruleName': 'Billing check cleared; continue screening'}]})
upd(cond, 'branch name', name='Partner code submitted?',
    description='Partner program applications are verified with their partner code instead of funding research.')
upd(cond, 'branch input', inputSchema={'type': 'object', 'properties': {'partner_application': ref(VALIDATE, '$.partner_application', 'boolean')}})
PARTNER_RULE = {'id': 'partner', 'name': 'Partner program application', 'condition': {'type': 'GroupOp', 'combinationMode': 'And',
                'items': [{'type': 'BinOp', 'dataPath': ['partner_application'], 'operator': 'True'}]}}
old_rules = [r for r in (node(cond).get('rulesConditionalConfig') or {}).get('rules') or [] if r['id'] != 'partner']
# A connected rule can't be removed: add the new rule beside any old one, move the edge (step 4), then drop the old.
upd(cond, 'branch rules', conditionalMode='rules', rulesConditionalConfig={'rules': old_rules + [PARTNER_RULE]})
if 'research_merge' not in st:
    upd(GOOGLE, 'funding research on default route', incomingEdges=[{'sourceNode': cond, 'isDefaultRoute': True}])

# 4. Request body for the Edge Function.
prep = create('prepare', {'name': 'Prepare partner code check', 'nodeType': 'code', 'incomingEdges': [{'sourceNode': cond}]})
upd(prep, 'prepare wiring', name='Prepare partner code check',
    description='Packs the partner, code, work email and submission ID for the partner-verify Edge Function.',
    incomingEdges=[{'sourceNode': cond, 'ruleId': 'partner', 'ruleName': 'Partner program application'}])
upd(cond, 'branch rules final', conditionalMode='rules', rulesConditionalConfig={'rules': [PARTNER_RULE]})
upd(prep, 'prepare inputs', inputSchema={'type': 'object', 'properties': {
    'code': ref(INPUT, '$.verification_code'), 'program': ref(VALIDATE, '$.program'),
    'work_email': ref(VALIDATE, '$.work_email'), 'submission_id': ref(VALIDATE, '$.submission_id')}})
upd(prep, 'prepare outputs', outputSchema=obj({'body_json': {'type': 'string'}, 'code_present': {'type': 'boolean'}}, ['body_json']))
upd(prep, 'prepare code', code=code('prepare.py'))


def tool_spec():
    return [{'toolType': 'clay_action', 'actionPackageId': '4299091f-3cd3-4d68-b198-0143575f471d', 'actionKey': 'http-api-v2',
             'appAccountId': 'aa_0tore08wzWtkqfFEVTw', 'inputMappingConfig': {
                 'url': {'type': 'static', 'value': FN}, 'method': {'type': 'static', 'value': 'POST'},
                 'body': {'type': 'reference', 'expression': '{{body_json}}'},
                 'responseTimeout': {'type': 'static', 'value': 30000},
                 'shouldRetry': {'type': 'static', 'value': True}, 'followRedirects': {'type': 'static', 'value': False},
                 'returnResponseMetadata': {'type': 'static', 'value': False}}}]


def check_tool(key, name, after):
    desc = ('Calls the Supabase Edge Function partner-verify, which checks the code with the partner (token held as a '
            'function secret) and records it by code hash. Safe to repeat: the same redemption ID is reused.')
    i = create(key, {'name': name, 'nodeType': 'tool', 'incomingEdges': after, 'tools': tool_spec()})
    upd(i, key + ' tool', name=name, description=desc, tools=tool_spec())
    n = node(i)
    props = dict((n.get('inputSchema') or {}).get('properties') or {}, body_json={'sourceNodeId': prep, 'sourcePath': '$.body_json'})
    upd(i, key + ' inputs', inputSchema=dict(n.get('inputSchema') or {'type': 'object'}, properties=props))
    return i


# 5. Check the code; try once more a minute later if the partner was busy or timed out.
t1 = check_tool('redeem1', 'Check partner code (Supabase)', [{'sourceNode': prep}])
rc = create('retry_cond', {'name': 'Partner asked to retry?', 'nodeType': 'conditional', 'incomingEdges': [{'sourceNode': t1}]})
upd(rc, 'retry name', name='Partner asked to retry?',
    description='The partner was busy or did not answer in time. Wait a minute and try again with the same redemption ID.')
upd(rc, 'retry input', inputSchema={'type': 'object', 'properties': {'outcome': ref(t1, '$.result.outcome')}})
upd(rc, 'retry rules', conditionalMode='rules', rulesConditionalConfig={'rules': [
    {'id': 'retry', 'name': 'Retry', 'condition': {'type': 'GroupOp', 'combinationMode': 'And',
     'items': [{'type': 'BinOp', 'value': 'retry', 'dataPath': ['outcome'], 'operator': 'Equal'}]}}]})
wait = create('wait', {'name': 'Wait 1 minute', 'nodeType': 'delay', 'delay': 1, 'delayUnit': 'minutes',
    'incomingEdges': [{'sourceNode': rc, 'ruleId': 'retry', 'ruleName': 'Retry'}]})
t2 = check_tool('redeem2', 'Check partner code again (Supabase)', [{'sourceNode': wait}])

# 6. One result, whichever path ran.
mg = create('merge', {'name': 'Partner code result', 'nodeType': 'merge',
    'incomingEdges': [{'sourceNode': rc, 'isDefaultRoute': True}, {'sourceNode': t2}]})
res = {}
for f in ('outcome', 'credits', 'applicant_message', 'funding_research'):
    res[f] = {'type': 'coalesce', 'candidates': [
        {'type': 'reference', 'expression': '{{%s_2}}' % f, 'sourceBindings': {f + '_2': {'sourceNodeId': t2, 'sourcePath': '$.result.' + f}}},
        {'type': 'reference', 'expression': '{{%s_1}}' % f, 'sourceBindings': {f + '_1': {'sourceNodeId': t1, 'sourcePath': '$.result.' + f}}}]}
rprops = {'outcome': {'type': 'string'}, 'credits': {'type': 'number'}, 'applicant_message': {'type': 'string'},
          'funding_research': {'type': 'boolean'}}
upd(mg, 'result merge', name='Partner code result', description='The second attempt if there was one, otherwise the first.',
    inputSchema=obj(rprops), outputSchema=obj(rprops), mergeInputMappingConfig=res)

# 7. The partner's card decides whether a valid code still goes through funding research.
rcond = create('research_cond', {'name': 'Partner asks for funding research?', 'nodeType': 'conditional', 'incomingEdges': [{'sourceNode': mg}]})
upd(rcond, 'research rule name', name='Partner asks for funding research?',
    description="A valid code from a partner whose card says funding_research: true continues to the usual funding research.")
upd(rcond, 'research rule input', inputSchema={'type': 'object', 'properties': {
    'outcome': ref(mg, '$.outcome'), 'funding_research': ref(mg, '$.funding_research', 'boolean')}})
upd(rcond, 'research rule', conditionalMode='rules', rulesConditionalConfig={'rules': [
    {'id': 'research', 'name': 'Valid code; partner wants funding research', 'condition': {'type': 'GroupOp', 'combinationMode': 'And', 'items': [
        {'type': 'BinOp', 'value': 'valid', 'dataPath': ['outcome'], 'operator': 'Equal'},
        {'type': 'BinOp', 'dataPath': ['funding_research'], 'operator': 'True'}]}}]})

# 8. Screening record, shaped like the other screening steps.
dec = create('decision', {'name': 'Partner code decision', 'nodeType': 'code', 'incomingEdges': [{'sourceNode': mg}]})
upd(dec, 'decision after research rule', incomingEdges=[{'sourceNode': rcond, 'isDefaultRoute': True}])
upd(dec, 'decision name', name='Partner code decision',
    description="Verified code: accept at the partner's credit tier (from Supabase). Invalid code: reject with the partner's message. Anything uncertain: manual review.")
dprops = {'outcome': ref(mg, '$.outcome'), 'credits': ref(mg, '$.credits', 'number'), 'applicant_message': ref(mg, '$.applicant_message')}
for k in ('program', 'application_key', 'submission_id', 'company_name', 'work_email', 'domain', 'source'):
    dprops[k] = ref(VALIDATE, '$.' + k)
for k, typ in (('customer_check_status', 'string'), ('customer_check_decision', 'string'), ('customer_check_reason', 'string'),
               ('customer_lookup_valid', 'boolean'), ('customer_match_counts', 'object'), ('customer_lookup_table', 'string'),
               ('customer_checked_at_utc', 'string'), ('customer_lookup_scope', 'string'), ('customer_billing_evidence', 'object'),
               ('continue_research', 'boolean')):
    dprops[k] = ref(DECIDE, '$.' + k, typ)
upd(dec, 'decision inputs', inputSchema={'type': 'object', 'properties': dprops})
upd(dec, 'decision outputs', outputSchema=obj({
    'decision': {'type': 'string'}, 'decision_reasons': {'type': 'array', 'items': {'type': 'string'}},
    'monthly_credits_candidate': {'type': 'number'}, 'partner_program': {'type': 'string'},
    'partner_verification_outcome': {'type': 'string'}, 'redemption_confirmed': {'type': 'boolean'},
    'delivery_screening_json': {'type': 'string'}}, ['decision', 'delivery_screening_json']))
upd(dec, 'decision code', code=code('decision.py'))

# 9. Funding research starts from either path: startup applications, or partners whose card asks for it.
rmerge = create('research_merge', {'name': 'Start funding research', 'nodeType': 'merge',
    'incomingEdges': [{'sourceNode': rcond, 'ruleId': 'research', 'ruleName': 'Valid code; partner wants funding research'}]})
upd(rmerge, 'research merge name', name='Start funding research',
    description='Startup applications, and partner applications whose card asks for funding research, continue here.')
upd(GOOGLE, 'funding research after the merge', incomingEdges=[{'sourceNode': rmerge}])
upd(rmerge, 'research merge inputs', incomingEdges=[{'sourceNode': cond, 'isDefaultRoute': True},
    {'sourceNode': rcond, 'ruleId': 'research', 'ruleName': 'Valid code; partner wants funding research'}])

# 10. Into the shared screening record (the merge candidate added by the first build stays).
c = node(COLLECT)
edges = [e for e in c['incomingEdges'] if e.get('sourceNode') != dec] + [{'sourceNode': dec}]
mc = c['mergeInputMappingConfig']
cands = [x for x in mc['screening_record']['candidates'] if 'openai_record' not in x['sourceBindings'] and 'partner_record' not in x['sourceBindings']]
cands.append({'type': 'reference', 'expression': '{{partner_record}}', 'sourceBindings': {'partner_record': {'sourceNodeId': dec, 'sourcePath': '$.delivery_screening_json'}}})
upd(COLLECT, 'collect wiring', incomingEdges=edges, mergeInputMappingConfig=dict(mc, screening_record=dict(mc['screening_record'], candidates=cands)))

# 11. Applicant text for an invalid code: the partner's own message from Supabase, else a generic one.
a = node(APPREQ)['code']
old_line = "    if 'openai_code_invalid' in s:return \"We couldn't verify your OpenAI Startup Program code. Please check you copied the whole code from the OpenAI benefits portal and submit the form again.\"\n"
generic = "    if 'partner_code_invalid' in s:return \"We couldn't verify your partner program code. Please check you copied the whole code and submit the form again.\"\n"
anchor = "    s=' '.join(str(x) for x in reasons).lower()\n"
a = a.replace(old_line, '')
if generic not in a:
    assert a.count(anchor) == 1, 'public_reason anchor not found'
    a = a.replace(anchor, anchor + generic)
call_old = "'rejection_reason':public_reason(reasons)"
call_new = "'rejection_reason':(text(r.get('partner_invalid_message')) if 'partner_code_invalid' in reasons and text(r.get('partner_invalid_message')) else public_reason(reasons))"
if call_new not in a:
    assert a.count(call_old) == 1, 'rejection_reason call not found'
    a = a.replace(call_old, call_new)
# A partner applicant's credits come from the partner's card, on every path (including funding research).
start = a.find("'credits':int(r.get('monthly_credits_candidate')")
if start >= 0:
    i = a.index('(', start); depth = 0
    for j in range(i, len(a)):
        depth += {'(': 1, ')': -1}.get(a[j], 0)
        if depth == 0:
            break
    orig = a[start + len("'credits':"):j + 1]
    a = a[:start] + "'credits':(int(context.get_input('partner_credits')) if text(context.get_input('partner_program')) and context.get_input('partner_credits') else " + orig + ")" + a[j + 1:]
else:
    assert "context.get_input('partner_credits')" in a, 'credits expression not found'
upd(APPREQ, 'rejection text and partner credits', code=a)
ap = node(APPREQ)['inputSchema']
upd(APPREQ, 'partner credit inputs', inputSchema=dict(ap, properties=dict(ap['properties'],
    partner_credits=ref(mg, '$.credits', 'number'), partner_program=ref(VALIDATE, '$.program'))))

save()
print(json.dumps(st))
print(json.dumps(clay('workflows', 'graph', 'validate', W))[:2500])
