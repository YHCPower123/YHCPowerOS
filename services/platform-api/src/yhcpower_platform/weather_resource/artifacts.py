"""Content-addressed annual files. These files alone are not a published catalog."""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import astuple
import gzip
import hashlib
import json
from pathlib import Path
import re
import tempfile
import os
import stat
import threading
import uuid
from contextlib import contextmanager

from .models import AnnualSeries, Coverage, FIELDS, UNITS
from .time_axis import year_hours


def _digest(value: str) -> str:
    if not isinstance(value, str) or re.fullmatch(r"[0-9a-f]{64}", value) is None:
        raise ValueError("invalid artifact or proof hash")
    return value


def _encode_coverage(items):
    runs = []
    for coverage in items:
        numbers = list(astuple(coverage))
        if runs and runs[-1][1:] == numbers: runs[-1][0] += 1
        else: runs.append([1, *numbers])
    return runs


def _decode_coverage(runs, size):
    result = []
    for run in runs:
        if len(run) != 5 or type(run[0]) is not int or run[0] <= 0 or len(result) + run[0] > size:
            raise ValueError("invalid coverage run")
        result.extend([Coverage(*run[1:])] * run[0])
    if len(result) != size: raise ValueError("coverage does not span the annual hour axis")
    return tuple(result)


def _rename_no_replace(source: Path, target: Path):
    if os.name == "nt":
        os.rename(source, target)  # Windows MoveFile does not replace an existing name.
        return
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    rename = getattr(libc, "renameat2", None)
    if rename is None: raise OSError("atomic create-only rename is unavailable")
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(-100, os.fsencode(source), -100, os.fsencode(target), 1) != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), str(target))


def _directory(path: Path, *, create=False):
    # Walk outermost first: reject an existing redirect before creating anything below it.
    for part in (*reversed(path.parents), path):
        try: info = part.lstat()
        except FileNotFoundError:
            if not create: raise
            try: part.mkdir()
            except FileExistsError: pass
            info = part.lstat()
        if (not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode)
                or getattr(info, "st_file_attributes", 0) & 0x400):
            raise ValueError("weather cache directory is redirected")


@contextmanager
def _artifact_lock(root: Path, digest: str):
    _directory(root, create=True)
    directory = root / ".locks"
    _directory(directory, create=True)
    path = directory / (digest + ".lock")
    if path.exists() or path.is_symlink():
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ValueError("weather cache lock is redirected or shared")
    fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0), 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1: raise ValueError("invalid weather cache lock")
        if os.name == "nt":
            import msvcrt
            # CRT region locks may extend beyond EOF; do not race another worker by writing a lock byte.
            os.lseek(fd, 0, os.SEEK_SET)
            # LK_LOCK has a finite retry bound; a slow request fails safely instead of bypassing.
            msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX)
        try: yield
        finally:
            if os.name == "nt":
                os.lseek(fd, 0, os.SEEK_SET); msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            else: fcntl.flock(fd, fcntl.LOCK_UN)
    finally: os.close(fd)


class WeatherArtifactStore:
    def __init__(self, root: Path, *, cache_size: int = 16, object_source=None):
        self.root = Path(root)
        self.cache_size = cache_size
        self._cache = OrderedDict()
        self.object_source = object_source
        self._cache_lock = threading.Lock()
        self._download_lock = threading.Lock()
        self._downloads = {}

    def write(self, series: AnnualSeries, *, proof_hashes: list[str]) -> str:
        if not proof_hashes: raise ValueError("time proof identity is required")
        if series.hours != year_hours(series.year): raise ValueError("annual artifact needs a complete BJT axis")
        proofs = sorted({_digest(p) for p in proof_hashes})
        payload = {"schemaVersion": 1, "locationKey": series.location_key, "level": series.level,
            "year": series.year, "timeStandard": "BJT", "hourLabelConvention": "START_0_23",
            "units": dict(UNITS), "leafKeys": sorted(series.leaf_keys), "proofHashes": proofs,
            "values": {field: list(series.values[field]) for field in FIELDS},
            "coverage": {field: _encode_coverage(series.coverage[field]) for field in FIELDS}}
        content = gzip.compress(json.dumps(payload, separators=(",", ":"), sort_keys=True, allow_nan=False).encode("utf-8"), mtime=0)
        digest = hashlib.sha256(content).hexdigest()
        self.root.mkdir(parents=True, exist_ok=True)
        target = self.root / (digest + ".json.gz")
        if target.exists():
            if target.read_bytes() != content: raise ValueError("existing artifact hash mismatch")
            return digest
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.root, prefix="weather-write-", suffix=".tmp", delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(content)
                stream.flush()
            temporary.replace(target)
        finally:
            if temporary is not None and temporary.exists(): temporary.unlink()
        return digest

    def byte_length(self, digest: str) -> int:
        digest = _digest(digest)
        # Distribution/metadata stays an index read, never a nationwide fetch.
        if self.object_source is not None and self.object_source.has_artifact(digest):
            return self.object_source.byte_length(digest)
        return (self.root / (digest + ".json.gz")).stat().st_size

    def _local_bytes(self, target: Path) -> bytes:
        # The configured cache is server owned; links/reparse points are never cache entries.
        _directory(target.parent)
        leaf = target.lstat()
        if not stat.S_ISREG(leaf.st_mode) or leaf.st_nlink != 1 or getattr(leaf, "st_file_attributes", 0) & 0x400:
            raise ValueError("weather cache entry is redirected or shared")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
        fd = os.open(target, flags)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if ((info.st_dev, info.st_ino) != (leaf.st_dev, leaf.st_ino)
                    or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or getattr(info, "st_file_attributes", 0) & 0x400):
                raise ValueError("weather cache entry is not an owned regular file")
            data = stream.read(2_000_001)
        if len(data) > 2_000_000: raise ValueError("weather cache entry exceeds byte budget")
        return data

    def read_bytes(self, digest: str) -> bytes:
        digest = _digest(digest)
        target = self.root / (digest + ".json.gz")
        if self.object_source is None or not self.object_source.has_artifact(digest):
            # The formal catalog may already have exact local files for other years/countries.
            # Preserve those bytes, never turn an absent remote key into a different object fetch.
            data = self._local_bytes(target)
            if hashlib.sha256(data).hexdigest() != digest: raise ValueError("annual artifact hash mismatch")
            return data
        expected = self.object_source.byte_length(digest)  # Unknown versions never choose another object.
        with self._download_lock:
            lock = self._downloads.setdefault(digest, threading.Lock())
        with lock, _artifact_lock(self.root, digest):
            try: data = self._local_bytes(target)
            except FileNotFoundError: data = None
            if data is not None and hashlib.sha256(data).hexdigest() == digest:
                if len(data) != expected: raise ValueError("cached weather object length differs from pinned index")
                return data
            content = self.object_source.fetch(digest)  # No catalog transaction or application write lock.
            temporary, quarantine = None, None
            try:
                with tempfile.NamedTemporaryFile(dir=self.root, prefix="weather-object-", suffix=".part", delete=False) as stream:
                    temporary = Path(stream.name)
                    stream.write(content); stream.flush(); os.fsync(stream.fileno())
                _directory(self.root)
                if data is not None:
                    if self._local_bytes(target) != data: raise ValueError("weather cache changed during download")
                    quarantine = target.with_name(target.name + ".corrupt-" + str(uuid.uuid4()))
                    _rename_no_replace(target, quarantine)
                try: _rename_no_replace(temporary, target)
                except FileExistsError:
                    winner = self._local_bytes(target)
                    if len(winner) != expected or hashlib.sha256(winner).hexdigest() != digest: raise ValueError("weather cache commit conflict")
                if temporary.exists(): temporary.unlink()
                temporary = None
            except BaseException:
                if quarantine is not None and not target.exists(): _rename_no_replace(quarantine, target)
                raise
            finally:
                if temporary is not None: temporary.unlink(missing_ok=True)
            return content

    def read(self, digest: str) -> AnnualSeries:
        data = self.read_bytes(digest)
        with self._cache_lock:
            if digest in self._cache:
                self._cache.move_to_end(digest)
                return self._cache[digest]
        import io
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
            expanded = stream.read(32_000_001)
        if len(expanded) > 32_000_000: raise ValueError("weather decoded artifact exceeds memory budget")
        payload = json.loads(expanded)
        if (payload.get("schemaVersion"), payload.get("timeStandard"), payload.get("hourLabelConvention")) != (1, "BJT", "START_0_23"):
            raise ValueError("unsupported weather artifact semantics")
        if payload.get("units") != dict(UNITS) or not payload.get("proofHashes"):
            raise ValueError("artifact units or time proof identity are missing")
        for proof in payload["proofHashes"]: _digest(proof)
        hours = year_hours(payload["year"])
        result = AnnualSeries(payload["locationKey"], payload["level"], payload["year"], hours,
            {f: tuple(payload["values"][f]) for f in FIELDS},
            {f: _decode_coverage(payload["coverage"][f], len(hours)) for f in FIELDS},
            frozenset(payload["leafKeys"]))
        with self._cache_lock:
            self._cache[digest] = result
            while len(self._cache) > self.cache_size: self._cache.popitem(last=False)
        return result

    def read_month(self, digest: str, month: int, field: str) -> dict:
        if type(month) is not int or not 1 <= month <= 12 or field not in FIELDS:
            raise ValueError("valid month and weather field are required")
        series = self.read(digest)
        indices = [i for i, hour in enumerate(series.hours) if hour.month == month]
        values = [series.values[field][i] for i in indices]
        valid = [v for v in values if v is not None]
        return {"artifactSha256": digest, "year": series.year, "month": month, "field": field,
            "unit": UNITS[field], "timeStandard": "BJT", "hourLabelConvention": "START_0_23",
            "locationKey": series.location_key, "level": series.level,
            "start": series.hours[indices[0]].isoformat(timespec="minutes"),
            "values": values, "coverage": [list(astuple(series.coverage[field][i])) for i in indices],
            "summary": {"validHours": len(valid), "expectedHours": len(values),
                        "min": min(valid) if valid else None, "max": max(valid) if valid else None}}
