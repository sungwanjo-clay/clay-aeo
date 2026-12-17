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

- **Supabase:** a data store only, with no outside calls from the database. `partners.programs` has one row per
  partner (check type, offer ID, credit tier, on/off, invalid-code message). `partners.redemptions` has one row per code;
  only the code's SHA-256 is kept, plus a redemption ID that every retry reuses.
- **Edge Function `partner-verify`** (`supabase/functions/partner-verify`): checks Clay's `x-portfolio-key`, claims
  the code with a short lease (so two runs can't call the partner at once), calls the partner, records the answer.
  Tokens are function secrets named `PARTNER_TOKEN_<PROGRAM>`.
- **Clay:** a verified code is accepted at the partner's credit tier (from Supabase). An invalid code is rejected
  with the partner's message. Anything uncertain goes to manual review with a note.

## Adding another partner
1. Insert a row in `partners.programs` (and add a verifier in `handler.ts` only if it is a new kind of API).
2. Set its token secret `PARTNER_TOKEN_<PROGRAM>`.
3. Copy the page in Ploy with the new `program` value.

No change to either Clay workflow.

## One-time setup (OpenAI)
1. Run `supabase/migrations/015_partner_verifications.sql` in the SQL editor of the portfolio project.
2. Create the Edge Function `partner-verify` from `index.ts` and `handler.ts`, either in the dashboard editor or with
   `supabase functions deploy partner-verify --no-verify-jwt`. Turn **JWT verification off**: Clay authenticates with
   `x-portfolio-key`, which the function checks.
3. Make the token (`openssl rand -hex 32`) and save it as the function secret `PARTNER_TOKEN_OPENAI`. Send OpenAI only
   its SHA-256 (`printf %s "$TOKEN" | shasum -a 256`). The token never goes in Clay, chat, a doc or the repo.
4. When OpenAI sends the offer ID:
   `update partners.programs set offer_id = '<offer id>', credits = <credits>, enabled = true where program = 'openai';`

Until step 4, every partner application goes to manual review as "not configured", and nothing is redeemed.

## Scripts (draft only, never publish)
- `add_partner_branch.py`: Startup Offer Application draft. Idempotent; created ids are in `built.json`.
- `patch_intake.py`: Startups Program Intake draft. Run it only after the Application changes are published.
- Test: `supabase/test/015_test.sh <workdir>` (needs `deno` on PATH) runs the migration and the Edge Function against
  a local Postgres and a fake partner API.
