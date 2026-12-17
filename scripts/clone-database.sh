#!/usr/bin/env bash

fail() {
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >&2
  exit 1
}

# Parse single-line literal dotenv values without executing shell expressions.
read_environment_value() {
  local requested_key="$1"
  local empty_value_error="${2:-}"
  local found=false
  local line=''
  local value=''
  local result=''
  local quote=''
  local remainder=''

  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%$'\r'}"
    if [[ "${line}" =~ ^[[:space:]]*(export[[:space:]]+)?${requested_key}[[:space:]]*=(.*)$ ]]; then
      found=true
      value="${BASH_REMATCH[2]}"
      value="${value##+([[:space:]])}"
      case "${value:0:1}" in
        "'" | '"')
          quote="${value:0:1}"
          value="${value:1}"
          [[ "${value}" == *"${quote}"* ]] \
            || fail "${requested_key} must be a single-line value with matching quotes."
          remainder="${value#*"${quote}"}"
          remainder="${remainder##+([[:space:]])}"
          [[ -z "${remainder}" || "${remainder}" == \#* ]] \
            || fail "Unexpected content after the quoted ${requested_key} value."
          result="${value%%"${quote}"*}"
          ;;
        *)
          value="${value%%#*}"
          result="${value%%+([[:space:]])}"
          ;;
      esac
    fi
  done < "${environment_file}"

  if [[ "${found}" == true && -z "${result}" && -n "${empty_value_error}" ]]; then
    fail "${empty_value_error}"
  fi
  printf '%s' "${result}"
}

# Keep target routing unambiguous when replacing the database component for staging.
validate_clone_url() {
  local value="$1"
  local query=''
  local authority=''
  local parameter=''
  local -a parameters=()
  [[ "${value}" =~ ^postgres(ql)?://[^/?#]+/[^/?#]+(\?[^#]*)?$ ]] \
    || fail 'Use a PostgreSQL URL with an explicit host and database; percent-encode reserved characters.'
  authority="${value#*://}"
  authority="${authority%%/*}"
  [[ "${authority}" != *,* ]] || fail 'Use one database host per connection URL; percent-encode commas in credentials.'
  if [[ "${value}" == *'?'* ]]; then
    query="${value#*\?}"
    IFS='&' read -r -a parameters <<< "${query}"
    for parameter in "${parameters[@]}"; do
      case "${parameter%%=*}" in
        sslmode | sslrootcert | sslcert | sslkey | sslpassword | sslcrl | sslcrldir | channel_binding | connect_timeout | application_name | gssencmode) ;;
        *) fail 'Connection URL query parameters may only configure TLS, GSS, channel binding, timeout, or application name.' ;;
      esac
    done
  fi
}

clone_database_url() {
  local value="$1"
  local name="$2"
  local query=''
  local base="${value%%\?*}"
  if [[ "${value}" == *'?'* ]]; then
    query="?${value#*\?}"
  fi
  printf '%s/%s%s' "${base%/*}" "${name}" "${query}"
}

show_clone_identity() {
  local endpoint="${2#*://}"
  local identity="$3"
  endpoint="${endpoint%%\?*}"
  local authority="${endpoint%%/*}"
  printf '%s: %q via %q (database OID %s)\n' "$1" \
    "${identity#*$'\t'*$'\t'}" "${authority##*@}/${endpoint#*/}" "${identity%%$'\t'*}"
}

initialize_clone_tools() {
  if [[ "${deployment_mode}" == true ]]; then
    command -v docker >/dev/null 2>&1 || fail 'Docker is required to clone from the deployment package.'
    clone_postgres_image=$(read_environment_value SHADOWCOOK_CLONE_POSTGRES_IMAGE)
    clone_postgres_image="${clone_postgres_image:-postgres:17.6-alpine}"
    return
  fi
  local program=''
  for program in psql pg_dump pg_restore createdb dropdb; do
    command -v "${program}" >/dev/null 2>&1 || fail "Required host program is missing: ${program}."
  done
}

run_clone_docker_tool() {
  local connection="$1"
  local program="$2"
  local connection_option="$3"
  shift 3
  local network=host
  local argument='' file='' container_file=''
  local -a docker_options=() tool_arguments=()

  [[ -n "${connection}" ]] || network=none
  if [[ "${program}" == pg_restore ]]; then
    docker_options+=(--interactive)
  fi
  for argument in "$@"; do
    if [[ "${program}" == psql && "${argument}" == --file=* ]]; then
      file="${argument#--file=}"
      container_file="/shadowcook-clone-${#tool_arguments[@]}.sql"
      # Docker parses --mount as CSV. Quote the source field for commas and quotes.
      docker_options+=(--mount "type=bind,\"src=${file//\"/\"\"}\",dst=${container_file},readonly")
      argument="--file=${container_file}"
    fi
    tool_arguments+=("${argument}")
  done

  CLONE_DATABASE_URL="${connection}" docker run --rm --network "${network}" \
    "${docker_options[@]}" --env CLONE_DATABASE_URL --env PGCONNECT_TIMEOUT --env PGTZ --env TZ \
    --entrypoint sh "${clone_postgres_image}" -c '
      program=$1
      connection_option=$2
      shift 2
      if [ -n "${CLONE_DATABASE_URL}" ]; then
        set -- "${connection_option}=${CLONE_DATABASE_URL}" "$@"
      fi
      exec "${program}" "$@"
    ' shadowcook-clone "${program}" "${connection_option}" "${tool_arguments[@]}"
}

clone_tool() (
  trap - EXIT INT TERM HUP
  local connection="$1"
  local program="$2"
  shift 2
  # Ignore inherited libpq settings, including service files and connection options.
  local variable=''
  for variable in ${!PG@}; do
    unset "${variable}"
  done
  export PGCONNECT_TIMEOUT=15 PGTZ=UTC
  local connection_option=--dbname
  case "${program}" in
    psql)
      set -- --no-psqlrc --no-password --set=ON_ERROR_STOP=1 "$@"
      ;;
    pg_dump | pg_restore)
      set -- --no-password "$@"
      ;;
    createdb | dropdb)
      connection_option=--maintenance-db
      set -- --no-password "$@"
      ;;
    *)
      fail 'Unsupported clone database tool.'
      ;;
  esac
  if [[ "${deployment_mode}" == true ]]; then
    run_clone_docker_tool "${connection}" "${program}" "${connection_option}" "$@"
  elif [[ -n "${connection}" ]]; then
    "${program}" "${connection_option}=${connection}" "$@"
  else
    "${program}" "$@"
  fi
)

clone_query() {
  clone_tool "$1" psql --tuples-only --no-align --quiet --command "$2"
}

check_clone_target() {
  # Sessions cannot be assigned reliably to one schema. Locks during publication
  # protect public; unrelated clients and schemas are allowed.
  [[ "$(clone_query "${target_url}" \
    'SELECT rolsuper OR rolcreatedb FROM pg_roles WHERE rolname = current_user')" == t ]] \
    || fail 'The target account lacks CREATEDB. Grant CREATEDB to the target role or use another account; cloning requires an isolated working database.'
}

read_clone_extensions() {
  local extension_names=''
  local extension_name=''
  clone_extension_options=()
  extension_names=$(clone_query "${source_url}" \
    "SELECT extension.extname FROM pg_extension extension JOIN pg_namespace namespace ON namespace.oid = extension.extnamespace WHERE namespace.nspname = 'public' ORDER BY extension.extname")
  while IFS= read -r extension_name; do
    [[ -n "${extension_name}" ]] || continue
    # pg_dump patterns use double quotes for exact identifier matching.
    clone_extension_options+=("--extension=\"${extension_name//\"/\"\"}\"")
  done <<< "${extension_names}"
}

check_clone_docker_password_helper() {
  declare -F write_packaged_clone_helper >/dev/null \
    || fail 'Use clone-database.sh from the deployment archive to run outside the workspace.'
  clone_node_image=node:26.15.0-alpine
  docker image inspect "${clone_node_image}" >/dev/null 2>&1 || docker pull "${clone_node_image}" \
    || fail 'Could not load the Node.js image required for test password setup.'
}

run_clone_docker_password_helper() (
  local network=host
  local helper_directory=''
  local helper_file=''
  [[ -n "${DATABASE_URL}" ]] || network=none
  helper_directory=$(mktemp -d "${TMPDIR:-/tmp}/shadowcook-clone-helper.XXXXXXXXXX") || return
  trap 'rm -rf -- "${helper_directory}"' EXIT
  helper_file="$(cd -- "${helper_directory}" && pwd)/password.cjs" || return
  write_packaged_clone_helper > "${helper_file}" || return
  docker run --rm --interactive --pull=never --network "${network}" --no-healthcheck \
    --mount "type=bind,\"src=${helper_file//\"/\"\"}\",dst=/clone-password.cjs,readonly" \
    --env DATABASE_URL --env NODE_ENV --env PGTZ --env TZ --entrypoint node "${clone_node_image}" \
    /clone-password.cjs "$@"
)

check_clone_admin_requirements() {
  if [[ "${deployment_mode}" == true ]]; then
    check_clone_docker_password_helper
  else
    command -v node >/dev/null 2>&1 || fail 'Node.js is required for test password setup.'
    clone_tsx="${clone_api_directory}/node_modules/.bin/tsx"
    [[ -x "${clone_tsx}" ]] || fail 'Install workspace dependencies before cloning; the API tsx runtime is missing.'
  fi
}

run_clone_password_helper() (
  trap - EXIT INT TERM HUP
  local variable=''
  for variable in ${!PG@}; do
    unset "${variable}"
  done
  export NODE_ENV=production DATABASE_URL="$1" PGTZ=UTC
  shift
  if [[ "${deployment_mode}" == true ]]; then
    run_clone_docker_password_helper "$@"
  else
    "${clone_tsx}" "${clone_api_directory}/src/clone-database-administrator.ts" "$@"
  fi
)

read_clone_test_password() {
  local confirmation=''
  local password_from_file=false
  local -a secret_lines=()
  clone_test_password=$(read_environment_value CLONE_TEST_PASSWORD 'CLONE_TEST_PASSWORD must not be empty.')
  if [[ -n "${clone_test_password}" ]]; then
    password_from_file=true
  elif [[ -e ./clone-secret ]]; then
    [[ -f ./clone-secret && -r ./clone-secret ]] || fail './clone-secret must be a readable regular file.'
    mapfile -t secret_lines < ./clone-secret || fail 'Could not read ./clone-secret.'
    [[ "${#secret_lines[@]}" == 1 && -n "${secret_lines[0]}" ]] \
      || fail './clone-secret must contain exactly one non-empty password line.'
    clone_test_password="${secret_lines[0]}"
    unset secret_lines
    password_from_file=true
  elif [[ "${admin_password_stdin}" != true ]]; then
    [[ -t 0 ]] || fail 'Set CLONE_TEST_PASSWORD, provide ./clone-secret, use --admin-password-stdin, or run in a terminal.'
  fi
  while true; do
    if [[ "${password_from_file}" == true ]]; then
      : # The selected file already supplied the password.
    elif [[ "${admin_password_stdin}" == true ]]; then
      IFS= read -r clone_test_password || fail 'No test password was received on standard input.'
    else
      printf '%s' 'New test password for all users (including admin@local): ' >&2
      IFS= read -r -s clone_test_password || fail 'Test password setup cancelled.'
      printf '\n%s' 'Repeat password: ' >&2
      IFS= read -r -s confirmation || fail 'Test password setup cancelled.'
      printf '\n' >&2
      if [[ "${clone_test_password}" != "${confirmation}" ]]; then
        printf '%s\n' 'Passwords do not match. Try again.' >&2
        continue
      fi
    fi
    if printf '%s\n' "${clone_test_password}" | run_clone_password_helper '' --validate-password; then
      return 0
    fi
    if [[ "${password_from_file}" == true || "${admin_password_stdin}" == true ]]; then
      fail 'Test password validation failed. No database changes made.'
    fi
    printf '%s\n' 'Enter a valid password to retry, or press Ctrl+C to stop.' >&2
  done
}

configure_clone_admin_password() {
  if ! printf '%s\n' "${clone_test_password}" | run_clone_password_helper "$1"; then
    unset clone_test_password
    fail 'Test password setup failed in the working copy. The target is unchanged.'
  fi
  unset clone_test_password
}

usage() {
  printf '%s\n' \
    "Usage: $0 [--env-file PATH] [--execute] [--confirm-target DATABASE] [--admin-password-stdin]" \
    '' \
    "Clone SOURCE_DATABASE_URL to TARGET_DATABASE_URL from ${clone_environment_name}." \
    'Without --execute, only read-only connection and target checks run.' \
    'With --execute, replace the target public schema with a sanitized source copy.' \
    'Business data remains unchanged; profiles, credentials, and mail settings are sanitized.' \
    'CLONE_TEST_PASSWORD in the selected environment file sets the shared test password without prompting.' \
    'Otherwise use ./clone-secret, --admin-password-stdin, or enter and confirm a hidden password.' \
    'Optionally use --confirm-target to check the resolved target database name.' \
    'Stop target Shadowcook clients before execution; unrelated schemas and clients may remain.' \
    'The target account needs CREATEDB, target CREATE, public ownership, and permission to install copied extensions.'
  if [[ "${deployment_mode}" == true ]]; then
    printf '%s\n' 'Requires Docker on Linux. Execution uses the bundled password helper in a temporary Node.js container.'
  else
    printf '%s\n' 'Requires host PostgreSQL client tools and installed workspace dependencies for execution.'
  fi
}

write_clone_sql() {
  local directory="$1"
  cat > "${directory}/sanitize.sql" <<'CLONE_SANITIZE_SQL'
-- Executed only in the disposable working database, in one transaction.
SET search_path = public, pg_catalog;
SET timezone = 'UTC';

CREATE TEMP TABLE clone_cleared_table (table_name text PRIMARY KEY);
INSERT INTO clone_cleared_table VALUES
  ('user_session'), ('password_reset_token'), ('email_one_time_code'),
  ('account_email_change'), ('administrative_email_recovery'), ('pending_registration'), ('registration_rate_event'),
  ('password_login_failure'), ('user_invitation'), ('tenant_invitation'),
  ('tenant_invite'), ('api_token'), ('ai_context_grant'),
  ('oauth_authorization_code'), ('oauth_access_token'), ('oauth_refresh_token'),
  ('oauth_client_redirect_uri'), ('oauth_client'), ('recipe_share_link'),
  ('tenant_access_grant'), ('tenant_federation_key'), ('tenant_identity_key'),
  ('instance_mail_settings');

-- This policy describes known data, not a required schema version. Missing
-- tables and columns need no cleanup. Unknown objects and columns are retained.
DELETE FROM clone_cleared_table policy
WHERE NOT EXISTS (
  SELECT 1 FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
  WHERE namespace.nspname = 'public' AND relation.relname = policy.table_name
    AND relation.relkind IN ('r', 'p')
);

CREATE TEMP TABLE clone_profile_column (
  column_name text PRIMARY KEY,
  replacement text NOT NULL,
  invalid_condition text NOT NULL
);
INSERT INTO clone_profile_column VALUES
  ('display_name', '''User '' || numbered.user_number::text', 'account.display_name !~ ''^User [0-9]+$'''),
  ('email', '''user'' || numbered.user_number::text || ''@local''', 'account.email !~ ''^user[0-9]+@local$'''),
  ('first_name', 'NULL', 'account.first_name IS NOT NULL'),
  ('last_name', 'NULL', 'account.last_name IS NOT NULL'),
  ('password_hash', 'NULL', 'account.password_hash IS NOT NULL'),
  ('password_change_required', 'false', 'account.password_change_required IS DISTINCT FROM false'),
  ('password_changed_at', 'NULL', 'account.password_changed_at IS NOT NULL');
UPDATE clone_profile_column policy
SET replacement = '''User '' || numbered.user_number::text',
  invalid_condition = format('account.%I !~ ''^User [0-9]+$''', policy.column_name)
WHERE policy.column_name IN ('first_name', 'last_name') AND EXISTS (
  SELECT 1 FROM pg_attribute attribute
  WHERE attribute.attrelid = to_regclass('public.user_account')
    AND attribute.attname = policy.column_name AND attribute.attnotnull
);
DELETE FROM clone_profile_column policy
WHERE NOT EXISTS (
  SELECT 1 FROM pg_attribute attribute
  WHERE attribute.attrelid = to_regclass('public.user_account')
    AND attribute.attname = policy.column_name
    AND attribute.attnum > 0 AND NOT attribute.attisdropped AND attribute.attgenerated = ''
    -- Non-nullable password fields are overwritten by password setup in staging.
    AND (policy.replacement <> 'NULL' OR NOT attribute.attnotnull)
);

CREATE FUNCTION pg_temp.clone_fingerprint(relation regclass, omitted_columns text[])
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  result text;
BEGIN
  EXECUTE format(
    'SELECT count(*)::text || '':'' || md5(coalesce(string_agg(row_hash, '''' ORDER BY row_hash), ''''))
     FROM (SELECT md5((to_jsonb(row_value) - $1)::text) AS row_hash FROM %s row_value) rows',
    relation
  ) INTO result USING omitted_columns;
  RETURN result;
END;
$$;

CREATE TEMP TABLE clone_retained_table AS
SELECT c.oid::regclass AS relation,
  CASE c.relname
    WHEN 'user_account' THEN ARRAY(SELECT column_name FROM clone_profile_column)
    WHEN 'instance_report_settings' THEN ARRAY['recipient_email']::text[]
    ELSE ARRAY[]::text[]
  END AS omitted_columns,
  NULL::text AS fingerprint
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (SELECT 1 FROM clone_cleared_table cleared WHERE cleared.table_name = c.relname);
UPDATE clone_retained_table
SET fingerprint = pg_temp.clone_fingerprint(relation, omitted_columns);

DO $$
DECLARE
  temporary_prefix text;
  assignments text;
  ordering text;
BEGIN
  IF EXISTS (SELECT 1 FROM clone_profile_column WHERE column_name = 'email') THEN
    LOOP
      temporary_prefix := 'clone-' || gen_random_uuid()::text || '-';
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.user_account WHERE starts_with(email, temporary_prefix));
    END LOOP;
    -- First move all addresses out of the destination namespace to avoid unique
    -- collisions. Numbering uses the copied columns, with ctid as a fallback.
    EXECUTE 'UPDATE public.user_account SET email = $1 || gen_random_uuid()::text || ''@local'''
      USING temporary_prefix;
  END IF;
  SELECT string_agg(format('%I = %s', column_name, replacement), ', ' ORDER BY column_name)
    INTO assignments FROM clone_profile_column;
  IF assignments IS NOT NULL THEN
    SELECT string_agg(format('%I', attname), ', ' ORDER BY CASE attname WHEN 'created_at' THEN 1 ELSE 2 END)
      INTO ordering FROM pg_attribute
      WHERE attrelid = to_regclass('public.user_account') AND attname IN ('created_at', 'id')
        AND attnum > 0 AND NOT attisdropped;
    EXECUTE format(
      'WITH numbered AS MATERIALIZED (
         SELECT tableoid AS row_table, ctid AS row_location,
           row_number() OVER (ORDER BY %s) AS user_number FROM public.user_account
       ) UPDATE public.user_account account SET %s FROM numbered
         WHERE account.tableoid = numbered.row_table AND account.ctid = numbered.row_location',
      coalesce(ordering, 'tableoid, ctid'), assignments
    );
  END IF;
END;
$$;

-- DELETE without CASCADE: unrecognized dependencies must never silently erase
-- retained business data. Deferred constraints are checked when this commits.
DO $$
DECLARE
  cleared record;
  recipient_required boolean;
BEGIN
  SET CONSTRAINTS ALL DEFERRED;
  FOR cleared IN SELECT table_name FROM clone_cleared_table LOOP
    EXECUTE format('DELETE FROM public.%I', cleared.table_name);
  END LOOP;
  SELECT attnotnull INTO recipient_required
    FROM pg_attribute WHERE attrelid = to_regclass('public.instance_report_settings')
      AND attname = 'recipient_email' AND attnum > 0 AND NOT attisdropped AND attgenerated = '';
  IF FOUND THEN
    EXECUTE 'UPDATE public.instance_report_settings SET recipient_email = '
      || CASE WHEN recipient_required THEN quote_literal('reports@local') ELSE 'NULL' END;
  END IF;
END;
$$;

DO $$
DECLARE
  retained record;
  cleared record;
  remaining bigint;
  invalid_profile text;
BEGIN
  FOR retained IN SELECT * FROM clone_retained_table LOOP
    IF retained.fingerprint IS DISTINCT FROM
      pg_temp.clone_fingerprint(retained.relation, retained.omitted_columns) THEN
      RAISE EXCEPTION 'Business data changed in %; refusing to publish the copy.', retained.relation;
    END IF;
  END LOOP;
  FOR cleared IN SELECT table_name FROM clone_cleared_table LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', cleared.table_name) INTO remaining;
    IF remaining <> 0 THEN
      RAISE EXCEPTION 'Operational credentials or delivery settings remain in %.', cleared.table_name;
    END IF;
  END LOOP;
  SELECT string_agg('(' || invalid_condition || ')', ' OR ') INTO invalid_profile FROM clone_profile_column;
  IF invalid_profile IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.user_account account WHERE ' || invalid_profile INTO remaining;
    IF remaining <> 0 THEN
      RAISE EXCEPTION 'Profile sanitization is incomplete.';
    END IF;
  END IF;
END;
$$;
CLONE_SANITIZE_SQL
  cat > "${directory}/replace-schema.sql" <<'CLONE_REPLACE_SCHEMA_SQL'
-- Run in the same transaction as the restore. PostgreSQL itself resolves the
-- cascade; do not try to approximate its deletion rules with a dependency walk.
SET search_path = pg_catalog;
SET timezone = 'UTC';
SET lock_timeout = '10s';
SELECT pg_advisory_xact_lock(hashtext('shadowcook-clone-public'));

CREATE TEMP TABLE clone_protected_schema ON COMMIT DROP AS
SELECT oid FROM pg_namespace
WHERE nspname <> 'public' AND nspname <> 'information_schema' AND nspname !~ '^pg_';

-- Namespace members also own objects without a namespace of their own: view
-- rules, defaults, constraints, triggers, indexes, and extension members. Follow
-- ownership dependencies only, never normal references into public. Match whole
-- object IDs so dependencies of individual columns are protected as well.
CREATE TEMP TABLE clone_protected_dependency ON COMMIT DROP AS
WITH RECURSIVE protected_object (classid, objid) AS (
  SELECT 'pg_namespace'::regclass::oid, oid FROM clone_protected_schema
  UNION
  SELECT dependency.classid, dependency.objid
  FROM pg_depend dependency
  JOIN protected_object parent
    ON parent.classid = dependency.refclassid AND parent.objid = dependency.refobjid
  WHERE parent.classid = 'pg_namespace'::regclass
    OR dependency.deptype IN ('a', 'i', 'e', 'P', 'S')
)
SELECT dependency.*,
  pg_describe_object(dependency.classid, dependency.objid, dependency.objsubid) AS description
FROM pg_depend dependency
JOIN protected_object protected
  ON protected.classid = dependency.classid AND protected.objid = dependency.objid;

DROP SCHEMA public CASCADE;

CREATE SCHEMA public;
CLONE_REPLACE_SCHEMA_SQL
  cat > "${directory}/verify-schemas.sql" <<'CLONE_VERIFY_SCHEMAS_SQL'
-- Validate the protected objects after the cascade and import, before commit.
DO $$
DECLARE
  removed_object text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM clone_protected_schema protected
    WHERE NOT EXISTS (SELECT 1 FROM pg_namespace WHERE oid = protected.oid)
  ) THEN
    RAISE EXCEPTION 'Replacing public would remove another schema; refusing to publish the copy.';
  END IF;
  SELECT protected.description INTO removed_object
  FROM clone_protected_dependency protected
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_depend current_dependency
    WHERE current_dependency.classid = protected.classid
      AND current_dependency.objid = protected.objid
      AND current_dependency.objsubid = protected.objsubid
      AND current_dependency.refclassid = protected.refclassid
      AND current_dependency.refobjid = protected.refobjid
      AND current_dependency.refobjsubid = protected.refobjsubid
      AND current_dependency.deptype = protected.deptype
  )
  LIMIT 1;
  IF removed_object IS NOT NULL THEN
    RAISE EXCEPTION 'Replacing public would damage an object in another schema: %. Refusing to publish the copy.', removed_object;
  END IF;
END;
$$;
CLONE_VERIFY_SCHEMAS_SQL
}

# Tests load the embedded SQL directly without running the clone workflow.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  return
fi

set -euo pipefail
umask 077
shopt -s extglob
export TZ=UTC

script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

clone_api_directory="${script_directory}/../apps/api"
clone_environment_name=.env.clone
deployment_mode=true
# The repository entry point uses the workspace runtime. A copied script uses Docker.
if ! declare -F write_packaged_clone_helper >/dev/null &&
    [[ "${script_directory}" == */scripts && -f "${clone_api_directory}/src/clone-database-administrator.ts" ]]; then
  clone_environment_name=.env.db-clone
  deployment_mode=false
fi

environment_file="${PWD}/${clone_environment_name}"
execute=false
admin_password_stdin=false
confirmed_target=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      [[ $# -ge 2 && -n "$2" ]] || fail 'Missing value for --env-file.'
      environment_file="$2"
      shift 2
      ;;
    --execute)
      execute=true
      shift
      ;;
    --confirm-target)
      [[ $# -ge 2 && -n "$2" ]] || fail 'Missing database name for --confirm-target.'
      confirmed_target="$2"
      shift 2
      ;;
    --admin-password-stdin)
      admin_password_stdin=true
      shift
      ;;
    --help | -h)
      usage
      exit 0
      ;;
    *) fail "Unknown argument: $1. Use --help for usage." ;;
  esac
done

[[ -f "${environment_file}" && -r "${environment_file}" ]] || fail 'The selected clone environment file is not readable.'
source_url=$(read_environment_value SOURCE_DATABASE_URL)
target_url=$(read_environment_value TARGET_DATABASE_URL)
validate_clone_url "${source_url}"
validate_clone_url "${target_url}"
[[ "${source_url}" != "${target_url}" ]] || fail 'Source and target must be different databases.'
initialize_clone_tools

# Database OID and server start time also detect different users, DNS names, and
# URL encodings that refer to the same running database, without source writes.
identity_sql='SELECT oid::text || chr(9) || extract(epoch FROM pg_postmaster_start_time())::text || chr(9) || datname FROM pg_database WHERE datname = current_database()'
source_identity=$(clone_query "${source_url}" "${identity_sql}")
target_identity=$(clone_query "${target_url}" "${identity_sql}")
[[ -n "${source_identity}" && -n "${target_identity}" ]] || fail 'Cannot identify both databases.'
[[ "${source_identity}" != "${target_identity}" ]] || fail 'Source and target resolve to the same database.'
show_clone_identity Source "${source_url}" "${source_identity}"
show_clone_identity Target "${target_url}" "${target_identity}"
read_clone_extensions
check_clone_target
printf '[%s] Source and target checks passed.\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [[ "${execute}" != true ]]; then
  printf '%s\n' 'No database changes made. Use --execute to clone; the target public schema will be replaced.'
  exit 0
fi
printf '%s\n' 'Back up the target before proceeding. Its public schema will be replaced.' >&2
if [[ -n "${confirmed_target}" && "${confirmed_target}" != "${target_identity#*$'\t'*$'\t'}" ]]; then
  fail 'Target confirmation did not match the database name.'
fi
check_clone_admin_requirements
read_clone_test_password

work_directory=$(mktemp -d "${TMPDIR:-/tmp}/shadowcook-clone.XXXXXXXXXX")
work_directory=$(cd -- "${work_directory}" && pwd)
stage_name="shadowcook_clone_$(date -u +%Y%m%d%H%M%S)_${work_directory##*.}"
stage_url=$(clone_database_url "${target_url}" "${stage_name}")
stage_created=false
# EXIT traps can run while a failed shell function's stderr is still redirected.
# Keep the operator's original stderr independent of dump and tool-log redirects.
exec {clone_diagnostics_fd}>&2
clone_phase='preparing the working database'
cleanup() {
  local result=$?
  trap - EXIT
  if [[ "${stage_created}" == true ]]; then
    if ! clone_tool "${target_url}" dropdb --if-exists -- "${stage_name}" >> "${work_directory}/tools.log" 2>&1; then
      printf '[%s] Could not remove temporary database %s. Remove it manually.\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${stage_name}" >&"${clone_diagnostics_fd}"
      result=1
    fi
  fi
  if [[ "${result}" != 0 ]]; then
    # Dumps can include all production content. Keep diagnostics, remove dumps.
    rm -f -- "${work_directory}/source.dump" "${work_directory}/sanitized.dump" \
      "${work_directory}/restore.sql" "${work_directory}/sanitize.sql" \
      "${work_directory}/replace-schema.sql" "${work_directory}/verify-schemas.sql"
    printf '[%s] Clone failed during %s (exit code %s). Details: %s/tools.log\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${clone_phase}" "${result}" "${work_directory}" >&"${clone_diagnostics_fd}"
  else
    rm -rf -- "${work_directory}"
  fi
  exit "${result}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

clone_phase='preparing embedded SQL'
write_clone_sql "${work_directory}"

printf '[%s] Exporting source and preparing isolated working database.\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
clone_phase='exporting the source schema'
clone_tool "${source_url}" pg_dump --format=custom --schema=public "${clone_extension_options[@]}" --strict-names \
  > "${work_directory}/source.dump" 2> "${work_directory}/tools.log"
clone_phase='creating the working database'
clone_tool "${target_url}" createdb --template=template0 -- "${stage_name}" >> "${work_directory}/tools.log" 2>&1
stage_created=true
clone_phase='restoring the working database'
clone_tool "${stage_url}" pg_restore --single-transaction --exit-on-error --clean --if-exists --no-owner --no-acl \
  < "${work_directory}/source.dump" >> "${work_directory}/tools.log" 2>&1

printf '[%s] Sanitizing profiles, credentials, and delivery settings; validating business data.\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
clone_phase='sanitizing and validating the working copy'
clone_tool "${stage_url}" psql --single-transaction --file="${work_directory}/sanitize.sql" \
  >> "${work_directory}/tools.log" 2>&1
clone_phase='setting test passwords in the working copy'
configure_clone_admin_password "${stage_url}"
clone_phase='exporting the sanitized copy'
clone_tool "${stage_url}" pg_dump --format=custom --schema=public "${clone_extension_options[@]}" --strict-names \
  > "${work_directory}/sanitized.dump" 2>> "${work_directory}/tools.log"

# Render first: archive errors must occur before the target transaction starts.
clone_phase='preparing the target import'
clone_tool '' pg_restore --clean --if-exists --no-owner --no-acl --file=- \
  < "${work_directory}/sanitized.dump" > "${work_directory}/restore.sql" 2>> "${work_directory}/tools.log"
clone_phase='rechecking the target'
check_clone_target
[[ "$(clone_query "${target_url}" "${identity_sql}")" == "${target_identity}" ]] \
  || fail 'The target identity changed while preparing the copy.'
printf '[%s] Replacing the target public schema in one transaction.\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
clone_phase='replacing the target public schema'
# Guard the actual cascade in this transaction, including dependencies created
# after preflight. Any damage outside public rolls back the entire publication.
clone_tool "${target_url}" psql --single-transaction \
  --file="${work_directory}/replace-schema.sql" \
  --file="${work_directory}/restore.sql" \
  --file="${work_directory}/verify-schemas.sql" >> "${work_directory}/tools.log" 2>&1
printf '[%s] Clone complete. Copy media separately before starting the target.\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
