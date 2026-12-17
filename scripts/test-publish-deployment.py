#!/usr/bin/env python3
"""Isolated package, publisher and GitHub transport tests. No network or Docker."""

import copy
import io
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS / "deployment-release"))

from github import GitHub
from package import EXECUTABLE, FILES, PublicationError, describe, parse_version, resolve_source, sums, validate_archive
from publisher import ALIAS, CHECKSUM, LATEST_ARCHIVE, Publisher, read_notes

SHA = "a" * 40


def archive_for(version, mtime=0, extra=None):
    stream = io.BytesIO()
    root = f"shadowcook-deployment-{version}"
    with tarfile.open(fileobj=stream, mode="w:gz") as archive:
        for directory in (root, f"{root}/errors"):
            entry = tarfile.TarInfo(directory)
            entry.type = tarfile.DIRTYPE
            archive.addfile(entry)
        for name in sorted(FILES | ({extra} if extra else set())):
            data = (version + "\n").encode() if name == "VERSION" else b"fixture\n"
            entry = tarfile.TarInfo(f"{root}/{name}")
            entry.size = len(data)
            entry.mode = 0o755 if name in EXECUTABLE else 0o644
            entry.mtime = mtime
            archive.addfile(entry, io.BytesIO(data))
    return stream.getvalue()


class FakeGitHub:
    repository = "Shadowcook/shadowcook"
    root = f"https://github.com/{repository}"

    def __init__(self):
        self.releases = {}
        self.tags = {}
        self.files = {}
        self.writes = []
        self.checked = []
        self.serial = 0
        self.fail = None
        self.immutable = False
        self.release_latest = "v2.4.0"
        self.add_application()

    def add_application(self):
        self.releases[0] = {"id": 0, "tag_name": self.release_latest, "draft": False, "body": "App release"}
        self.files[0] = {}

    def next_id(self):
        self.serial += 1
        return self.serial

    def change(self, action):
        self.writes.append(action)
        if self.fail and self.fail(action):
            raise PublicationError(f"Mock failure: {action}")

    def get(self, path="", **options):
        if path == "":
            return {"full_name": self.repository, "archived": False, "private": False}
        if path == "/immutable-releases":
            return {"enabled": True} if self.immutable else None
        return copy.deepcopy(self.releases[int(path.rsplit("/", 1)[1])])

    def pages(self, path):
        return copy.deepcopy(list(self.releases.values())) if path == "/releases" else []

    def tag(self, name):
        return self.tags.get(name, (None, None))

    def create_tag(self, name, sha, annotation):
        self.change(("tag", name))
        assert name not in self.tags
        self.tags[name] = (sha, annotation)

    def write(self, method, path, data):
        if method == "POST":
            self.change(("create", data["tag_name"]))
            assert data["make_latest"] == "false" and data["draft"]
            assert data["tag_name"] in self.tags
            identifier = self.next_id()
            self.releases[identifier] = {**data, "id": identifier, "immutable": False}
            self.files[identifier] = {}
        else:
            identifier = int(path.rsplit("/", 1)[1])
            self.change(("patch", self.releases[identifier]["tag_name"], data.get("draft")))
            assert data["make_latest"] == "false"
            self.releases[identifier].update(data)
        return copy.deepcopy(self.releases[identifier])

    def assets(self, release):
        return copy.deepcopy(list(self.files[release["id"]].values()))

    def upload(self, release, name, label, data):
        self.change(("upload", release["tag_name"], name))
        items = self.files[release["id"]]
        assert all(asset["name"] != name for asset in items.values())
        identifier = self.next_id()
        asset = {"id": identifier, "name": name, "label": label, "size": len(data),
                 "data": data, "state": "uploaded", "release": release["id"]}
        items[identifier] = asset
        return copy.deepcopy(asset)

    def download(self, asset):
        return asset["data"]

    def rename(self, asset, name):
        self.change(("rename", asset["name"], name))
        files = self.files[asset["release"]]
        assert not any(item["name"] == name for item in files.values())
        files[asset["id"]]["name"] = name
        return copy.deepcopy(files[asset["id"]])

    def delete(self, asset):
        self.change(("delete", asset["name"]))
        del self.files[asset["release"]][asset["id"]]

    def by_tag(self, tag):
        return next(release for release in self.releases.values() if release["tag_name"] == tag)

    def verify_public(self, tag, files):
        release = self.by_tag(tag)
        assert not release["draft"]
        public = {asset["name"]: asset["data"] for asset in self.assets(release)}
        assert all(public[name] == data for name, data in files.items())
        if self.fail and self.fail(("public", tag)):
            raise PublicationError("Mock public verification failure")
        self.checked.append(tag)


class PublishingTests(unittest.TestCase):
    def setUp(self):
        self.remote = FakeGitHub()

    def publisher(self, version="1.0.0", sha=SHA, *, resume=False, mtime=0):
        archive = archive_for(version, mtime)
        return Publisher(self.remote, describe(version, sha, archive), archive, resume, {})

    def publish(self, version="1.0.0", **options):
        publisher = self.publisher(version, **options)
        publisher.preflight(publishing=True)
        publisher.publish_alias(*publisher.publish_version())
        return publisher

    def test_dry_first_and_first_publication(self):
        self.publisher().preflight(publishing=False)
        self.assertEqual(self.remote.writes, [])
        publisher = self.publish()
        self.assertEqual(self.remote.checked, [publisher.tag, ALIAS])
        self.assertEqual(self.remote.tags[publisher.tag][0], SHA)
        assets = {asset["name"]: asset["data"] for asset in self.remote.assets(self.remote.by_tag(ALIAS))}
        self.assertEqual(assets[LATEST_ARCHIVE], publisher.archive)
        self.assertEqual(assets[CHECKSUM], sums(publisher.archive, LATEST_ARCHIVE))
        versioned = {asset["name"]: asset["data"] for asset in self.remote.assets(self.remote.by_tag(publisher.tag))}
        self.assertEqual(versioned[CHECKSUM], sums(publisher.archive, "shadowcook-deployment-1.0.0.tar.gz"))

    def test_upgrade_duplicate_conflict_downgrade_and_completed_resume(self):
        self.publish("1.9.0")
        anchor = self.remote.tags[ALIAS]
        alias_id = self.remote.by_tag(ALIAS)["id"]
        prior = copy.deepcopy(self.remote.assets(self.remote.by_tag("deployment-v1.9.0")))
        self.publish("1.10.0", sha="b" * 40)
        self.assertEqual(self.remote.by_tag(ALIAS)["id"], alias_id)
        self.assertEqual(self.remote.tags[ALIAS], anchor)
        self.assertEqual(self.remote.assets(self.remote.by_tag("deployment-v1.9.0")), prior)
        self.assertEqual(self.remote.by_tag("v2.4.0")["body"], "App release")
        self.assertEqual(self.remote.release_latest, "v2.4.0")
        self.remote.writes.clear()
        for version, sha, resume, error in (
            ("1.10.0", "b" * 40, False, "already exists"),
            ("1.10.0", SHA, True, "Conflicting source"),
            ("1.9.0", SHA, True, "downgrade"),
        ):
            with self.assertRaisesRegex(PublicationError, error):
                self.publish(version, sha=sha, resume=resume)
        self.publish("1.10.0", sha="b" * 40, resume=True, mtime=123)
        self.assertEqual(self.remote.writes, [])

    def test_failed_version_upload_stays_draft_and_resumes_with_original_bytes(self):
        self.remote.fail = lambda action: action == ("upload", "deployment-v1.0.0", CHECKSUM)
        with self.assertRaises(PublicationError):
            self.publish()
        release = self.remote.by_tag("deployment-v1.0.0")
        original = self.remote.assets(release)[0]["data"]
        self.assertTrue(release["draft"])
        self.assertNotIn(ALIAS, self.remote.tags)
        self.remote.fail = None
        self.publish(resume=True, mtime=100)
        self.assertFalse(release["draft"])
        self.assertEqual(self.remote.assets(release)[0]["data"], original)

    def test_alias_failures_restore_previous_and_leave_versioned_available(self):
        for failure in ("upload", "rename", "public"):
            with self.subTest(failure=failure):
                self.remote = FakeGitHub()
                self.publish()
                release = self.remote.by_tag(ALIAS)
                before = self.remote.assets(release)
                body = release["body"]

                def fail(action):
                    if failure == "upload":
                        return action[:2] == ("upload", ALIAS)
                    if failure == "rename":
                        return action[0] == "rename" and action[1].startswith("deployment-stage-")
                    if action == ("public", ALIAS):
                        self.remote.fail = None
                        return True
                    return False

                self.remote.fail = fail
                with self.assertRaises(PublicationError):
                    self.publish("1.0.1")
                self.assertEqual(release["body"], body)
                self.assertCountEqual(self.remote.assets(release), before)
                self.assertFalse(self.remote.by_tag("deployment-v1.0.1")["draft"])
                self.remote.fail = None
                self.publish("1.0.1", resume=True)

    def test_hard_interruption_and_missing_alias_asset(self):
        self.publish()
        alias = self.remote.by_tag(ALIAS)

        def stop(action):
            if action[0] == "rename" and action[1].startswith("deployment-stage-"):
                raise KeyboardInterrupt
            return False

        self.remote.fail = stop
        with self.assertRaises(KeyboardInterrupt):
            self.publish("1.0.1")
        self.remote.fail = None
        with self.assertRaisesRegex(PublicationError, "Recover interrupted alias"):
            self.publish("1.0.2")
        self.publish("1.0.1", resume=True, mtime=99)
        asset = next(asset for asset in self.remote.assets(alias) if asset["name"] == CHECKSUM)
        self.remote.delete(asset)
        self.publish("1.0.1", resume=True)
        self.assertEqual({asset["name"] for asset in self.remote.assets(alias)}, {LATEST_ARCHIVE, CHECKSUM})

    def test_recovers_interrupted_cleanup_after_alias_commit(self):
        self.publish()
        self.remote.fail = lambda action: action[0] == "delete" and action[1].startswith("deployment-backup-")
        with self.assertRaises(PublicationError):
            self.publish("1.0.1")
        release = self.remote.by_tag(ALIAS)
        self.assertTrue(read_notes(release)["committed"])
        self.remote.fail = None
        self.publish("1.0.1", resume=True)
        self.assertNotIn("pending", read_notes(release))
        self.assertEqual({asset["name"] for asset in self.remote.assets(release)}, {LATEST_ARCHIVE, CHECKSUM})

    def test_refuses_alias_provenance_conflicting_with_verified_version(self):
        publisher = self.publish()
        release = self.remote.by_tag(ALIAS)
        state = read_notes(release)
        state["current"]["sha"] = "b" * 40
        release["body"] = publisher.notes(state, alias=True)
        self.remote.writes.clear()
        with self.assertRaisesRegex(PublicationError, "Conflicting release metadata"):
            self.publish(resume=True)
        self.assertEqual(self.remote.writes, [])

    def test_settings_and_unauthorized_publish(self):
        self.remote.immutable = True
        with self.assertRaisesRegex(PublicationError, "immutable releases"):
            self.publish()
        self.assertEqual(self.remote.writes, [])
        self.remote.immutable = False
        self.publish()
        self.remote.by_tag(ALIAS)["immutable"] = True
        self.remote.writes.clear()
        with self.assertRaisesRegex(PublicationError, "mutable stable release"):
            self.publish("1.0.1")
        self.assertEqual(self.remote.writes, [])
        self.remote = FakeGitHub()
        self.remote.fail = lambda action: action[0] == "tag"
        with self.assertRaises(PublicationError):
            self.publish()
        self.assertEqual(set(self.remote.releases), {0})


class PackageTests(unittest.TestCase):
    def test_existing_package_command(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            version = parse_version((SCRIPTS.parent / "deployments/package/VERSION").read_bytes())
            with patch.dict(os.environ, {"SHADOWCOOK_DEPLOYMENT_OUTPUT_DIRECTORY": directory}):
                subprocess.run(["npm", "run", "package:deployment"], cwd=SCRIPTS.parent, check=True)
            expected = output / f"shadowcook-deployment-{version}.tar.gz"
            self.assertEqual(list(output.iterdir()), [expected])
            self.assertTrue(validate_archive(expected, version))

    def test_missing_and_invalid_package_version(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "deployments/package").mkdir(parents=True)
            script = root / "scripts/package-deployment.sh"
            script.write_bytes((SCRIPTS / script.name).read_bytes())
            for value in (None, b"", b"01.0.0\n", b"v1.0.0", b"1.0.0\n1.0.1", b"1.0.0-rc.1", b"1.0.0\n\n"):
                if value is not None:
                    (root / "deployments/package/VERSION").write_bytes(value)
                failure = subprocess.run(["sh", script], capture_output=True)
                self.assertNotEqual(failure.returncode, 0)
                self.assertIn(b"deployments/package/VERSION", failure.stderr)
                if value is not None:
                    with self.assertRaises(PublicationError):
                        parse_version(value)

    def test_rejects_unexpected_archive_entries(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "archive.tar.gz"
            for entry in ("../../outside", ".env", "private.key"):
                path.write_bytes(archive_for("1.0.0", extra=entry))
                with self.assertRaisesRegex(PublicationError, "unsafe archive entry"):
                    validate_archive(path, "1.0.0")

    def test_source_pinned_across_branch_move_and_old_refs(self):
        def git(*args):
            return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL).decode().strip()

        with tempfile.TemporaryDirectory() as directory, chdir(directory):
            git("init", "--initial-branch=main")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")
            git("commit", "--allow-empty", "-m", "Old source")
            old = git("rev-parse", "HEAD")
            for filename in ("deployments/package/VERSION", "scripts/package-deployment.sh", ".nvmrc", "pnpm-lock.yaml"):
                path = Path(filename)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("1.0.0\n")
            git("add", ".")
            git("commit", "-m", "Add deployment contract")
            original = git("rev-parse", "HEAD")
            git("update-ref", "refs/remotes/origin/main", original)
            git("tag", "-am", "Snapshot", "snapshot")
            self.assertEqual(resolve_source("main"), (original, "1.0.0"))
            self.assertEqual(resolve_source("snapshot"), (original, "1.0.0"))
            self.assertEqual(resolve_source(original), (original, "1.0.0"))
            with self.assertRaisesRegex(PublicationError, "Source lacks"):
                resolve_source(old)
            git("tag", "main")
            with self.assertRaisesRegex(PublicationError, "ambiguous"):
                resolve_source("main")
            pinned, _ = resolve_source("refs/heads/main")
            git("commit", "--allow-empty", "-m", "Advance branch")
            git("update-ref", "refs/remotes/origin/main", git("rev-parse", "HEAD"))
            git("checkout", "--detach", pinned)
            self.assertEqual(git("rev-parse", "HEAD"), original)
            remote = FakeGitHub()
            archive = archive_for("1.0.0")
            publisher = Publisher(remote, describe("1.0.0", pinned, archive), archive, False, {})
            publisher.preflight(publishing=True)
            publisher.publish_version()
            self.assertEqual(remote.tags[publisher.tag][0], original)


class TransportTests(unittest.TestCase):
    def test_only_http_404_is_absence(self):
        with patch.dict(os.environ, {"GH_TOKEN": "fixture"}):
            github = GitHub("Shadowcook/shadowcook")
        for code in (401, 403, 429, 500, 404):
            with patch.object(github.opener, "open", side_effect=HTTPError("", code, "", {}, None)):
                if code == 404:
                    self.assertIsNone(github.get("/git/ref/tags/test", missing=True))
                else:
                    with self.assertRaisesRegex(PublicationError, f"HTTP {code}"):
                        github.get("/git/ref/tags/test", missing=True)
        with patch.object(github.opener, "open", side_effect=URLError("offline")):
            with self.assertRaisesRegex(PublicationError, "failed"):
                github.get("/git/ref/tags/test", missing=True)


if __name__ == "__main__":
    unittest.main()
