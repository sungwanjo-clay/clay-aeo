import re

# Who we target at each startup offer company, in priority order. Whole-word matching, so "CRO" doesn't match
# "Micro…" and "HR" doesn't match "Thrive". Keeps the best MAX people.
MAX = 5
W = lambda *alts: re.compile(r'(?<![a-z])(?:' + '|'.join(alts) + r')(?![a-z])', re.I)

TIERS = [
    W(r'co-?\s?founder', r'founder', r'ceo', r'chief executive'),                                        # 1 founders, CEO
    W(r'cro', r'cmo', r'coo', r'chief (?:revenue|marketing|operating|growth|commercial)'),                # 2 GTM C-level
    W(r'founding (?:gtm|go[- ]to[- ]market|sdr|bdr|sales|business development|account executive|ae|growth|revenue)'),         # 3 founding GTM / SDR
    W(r'(?:head|vp|vice president|director)(?: of)? (?:sales|growth|marketing|revenue|gtm|go[- ]to[- ]market)',
      r'(?:sales|marketing|growth) (?:director|lead)'),                                                   # 4 GTM leaders
    W(r'gtm', r'go[- ]to[- ]market', r'rev ?ops', r'revenue operations', r'sales operations',
      r'marketing operations', r'growth engineer', r'gtm engineer', r'demand gen(?:eration)?'),           # 5 GTM, ops
]
REP = W(r'sdr', r'bdr', r'sales development', r'business development rep(?:resentative)?', r'account executive', r'ae')
FOUNDING = W(r'founding')
NEVER = W(r'former', r'ex', r'intern', r'student', r'retired')
NOT_BUYER = W(r'assistant', r'recruit(?:er|ing)?', r'talent', r'investor', r'advisor', r'board member', r'freelance(?:r)?',
              r'customer success', r'support', r'professor', r'hr', r'human resources', r'account manager')

def tier(title):
    t = (title or '').strip()
    if not t or NEVER.search(t): return None
    if REP.search(t) and not FOUNDING.search(t): return None          # regular SDRs, BDRs, AEs: out
    for i, rx in enumerate(TIERS):
        if rx.search(t):
            if i == 0: return 1                                       # a founder or CEO stays, whatever else the title says
            return None if NOT_BUYER.search(t) else i + 1
    return None

def handler(context):
    people = context.get_input('people') or []
    picked, seen = [], set()
    for p in people:
        if not isinstance(p, dict): continue
        url = (p.get('url') or '').strip()
        k = tier(p.get('title'))
        if k is None or not url or url in seen: continue
        seen.add(url)
        picked.append({'first_name': p.get('first_name') or '', 'last_name': p.get('last_name') or '',
                       'title': p.get('title') or '', 'url': url, 'tier': k})
    picked.sort(key=lambda x: x['tier'])
    return {'people': picked[:MAX], 'found': len(people), 'kept': min(len(picked), MAX)}
