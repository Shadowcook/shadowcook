"""Publish an immutable version and reconcile the mutable deployment alias."""

import fnmatch
import html
import json
import os
import sys
import tempfile
from pathlib import Path

from github import GitHub
from package import (
    DIGEST, MAX_ARCHIVE, SHA, VERSION, PublicationError, archive_name, artifact,
    describe, digest, require, resolve_source, snapshot_version, sums, validate_archive, validate_ref, version_order,
)

ALIAS = "deployment-latest"
LATEST_ARCHIVE = "shadowcook-deployment-latest.tar.gz"
CHECKSUM = "SHA256SUMS"
MARKER = "<!-- shadowcook-deployment-v1 "
ASSET_MARKER = "shadowcook-deployment-v1"


def tag_for(version):
    return f"deployment-v{version}"


def annotation(tag, sha):
    return f"Shadowcook deployment publisher v1\nTag: {tag}\nSource: {sha}"


def metadata_valid(meta):
    require(isinstance(meta, dict) and set(meta) == {"version", "sha", "size", "digest"}
            and isinstance(meta["version"], str) and VERSION.fullmatch(meta["version"])
            and isinstance(meta["sha"], str) and SHA.fullmatch(meta["sha"])
            and isinstance(meta["digest"], str) and DIGEST.fullmatch(meta["digest"])
            and type(meta["size"]) is int and 0 < meta["size"] <= MAX_ARCHIVE,
            "Release has invalid deployment provenance.")
    return meta


def read_notes(release):
    lines = (release.get("body") or "").splitlines()
    markers = [line for line in lines if line.startswith(MARKER) and line.endswith(" -->")]
    require(len(markers) == 1, f"Release {release['tag_name']} lacks unambiguous publisher notes. See the recovery guide.")
    state = json.loads(markers[0][len(MARKER):-4])
    require(isinstance(state, dict) and set(state) in ({"current"}, {"current", "pending", "committed"}),
            "Unknown deployment release state. See the recovery guide.")
    metadata_valid(state["current"])
    if "pending" in state:
        metadata_valid(state["pending"])
        require(type(state["committed"]) is bool
                and version_order(state["current"]["version"]) <= version_order(state["pending"]["version"]),
                "Invalid alias transaction state.")
    return state


def asset_label(meta, kind):
    return f"{ASSET_MARKER} {meta['version']} {meta['digest']} {kind}"


def package_files(meta, archive, alias=False):
    name = LATEST_ARCHIVE if alias else archive_name(meta["version"])
    return {name: archive, CHECKSUM: sums(archive, name)}


class Publisher:
    def __init__(self, github, metadata, archive, resume, summary):
        self.github = github
        self.meta = metadata
        self.archive = archive
        self.resume = resume
        self.summary = summary
        self.tag = tag_for(metadata["version"])
        self.versioned = None
        self.alias = None
        self.anchor = None
        self.public = False
        self.verified = {}

    def notes(self, state, alias=False):
        meta = state["pending"] if state.get("committed") else state["current"]
        version = meta["version"]
        sha = meta["sha"]
        body = [
            f"Shadowcook Docker self-hosting package {version}.",
            f"Source commit: [{sha}]({self.github.root}/commit/{sha})",
            f"Archive SHA-256: `{meta['digest']}`",
        ]
        if alias:
            body.extend([
                f"Versioned package and matching source: {self.github.root}/releases/tag/{tag_for(version)}",
                "GitHub’s generated source archives on this alias use the permanent anchor tag. "
                "For matching source, use the versioned release or its tag.",
            ])
        if "pending" in state:
            body.append("Alias asset update in progress. Use the versioned release if the alias checksum fails.")
        return "\n\n".join(body) + "\n\n" + MARKER + json.dumps(state, sort_keys=True) + " -->"

    def update_release(self, release, *, state=None, alias=False, publish=False):
        payload = {"make_latest": "false"}
        if state is not None:
            payload["body"] = self.notes(state, alias)
        if publish:
            payload["draft"] = False
        updated = self.github.write("PATCH", f"/releases/{release['id']}", payload)
        require(updated["id"] == release["id"] and updated["tag_name"] == release["tag_name"]
                and (state is None or updated["body"] == payload["body"])
                and (not publish or not updated["draft"]), "Could not verify release update.")
        return updated

    def create_release(self, tag, state, alias=False):
        sha, _ = self.github.tag(tag)
        expected_sha = self.anchor if alias else state["current"]["sha"]
        require(sha and sha == expected_sha, f"Refusing to create a release without the verified tag {tag}.")
        payload = {
            "tag_name": tag, "target_commitish": sha, "name": "Shadowcook Deployment – Latest" if alias else
            f"Shadowcook Deployment {state['current']['version']}", "body": self.notes(state, alias),
            "draft": True, "prerelease": False, "make_latest": "false",
        }
        release = self.github.write("POST", "/releases", payload)
        require(release["tag_name"] == tag and release["draft"] and release["body"] == payload["body"],
                f"Could not verify draft for {tag}.")
        return release

    def assets(self, release):
        items = self.github.assets(release)
        assets = {asset["name"]: asset for asset in items}
        require(len(items) == len(assets), "Duplicate release asset names.")
        return assets

    def verify_asset(self, asset, expected):
        require(asset["state"] == "uploaded" and asset["size"] == len(expected)
                and self.github.download(asset) == expected,
                f"Asset {asset['name']} differs from the verified package.")

    def upload_asset(self, release, name, meta, kind, expected):
        label = asset_label(meta, kind)
        uploaded = self.github.upload(release, name, label, expected)
        require(uploaded["name"] == name and uploaded["label"] == label, f"Unexpected upload response for {name}.")
        self.verify_asset(uploaded, expected)
        return uploaded

    def known_archive(self, meta):
        recorded, archive = self.verified[tag_for(meta["version"])]
        require(recorded == meta, f"Conflicting release metadata for {tag_for(meta['version'])}.")
        return archive

    def verified_version(self, release, meta):
        tag = tag_for(meta["version"])
        if tag in self.verified:
            return self.known_archive(meta)
        require(release and not release["draft"] and not release["prerelease"]
                and release["name"] == f"Shadowcook Deployment {meta['version']}"
                and read_notes(release) == {"current": meta}
                and release["body"] == self.notes({"current": meta})
                and self.github.tag(tag)[0] == meta["sha"], f"Published {tag} has conflicting provenance.")
        name = archive_name(meta["version"])
        assets = self.assets(release)
        require(set(assets) == {name, CHECKSUM}, f"Unexpected asset set on {tag}.")
        require(assets[name]["state"] == "uploaded" and assets[name]["size"] == meta["size"],
                f"Invalid archive asset metadata for {tag}.")
        archive = self.github.download(assets[name])
        require(describe(meta["version"], meta["sha"], archive) == meta, f"Archive digest differs on {tag}.")
        self.verify_asset(assets[CHECKSUM], sums(archive, name))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / name
            path.write_bytes(archive)
            validate_archive(path, meta["version"])
        self.verified[tag] = (meta, archive)
        return archive

    def settings(self, publishing, missing_tags):
        settings = self.github.get("/immutable-releases", missing=True, optional_permission=not publishing)
        require(settings is None or settings.get("enabled") is False,
                "Repository-wide immutable releases prevent a mutable deployment alias. Contact a repository administrator.")
        if not publishing and settings is None:
            print("The read-only token cannot confirm repository-wide immutability when GitHub returns 404.")
        if missing_tags:
            for rule in self.github.pages("/rulesets?includes_parents=true"):
                if rule.get("target") != "tag" or rule.get("enforcement") != "active":
                    continue
                # Ruleset URLs may belong to a parent organization.
                path = rule["_links"]["self"]["href"]
                require(path.startswith("https://api.github.com/"), "Unexpected GitHub ruleset API URL.")
                detail = self.github.request("GET", path)
                if not any(item["type"] == "creation" for item in detail.get("rules", [])):
                    continue
                def matches(pattern, name):
                    return pattern == "~ALL" or fnmatch.fnmatchcase(f"refs/tags/{name}", pattern)

                condition = detail.get("conditions", {}).get("ref_name", {})
                blocked = [name for name in missing_tags
                           if any(matches(pattern, name) for pattern in condition.get("include", ["~ALL"]))
                           and not any(matches(pattern, name) for pattern in condition.get("exclude", []))]
                app_id = os.environ.get("RELEASE_APP_ID", "")
                bypasses = detail.get("bypass_actors")
                bypass = any(item["actor_type"] == "Integration" and str(item["actor_id"]) == app_id
                             and item["bypass_mode"] == "always" for item in (bypasses or []))
                if blocked and not bypass:
                    message = f"Tag creation ruleset {rule['id']} applies to {', '.join(blocked)}."
                    if publishing:
                        raise PublicationError(message + " The release App bypass could not be verified.")
                    print(message + " Confirm the release App is authorized before publishing.")

    def preflight(self, publishing):
        repo = self.github.get()
        require(repo["full_name"].lower() == self.github.repository.lower() and not repo["archived"]
                and not repo.get("disabled"), "Repository is unavailable or archived.")
        self.public = not repo["private"]
        releases = {}
        for release in self.github.pages("/releases"):
            tag = release["tag_name"]
            if tag != ALIAS and not tag.startswith("deployment-v"):
                continue
            require(tag not in releases, f"Multiple releases for {tag}.")
            releases[tag] = release
            if tag != ALIAS:
                require(VERSION.fullmatch(tag.removeprefix("deployment-v")), f"Unrecognized deployment tag {tag}.")
                if not release["draft"]:
                    require(version_order(tag.removeprefix("deployment-v")) <= version_order(self.meta["version"]),
                            f"Refusing deployment downgrade below published {tag}.")
        self.versioned = releases.get(self.tag)
        self.alias = releases.get(ALIAS)
        tagged_sha, _ = self.github.tag(self.tag)
        self.anchor, anchor_message = self.github.tag(ALIAS)
        self.settings(publishing, [name for name, sha in ((self.tag, tagged_sha), (ALIAS, self.anchor)) if sha is None])
        if tagged_sha:
            require(tagged_sha == self.meta["sha"], f"Conflicting source on tag {self.tag}.")
            require(self.resume, f"{self.tag} already exists. Use resume only to recover this source.")
        require(not self.versioned or tagged_sha, f"Release {self.tag} has no matching tag.")
        if self.versioned:
            state = read_notes(self.versioned)
            recorded = state["current"]
            require(state == {"current": recorded} and recorded["version"] == self.meta["version"]
                    and recorded["sha"] == self.meta["sha"] and not self.versioned["prerelease"]
                    and self.versioned["body"] == self.notes(state), f"Conflicting provenance on {self.tag}.")
            if not self.versioned["draft"]:
                self.verified_version(self.versioned, recorded)
                self.summary["Versioned release"] = "Already published and verified through the GitHub API."
            else:
                self.inspect_draft(self.versioned, recorded)
        require(not self.alias or self.anchor, "Alias release has no anchor tag.")
        if self.anchor:
            require(anchor_message == annotation(ALIAS, self.anchor), "Unrecognized deployment alias anchor tag.")
        if not self.alias:
            require(not self.anchor or (self.resume and self.anchor == self.meta["sha"]),
                    "Orphaned alias tag requires explicit resume mode from the anchor source SHA.")
            return
        require(self.alias.get("immutable") is False and not self.alias["prerelease"]
                and self.alias["name"] == "Shadowcook Deployment – Latest",
                "The deployment alias must be a mutable stable release.")
        state = read_notes(self.alias)
        require(self.alias["body"] == self.notes(state, alias=True), "Alias notes have unrecognized provenance.")
        current = state["current"]
        target = state.get("pending", current)
        require(version_order(target["version"]) <= version_order(self.meta["version"]),
                "Refusing deployment alias downgrade.")
        if self.alias["draft"] or "pending" in state:
            require(self.resume and target["version"] == self.meta["version"] and target["sha"] == self.meta["sha"],
                    f"Recover interrupted alias publication first using ref={target['sha']}, dry_run=false, resume=true.")
        elif current["version"] == self.meta["version"]:
            require(self.resume, "Equal alias version requires explicit resume mode.")
        for meta in (current, target) if current != target else (current,):
            self.verified_version(releases.get(tag_for(meta["version"])), meta)
        if self.alias["draft"]:
            self.inspect_draft(self.alias, current, alias=True)
        elif "pending" in state:
            self.inspect_alias(self.alias, state)
        else:
            present = self.inspect_alias(self.alias, state)
            require(self.resume or len(present) == 2, "Alias canonical assets are missing. Resume to repair before publishing.")

    def inspect_draft(self, release, meta, alias=False):
        name = LATEST_ARCHIVE if alias else archive_name(meta["version"])
        assets = self.assets(release)
        require(set(assets) <= {name, CHECKSUM}, f"Unexpected assets on draft {release['tag_name']}.")
        archive = None
        for filename, asset in assets.items():
            kind = "archive" if filename == name else "checksum"
            if asset["state"] == "starter" and asset["size"] == 0:
                require(asset["label"] in ("", None, asset_label(meta, kind)),
                        f"Unknown incomplete upload on draft {release['tag_name']}.")
                continue
            require(asset["label"] == asset_label(meta, kind) and asset["state"] == "uploaded",
                    f"Unknown asset on draft {release['tag_name']}.")
            if filename == name:
                require(asset["size"] == meta["size"], "Draft archive size differs from release notes.")
                archive = self.github.download(asset)
                require(describe(meta["version"], meta["sha"], archive) == meta, "Draft archive digest differs.")
                with tempfile.TemporaryDirectory() as directory:
                    path = Path(directory) / name
                    path.write_bytes(archive)
                    validate_archive(path, meta["version"])
        if CHECKSUM in assets and assets[CHECKSUM]["state"] == "uploaded":
            require(archive is not None, "Found a draft checksum without its verified archive.")
            self.verify_asset(assets[CHECKSUM], sums(archive, name))
        return assets, archive

    def finish_draft(self, release, meta, archive, alias=False):
        assets, uploaded = self.inspect_draft(release, meta, alias)
        if uploaded is not None:
            require(not alias or uploaded == archive, "Alias draft archive differs from versioned bytes.")
            archive = uploaded
        elif not alias:
            rebuilt = describe(meta["version"], meta["sha"], archive)
            if rebuilt != meta:
                for asset in assets.values():
                    self.github.delete(asset)
                assets = {}
                meta = rebuilt
                release = self.update_release(release, state={"current": meta})
        files = package_files(meta, archive, alias)
        for filename, data in files.items():
            asset = assets.get(filename)
            if asset and asset["state"] == "starter":
                self.github.delete(asset)
                asset = None
            if not asset:
                asset = self.upload_asset(release, filename, meta, "checksum" if filename == CHECKSUM else "archive", data)
            self.verify_asset(asset, data)
        require(set(self.assets(release)) == set(files), "Draft contains unexpected assets after upload.")
        return self.update_release(release, publish=True), meta, archive

    def publish_version(self):
        release = self.versioned
        if not release:
            if self.github.tag(self.tag)[0] is None:
                self.github.create_tag(self.tag, self.meta["sha"], annotation(self.tag, self.meta["sha"]))
            release = self.create_release(self.tag, {"current": self.meta})
        if release["draft"]:
            release, _, _ = self.finish_draft(release, read_notes(release)["current"], self.archive)
        meta = read_notes(release)["current"]
        archive = self.verified_version(release, meta)
        self.summary["Versioned release"] = "Published and verified through the GitHub API."
        if self.public:
            self.github.verify_public(self.tag, package_files(meta, archive))
            self.summary["Versioned release"] = "Published and verified through the public download URLs."
        return meta, archive

    def transaction_names(self, state, filename):
        target = state["pending"]
        kind = "checksum" if filename == CHECKSUM else "archive"
        suffix = f"{target['version']}-{target['digest']}-{kind}"
        return f"deployment-stage-{suffix}", f"deployment-backup-{suffix}"

    def inspect_alias(self, release, state):
        """Recognize only canonical and journal-owned assets, verifying their bytes."""
        current = state["current"]
        target = state.get("pending", current)
        base_files = package_files(current, self.known_archive(current), alias=True)
        target_files = package_files(target, self.known_archive(target), alias=True)
        choices = {}
        for filename in base_files:
            kind = "checksum" if filename == CHECKSUM else "archive"
            base = (asset_label(current, kind), base_files[filename])
            next_asset = (asset_label(target, kind), target_files[filename])
            choices[filename] = [base, next_asset]
            if "pending" in state:
                stage, backup = self.transaction_names(state, filename)
                choices[stage] = [next_asset]
                choices[backup] = [base]
        assets = self.assets(release)
        for name, asset in assets.items():
            require(name in choices, f"Unknown alias asset {name!r}. Follow the manual recovery guide.")
            if name.startswith("deployment-stage-") and asset["state"] == "starter" and asset["size"] == 0:
                require(asset["label"] in ("", None, choices[name][0][0]), f"Unknown staged asset {name!r}.")
                continue
            matching = [data for label, data in choices[name] if asset["label"] == label]
            require(matching, f"Unknown provenance on alias asset {name!r}. Follow the manual recovery guide.")
            self.verify_asset(asset, matching[0])
        return assets

    def verify_alias_canonical(self, release, state, meta, files):
        assets = self.inspect_alias(release, state)
        for filename in files:
            kind = "checksum" if filename == CHECKSUM else "archive"
            require(filename in assets and assets[filename]["label"] == asset_label(meta, kind),
                    f"Alias canonical {filename} is missing or stale.")
        if self.public:
            self.github.verify_public(ALIAS, files)
        return assets

    def move(self, asset, name):
        renamed = self.github.rename(asset, name)
        require(renamed["id"] == asset["id"] and renamed["name"] == name and renamed["label"] == asset["label"],
                f"Could not verify alias asset rename to {name}.")

    def clean_transaction(self, release, state, assets):
        for filename in (LATEST_ARCHIVE, CHECKSUM):
            for name in self.transaction_names(state, filename):
                if name in assets:
                    self.github.delete(assets[name])

    def rollback(self, release, state):
        # A failed PATCH may have committed on GitHub despite a lost response.
        release = self.github.get(f"/releases/{release['id']}")
        observed = read_notes(release)
        if observed.get("committed") or "pending" not in observed:
            return
        require(observed == state, "Alias journal changed during publication.")
        assets = self.inspect_alias(release, state)
        current = state["current"]
        target = state["pending"]
        files = package_files(current, self.known_archive(current), alias=True)
        for filename, data in files.items():
            kind = "checksum" if filename == CHECKSUM else "archive"
            stage, backup = self.transaction_names(state, filename)
            canonical = assets.get(filename)
            if canonical and canonical["label"] == asset_label(current, kind):
                continue
            if canonical:
                require(stage not in assets and canonical["label"] == asset_label(target, kind),
                        f"Cannot determine rollback destination for {filename}.")
                self.move(canonical, stage)
            if backup in assets:
                self.move(assets[backup], filename)
            else:
                self.upload_asset(release, filename, current, kind, data)
        assets = self.verify_alias_canonical(release, state, current, files)
        self.clean_transaction(release, state, assets)
        self.update_release(release, state={"current": current}, alias=True)
        print(f"Restored alias version {current['version']} after promotion failed.")

    def promote_alias(self, release, state, meta, files):
        if "pending" not in state:
            state = {"current": state["current"], "pending": meta, "committed": False}
            release = self.update_release(release, state=state, alias=True)
        require(state["pending"] == meta, "Alias journal does not match the verified target release.")
        try:
            if not state["committed"]:
                assets = self.inspect_alias(release, state)
                promotions = []
                for filename, data in files.items():
                    kind = "checksum" if filename == CHECKSUM else "archive"
                    stage, backup = self.transaction_names(state, filename)
                    canonical = assets.get(filename)
                    if canonical and canonical["label"] == asset_label(meta, kind):
                        continue
                    require(not (canonical and backup in assets), f"Ambiguous alias backup for {filename}.")
                    staged = assets.get(stage)
                    if staged and staged["state"] == "starter":
                        self.github.delete(staged)
                        staged = None
                    if not staged:
                        staged = self.upload_asset(release, stage, meta, kind, data)
                    promotions.append((filename, backup, canonical, staged))
                for filename, backup, canonical, staged in promotions:
                    if canonical:
                        self.move(canonical, backup)
                    self.move(staged, filename)
                self.verify_alias_canonical(release, state, meta, files)
                committed = {**state, "committed": True}
                release = self.update_release(release, state=committed, alias=True)
                state = committed
            else:
                assets = self.inspect_alias(release, state)
                for filename, data in files.items():
                    kind = "checksum" if filename == CHECKSUM else "archive"
                    if filename not in assets:
                        self.upload_asset(release, filename, meta, kind, data)
            assets = self.verify_alias_canonical(release, state, meta, files)
            self.clean_transaction(release, state, assets)
            require(set(self.assets(release)) == set(files), "Alias publishing assets remain after cleanup.")
            return self.update_release(release, state={"current": meta}, alias=True)
        except PublicationError:
            if not state["committed"]:
                try:
                    self.rollback(release, state)
                except PublicationError as error:
                    print(f"Alias rollback could not finish: {error}", file=sys.stderr)
            raise

    def publish_alias(self, meta, archive):
        files = package_files(meta, archive, alias=True)
        release = self.alias
        state = {"current": meta}
        if release is None:
            if self.anchor is None:
                self.anchor = meta["sha"]
                self.github.create_tag(ALIAS, self.anchor, annotation(ALIAS, self.anchor))
            release = self.create_release(ALIAS, state, alias=True)
        if release["draft"]:
            release, _, _ = self.finish_draft(release, meta, archive, alias=True)
        else:
            observed = read_notes(release)
            assets = self.inspect_alias(release, observed)
            if observed != state or set(assets) != set(files):
                release = self.promote_alias(release, observed, meta, files)
            else:
                print("Alias already points to the requested package. No alias changes needed.")
        release = self.github.get(f"/releases/{release['id']}")
        require(not release["draft"] and release["tag_name"] == ALIAS and release.get("immutable") is False
                and read_notes(release) == state and release["body"] == self.notes(state, alias=True)
                and self.github.tag(ALIAS) == (self.anchor, annotation(ALIAS, self.anchor)),
                "Final alias metadata or anchor verification failed.")
        require(set(self.verify_alias_canonical(release, state, meta, files)) == set(files),
                "Unexpected assets on published alias.")
        self.summary["Alias update"] = "Published and verified."
        self.summary["Final verification"] = "Both canonical asset pairs and provenance verified."
        if self.public:
            self.summary["Final verification"] += " Both download URLs and checksum files verified anonymously."


def main():
    mode, *args = sys.argv[1:]
    ref = os.environ.get("SOURCE_REF", "")
    summary = {"Run mode": mode, "Build": "Not verified", "Versioned release": "Not attempted",
               "Alias update": "Not attempted", "Final verification": "Not attempted"}
    try:
        validate_ref(ref)
        summary["Requested source ref"] = f"<code>{html.escape(ref)}</code>"
        if mode == "resolve":
            sha, version = resolve_source(ref)
            print(f"Resolved {ref} to {sha}; package {version}; planned tag {tag_for(version)}.")
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                output.write(f"sha={sha}\nversion={version}\n")
            return 0
        require(mode in {"build", "check-artifact", "check", "publish"} and len(args) == 3, "Expected mode, artifact directory, source SHA and version.")
        directory, sha, version = args
        require(snapshot_version(sha) == version, "Pinned source version differs from workflow metadata.")
        archive = artifact(Path(directory), version, sha, ref, create=mode == "build")
        meta = describe(version, sha, archive)
        summary.update({"Build": "Verified", "Version": version, "Resolved source SHA": sha,
                        "Archive SHA-256": meta["digest"], "Archive bytes": str(meta["size"])})
        if mode in {"build", "check-artifact"}:
            return 0
        require(os.environ.get("GITHUB_REPOSITORY", "").lower() == "shadowcook/shadowcook",
                "Publishing workflow is restricted to Shadowcook/shadowcook.")
        require(os.environ.get("GITHUB_REF") == "refs/heads/main", "Run the trusted publishing workflow from main.")
        resume = os.environ.get("RESUME") == "true"
        github = GitHub(os.environ["GITHUB_REPOSITORY"])
        publisher = Publisher(github, meta, archive, resume, summary)
        summary.update({
            "Run mode": ("dry run" if os.environ.get("DRY_RUN") == "true" else mode)
            + (" (recovery)" if resume else ""),
            "Versioned tag": publisher.tag,
            "Versioned release URL": f"{github.root}/releases/tag/{publisher.tag}",
            "Alias release URL": f"{github.root}/releases/tag/{ALIAS}",
            "Versioned archive URL": f"{github.root}/releases/download/{publisher.tag}/{archive_name(version)}",
            "Alias archive URL": f"{github.root}/releases/download/{ALIAS}/{LATEST_ARCHIVE}",
        })
        if mode == "publish":
            require(os.environ.get("DRY_RUN") == "false", "Publish requires an explicit non-dry run.")
        publisher.preflight(publishing=mode == "publish")
        if mode == "check":
            summary["Versioned release"] = f"Read-only preflight passed. Plan: verify or create {publisher.tag} and publish its archive and checksum."
            summary["Alias update"] = f"Plan: initialize or reconcile {ALIAS} with the verified versioned archive and its alias checksum."
            summary["Final verification"] = "No remote mutation. Read-only preflight cannot prove write permissions or successful uploads."
            return 0
        summary["Versioned release"] = "Publication or verification failed."
        meta, archive = publisher.publish_version()
        summary["Published archive SHA-256"] = meta["digest"]
        summary["Published archive bytes"] = str(meta["size"])
        summary["Alias update"] = "Failed or incomplete."
        publisher.publish_alias(meta, archive)
        return 0
    except (PublicationError, OSError, ValueError, KeyError) as error:
        # Keep server response bodies and credentials out of logs.
        message = str(error) if isinstance(error, PublicationError) else f"Invalid or unavailable publication data ({type(error).__name__})."
        print(message, file=sys.stderr)
        summary["Failure"] = message
        if mode == "publish" and "Resolved source SHA" in summary:
            summary["Recovery inputs"] = f"ref={summary['Resolved source SHA']}, dry_run=false, resume=true"
        if mode == "check":
            summary["Remote changes"] = "None."
        return 1
    finally:
        if mode in {"check", "publish"} or "Failure" in summary:
            report = "### Deployment package\n\n" + "\n".join(f"- **{key}** — {value}" for key, value in summary.items()) + "\n"
            print(report)
            if os.environ.get("GITHUB_STEP_SUMMARY"):
                with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as output:
                    output.write(report)


if __name__ == "__main__":
    sys.exit(main())
