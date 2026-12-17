-- 015: partner program code checks (first partner: the OpenAI Startup Program).
--
-- Data store only. The database makes no outside calls. The Edge Function `partner-verify`
-- (supabase/functions/partner-verify) is the only caller:
--   Clay (Startup Offer Application) -> partner-verify (holds partner tokens as function secrets) -> partner API, if any
--                                            |-> these functions, to read the partner's card and claim/record each code
--
-- partners.programs: one row ("card") per partner.
--   verifier          how applicants are checked:
--                       openai_api   personal single-use codes checked with OpenAI's API (one code, one person)
--                       shared_code  a copyable promo code; one claim per company domain
--                       none         coming from the partner's page is enough; one claim per company domain
--   credits           monthly credits for an accepted applicant
--   invalid_message   what an applicant with an invalid code is told
--   settings (jsonb)  the verifier's own options, so new kinds of partner need no new columns:
--                       openai_api   {"offer_id": "...", "endpoint": "https://api.openai.com/..."}
--                       shared_code  {"code_hashes": ["<sha256 of the code>"], "case_insensitive": true, "expires_at": "2027-06-30"}
--                       any          {"max_claims": 500}   (optional cap on accepted applicants)
--   rules (jsonb)     what the workflow should do, so it follows the card instead of fixed logic:
--                       {"funding_research": false}   true = a valid code still goes through funding research
--   The existing-customer check always runs first, for every partner.
--
-- partners.redemptions: one row per claim. claim_key is 'code:<sha256 of the code>' for single-use codes and
--   'domain:<company domain>' for shared codes and "none". Raw codes are never stored. A random redemption ID is made
--   once per claim, so every retry reuses it. A short lease stops two runs on one claim calling the partner at once.
--
-- Switching a partner on (one person, in the SQL editor; values never go in the repo or a doc):
--   OpenAI:  update partners.programs set settings = settings || jsonb_build_object('offer_id', '<offer id>'),
--                   credits = <monthly credits>, enabled = true where program = 'openai';
--            and the Edge Function secret PARTNER_TOKEN_OPENAI (Dashboard > Edge Functions > Secrets).
--   Promo:   insert into partners.programs (program, verifier, credits, invalid_message, settings, enabled) values
--            ('acme', 'shared_code', <credits>, 'That code isn''t right. Check the code from Acme and try again.',
--             jsonb_build_object('code_hashes', jsonb_build_array(encode(extensions.digest(upper('<CODE>'), 'sha256'), 'hex')),
--                                'case_insensitive', true), true);

create extension if not exists pgcrypto with schema extensions;

create schema if not exists partners;
revoke all on schema partners from public;

create table if not exists partners.programs (
  program          text primary key check (program ~ '^[a-z][a-z0-9_]{1,30}$'),   -- the page sends this as `program`
  verifier         text not null check (verifier in ('openai_api', 'shared_code', 'none')),
  credits          int  check (credits > 0),
  enabled          boolean not null default false,
  invalid_message  text,
  settings         jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  rules            jsonb not null default '{}'::jsonb check (jsonb_typeof(rules) = 'object'),
  updated_at       timestamptz not null default now()
);
insert into partners.programs (program, verifier, invalid_message, settings, rules) values
  ('openai', 'openai_api',
   'We couldn''t verify your OpenAI Startup Program code. Please check you copied the whole code from the OpenAI benefits portal and submit the form again.',
   '{"endpoint": "https://api.openai.com/v1/startups/partner-verifications"}', '{"funding_research": false}')
on conflict (program) do nothing;

create table if not exists partners.redemptions (
  program           text not null references partners.programs (program),
  claim_key         text not null check (claim_key ~ '^(code:[0-9a-f]{64}|domain:[a-z0-9.-]{1,253})$'),
  code_hash         text check (code_hash ~ '^[0-9a-f]{64}$'),
  redemption_id     text not null unique default encode(extensions.gen_random_bytes(32), 'hex'),
  email             text not null,                       -- who claimed it (lower case)
  submission_id     text,
  status            text not null default 'pending' check (status in ('pending', 'valid', 'invalid', 'error', 'review')),
  attempts          int  not null default 0,
  last_http_status  int,
  last_outcome      text,
  lease_id          uuid,
  lease_until       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  verified_at       timestamptz,
  primary key (program, claim_key)
);

alter table partners.programs enable row level security;
alter table partners.redemptions enable row level security;
revoke all on all tables in schema partners from public, anon, authenticated;

create or replace function public.partner_key_ok(p_key text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select p_key is not null and exists (
    select 1 from portfolio.ingest_keys k
    where k.revoked_at is null and 'partner_verify' = any (k.kinds)
      and k.key_hash = extensions.crypt(p_key, k.key_hash));
$$;

-- The partner's card, or null.
create or replace function public.partner_program(p_program text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object('program', program, 'verifier', verifier, 'credits', credits, 'enabled', enabled,
                            'invalid_message', invalid_message, 'settings', settings, 'rules', rules)
  from partners.programs where program = p_program;
$$;

create or replace function public.partner_claim(p_program text, p_claim_key text, p_email text,
                                                p_submission_id text default null, p_code_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  p       partners.programs;
  r       partners.redemptions;
  cap     int;
begin
  select * into p from partners.programs where program = p_program;
  if not found or not p.enabled then
    return jsonb_build_object('action', 'done', 'outcome', 'not_configured', 'attempts', 0);
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'bad claim input' using errcode = '22023';
  end if;

  insert into partners.redemptions (program, claim_key, code_hash, email, submission_id)
  values (p_program, p_claim_key, p_code_hash, v_email, left(p_submission_id, 200))
  on conflict (program, claim_key) do nothing;
  select * into r from partners.redemptions where program = p_program and claim_key = p_claim_key for update;

  if r.email <> v_email then
    return jsonb_build_object('action', 'done', 'outcome', 'other_recipient', 'attempts', r.attempts);
  elsif r.status = 'valid' then
    return jsonb_build_object('action', 'done', 'outcome', 'already_redeemed', 'attempts', r.attempts);
  elsif r.status = 'invalid' then
    return jsonb_build_object('action', 'done', 'outcome', 'invalid', 'attempts', r.attempts);
  elsif r.status = 'review' then
    return jsonb_build_object('action', 'done', 'outcome', 'needs_review', 'attempts', r.attempts);
  elsif r.lease_until > now() then
    return jsonb_build_object('action', 'done', 'outcome', 'retry', 'attempts', r.attempts);   -- in flight elsewhere
  end if;

  cap := case when jsonb_typeof(p.settings -> 'max_claims') = 'number' then (p.settings ->> 'max_claims')::int end;
  if cap is not null and (select count(*) from partners.redemptions x where x.program = p_program and x.status = 'valid') >= cap then
    return jsonb_build_object('action', 'done', 'outcome', 'limit_reached', 'attempts', r.attempts);
  end if;

  update partners.redemptions
     set lease_id = gen_random_uuid(), lease_until = now() + interval '45 seconds', attempts = attempts + 1,
         submission_id = coalesce(left(p_submission_id, 200), submission_id), updated_at = now()
   where program = p_program and claim_key = p_claim_key
  returning * into r;
  return jsonb_build_object('action', 'call', 'redemption_id', r.redemption_id, 'lease_id', r.lease_id,
                            'prior_status', r.status, 'attempts', r.attempts);
end;
$$;

create or replace function public.partner_record(p_program text, p_claim_key text, p_lease_id uuid, p_outcome text,
                                                 p_status text default null, p_http_status int default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare n int;
begin
  if p_status is not null and p_status not in ('valid', 'invalid', 'error', 'review') then
    raise exception 'bad status' using errcode = '22023';
  end if;
  update partners.redemptions
     set status = coalesce(p_status, status), last_outcome = left(p_outcome, 40), last_http_status = p_http_status,
         verified_at = case when p_status = 'valid' then now() else verified_at end,
         lease_id = null, lease_until = null, updated_at = now()
   where program = p_program and claim_key = p_claim_key and lease_id = p_lease_id;
  get diagnostics n = row_count;
  return jsonb_build_object('recorded', n = 1);
end;
$$;

revoke all on function public.partner_key_ok(text) from public, anon, authenticated;
revoke all on function public.partner_program(text) from public, anon, authenticated;
revoke all on function public.partner_claim(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.partner_record(text, text, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.partner_key_ok(text) to service_role;
grant execute on function public.partner_program(text) to service_role;
grant execute on function public.partner_claim(text, text, text, text, text) to service_role;
grant execute on function public.partner_record(text, text, uuid, text, text, int) to service_role;

update portfolio.ingest_keys set kinds = array(select distinct unnest(kinds || '{partner_verify}'::text[]))
 where key_name = 'clay-workflows';

notify pgrst, 'reload schema';
