"""Validate deployment provenance and inspect tar files without extracting them."""

import gzip
import hashlib
import io
import json
import re
import subprocess
import tarfile
import zlib
from pathlib import Path

VERSION_PATH = "deployments/package/VERSION"
VERSION = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", re.ASCII)
SHA = re.compile(r"[a-f0-9]{40}")
DIGEST = re.compile(r"[a-f0-9]{64}")
MAX_ARCHIVE = 32 * 1024 * 1024
MAX_CONTENT = 64 * 1024 * 1024

FILES = {
    "VERSION", ".env.example", ".env.clone.example", "Dockerfile", "README.md",
    "compose.yaml", "compose.external-postgres.yaml",
    "apache.reverse-proxy-example.conf", "nginx.reverse-proxy-example.conf",
    "errors/50x.html", "upgrade.sh", "backup-database.sh",
    "restore-database.sh", "clone-database.sh", "database-tools.sh",
}
EXECUTABLE = {"upgrade.sh", "backup-database.sh", "restore-database.sh", "clone-database.sh"}
SECRET = re.compile(
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|"
    rb"(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|"
    rb"(?:AKIA|ASIA)[A-Z0-9]{16})(?![A-Za-z0-9_])"
)


class PublicationError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise PublicationError(message)


def parse_version(contents):
    value = contents.removesuffix(b"\n").decode("ascii", errors="replace")
    require(VERSION.fullmatch(value), f"{VERSION_PATH}: expected one stable MAJOR.MINOR.PATCH value.")
    return value


def version_order(version):
    # Component length followed by digits compares arbitrary-size integers numerically.
    return tuple((len(component), component) for component in version.split("."))


def git(*args):
    return subprocess.run(["git", *args], check=False, capture_output=True)


def snapshot_version(sha):
    require(SHA.fullmatch(sha), "Expected a full source commit SHA.")
    check = git("merge-base", "--is-ancestor", sha, "HEAD")
    require(check.returncode == 0, "Select a commit already reachable from the trusted main snapshot.")
    blob = git("show", f"{sha}:{VERSION_PATH}")
    require(blob.returncode == 0, f"Source lacks {VERSION_PATH}. Select a revision with the deployment packaging contract.")
    for path in ("scripts/package-deployment.sh", "pnpm-lock.yaml", ".nvmrc"):
        require(git("cat-file", "-e", f"{sha}:{path}").returncode == 0, f"Source lacks {path}; select a compatible revision.")
    return parse_version(blob.stdout)


def validate_ref(ref):
    require(ref and len(ref) <= 1024 and git("check-ref-format", f"refs/heads/{ref}").returncode == 0,
            "Specify a repository branch, tag or full commit SHA.")
    require(not ref.startswith("refs/") or ref.startswith(("refs/heads/", "refs/tags/")),
            "Only branch and tag references are accepted.")


def resolve_source(ref):
    validate_ref(ref)
    if ref.startswith(("refs/heads/", "refs/tags/")):
        candidates = [ref.replace("refs/heads/", "refs/remotes/origin/", 1)]
    else:
        candidates = [f"refs/remotes/origin/{ref}", f"refs/tags/{ref}"]
        if SHA.fullmatch(ref):
            candidates.append(ref)
    matches = [candidate for candidate in candidates if git("rev-parse", "--verify", candidate).returncode == 0]
    require(matches, "Source ref was not found in this repository.")
    require(len(matches) == 1, "Source ref is ambiguous. Use refs/heads/... or refs/tags/....")
    commit = git("rev-parse", "--verify", f"{matches[0]}^{{commit}}")
    require(commit.returncode == 0, "Source ref does not identify a commit.")
    sha = commit.stdout.decode().strip()
    return sha, snapshot_version(sha)


def describe(version, sha, archive):
    return {"version": version, "sha": sha, "size": len(archive), "digest": digest(archive)}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def archive_name(version):
    return f"shadowcook-deployment-{version}.tar.gz"


def sums(archive, name):
    return f"{digest(archive)}  {name}\n".encode("ascii")


def source_file(sha, relative):
    if relative == "Dockerfile":
        path = "deployments/docker/Dockerfile"
    elif relative in {"backup-database.sh", "restore-database.sh", "database-tools.sh", "clone-database.sh"}:
        path = f"scripts/{relative}"
    else:
        path = f"deployments/package/{relative}"
    result = git("show", f"{sha}:{path}")
    require(result.returncode == 0, f"Source snapshot lacks required {path}.")
    return result.stdout


def validate_archive(path, version, sha=None):
    require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= MAX_ARCHIVE,
            "Expected a regular, nonempty deployment archive within the size limit.")
    root = f"shadowcook-deployment-{version}"
    seen = set()
    total = 0
    try:
        # Read through the gzip trailer, including CRC, before inspecting tar members.
        with gzip.open(path, "rb") as compressed:
            expanded = compressed.read(MAX_CONTENT + 1)
        require(len(expanded) <= MAX_CONTENT, "Expanded archive exceeds the size limit.")
        with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as archive:
            for member in archive:
                name = member.name
                require(name not in seen, f"Duplicate archive entry {name!r}.")
                seen.add(name)
                require(not member.mode & 0o7000, f"Unsafe mode on archive entry {name!r}.")
                if name in {root, f"{root}/errors"}:
                    require(member.isdir(), f"Expected directory {name!r}.")
                    continue
                relative = name.removeprefix(f"{root}/")
                require(name.startswith(f"{root}/") and relative in FILES and member.type in {tarfile.REGTYPE, tarfile.AREGTYPE},
                        f"Unexpected or unsafe archive entry {name!r}.")
                total += member.size
                require(total <= MAX_CONTENT, "Expanded archive exceeds the size limit.")
                require(relative not in EXECUTABLE or member.mode & 0o111, f"Expected executable {relative}.")
                contents = archive.extractfile(member).read()
                require(not SECRET.search(contents), f"Possible credential in bundled {relative}.")
                if relative == "VERSION":
                    require(parse_version(contents) == version, "Embedded deployment version does not match.")
                if sha:
                    source = source_file(sha, relative)
                    if relative == "clone-database.sh":
                        require(contents.endswith(source.partition(b"\n")[2]),
                                "Bundled clone script does not contain the pinned source script.")
                    else:
                        require(contents == source, f"Bundled {relative} differs from the pinned source.")
            require(len(expanded) - archive.offset >= 1024 and not any(expanded[archive.offset:]),
                    "Tar archive has missing end markers or unexpected trailing content.")
    except (OSError, EOFError, tarfile.TarError, zlib.error) as error:
        raise PublicationError(f"Invalid gzip/tar archive ({type(error).__name__}).") from error
    expected = {root, f"{root}/errors"} | {f"{root}/{name}" for name in FILES}
    require(seen == expected, f"Missing archive entries: {', '.join(sorted(expected - seen))}.")
    return path.read_bytes()


def artifact(directory, version, sha, ref, create=False):
    name = archive_name(version)
    archive_path = directory / name
    actual = {entry.name for entry in directory.iterdir()}
    expected = {name, "SHA256SUMS", "metadata.json"}
    require(actual == ({name} if create else expected),
            f"Expected {name} and only the publisher's metadata after validation. "
            "Select a revision with the independent deployment packaging contract.")
    archive = validate_archive(archive_path, version, sha)
    metadata = {**describe(version, sha, archive), "ref": ref, "archive": name}
    documents = {
        "metadata.json": (json.dumps(metadata, sort_keys=True) + "\n").encode(),
        "SHA256SUMS": sums(archive, name),
    }
    for filename, contents in documents.items():
        path = directory / filename
        if create:
            path.write_bytes(contents)
        else:
            require(not path.is_symlink() and path.is_file() and path.stat().st_size == len(contents)
                    and path.read_bytes() == contents, f"Artifact {filename} does not match the pinned build.")
    return archive
