"""Funding cap, step 2 (DRAFT only): count a provider's total when it matched the applicant's work-email domain, and
log totals that came back on a domain that matches neither (no effect on the decision; for sizing a review rule later).

Run after add_funding_cap.py:
    python3 clay/startup-eligibility/add_email_domain_match.py
Safe to rerun: each edit checks for its marker first.
"""
import json, subprocess, sys

W = 'wf_0tpjdxuD4gZZaHxiSyb'
VALIDATE = 'wfn_0tpjdxuotmFYFy9728y'      # Validate company website and work email
CONSOLIDATE = 'wfn_0tpjdxu66jFnQZabnov'   # Consolidate Google and provider evidence
CLASSIFY = 'wfn_0tpjdxuKE7psCh7gSf8'      # Classify startup offer candidate


def clay(*a, inp=None):
    args = ['/root/.local/bin/clay', *a] + (['--input', json.dumps(inp)] if inp is not None else [])
    p = subprocess.run(args, capture_output=True, text=True)
    try:
        return json.loads(p.stdout or p.stderr)
    except Exception:
        return {'raw': (p.stdout + p.stderr)[:500]}


def node(i):
    r = clay('workflows', 'nodes', 'get', W, i)
    if 'node' not in r:
        print('FAILED get', i, json.dumps(r)[:300]); sys.exit(1)
    return r['node']


def upd(i, what, **fields):
    r = clay('workflows', 'nodes', 'update', W, i, inp=fields)
    bad = [u for u in (r.get('appliedUpdates') or []) if not u.get('success')]
    if 'error' in r or 'raw' in r or bad:
        print('FAILED', what, json.dumps(r)[:600]); sys.exit(1)
    print('ok', what)


MATCH_FN = '''
# --- total funding: email-domain match ---
_FREE_MAIL = {'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com',
              'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'yandex.com', 'zoho.com'}

def _matched_totals(entries, email_domain):
    """Totals whose provider record is the applicant's company: the submitted website (accepted) or the work-email
    domain. Anything else is only logged."""
    best, src, other, other_domain = 0.0, '', 0.0, ''
    for e in entries:
        rd = e.get('raw_data') or {}
        key = {'Harmonic': 'fundingTotal', 'PitchBook': 'totalMoneyRaised'}.get(e.get('provider'))
        amt = _usd_total(rd.get(key), e.get('provider')) if key else 0.0
        if amt <= 0: continue
        echoed = e.get('echoed_domain') or ''
        if e.get('accepted'):
            how = 'website'
        elif email_domain and email_domain not in _FREE_MAIL and echoed == email_domain:
            how = 'email domain'
        else:
            if amt > other: other, other_domain = amt, echoed
            continue
        if amt > best: best, src = amt, e['provider'] + ' ' + key + ' (' + how + ')'
    return best, src, other, other_domain

_consolidate_before_email = handler
def handler(context):
    out = _consolidate_before_email(context)
    email_domain = clean_domain(context.get_input('email_domain'))
    total, src, other, other_domain = _matched_totals(out.get('provider_funding_evidence') or [], email_domain)
    out.update({'total_raised_usd': total, 'total_raised_source': src,
                'unmatched_total_raised_usd': other, 'unmatched_total_domain': other_domain})
    return out
'''

n = node(CONSOLIDATE)
assert '# --- total funding (funding cap) ---' in n['code'], 'run add_funding_cap.py first'
if '# --- total funding: email-domain match ---' not in n['code']:
    i, o = n['inputSchema'], n['outputSchema']
    upd(CONSOLIDATE, 'consolidate: email-domain match + unmatched log', code=n['code'] + MATCH_FN,
        inputSchema=dict(i, properties=dict(i['properties'], email_domain={
            'type': 'string', 'sourceNodeId': VALIDATE, 'sourcePath': '$.email_domain'})),
        outputSchema=dict(o, properties=dict(o['properties'], unmatched_total_raised_usd={'type': 'number'},
                                             unmatched_total_domain={'type': 'string'})))
else:
    print('skip consolidate')

# Carry the source and the unmatched figure into the decision record (logged in the Applications sheet).
LOG_FN = '''
# --- funding cap: log ---
_classify_before_log = handler
def handler(context):
    result = _classify_before_log(context)
    result['total_raised_source'] = str(context.get_input('total_raised_source') or '')
    try: result['unmatched_total_raised_usd'] = float(context.get_input('unmatched_total_raised_usd') or 0)
    except (TypeError, ValueError): result['unmatched_total_raised_usd'] = 0.0
    result['unmatched_total_domain'] = str(context.get_input('unmatched_total_domain') or '')
    return result
'''
n = node(CLASSIFY)
assert '# --- funding cap ---' in n['code'], 'run add_funding_cap.py first'
if '# --- funding cap: log ---' not in n['code']:
    i, o = n['inputSchema'], n['outputSchema']
    src = lambda p, t: {'type': t, 'sourceNodeId': CONSOLIDATE, 'sourcePath': p}
    upd(CLASSIFY, 'classify: log funding sources', code=n['code'] + LOG_FN,
        inputSchema=dict(i, properties=dict(i['properties'],
            total_raised_source=src('$.total_raised_source', 'string'),
            unmatched_total_raised_usd=src('$.unmatched_total_raised_usd', 'number'),
            unmatched_total_domain=src('$.unmatched_total_domain', 'string'))),
        outputSchema=dict(o, properties=dict(o['properties'], total_raised_source={'type': 'string'},
                                             unmatched_total_raised_usd={'type': 'number'},
                                             unmatched_total_domain={'type': 'string'})))
else:
    print('skip classify')

# Put the four figures in the decision record and the Applications sheet's Record JSON, so they can be counted later.
RECORD = 'wfn_0tpjdxufdkAmEySfYVT'   # Decision record - fulfillment blocked
APPREQ = 'wfn_0tpjdxuAKgrF4Q4pFm8'   # Prepare applicant decision request (writes the sheet's summary)
FIELDS = {'total_raised_usd': 'number', 'total_raised_source': 'string',
          'unmatched_total_raised_usd': 'number', 'unmatched_total_domain': 'string'}
REC_FN = """
# --- funding cap: record ---
_record_before_funding = handler
def handler(context):
    record = _record_before_funding(context)
    for k in %r:
        record[k] = context.get_input(k) if context.get_input(k) is not None else ''
    return record
""" % (list(FIELDS),)
n = node(RECORD)
if '# --- funding cap: record ---' not in n['code']:
    i = n['inputSchema']
    upd(RECORD, 'decision record: funding figures', code=n['code'] + REC_FN,
        inputSchema=dict(i, properties=dict(i['properties'], **{k: {'type': t, 'sourceNodeId': CLASSIFY, 'sourcePath': '$.' + k}
                                                                for k, t in FIELDS.items()})))
else:
    print('skip decision record')

n = node(APPREQ)
old = "'customer_check','registry_version']"
if 'unmatched_total_raised_usd' not in n['code']:
    assert old in n['code'], 'case_summary key list not found'
    upd(APPREQ, 'sheet summary: funding figures',
        code=n['code'].replace(old, "'customer_check','registry_version'," + ','.join(repr(k) for k in FIELDS) + ']', 1))
else:
    print('skip sheet summary')

print(json.dumps(clay('workflows', 'graph', 'validate', W))[:300])
