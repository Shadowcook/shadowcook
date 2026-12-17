"""GitHub REST transport with bounded downloads and explicit HTTP outcomes."""

import json
import os
import time
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from package import MAX_ARCHIVE, PublicationError, require


class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, url):
        require(urlsplit(url).scheme == "https", "GitHub returned an unsafe download redirect.")
        redirected = super().redirect_request(request, response, code, message, headers, url)
        if redirected and urlsplit(url).netloc != urlsplit(request.full_url).netloc:
            redirected.remove_header("Authorization")
        return redirected


class GitHub:
    def __init__(self, repository):
        self.repository = repository
        self.root = f"https://github.com/{repository}"
        self.api = f"https://api.github.com/repos/{repository}"
        self.uploads = f"https://uploads.github.com/repos/{repository}"
        self.token = os.environ.get("GH_TOKEN")
        require(self.token, "GH_TOKEN is required for repository access.")
        self.opener = build_opener(SafeRedirect())

    def request(self, method, url, *, data=None, missing=False, binary=False, public=False, optional_permission=False):
        headers = {"User-Agent": "shadowcook-deployment-publisher"}
        if not public:
            headers.update({
                "Authorization": f"Bearer {self.token}",
                "X-GitHub-Api-Version": "2022-11-28",
                "Accept": "application/octet-stream" if binary else "application/vnd.github+json",
            })
        if isinstance(data, bytes):
            headers["Content-Type"] = "application/octet-stream"
        elif data is not None:
            data = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        path = urlsplit(url).path
        try:
            with self.opener.open(Request(url, data=data, headers=headers, method=method), timeout=30) as response:
                contents = response.read(MAX_ARCHIVE + 1)
        except HTTPError as error:
            if error.code == 404 and missing:
                return None
            if optional_permission and error.code == 403 and error.headers.get("X-RateLimit-Remaining") != "0":
                if b"Resource not accessible by integration" in error.read(4096):
                    return None
            hint = " Check token permissions, rate limits and tag rulesets." if error.code in {401, 403, 422, 429} else ""
            raise PublicationError(f"GitHub {method} {path} returned HTTP {error.code}.{hint}") from None
        except (URLError, OSError, HTTPException) as error:
            raise PublicationError(f"GitHub {method} {path} failed ({type(error).__name__}).") from None
        require(len(contents) <= MAX_ARCHIVE, f"GitHub response exceeds the size limit for {path}.")
        try:
            return contents if binary else json.loads(contents) if contents else None
        except ValueError:
            raise PublicationError(f"GitHub returned invalid JSON for {path}.") from None

    def get(self, path="", **options):
        return self.request("GET", self.api + path, **options)

    def pages(self, path):
        for page in range(1, 1001):
            values = self.get(f"{path}{'&' if '?' in path else '?'}per_page=100&page={page}")
            require(isinstance(values, list), f"Invalid paginated response for {path}.")
            yield from values
            if len(values) < 100:
                return
        raise PublicationError(f"Too many pages for {path}.")

    def write(self, method, path, data=None):
        return self.request(method, self.api + path, data=data)

    def tag(self, name):
        obj = self.get(f"/git/ref/tags/{quote(name, safe='')}", missing=True)
        if obj is None:
            return None, None
        obj = obj["object"]
        annotation = None
        for _ in range(8):
            if obj["type"] == "commit":
                return obj["sha"], annotation
            require(obj["type"] == "tag", f"Tag {name} does not point to a commit.")
            tag = self.get(f"/git/tags/{obj['sha']}")
            if annotation is None:
                annotation = tag["message"].rstrip("\n")
            obj = tag["object"]
        raise PublicationError(f"Tag {name} has too many indirections.")

    def create_tag(self, name, sha, annotation):
        tag = self.write("POST", "/git/tags", {
            "tag": name, "message": annotation, "object": sha, "type": "commit",
            "tagger": {"name": "Shadowcook Deployment Publisher", "email": "41898282+github-actions[bot]@users.noreply.github.com"},
        })
        self.write("POST", "/git/refs", {"ref": f"refs/tags/{name}", "sha": tag["sha"]})
        require(self.tag(name) == (sha, annotation), f"Could not verify tag {name}.")

    def assets(self, release):
        return list(self.pages(f"/releases/{release['id']}/assets"))

    def upload(self, release, name, label, data):
        query = urlencode({"name": name, "label": label})
        return self.request("POST", f"{self.uploads}/releases/{release['id']}/assets?{query}", data=data)

    def download(self, asset):
        return self.request("GET", f"{self.api}/releases/assets/{asset['id']}", binary=True)

    def rename(self, asset, name):
        return self.write("PATCH", f"/releases/assets/{asset['id']}", {"name": name, "label": asset["label"]})

    def delete(self, asset):
        self.write("DELETE", f"/releases/assets/{asset['id']}")

    def verify_public(self, tag, files):
        for name, expected in files.items():
            url = f"{self.root}/releases/download/{tag}/{name}"
            for attempt in range(4):
                try:
                    if self.request("GET", url, binary=True, public=True) == expected:
                        break
                except PublicationError:
                    if attempt == 3:
                        raise
                if attempt < 3:
                    time.sleep(2 ** attempt)
            else:
                raise PublicationError(f"Public download differs from verified bytes: {url}")
