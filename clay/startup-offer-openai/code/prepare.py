import json


def handler(context):
    code = context.get_input('openai_code')
    code = code.strip() if isinstance(code, str) else ''
    email = str(context.get_input('work_email') or '').strip().lower()
    sid = str(context.get_input('submission_id') or '').strip()[:200]
    # The body for the Supabase function. Supabase makes the OpenAI call; the partner token never enters Clay.
    body = json.dumps({'p_code': code, 'p_email': email, 'p_submission_id': sid}, separators=(',', ':'))
    return {'body_json': body, 'code_present': bool(code)}
