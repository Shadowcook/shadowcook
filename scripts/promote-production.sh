#!/usr/bin/env bash
# Promote an approved source snapshot via a single-commit release PR.
set -euo pipefail

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

: "${GH_TOKEN:?Missing release app token}"
: "${GITHUB_REPOSITORY:?Missing repository}"
: "${SOURCE_REF:?Missing source ref}"
: "${VERSION:?Missing release version}"
: "${RELEASE_APP_ID:?Missing numeric release app ID}"

[[ "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail 'Expected MAJOR.MINOR.PATCH.'
[[ "$RELEASE_APP_ID" =~ ^[0-9]+$ ]] || fail 'Expected numeric app ID.'
[[ "$SOURCE_REF" != -* && "$SOURCE_REF" != *$'\n'* && "$SOURCE_REF" != *$'\r'* ]] || fail 'Invalid source ref.'

DRY_RUN="${DRY_RUN:-true}"
[[ "$DRY_RUN" == true || "$DRY_RUN" == false ]] || fail 'DRY_RUN must be true or false.'

release_tag="v${VERSION}"
helper_branch="promote/${VERSION}"
status_context="shadowcook/production-snapshot"

# Require an independently enforced, strict status check before making changes.
# The separate ruleset must have no bypass actors, including the release app.
# GitHub hides bypass_actors from read-only ruleset callers. An administrator
# must verify the empty bypass list during setup; do not grant the app admin write.
rules=$(gh api "repos/${GITHUB_REPOSITORY}/rulesets" --paginate --slurp)
guard_id=$(jq -er '[.[][] | select(.name == "Production snapshot guard" and .enforcement == "active")] | if length == 1 then .[0].id else error("Missing unique active Production snapshot guard ruleset") end' <<< "$rules")
guard=$(gh api "repos/${GITHUB_REPOSITORY}/rulesets/${guard_id}")
jq -e --arg context "$status_context" --argjson app "$RELEASE_APP_ID" '
  .target == "branch" and .enforcement == "active"
  and (.conditions.ref_name.include == ["refs/heads/production"])
  and (.conditions.ref_name.exclude == [])
  and (if has("bypass_actors") then .bypass_actors == [] else true end)
  and any(.rules[]; .type == "required_status_checks"
    and .parameters.strict_required_status_checks_policy == true
    and any(.parameters.required_status_checks[]; .context == $context and .integration_id == $app))
' <<< "$guard" >/dev/null || fail 'Production snapshot guard is missing or unsafe; refusing release.'

git config user.name "Shadowcook Release Bot"
git config user.email "release-bot@shadowcook.net"
gh auth setup-git

git fetch origin --prune --tags
encoded_ref=$(jq -rn --arg ref "$SOURCE_REF" '$ref | @uri')
source_sha=$(gh api "repos/${GITHUB_REPOSITORY}/commits/${encoded_ref}" --jq .sha)
[[ "$source_sha" =~ ^[a-f0-9]{40}$ ]] || fail 'Could not resolve source commit.'
git fetch origin "$source_sha"
git merge-base --is-ancestor "$source_sha" origin/main || fail 'Source must be reachable from main.'
source_version=$(git show "${source_sha}:package.json" | jq -er .version)
[[ "$source_version" == "$VERSION" ]] || fail "Source package version is ${source_version}, not ${VERSION}."

production_sha=$(git rev-parse origin/production)
source_tree=$(git rev-parse "${source_sha}^{tree}")
production_tree=$(git rev-parse "${production_sha}^{tree}")

# Distinguish an absent ref (exit 2) from a network/authentication failure.
ensure_absent() {
  local result
  if git ls-remote --exit-code origin "$1" >/dev/null; then
    fail "Remote ref already exists: $1"
  else
    result=$?
    [[ "$result" == 2 ]] || fail "Could not check remote ref: $1"
  fi
}
ensure_absent "refs/tags/$release_tag"
ensure_absent "refs/heads/$helper_branch"
[[ "$source_tree" != "$production_tree" ]] || fail 'Production already has this snapshot.'

printf 'Source: %s (%s)\nSource tree: %s\nProduction base: %s\n' "$SOURCE_REF" "$source_sha" "$source_tree" "$production_sha"
helper_sha=$(git commit-tree "$source_tree" -p "$production_sha" \
  -m "Release $release_tag" -m "Source commit: $source_sha")
# Validate locally before either execution path can write to the repository.
[[ "$(git rev-parse "${helper_sha}^{tree}")" == "$source_tree" ]] || fail 'Unexpected helper tree.'
[[ "$(git show -s --format=%P "$helper_sha")" == "$production_sha" ]] || fail 'Unexpected helper parent.'

if [[ "$DRY_RUN" == true ]]; then
  printf 'DRY RUN: no remote branches, PRs, statuses or tags will be written.\n'
  printf 'Release tag: %s\nHelper branch: %s\nLocal helper commit: %s\n' "$release_tag" "$helper_branch" "$helper_sha"
  git diff --stat "$production_sha" "$helper_sha"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '## Dry run: %s\n\n- Source commit: `%s`\n- Production base: `%s`\n- Verified tree: `%s`\n- Local helper commit: `%s`\n- Planned helper branch: `%s`\n- No repository writes performed.\n- Merge and tag permissions were not exercised.\n' \
      "$release_tag" "$source_sha" "$production_sha" "$source_tree" "$helper_sha" "$helper_branch" >> "$GITHUB_STEP_SUMMARY"
  fi
  exit 0
fi

git push origin "$helper_sha:refs/heads/$helper_branch"

pr_url=$(gh pr create --repo "$GITHUB_REPOSITORY" --base production --head "$helper_branch" \
  --title "Release $release_tag" \
  --body "$(printf 'Promote tested snapshot to production.\n\nSource REF: %s\nSource commit: %s\nSource tree: %s\nProduction base: %s\n' "$SOURCE_REF" "$source_sha" "$source_tree" "$production_sha")")
pr_number="${pr_url##*/}"
printf 'Release PR: %s\n' "$pr_url"

git fetch origin production
[[ "$(git rev-parse origin/production)" == "$production_sha" ]] || fail 'Production changed; recreate the helper.'
[[ "$(git rev-parse "${helper_sha}^{tree}")" == "$source_tree" ]] || fail 'Unexpected helper tree.'
[[ "$(git rev-parse "${helper_sha}^")" == "$production_sha" ]] || fail 'Unexpected helper parent.'

# The strict ruleset makes the base freshness requirement server-enforced.
gh api --method POST "repos/${GITHUB_REPOSITORY}/statuses/${helper_sha}" \
  -f state=success -f context="$status_context" \
  -f description='Verified exact source tree and production parent' >/dev/null

merge_result=$(gh api --method PUT "repos/${GITHUB_REPOSITORY}/pulls/${pr_number}/merge" \
  -f merge_method=squash -f sha="$helper_sha" \
  -f commit_title="Release $release_tag" -f commit_message="Source commit: $source_sha")
[[ "$(jq -r .merged <<< "$merge_result")" == true ]] || fail 'Squash merge failed.'
release_sha=$(jq -er .sha <<< "$merge_result")

git fetch origin production
[[ "$(git rev-parse "${release_sha}^{tree}")" == "$source_tree" ]] || fail 'MERGED, but tree mismatch. No tag created.'
[[ "$(git show -s --format=%P "$release_sha")" == "$production_sha" ]] || fail 'MERGED, but parent mismatch. No tag created.'

git tag -a "$release_tag" "$release_sha" -m "Shadowcook $release_tag" -m "Source commit: $source_sha"
git push origin "refs/tags/$release_tag"
# Delete only if the helper still refers to our commit; auto-deletion is fine.
if git ls-remote --exit-code origin "refs/heads/$helper_branch" >/dev/null; then
  git push --force-with-lease="refs/heads/$helper_branch:$helper_sha" origin ":refs/heads/$helper_branch"
else
  [[ "$?" == 2 ]] || fail 'Release tagged; could not check helper cleanup.'
fi
printf 'Release %s tagged at %s\n' "$release_tag" "$release_sha"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '## Release %s\n\n- Source commit: `%s`\n- Production commit: `%s`\n- Verified tree: `%s`\n- Pull request: %s\n' \
    "$release_tag" "$source_sha" "$release_sha" "$source_tree" "$pr_url" >> "$GITHUB_STEP_SUMMARY"
fi
