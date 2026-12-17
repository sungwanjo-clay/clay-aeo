# Partner program applications (first partner: OpenAI Startup Program)

Partner pages such as clay.com/for/openai let a startup that a partner has already vetted claim the offer with the
partner's code. Fields: first name, last name, work email and code, plus `program` (e.g. `openai`), which Ploy's
server sets.

```
Ploy page ──► Startups Program Intake (same webhook as /for/startups)
                │  normalize: company = work-email domain; passes program + verification_code   (patch_intake.py)
                │  Salesforce contact/account, campaign member
                ▼
              Startup Offer Application (function)                                            (add_partner_branch.py)
                intake → existing-customer check ─┬─ existing customer → stop / review (unchanged)
                                                  └─ clear → Partner code submitted?
                                                               ├─ no  → funding research (unchanged)
                                                               └─ yes → Check partner code ──► Supabase Edge Function partner-verify
                                                                        (retry once after 1 min)     │ holds each partner's token
                                                                        → Partner code decision      │ calls the partner's API
                                                                        → shared screening record    ▼
                                                                                                 partners.* tables (migration 015)
```

- **Partner cards (Supabase `partners.programs`):** one row per partner:
  - **check type:** `openai_api` (single-use codes checked with OpenAI's API), `shared_code` (a copyable promo code, one
    claim per company domain) or `none` (coming from the partner's page is enough, one claim per company domain);
  - credit tier, on/off and the invalid-code message;
  - **`settings`:** the check type's own options, such as an offer ID, the promo code's hash, an expiry date or a cap on claims;
  - **`rules`:** what the workflow does, for now `funding_research` (true = a valid code still goes through funding research).

  The existing-customer check always runs first, for every partner.
- **Claims (`partners.redemptions`):** one row per claim, keyed by the code's hash for single-use codes or by company
  domain for shared codes. Raw codes are never stored. A random redemption ID is made once and reused by every retry.
- **Edge Function `partner-verify`:** checks Clay's `x-portfolio-key`, reads the card, runs its check, and calls the
  partner only for `openai_api`. A short lease stops two runs on one claim calling at once. Tokens are function secrets
  named `PARTNER_TOKEN_<PROGRAM>`.
- **Clay:**
  - A valid code is accepted at the card's credit tier, or sent on to funding research if the card says so. The card's
    credits apply either way.
  - An invalid or expired code is rejected with the partner's message.
  - Anything uncertain goes to manual review with a note.

## Adding another partner
1. Insert its card in `partners.programs`. See the migration header for a promo-code example. Add a check type in
   `handler.ts` only for a new kind of partner API.
2. For API partners, set the token secret `PARTNER_TOKEN_<PROGRAM>`.
3. Copy the page in Ploy with the new `program` value.

No change to either Clay workflow.

## One-time setup (OpenAI)
1. Run `supabase/migrations/015_partner_verifications.sql` in the SQL editor of the portfolio project.
2. Create the Edge Function `partner-verify` from `index.ts` and `handler.ts`, either in the dashboard editor or with
   `supabase functions deploy partner-verify --no-verify-jwt`. Turn **JWT verification off**: Clay authenticates with
   `x-portfolio-key`, which the function checks. The deployed function's slug is `dynamic-handler`
   (`/functions/v1/dynamic-handler`); the code lives in `supabase/functions/partner-verify`. If you redeploy under another
   slug, update `FN` in `add_partner_branch.py` and rerun it.
3. Make the token (`openssl rand -hex 32`) and save it as the function secret `PARTNER_TOKEN_OPENAI`. Send OpenAI only
   its SHA-256 (`printf %s "$TOKEN" | shasum -a 256`). The token never goes in Clay, chat, a doc or the repo.
4. When OpenAI sends the offer ID:
   `update partners.programs set settings = settings || jsonb_build_object('offer_id', '<offer id>'), credits = <credits>, enabled = true where program = 'openai';`

Until step 4, every partner application goes to manual review as "not configured", and nothing is redeemed.

## Scripts (draft only, never publish)
- `add_partner_branch.py`: Startup Offer Application draft. Idempotent; created ids are in `built.json`.
- `patch_intake.py`: Startups Program Intake draft. Run it only after the Application changes are published.
- Test: `supabase/test/015_test.sh <workdir>` (needs `deno` on PATH) runs the migration and the Edge Function against
  a local Postgres and a fake partner API.
