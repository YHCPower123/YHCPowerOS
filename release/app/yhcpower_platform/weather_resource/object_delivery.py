"""Explicit, hash-pinned public annual objects behind the existing catalog gate.

This adapter supplies bytes only. It never chooses a region, version or fallback,
receives a user's authorization, or publishes catalog records.
"""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
from urllib.error import HTTPError

MAX_ARTIFACT_BYTES = 2_000_000
MAX_MANIFEST_BYTES = 8_000_000
_HASH = re.compile(r"[0-9a-f]{64}")

class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl): return None

def validate_origin(origin, *, allow_loopback_http=False):
    parsed = urlsplit(origin)
    if (not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or parsed.path not in ("", "/")
            or parsed.scheme != "https" and not (allow_loopback_http and parsed.scheme == "http"
            and parsed.hostname in ("127.0.0.1", "[::1]", "::1", "localhost"))):
        raise ValueError("weather object origin must be HTTPS (or explicit local development loopback)")
    try: parsed.port
    except ValueError as exc: raise ValueError("invalid weather object port") from exc

class WeatherObjectSource:
    def __init__(self, manifest_path: Path, manifest_sha256: str, origin: str, *, allow_loopback_http=False):
        validate_origin(origin, allow_loopback_http=allow_loopback_http)
        with Path(manifest_path).open("rb") as stream:
            body = stream.read(MAX_MANIFEST_BYTES + 1)
        if len(body) > MAX_MANIFEST_BYTES or not _HASH.fullmatch(manifest_sha256) or hashlib.sha256(body).hexdigest() != manifest_sha256:
            raise ValueError("weather object manifest integrity mismatch")
        payload = json.loads(body)
        if (payload.get("schemaVersion") != 1 or not _HASH.fullmatch(payload.get("sourceManifestSha256", ""))
                or not re.fullmatch(r"[A-Z]{2}", payload.get("countryCode", ""))
                or type(payload.get("year")) is not int or not 1900 <= payload["year"] <= 2200
                or type(payload.get("revision")) is not int or payload["revision"] < 0
                or not isinstance(payload.get("objects"), list) or not 1 <= len(payload["objects"]) <= 10000):
            raise ValueError("invalid weather object manifest")
        self.entries = {}
        for entry in payload["objects"]:
            digest = entry.get("artifactSha256", "")
            length = entry.get("byteLength")
            expected = f"weather/{payload['countryCode']}/{payload['year']}/{digest}.json.gz"
            if (not _HASH.fullmatch(digest) or digest in self.entries or type(length) is not int
                    or not 0 < length <= MAX_ARTIFACT_BYTES or entry.get("key") != expected):
                raise ValueError("invalid weather object identity, length or key")
            self.entries[digest] = (length, expected)
        self.origin = origin.rstrip("/")
        self.manifest_sha256 = manifest_sha256
        self.revision = payload["revision"]
        self._opener = build_opener(ProxyHandler({}), _NoRedirect())

    def has_artifact(self, digest: str) -> bool:
        return digest in self.entries

    def byte_length(self, digest: str) -> int:
        if digest not in self.entries: raise ValueError("annual artifact absent from pinned object manifest")
        return self.entries[digest][0]

    def fetch(self, digest: str) -> bytes:
        expected = self.byte_length(digest)
        key = self.entries[digest][1]
        request = Request(self.origin + "/" + key, headers={"Accept": "application/gzip", "Accept-Encoding": "identity"})
        try:
            with self._opener.open(request, timeout=15) as response:
                if response.status != 200 or response.headers.get("Content-Encoding", "identity") != "identity":
                    raise ValueError("weather object status or encoding differs")
                length = response.headers.get("Content-Length")
                if length is not None and (not length.isdecimal() or int(length) != expected):
                    raise ValueError("weather object byte length differs")
                chunks, count = [], 0
                while chunk := response.read(min(65536, expected + 1 - count)):
                    count += len(chunk)
                    if count > expected: raise ValueError("weather object exceeds expected byte length")
                    chunks.append(chunk)
        except HTTPError as exc:
            raise ValueError(f"weather object request failed: HTTP {exc.code}") from None
        data = b"".join(chunks)
        if len(data) != expected or hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("weather object integrity differs")
        return data
