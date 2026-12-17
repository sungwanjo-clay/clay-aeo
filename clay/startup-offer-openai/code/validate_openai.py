

# OpenAI Startup Program applications (program=openai, from the /for/openai page). OpenAI has already verified the
# startup, so the form only collects name, work email and the code. The company is the work email's domain.
_pre_openai_handler = handler
def handler(context):
    result = _pre_openai_handler(context)
    program = str(context.get_input('program') or '').strip().lower()
    result['program'] = 'openai' if program == 'openai' and result.get('check_mode') == 'application' else ''
    if result['program'] == 'openai':
        dom = result.get('email_domain') or ''
        result['domain'] = dom
        result['company_name'] = result.get('company_name') or dom
        result['email_domain_match'] = bool(dom)
        reasons = [r for r in result.get('intake_reasons') or [] if r not in ('company_name_missing', 'company_website_invalid')]
        if not dom and 'work_email_invalid' not in reasons:
            reasons.append('work_email_invalid')
        result['intake_reasons'] = reasons
        result['intake_valid'] = not reasons
        if not result.get('submission_id'):
            result['application_key'] = str(result.get('work_email') or '').lower() + '|' + dom
        result['source'] = str(context.get_input('source') or 'for-openai')[:200]
        result['partner_code_lookup'] = ''   # OpenAI codes never go to the partner promo-code sheet
    return result
