-- 015: OpenAI Startup Program code redemptions (Option 2: OpenAI-generated codes, verified through OpenAI's API).
--
-- The Startup Offer Application workflow (Clay) calls one function, public.openai_redeem_h, after the existing-customer
-- check has cleared. The function is the record of every code and makes the OpenAI call itself, so:
--   * the partner token lives only in Supabase Vault: never in Clay, its run history, a doc or the repo;
--   * one row per code (primary key on the code's SHA-256), so two runs on the same code can't both redeem it;
--   * the redemption ID is derived from the code with a secret salt, so every retry reuses the same ID, even if an
--     earlier attempt was interrupted after OpenAI recorded it;
--   * the raw code is never stored, only its hash.
--
-- Auth: header x-portfolio-key, a key whose kinds include 'openai_redeem' (granted below to Clay's existing
-- 'clay-workflows' key, the "Portfolio Supabase (startups)" connection in Clay). No new key is needed.
--
-- After applying, one person runs these two statements in the SQL editor (values never go in the repo or a doc):
--   select vault.create_secret('<64-char lowercase hex partner token>', 'openai_partner_token', 'OpenAI Startup Program partner token');
--   update offers.openai_config set offer_id = '<offer id from OpenAI>', enabled = true where id;
-- To make the token: 32 random bytes as 64 lowercase hex characters (e.g. `openssl rand -hex 32`); send OpenAI only
-- its SHA-256 (`printf %s "$TOKEN" | shasum -a 256`). Until both are set, every call returns 'not_configured' and the
-- workflow sends the application to manual review. Nothing is redeemed.
--
-- Returns {"outcome": ..., "attempts": n}. Outcomes:
--   valid             OpenAI confirmed and recorded the redemption: deliver the benefit.
--   invalid           OpenAI said valid:false on the first attempt (expired, revoked, other offer, used elsewhere).
--   invalid_format    The code is not 16-2,048 characters. OpenAI not called.
--   invalid_email     No usable email. OpenAI not called.
--   already_redeemed  This applicant already redeemed this code with us. OpenAI not called again.
--   other_recipient   This code was already submitted by a different email. OpenAI not called.
--   needs_review      valid:false after an earlier attempt failed: the earlier attempt may have redeemed it.
--   retry             Timeout, 429, 5xx or a malformed reply. Safe to call again: the same redemption ID is reused.
--   config_error      400/404/422 or another status: check the offer ID, endpoint and token with OpenAI.
--   not_configured    Token or offer ID not set yet, or the integration is switched off.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists http with schema extensions;

create schema if not exists offers;
revoke all on schema offers from public;

create table if not exists offers.openai_config (
  id          boolean primary key default true check (id),   -- single row
  offer_id    text,                                           -- provided by OpenAI
  endpoint    text not null default 'https://api.openai.com/v1/startups/partner-verifications',
  enabled     boolean not null default false,
  updated_at  timestamptz not null default now()
);
insert into offers.openai_config (id) values (true) on conflict (id) do nothing;

create table if not exists offers.openai_redemptions (
  code_hash         text primary key,              -- encode(sha256(code), 'hex'); the code itself is never stored
  redemption_id     text not null unique,          -- 64 lowercase hex, stable for the code
  email             text not null,                 -- the applicant who claimed the code (lower case)
  submission_id     text,
  status            text not null default 'pending' check (status in ('pending', 'valid', 'invalid', 'error')),
  attempts          int  not null default 0,
  last_http_status  int,
  last_outcome      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  verified_at       timestamptz
);

-- RLS on, no policies: only the security-definer function below reads or writes these tables.
alter table offers.openai_config enable row level security;
alter table offers.openai_redemptions enable row level security;

-- Salt for redemption IDs, created once.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'openai_redemption_salt') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'openai_redemption_salt',
                                'Derives stable OpenAI redemption IDs from codes');
  end if;
end $$;

create or replace function public.openai_redeem_h(p_code text, p_email text, p_submission_id text default null)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  h       json := nullif(current_setting('request.headers', true), '')::json;
  k       text := h->>'x-portfolio-key';
  v_code  text := btrim(coalesce(p_code, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  cfg     offers.openai_config;
  tok     text;
  salt    text;
  ch      text;
  r       offers.openai_redemptions;
  resp    extensions.http_response;
  body    jsonb;
  outcome text;
begin
  if k is null or not exists (select 1 from portfolio.ingest_keys ik
                              where ik.revoked_at is null and 'openai_redeem' = any (ik.kinds)
                                and ik.key_hash = extensions.crypt(k, ik.key_hash)) then
    raise exception 'invalid key' using errcode = '28000';
  end if;

  if length(v_code) < 16 or length(v_code) > 2048 then
    return jsonb_build_object('outcome', 'invalid_format', 'attempts', 0);
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    return jsonb_build_object('outcome', 'invalid_email', 'attempts', 0);
  end if;

  select * into cfg from offers.openai_config where id;
  select decrypted_secret into tok  from vault.decrypted_secrets where name = 'openai_partner_token'   limit 1;
  select decrypted_secret into salt from vault.decrypted_secrets where name = 'openai_redemption_salt' limit 1;
  if cfg.enabled is not true or coalesce(cfg.offer_id, '') !~ '^[a-z][a-z0-9-]{1,63}$'
     or coalesce(tok, '') !~ '^[0-9a-f]{64}$' or salt is null then
    return jsonb_build_object('outcome', 'not_configured', 'attempts', 0);
  end if;

  ch := encode(extensions.digest(v_code, 'sha256'), 'hex');
  insert into offers.openai_redemptions (code_hash, redemption_id, email, submission_id)
  values (ch, encode(extensions.hmac(v_code, salt, 'sha256'), 'hex'), v_email, nullif(p_submission_id, ''))
  on conflict (code_hash) do nothing;
  -- Row lock: a second run on the same code waits here until the first one has its answer.
  select * into r from offers.openai_redemptions where code_hash = ch for update;

  if r.email <> v_email then
    return jsonb_build_object('outcome', 'other_recipient', 'attempts', r.attempts);
  elsif r.status = 'valid' then
    return jsonb_build_object('outcome', 'already_redeemed', 'attempts', r.attempts);
  elsif r.status = 'invalid' then
    return jsonb_build_object('outcome', 'invalid', 'attempts', r.attempts);
  end if;

  -- Short timeouts: PostgREST requests have a statement timeout of a few seconds. A timeout comes back as 'retry'.
  begin
    perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '1000');
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '2200');
    resp := extensions.http((
      'POST', cfg.endpoint, array[]::extensions.http_header[], 'application/json',
      jsonb_build_object('offer_id', cfg.offer_id, 'code', v_code, 'partner_token', tok,
                         'redemption_id', r.redemption_id)::text
    )::extensions.http_request);
  exception when others then
    resp := null;
  end;

  if resp is null then
    outcome := 'retry';
  elsif resp.status = 200 then
    begin
      body := resp.content::jsonb;
    exception when others then
      body := null;
    end;
    if body is not null and jsonb_typeof(body->'valid') = 'boolean' and (body->>'valid')::boolean then
      outcome := 'valid';
    elsif body is not null and jsonb_typeof(body->'valid') = 'boolean' then
      outcome := case when r.status = 'error' then 'needs_review' else 'invalid' end;
    else
      outcome := 'retry';                                   -- malformed: withhold the benefit
    end if;
  elsif resp.status = 429 or resp.status >= 500 then
    outcome := 'retry';
  else
    outcome := 'config_error';
  end if;

  update offers.openai_redemptions
     set attempts = attempts + 1,
         last_http_status = resp.status,
         last_outcome = outcome,
         status = case outcome when 'valid' then 'valid' when 'invalid' then 'invalid' else 'error' end,
         verified_at = case when outcome = 'valid' then now() else verified_at end,
         updated_at = now()
   where code_hash = ch;

  return jsonb_build_object('outcome', outcome, 'attempts', r.attempts + 1);
end $$;

revoke execute on function public.openai_redeem_h(text, text, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.openai_redeem_h(text, text, text) from anon, authenticated';
    execute 'grant execute on function public.openai_redeem_h(text, text, text) to anon';
  end if;
end $$;

update portfolio.ingest_keys set kinds = array(select distinct unnest(kinds || '{openai_redeem}'::text[]))
where key_name = 'clay-workflows';

notify pgrst, 'reload schema';
