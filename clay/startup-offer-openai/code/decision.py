import json

CREDITS = int('__OPENAI_CREDITS__')   # OpenAI Startup Program tier; filled in by add_openai_branch.py
CLEAR = {'no_customer_match', 'eligible_never_paid', 'eligible_churned_6mo_plus'}
REVIEW_NOTES = {
    'already_redeemed': 'This applicant already redeemed this OpenAI code. Re-send their confirmation; do not issue a second offer.',
    'other_recipient': 'This OpenAI code was already submitted from a different email. Check who should receive the offer.',
    'needs_review': 'OpenAI said the code is not valid after an earlier attempt failed, so the earlier attempt may have redeemed it. Check with OpenAI before rejecting.',
    'retry': 'OpenAI did not answer after two attempts. Re-run this application later; the same redemption ID is reused, so it is safe.',
    'config_error': 'OpenAI rejected the request format. Check the offer ID, endpoint and partner token with OpenAI.',
    'not_configured': 'The OpenAI integration is not switched on yet (partner token or offer ID missing in Supabase).',
    'invalid_email': 'No usable work email reached the OpenAI check.',
    'no_response': 'The OpenAI redemption step did not return a result.',
}


def handler(context):
    outcome = str(context.get_input('outcome') or '').strip() or 'no_response'
    status = context.get_input('customer_check_status') or ''
    cleared = (context.get_input('customer_lookup_valid') is True and context.get_input('continue_research') is True
               and status in CLEAR)
    if not cleared:
        decision, reasons = 'manual_review', ['openai_branch_customer_check_not_clear']
    elif outcome == 'valid':
        decision, reasons = 'eligible_candidate', ['openai_code_verified']
    elif outcome in ('invalid', 'invalid_format'):
        decision, reasons = 'ineligible', ['openai_code_invalid']
    else:
        decision, reasons = 'manual_review', ['openai_code_' + outcome]
    audit = {k: (context.get_input(k) if context.get_input(k) is not None else
                 (False if k == 'customer_lookup_valid' else '')) for k in
             ['customer_check_status', 'customer_check_decision', 'customer_check_reason', 'customer_lookup_valid',
              'customer_match_counts', 'customer_lookup_table', 'customer_checked_at_utc', 'customer_lookup_scope']}
    audit['customer_lookup_valid'] = context.get_input('customer_lookup_valid') is True
    audit['billing_evidence'] = context.get_input('customer_billing_evidence') or {}
    record = {
        'decision': decision,
        'company_qualification': 'openai_startup_program_verified' if outcome == 'valid' else 'openai_startup_program_unverified',
        'offer_tier_candidate': 'openai_startup_program',
        'monthly_credits_candidate': CREDITS,
        'application_key': context.get_input('application_key') or '',
        'submission_id': context.get_input('submission_id') or '',
        'company_name': context.get_input('company_name') or '',
        'work_email': context.get_input('work_email') or '',
        'company_domain': context.get_input('domain') or '',
        'submitted_company_domain': context.get_input('domain') or '',
        'decision_reasons': reasons,
        'decision_explanation': 'Verified through the OpenAI Startup Program.' if outcome == 'valid' else REVIEW_NOTES.get(outcome, ''),
        'research_notes': '',
        'matched_approved_partners': [],
        'matched_pending_partners': [],
        'partner_program': 'openai',
        'openai_redemption_outcome': outcome,
        'customer_check': audit,
        'workspace_eligibility': status + '_redemption_check_required' if cleared else 'manual_review',
        'redemption_workspace_check_required': True,
        'source': context.get_input('source') or 'for-openai',
        'fulfillment_status': 'blocked_not_configured',
        'allowlist_updated': False,
        'email_sent': False,
        'redemption_confirmed': outcome == 'valid',
    }
    record['delivery_screening_json'] = json.dumps(record, ensure_ascii=False, separators=(',', ':'))
    return record
