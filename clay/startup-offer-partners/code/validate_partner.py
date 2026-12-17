

# Partner program applications (clay.com/for/<partner> pages, e.g. program=openai). The partner has already
# vetted the startup, so the page only collects name, work email and the partner's code. The company is the
# work email's domain. Which partner, and how its codes are checked, lives in Supabase (partners.programs).
import re as _re
_pre_partner_handler = handler
def handler(context):
    result = _pre_partner_handler(context)
    program = str(context.get_input('program') or '').strip().lower()
    is_partner = bool(_re.fullmatch(r'[a-z][a-z0-9_]{1,30}', program)) and result.get('check_mode') == 'application'
    result['program'] = program if is_partner else ''
    result['partner_application'] = is_partner
    if is_partner:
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
        result['source'] = str(context.get_input('source') or ('for-' + program))[:200]
        result['partner_code_lookup'] = ''   # partner program codes never go to the promo-code sheet
    return result
