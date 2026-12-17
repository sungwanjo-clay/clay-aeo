import json

CLEAR = {'no_customer_match', 'eligible_never_paid', 'eligible_churned_6mo_plus'}
REVIEW_NOTES = {
    'already_redeemed': 'This applicant already redeemed this code. Re-send their confirmation; do not issue a second offer.',
    'other_recipient': 'This code was already submitted from a different email. Check who should receive the offer.',
    'needs_review': 'The partner said the code is not valid after an earlier attempt failed, so the earlier attempt may have redeemed it. Check with the partner before rejecting.',
    'retry': 'The partner did not answer after two attempts. Re-run this application later; the same redemption ID is reused, so it is safe.',
    'config_error': "The partner rejected the request. Check the partner's offer ID, endpoint and token.",
    'not_configured': 'This partner program is not switched on yet (token, offer ID or credits missing).',
    'invalid_email': 'No usable work email reached the code check.',
    'no_response': 'The code check did not return a result (Supabase or the Edge Function may be down).',
    'limit_reached': "This partner's claim limit is reached. Check with the partner before approving more.",
    'credits_missing': 'The code was verified, but no credit tier is set for this partner in Supabase.',
}


def handler(context):
    program = str(context.get_input('program') or '')
    outcome = str(context.get_input('outcome') or '').strip() or 'no_response'
    try:
        credits = int(context.get_input('credits') or 0)
    except (TypeError, ValueError):
        credits = 0
    status = context.get_input('customer_check_status') or ''
    cleared = (context.get_input('customer_lookup_valid') is True and context.get_input('continue_research') is True
               and status in CLEAR)
    if outcome == 'valid' and credits <= 0:
        outcome_key = 'credits_missing'
    else:
        outcome_key = outcome
    if not cleared:
        decision, reasons = 'manual_review', ['partner_branch_customer_check_not_clear']
    elif outcome_key == 'valid':
        decision, reasons = 'eligible_candidate', ['partner_code_verified']
    elif outcome in ('invalid', 'invalid_format', 'expired'):
        decision, reasons = 'ineligible', ['partner_code_invalid']
    else:
        decision, reasons = 'manual_review', ['partner_code_' + outcome_key]
    audit = {k: context.get_input(k) or '' for k in
             ['customer_check_status', 'customer_check_decision', 'customer_check_reason', 'customer_lookup_table',
              'customer_checked_at_utc', 'customer_lookup_scope']}
    audit['customer_match_counts'] = context.get_input('customer_match_counts') or {}
    audit['customer_lookup_valid'] = context.get_input('customer_lookup_valid') is True
    audit['billing_evidence'] = context.get_input('customer_billing_evidence') or {}
    record = {
        'decision': decision,
        'company_qualification': 'partner_program_verified' if outcome_key == 'valid' else 'partner_program_unverified',
        'offer_tier_candidate': 'partner_' + program,
        'monthly_credits_candidate': credits or None,
        'application_key': context.get_input('application_key') or '',
        'submission_id': context.get_input('submission_id') or '',
        'company_name': context.get_input('company_name') or '',
        'work_email': context.get_input('work_email') or '',
        'company_domain': context.get_input('domain') or '',
        'submitted_company_domain': context.get_input('domain') or '',
        'decision_reasons': reasons,
        'decision_explanation': ('Verified through the %s partner program.' % program) if outcome_key == 'valid' else REVIEW_NOTES.get(outcome_key, ''),
        'research_notes': '',
        'matched_approved_partners': [],
        'matched_pending_partners': [],
        'partner_program': program,
        'partner_verification_outcome': outcome,
        'partner_invalid_message': context.get_input('applicant_message') or '',
        'customer_check': audit,
        'workspace_eligibility': status + '_redemption_check_required' if cleared else 'manual_review',
        'redemption_workspace_check_required': True,
        'source': context.get_input('source') or ('for-' + program),
        'fulfillment_status': 'blocked_not_configured',
        'allowlist_updated': False,
        'email_sent': False,
        'redemption_confirmed': outcome == 'valid',
    }
    record['delivery_screening_json'] = json.dumps(record, ensure_ascii=False, separators=(',', ':'))
    return record
