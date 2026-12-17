"""Total-funding cap for the Startup Offer Application workflow (DRAFT only; publishing is a separate, approved step).

Rule: a company whose total funding is above the cap is ineligible, whatever its stage. A company with no total on
record (not found, or only a last-round figure) is unaffected: it is decided on stage as before.

Where the number comes from: "Consolidate Google and provider evidence" already holds the domain-matched provider rows.
Harmonic `fundingTotal` (USD) and PitchBook `totalMoneyRaised` (an amount, usually in millions) are totals; Crunchbase
here only has the last round, so it is not used. When both providers give a total, the higher one counts.

The cap is an offer term, so it is passed on the command line and only lives in the Clay nodes:
    python3 clay/startup-eligibility/add_funding_cap.py --cap-usd <amount in dollars>
Safe to rerun: every edit checks for its marker first.
"""
import argparse, json, subprocess, sys

W = 'wf_0tpjdxuD4gZZaHxiSyb'
CONSOLIDATE = 'wfn_0tpjdxu66jFnQZabnov'   # Consolidate Google and provider evidence
CLASSIFY = 'wfn_0tpjdxuKE7psCh7gSf8'      # Classify startup offer candidate
APPREQ = 'wfn_0tpjdxuAKgrF4Q4pFm8'        # Prepare applicant decision request (applicant-facing reason)
FINALIZE = 'wfn_0tpjdxuzxqaGj8VxQ3N'      # Finalize test decision and prepare delivery fields (logged reason)
REASON = 'total_funding_over_limit'

ap = argparse.ArgumentParser()
ap.add_argument('--cap-usd', type=int, required=True)
CAP = ap.parse_args().cap_usd
assert CAP >= 1_000_000, 'cap is in dollars'
CAP_LABEL = f'${CAP / 1e9:g}B' if CAP >= 1e9 else f'${CAP / 1e6:g}M'


def clay(*a, inp=None):
    args = ['/root/.local/bin/clay', *a] + (['--input', json.dumps(inp)] if inp is not None else [])
    p = subprocess.run(args, capture_output=True, text=True)
    try:
        return json.loads(p.stdout or p.stderr)
    except Exception:
        return {'raw': (p.stdout + p.stderr)[:500]}


def node(i):
    return clay('workflows', 'nodes', 'get', W, i)['node']


def upd(i, what, **fields):
    r = clay('workflows', 'nodes', 'update', W, i, inp=fields)
    bad = [u for u in (r.get('appliedUpdates') or []) if not u.get('success')]
    if 'error' in r or 'raw' in r or bad:
        print('FAILED', what, json.dumps(r)[:600]); sys.exit(1)
    print('ok', what)


# 1. Consolidate: total_raised_usd (0 = no total on record) and where it came from.
TOTAL_FN = '''
# --- total funding (funding cap) ---
def _usd_total(v, provider):
    if isinstance(v, bool) or v is None: return 0.0
    if isinstance(v, (int, float)): return float(v)
    if isinstance(v, str):
        try: return float(v.replace(',', '').replace('$', '').strip() or 0)
        except ValueError: return 0.0
    if isinstance(v, dict):
        if str(v.get('currency') or 'USD').upper() not in ('USD', '$', 'US$'): return 0.0
        a = _usd_total(v.get('amount', v.get('value')), provider)
        unit = str(v.get('unit') or v.get('scale') or v.get('denomination') or '').lower()
        if unit.startswith('b'): return a * 1e9
        if unit.startswith('m') or (provider == 'PitchBook' and not unit and 0 < a < 100000): return a * 1e6  # PitchBook reports millions
        return a
    return 0.0

def _total_raised(entries):
    best, src = 0.0, ''
    for e in entries:
        if not e.get('accepted'): continue
        rd = e.get('raw_data') or {}
        key = {'Harmonic': 'fundingTotal', 'PitchBook': 'totalMoneyRaised'}.get(e.get('provider'))
        amt = _usd_total(rd.get(key), e.get('provider')) if key else 0.0
        if amt > best: best, src = amt, e['provider'] + ' ' + key
    return best, src

_consolidate_handler = handler
def handler(context):
    out = _consolidate_handler(context)
    total, src = _total_raised(out.get('provider_funding_evidence') or [])
    out['total_raised_usd'] = total
    out['total_raised_source'] = src
    return out
'''
n = node(CONSOLIDATE)
if '# --- total funding (funding cap) ---' not in n['code']:
    o = n['outputSchema']
    upd(CONSOLIDATE, 'consolidate: total raised', code=n['code'] + TOTAL_FN,
        outputSchema=dict(o, properties=dict(o['properties'], total_raised_usd={'type': 'number'},
                                             total_raised_source={'type': 'string'})))
else:
    print('skip consolidate (already has total raised)')

# 2. Classify: over the cap -> ineligible, after every other rule (it also overrides manual review).
CAP_FN = f'''
# --- funding cap ---
FUNDING_CAP_USD = {CAP}
_classify_without_cap = handler
def handler(context):
    result = _classify_without_cap(context)
    try: total = float(context.get_input('total_raised_usd') or 0)
    except (TypeError, ValueError): total = 0.0
    result['total_raised_usd'] = total
    if total > FUNDING_CAP_USD:
        result.update({{'company_qualification': 'ineligible', 'offer_tier': 'unassigned', 'monthly_credits_candidate': 0}})
        result['reasons'] = [r for r in result['reasons'] if r not in ('verified_early_stage_venture_funding',
                             'approved_partner_portfolio_verified', 'no_verified_approved_partner_match')] + ['{REASON}']
    return result
'''
n = node(CLASSIFY)
if '# --- funding cap ---' not in n['code']:
    i, o = n['inputSchema'], n['outputSchema']
    upd(CLASSIFY, 'classify: funding cap', code=n['code'] + CAP_FN,
        inputSchema=dict(i, properties=dict(i['properties'], total_raised_usd={
            'type': 'number', 'sourceNodeId': CONSOLIDATE, 'sourcePath': '$.total_raised_usd'})),
        outputSchema=dict(o, properties=dict(o['properties'], total_raised_usd={'type': 'number'})))
else:
    print('skip classify (already capped)')

# 3. Applicant-facing reason.
n = node(APPREQ)
anchor = "    if 'paying_customer' in s:"
line = (f"    if '{REASON}' in s:return 'Our startup offer is for early-stage companies. Your company has raised more than "
        f"{CAP_LABEL} in total funding, which is above the program limit.'\n")
if REASON not in n['code']:
    assert anchor in n['code'], 'public_reason anchor not found'
    upd(APPREQ, 'applicant reason', code=n['code'].replace(anchor, line + anchor, 1))
else:
    print('skip applicant reason')

# 4. Logged decision reason.
n = node(FINALIZE)
anchor = "    if 'funding_stage_outside_program' in reasons:"
line = f"    if '{REASON}' in reasons:return 'Total funding is above the {CAP_LABEL} program limit.'\n"
if REASON not in n['code']:
    assert anchor in n['code'], 'finalize anchor not found'
    upd(FINALIZE, 'logged reason', code=n['code'].replace(anchor, line + anchor, 1))
else:
    print('skip logged reason')

print(json.dumps(clay('workflows', 'graph', 'validate', W))[:300])
