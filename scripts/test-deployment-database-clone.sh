#!/usr/bin/env bash

# Test the packaged helper against an isolated PostgreSQL container.
set -euo pipefail
umask 077
repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
postgres_image=postgres:17.6-alpine
test_directory=$(mktemp -d /tmp/shadowcook-deployment-clone,XXXXXXXXXX)
postgres_container=''
cleanup() {
  local result=$?
  if [[ -n "${postgres_container}" ]]; then
    docker rm --force "${postgres_container}" >/dev/null
  fi
  if [[ "${result}" == 0 ]]; then
    rm -rf -- "${test_directory}"
  else
    printf 'Test diagnostics: %s\n' "${test_directory}" >&2
  fi
}
trap cleanup EXIT

SHADOWCOOK_DEPLOYMENT_OUTPUT_DIRECTORY="${test_directory}" sh "${repository_root}/scripts/package-deployment.sh"
archives=("${test_directory}"/shadowcook-deployment-*.tar.gz)
archive="${archives[0]}"
tar -xf "${archive}" -C "${test_directory}"
cd "${test_directory}/$(basename -- "${archive}" .tar.gz)"
for file in .env.clone.example clone-database.sh database-tools.sh; do
  [[ -f "${file}" ]]
done
clone_scripts=(clone*.sh)
[[ "${#clone_scripts[@]}" == 1 && "${clone_scripts[0]}" == clone-database.sh ]]
[[ -z "$(find . -maxdepth 1 -name 'clone*.sql' -print -quit)" ]]
bash -n clone-database.sh
[[ -x clone-database.sh && ! -e .env.clone && ! -e clone-secret ]]
./clone-database.sh --help | grep -q 'from .env.clone\.'

postgres_container=$(docker run --detach --rm --publish 127.0.0.1::5432 \
  --tmpfs /var/lib/postgresql/data --env POSTGRES_PASSWORD=fixture-db-password "${postgres_image}")
port_mapping=$(docker port "${postgres_container}" 5432/tcp)
port="${port_mapping##*:}"
query() {
  docker exec --interactive --env PGPASSWORD=fixture-db-password "${postgres_container}" \
    psql --no-psqlrc --host=127.0.0.1 --username=postgres --set=ON_ERROR_STOP=1 --tuples-only --no-align "$@"
}
for ((attempt = 0; attempt < 60; attempt++)); do
  if query --command='SELECT 1' postgres >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
query postgres <<'SQL'
CREATE DATABASE clone_source;
CREATE DATABASE clone_target;
CREATE ROLE clone_reader LOGIN PASSWORD 'reader-db-password';
SQL
query clone_source <<'SQL'
CREATE TABLE user_account (id integer PRIMARY KEY, email text, password_hash text);
INSERT INTO user_account VALUES (1, 'source@example.com', 'original-hash');
CREATE TABLE user_session (id integer);
INSERT INTO user_session VALUES (1);
GRANT SELECT ON ALL TABLES IN SCHEMA public TO clone_reader;
SQL
query clone_target <<'SQL'
CREATE TABLE sentinel (id integer PRIMARY KEY);
INSERT INTO sentinel VALUES (7);
CREATE SCHEMA other;
CREATE VIEW other.dependent AS SELECT id FROM public.sentinel;
SQL

cat > .env.clone <<ENV
SOURCE_DATABASE_URL='postgresql://clone_reader:reader-db-password@127.0.0.1:${port}/clone_source'
TARGET_DATABASE_URL='postgresql://postgres:fixture-db-password@127.0.0.1:${port}/clone_target'
# A stale API image setting from an earlier package must not affect cloning.
SHADOWCOOK_CLONE_API_IMAGE='missing-shadowcook-api:clone-test'
ENV
cp .env.clone .env.clone.dev
printf "%s\n" "CLONE_TEST_PASSWORD='x#'" >> .env.clone.dev
printf '%s\n' 'fixture-clone-password' > clone-secret
sha256sum .env.clone clone-secret > operator-files.sha256
tar -xf "${archive}" -C "${test_directory}"
sha256sum --check operator-files.sha256

# Run from a directory containing only the script and operator configuration.
mkdir "${test_directory}/standalone"
cp clone-database.sh .env.clone .env.clone.dev clone-secret operator-files.sha256 "${test_directory}/standalone/"
cd "${test_directory}/standalone"

mkdir "${test_directory}/blocked-host-tools"
for program in node pnpm psql pg_dump pg_restore createdb dropdb; do
  printf '#!/bin/sh\nexit 99\n' > "${test_directory}/blocked-host-tools/${program}"
  chmod 700 "${test_directory}/blocked-host-tools/${program}"
done
run_clone() {
  PATH="${test_directory}/blocked-host-tools:${PATH}" TMPDIR="${test_directory}" ./clone-database.sh "$@"
}
run_clone > preflight.log
grep -q 'Source: clone_source' preflight.log
grep -q 'Target: clone_target' preflight.log
if grep -q 'db-password' preflight.log; then
  exit 1
fi
[[ "$(query clone_target -c 'SELECT id FROM sentinel')" == 7 ]]

if run_clone --execute --confirm-target clone_source > confirmation.log 2>&1; then
  exit 1
fi
grep -q 'Target confirmation did not match' confirmation.log

cp .env.clone .env.clone.empty
printf "%s\n" "CLONE_TEST_PASSWORD=''" >> .env.clone.empty
if run_clone --env-file .env.clone.empty --execute --confirm-target clone_target > empty-password.log 2>&1; then
  exit 1
fi
grep -q 'CLONE_TEST_PASSWORD must not be empty' empty-password.log

# A dependency in another schema triggers rollback after the public schema has
# been dropped and imported within the publication transaction.
if run_clone --env-file .env.clone.dev --execute --confirm-target clone_target > rollback.log 2>&1; then
  exit 1
fi
grep -q 'Clone failed during replacing the target public schema' rollback.log
[[ "$(query clone_target -c 'SELECT id FROM other.dependent')" == 7 ]]
[[ "$(query postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'shadowcook_clone_%'")" == 0 ]]
if [[ -n "$(find "${test_directory}" -name '*.dump' -o -name restore.sql)" ]]; then
  exit 1
fi

query clone_target -c 'DROP VIEW other.dependent' >/dev/null
# Removing the default proves the custom configuration is sufficient for execution.
mv .env.clone .env.clone.saved
run_clone --env-file .env.clone.dev --execute < /dev/null
mv .env.clone.saved .env.clone
[[ "$(query clone_target -c "SELECT email, split_part(password_hash, '\$', 1) FROM user_account")" == 'user1@local|scrypt' ]]
query clone_target -c 'SELECT password_hash FROM user_account' |
  node --input-type=module -e '
    import { strictEqual } from "node:assert";
    import { readFileSync } from "node:fs";
    import { pathToFileURL } from "node:url";
    const { verifyPassword } = await import(pathToFileURL(process.argv[1]));
    strictEqual(await verifyPassword("x#", readFileSync(0, "utf8").trim()), true);
  ' "${repository_root}/apps/api/src/auth/password-hash.ts"
[[ "$(query clone_target -c 'SELECT count(*) FROM user_session')" == 0 ]]
[[ "$(query clone_target -c "SELECT to_regclass('public.application_schema_migration') IS NULL")" == t ]]
[[ "$(query clone_source -c 'SELECT email, password_hash FROM user_account')" == 'source@example.com|original-hash' ]]
[[ "$(query postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'shadowcook_clone_%'")" == 0 ]]
[[ -z "$(find "${test_directory}" -type d -name 'shadowcook-clone-helper.*' -print -quit)" ]]
sha256sum --check operator-files.sha256
printf '%s\n' 'PASS: deployment archive, Docker tools and password helper, operator files, and transactional rollback'
