-- 015: partner code verifications (first partner: the OpenAI Startup Program).
--
-- Data store only. The database makes no outside calls. The Edge Function `partner-verify`
-- (supabase/functions/partner-verify) is the only caller:
--   Clay (Startup Offer Application) -> partner-verify (holds each partner's token as a function secret) -> partner API
--                                            |-> these two functions, to claim and record each code
--
-- Tables:
--   partners.programs     one row per partner: how its codes are checked, its offer ID, credit tier, on/off, and the
--                         message an applicant sees for an invalid code. Adding a partner is a row here (plus a
--                         verifier in the Edge Function if it has a new kind of API); the Clay workflow does not change.
--   partners.redemptions  one row per (partner, code). Only the code's SHA-256 is stored, never the code. The row
--                         holds a random redemption ID made once, so every retry for that code reuses it.
--
-- Functions (service_role only, so only the Edge Function can call them):
--   partner_key_ok(key)                checks Clay's x-portfolio-key (kind 'partner_verify').
--   partner_claim(program, hash, ...)  answers from the row when the outcome is already known, otherwise takes a
--                                      short lease (so two runs on one code can't call the partner at once) and
--                                      returns what the Edge Function needs to call the partner.
--   partner_record(program, hash, lease, ...)  saves the partner's answer and releases the lease.
--
-- Switching a partner on (one person, in the SQL editor; values never go in the repo or a doc):
--   update partners.programs set offer_id = '<offer id>', credits = <monthly credits>, enabled = true where program = 'openai';
-- and set the token as an Edge Function secret named PARTNER_TOKEN_OPENAI (Dashboard > Edge Functions > Secrets).

create extension if not exists pgcrypto with schema extensions;

create schema if not exists partners;
revoke all on schema partners from public;

create table if not exists partners.programs (
  program          text primary key check (program ~ '^[a-z][a-z0-9_]{1,30}$'),   -- the page sends this as `program`
  verifier         text not null check (verifier in ('openai_api')),             -- how codes are checked
  offer_id         text,                                                          -- given by the partner
  endpoint         text not null check (endpoint ~ '^https://'),
  credits          int  check (credits > 0),                                      -- monthly credits on a verified code
  enabled          boolean not null default false,
  invalid_message  text,                                                          -- shown to an applicant whose code is invalid
  updated_at       timestamptz not null default now()
);
insert into partners.programs (program, verifier, endpoint, invalid_message) values
  ('openai', 'openai_api', 'https://api.openai.com/v1/startups/partner-verifications',
   'We couldn''t verify your OpenAI Startup Program code. Please check you copied the whole code from the OpenAI benefits portal and submit the form again.')
on conflict (program) do nothing;

create table if not exists partners.redemptions (
  program           text not null references partners.programs (program),
  code_hash         text not null check (code_hash ~ '^[0-9a-f]{64}$'),           -- SHA-256 of the code
  redemption_id     text not null unique default encode(extensions.gen_random_bytes(32), 'hex'),
  email             text not null,                                                 -- who claimed the code (lower case)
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
  primary key (program, code_hash)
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

create or replace function public.partner_claim(p_program text, p_code_hash text, p_email text, p_submission_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  p       partners.programs;
  r       partners.redemptions;
  base    jsonb;
begin
  select * into p from partners.programs where program = p_program;
  if not found or not p.enabled or p.credits is null or coalesce(p.offer_id, '') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$' then
    return jsonb_build_object('action', 'done', 'outcome', 'not_configured');
  end if;
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'bad claim input' using errcode = '22023';
  end if;
  base := jsonb_build_object('credits', p.credits, 'invalid_message', p.invalid_message);

  insert into partners.redemptions (program, code_hash, email, submission_id)
  values (p_program, p_code_hash, v_email, left(p_submission_id, 200))
  on conflict (program, code_hash) do nothing;
  select * into r from partners.redemptions where program = p_program and code_hash = p_code_hash for update;

  if r.email <> v_email then
    return base || jsonb_build_object('action', 'done', 'outcome', 'other_recipient', 'attempts', r.attempts);
  elsif r.status = 'valid' then
    return base || jsonb_build_object('action', 'done', 'outcome', 'already_redeemed', 'attempts', r.attempts);
  elsif r.status = 'invalid' then
    return base || jsonb_build_object('action', 'done', 'outcome', 'invalid', 'attempts', r.attempts);
  elsif r.status = 'review' then
    return base || jsonb_build_object('action', 'done', 'outcome', 'needs_review', 'attempts', r.attempts);
  elsif r.lease_until > now() then
    -- Another run is calling the partner for this code right now.
    return base || jsonb_build_object('action', 'done', 'outcome', 'retry', 'attempts', r.attempts);
  end if;

  update partners.redemptions
     set lease_id = gen_random_uuid(), lease_until = now() + interval '45 seconds', attempts = attempts + 1,
         submission_id = coalesce(left(p_submission_id, 200), submission_id), updated_at = now()
   where program = p_program and code_hash = p_code_hash
  returning * into r;
  return base || jsonb_build_object('action', 'call', 'verifier', p.verifier, 'offer_id', p.offer_id, 'endpoint', p.endpoint,
    'redemption_id', r.redemption_id, 'lease_id', r.lease_id, 'prior_status', r.status, 'attempts', r.attempts);
end;
$$;

create or replace function public.partner_record(p_program text, p_code_hash text, p_lease_id uuid, p_outcome text,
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
   where program = p_program and code_hash = p_code_hash and lease_id = p_lease_id;
  get diagnostics n = row_count;
  return jsonb_build_object('recorded', n = 1);
end;
$$;

revoke all on function public.partner_key_ok(text) from public, anon, authenticated;
revoke all on function public.partner_claim(text, text, text, text) from public, anon, authenticated;
revoke all on function public.partner_record(text, text, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.partner_key_ok(text) to service_role;
grant execute on function public.partner_claim(text, text, text, text) to service_role;
grant execute on function public.partner_record(text, text, uuid, text, text, int) to service_role;

update portfolio.ingest_keys set kinds = array(select distinct unnest(kinds || '{partner_verify}'::text[]))
 where key_name = 'clay-workflows';

notify pgrst, 'reload schema';
