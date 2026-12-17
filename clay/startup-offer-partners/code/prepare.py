import json


def handler(context):
    code = context.get_input('code')
    code = code.strip() if isinstance(code, str) else ''
    body = {
        'program': str(context.get_input('program') or '').strip().lower(),
        'code': code,
        'email': str(context.get_input('work_email') or '').strip().lower(),
        'submission_id': str(context.get_input('submission_id') or '').strip()[:200],
    }
    # Body for the partner-verify Edge Function. It holds the partner's token; the token never enters Clay.
    return {'body_json': json.dumps(body, separators=(',', ':')), 'code_present': bool(code)}
