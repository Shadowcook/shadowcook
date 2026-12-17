# Production promotion

The manual **Promote to Production** workflow runs from main and promotes the exact
Git tree of a tested source ref, not the current main HEAD. It creates a temporary
helper commit with the current production commit as its only parent, opens a PR,
squash-merges it, verifies the resulting tree and parent, and tags the result.

## One-time administrator setup

1. Create a private GitHub App installed only on this repository. Disable webhooks.
   Grant repository Contents, Pull requests, Commit statuses and Workflows read/write,
   and Metadata read. Do not grant Administration write.
2. Create the production environment with the Release Maintainers team (and any
   intended administrators) as required reviewers, permit self-review if needed,
   restrict deployment to main only, and disable administrative bypass of the
   environment approval if available. Set `RELEASE_APP_ID` to the numeric App ID
   used to verify the commit status source. Optionally set `RELEASE_APP_CLIENT_ID`
   to the Client ID shown in the GitHub App settings. Token creation prefers
   the Client ID and falls back to the numeric App ID. Add the App's private key
   as the `RELEASE_APP_PRIVATE_KEY` environment secret.
3. Add the app to Protected Release Branches as a pull-request-only bypass actor.
4. Create a separate active branch ruleset named **Production snapshot guard**,
   targeting only production, with an empty bypass list. Require the status check
   shadowcook/production-snapshot from the release app and require branches to
   be up to date before merging. Do not put this rule in a bypassable ruleset.
   The administrator must verify the empty bypass list in GitHub; read-only
   ruleset API callers cannot always see it. If GitHub requires a previously
   reported status to select it, seed the status on a disposable test commit
   using the app, not by merging to production.
5. Protect changes to the workflow and promotion script on main against
   unauthorized review/merge; the environment approval alone does not establish
   trust in code already merged to main. Consider protecting final version tags
   with a separate ruleset limiting creation and preventing changes/deletions.

## Operation

Run the workflow from main, enter the tested ref and the final numeric version,
and review the pending environment deployment. Keep **Dry run** enabled for the
first run. It authenticates, checks the ruleset, resolves the ref and version,
checks remote ref availability, creates and verifies a local helper commit,
and prints the planned diff and job summary. It never pushes a branch, creates
a PR, posts a commit status, merges, or creates a tag. Both modes require the
production environment approval. The dry run does not exercise write or merge
permissions. Disable Dry run explicitly only for an authorized real release.
The script also defaults to dry run when DRY_RUN is unset.

The source must be reachable
from main, and package.json must match the requested version. The final tag
points to the production squash commit. The workflow does not deploy servers,
run migrations, or create a GitHub Release object.

If a run fails after creating the helper, inspect the PR, helper branch, actual
production HEAD and final tag before retrying. Never blindly delete or move a
release tag. If the merge succeeded but tagging failed, verify the exact parent
and tree before completing the tag manually. The workflow has not yet been
integration-tested. Validate the ruleset and app permissions in a disposable
repository before enabling production promotion.
