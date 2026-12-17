# OpenAI Startup Program branch

Adds the OpenAI path to the Startup Offer Application workflow draft (`wf_0tpjdxuD4gZZaHxiSyb`, workspace 859539).

Applications from clay.com/for/openai send `program=openai`, first and last name, work email and the OpenAI code.
- **Intake:** the company is the work-email domain. No website or investors are asked for.
- **Existing-customer check:** unchanged. Existing customers stop there, as they do today.
- **Funding research:** skipped. In its place, Clay calls Supabase `public.openai_redeem_h` (migration `supabase/migrations/015_openai_redemptions.sql`), which redeems the code with OpenAI.
  - The partner token lives only in Supabase Vault.
  - Codes are stored only as hashes.
- **Retries:** if OpenAI is busy or times out, the workflow waits one minute and tries once more, with the same redemption ID.
- **Results:**
  - A verified code is an `eligible_candidate` at the OpenAI tier.
  - An invalid code is a rejection, with its own applicant text.
  - Anything uncertain goes to manual review with a note: already redeemed, a different recipient, a possible earlier redemption, no answer, or not configured.

Run: `OPENAI_OFFER_CREDITS=<agreed credits> python3 add_openai_branch.py`.
- It is idempotent: created ids are kept in `built.json`.
- It edits the draft only and never publishes.
