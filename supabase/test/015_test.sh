#!/usr/bin/env bash
# Applies 015 on a throwaway local Postgres and runs the Edge Function test against it. Needs deno on PATH.
# Usage: supabase/test/015_test.sh <workdir>
set -euo pipefail
W=${1:?workdir}; B=$(ls -d /usr/lib/postgresql/*/bin | tail -1); R=$(cd "$(dirname "$0")/.." && pwd)
rm -rf "$W/pgdata"; mkdir -p "$W"; chmod a+rwx "$W"
su postgres -c "$B/initdb -D $W/pgdata -A trust >/dev/null && $B/pg_ctl -D $W/pgdata -o '-k $W -p 55432 -c listen_addresses=' -l $W/pg.log start >/dev/null"
trap 'su postgres -c "$B/pg_ctl -D $W/pgdata stop -m fast >/dev/null"' EXIT
sleep 1
export PGHOST=$W PGPORT=55432
P="psql -U postgres -X -q -v ON_ERROR_STOP=1"
# As on Supabase: the API roles, the extensions schema and Clay's key table from 001.
$P -c "create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema extensions;
       create extension pgcrypto with schema extensions; create schema portfolio;
       create table portfolio.ingest_keys (key_name text, key_hash text, kinds text[], revoked_at timestamptz);
       insert into portfolio.ingest_keys values ('clay-workflows', extensions.crypt('testkey', extensions.gen_salt('bf')), '{firms}', null);"
sed '/notify pgrst/d' "$R/migrations/015_partner_verifications.sql" | $P
echo "015 applied"
deno run --allow-run=psql --allow-env "$R/functions/partner-verify/handler_test.ts"
