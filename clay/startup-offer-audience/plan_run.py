import datetime, json

# Weekly sync, step 1: what to ask Supabase for. A scheduled run has no inputs and means "this week's changes".
def handler(context):
    g = context.get_input
    mode = (g('mode') or 'changes').strip().lower()
    if mode not in ('changes', 'all'): mode = 'changes'
    try: offset = max(0, int(g('offset') or 0))
    except (TypeError, ValueError): offset = 0
    try: limit = min(2000, max(1, int(g('limit') or 2000)))
    except (TypeError, ValueError): limit = 2000
    # Monday of this week in Los Angeles (UTC-8 is close enough for a date): the week the portfolio Publish closes.
    la = datetime.datetime.utcnow() - datetime.timedelta(hours=8)
    monday = (la.date() - datetime.timedelta(days=la.weekday())).isoformat()
    return {'mode': mode, 'offset': offset, 'limit': limit, 'this_monday': monday,
            'body': json.dumps({'p_mode': mode, 'p_offset': offset, 'p_limit': limit})}
