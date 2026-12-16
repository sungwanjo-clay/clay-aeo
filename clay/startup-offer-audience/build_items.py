import json

# Weekly sync, step 3: one item per company to send to "Startup offer audience: add one company".
# changes: joiners go in, leavers go out. It sends nothing when this Monday's week isn't closed yet, so a late
# portfolio Publish can't resend last week's changes (and pay for the same people searches twice).
FIELDS = ('company_id', 'domain', 'linkedin', 'funding_stage', 'clay_status')

def item(c, status):
    p = {k: (c.get(k) or '') for k in FIELDS}
    p['company_name'] = c.get('name') or ''
    p['audience_status'] = status
    p['run_label'] = 'weekly-sync'
    return {'domain': p['domain'], 'audience_status': status, 'body': json.dumps(p)}

def handler(context):
    g = context.get_input
    res = g('result') or {}
    if isinstance(res, str):
        try: res = json.loads(res)
        except ValueError: res = {}
    mode = res.get('mode') or g('mode') or 'changes'
    week = res.get('snapshot_date') or ''
    items, note = [], ''
    if mode == 'all':
        items = [item(c, 'in') for c in (res.get('rows') or []) if c.get('domain')]
        note = f"page from {res.get('offset', 0)}: {len(items)} of {res.get('total', 0)}; done={res.get('done')}"
    elif week != g('this_monday'):
        note = f"week of {g('this_monday')} not closed yet (latest complete {week or 'none'}); nothing sent"
    else:
        items = [item(c, 'in') for c in (res.get('added') or []) if c.get('domain')] + \
                [item(c, 'out') for c in (res.get('removed') or []) if c.get('domain')]
        note = f"week of {week}: {len(res.get('added') or [])} joined, {len(res.get('removed') or [])} left; audience {res.get('total', 0)}"
    return {'items': items, 'count': len(items), 'week': week, 'note': note,
            'joined': sum(1 for i in items if i['audience_status'] == 'in'),
            'left': sum(1 for i in items if i['audience_status'] == 'out')}
