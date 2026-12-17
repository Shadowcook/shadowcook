# Publishing the deployment package

Bump [the package VERSION file](../deployments/package/VERSION) in the same PR
as changes that warrant a package release. Use one stable `MAJOR.MINOR.PATCH`
value without leading zeros. Review changes in the package manifest and
validator together. Publication is a maintainer decision. Application
releases have a separate version, tag namespace and workflow.

## GitHub setup

Create the **deployment-release** environment before the first publication.
Allow deployments from the `main` branch only, add authorized maintainers as
required reviewers, enable prevention of self-review, and disallow
administrator bypass of deployment protection. Protect the workflow and
publisher on `main` through the repository's review controls. Confirm that
the GitHub plan supports the required environment protections. GitHub makes
required reviewers available on all current plans for public repositories.
Keep release credentials scoped to this environment. See
[GitHub deployment environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).

Set `RELEASE_APP_ID` to the numeric App ID used for tag ruleset checks.
Optionally set `RELEASE_APP_CLIENT_ID` to the Client ID shown in the GitHub App
settings. Token creation prefers the Client ID and falls back to the numeric App
ID. Add the App's private key as the `RELEASE_APP_PRIVATE_KEY` environment secret.
The existing release App can be reused if it is
installed for this repository and can grant **Contents: read and write** for
tags, releases and assets, and **Administration: read** for the immutable
release settings check. The workflow requests these permissions for a
short-lived token scoped to this repository. If the existing App cannot grant
these permissions, provision a dedicated App. The environment has its own
variable and secret configuration.

Check repository and organization rulesets for the two deployment tag
patterns, `deployment-v*` and `deployment-latest`. The App needs permission to
create both tags at the selected commit. The publishing preflight rejects a
matching tag creation ruleset when its App bypass cannot be verified through
the API. Have an administrator review the policy if that check fails. Other
GitHub restrictions may be enforced at the write endpoint. Preserve protection
of existing versioned tags, the alias anchor, application tags and release
branches. Review the
[GitHub ruleset API](https://docs.github.com/en/rest/repos/rules).

The alias needs mutable release assets and notes. If immutable releases are
enabled repository-wide or enforced by the organization, publication is blocked
before creating deployment tags or releases. An existing immutable alias also
blocks publication. Keep the setting as-is and escalate the distribution
decision to a repository administrator. Anonymous downloads require a public
repository. See GitHub’s
[immutable release settings API](https://docs.github.com/en/rest/repos/repos#check-if-immutable-releases-are-enabled-for-a-repository).

## Dispatch

Open **Actions → Publish Deployment Package → Run workflow** and select
`main` as the workflow branch.

- `ref` defaults to `main`. Specify a repository branch, a tag or a full commit
  SHA. The commit must be in the history of the dispatch's trusted `main`
  snapshot and contain the deployment packaging contract. Use
  `refs/heads/<name>` or `refs/tags/<name>` when names collide. A later branch
  movement cannot change the commit chosen by this run.
- `dry_run=true` resolves, builds, validates and checks visible release state
  without changing tags, releases or assets. Review the summary for the commit,
  version, archive digest and intended operations. The read-only token may
  lack access to drafts or administrative settings. A dry run cannot prove
  write permissions or successful uploads.
- `resume=false` is the normal mode. Use `resume=true` only for the exact
  version and source of a prior attempt. See [Recovery](#recovery).

For publication, dispatch again with `ref` set to the SHA from the dry-run
summary, set `dry_run=false`, and have an authorized reviewer approve the
environment job. A fresh publication creates the versioned tag and draft,
verifies both assets and publishes the release. The first publication also
creates the alias anchor and release. Subsequent publications reuse the
alias tag and release, stage new bytes, then replace the canonical asset names
and notes. Duplicate versions in normal mode and downgrades in any mode are
refused. GitHub can keep a single pending run in the workflow concurrency group.
Check the run list if several maintainers dispatch together.

Both release types appear under GitHub Releases and opt out of the
repository-wide Latest designation. The auto-generated source archives on
`deployment-latest` always refer to the first anchor commit. Follow the
versioned release link in its notes for matching package source. The alias
archive and its checksum are the public download pair. GitHub changes their
filenames in separate requests, so they can be briefly missing or out of sync.
Use the versioned release whenever you need a stable download pair.

## Recovery

Use the failed run's resolved source SHA for `ref`, with `dry_run=false` and
`resume=true`. The summary reports whether the versioned release or its public
download pair was verified. Resume can reuse a matching orphan tag, finish a
matching draft, repair the alias or report a completed run. If a versioned
archive was already uploaded, resume verifies and reuses its bytes, even if a
local rebuild has different tar timestamps.

A failed alias promotion attempts to restore the previous canonical assets and
notes before the transaction commits. The notes' HTML comment records the
prior and target version, SHA and digest and whether canonical promotion was
committed. Temporary `deployment-stage-*` and `deployment-backup-*` names
include the target version, target digest and asset kind. Resume verifies the
assets against the versioned releases before retrying promotion or completing
cleanup. The versioned download remains available during recovery.

If the workflow reports unrecognized notes or assets, pause publication and
have a repository administrator inspect the alias release body and asset list
via the GitHub REST API. Save a copy of the body and asset metadata first.

1. Find the prior and target versioned releases from the journal, or the
   versioned release referenced by the alias notes if no journal exists.
   Verify each tag's commit, archive checksum and embedded version. If the
   metadata is missing, use the failed run's summary and the verified
   versioned release to establish the intended version before making changes.
2. Quarantine an unexpected asset only after identifying its owner and
   contents. For a recognized incomplete promotion, restore the recorded
   prior assets to the canonical names from the verified backup assets or
   retain the verified staged/canonical assets for resume. The checksum for
   the alias must name `shadowcook-deployment-latest.tar.gz`.
3. Preserve the journal for resume. If the journal itself was edited or lost,
   restore the exact publisher-generated body from a saved copy or recover it
   from the verified versioned release metadata using the trusted publisher's
   notes format. Verify the canonical assets and their publisher labels
   against that body before retrying. Do not move an existing tag or overwrite
   a versioned release. Escalate a conflicting tag or versioned release to the
   repository administrators.

For local verification with workspace dependencies installed, run
`python3 -B scripts/test-publish-deployment.py`. The suite uses a fake GitHub
service and the actual packaging command.
