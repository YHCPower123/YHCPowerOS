"""How much the site's own copy of the installer may cost. The net disks are the main way to download; the copy in the
bucket, or on the server, is the spare one: only for people who signed in with WeChat, a few times a day for each account
and address, and for the whole site up to a daily amount. All processes count in one file.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sqlite3

from pydantic import BaseModel, ConfigDict, Field

BEIJING = timezone(timedelta(hours=8))
GB = 1 << 30
# The small files that installed programs fetch: an office of a hundred computers behind one address stays far below.
UPDATE_BYTES = 10 * GB


class Limits(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = Field(True, strict=True)
    account: int = Field(3, strict=True, ge=1, le=100)
    address: int = Field(10, strict=True, ge=1, le=1000)
    gigabytes: int = Field(20, strict=True, ge=1, le=10_000)
    updates: int = Field(50, strict=True, ge=1, le=10_000)  # GB a day for installed programs, all together


def today() -> str:
    return datetime.now(BEIJING).date().isoformat()


class DownloadLimits:
    def __init__(self, folder: str | os.PathLike | None):
        self.base = Path(folder) if folder else None

    def limits(self) -> Limits:
        try:
            return Limits(**json.loads((self.base / "download-limits.json").read_text(encoding="utf-8")))
        except (OSError, ValueError, TypeError):
            return Limits()

    def save(self, limits: Limits) -> None:
        temporary = self.base / "download-limits.json.new"
        temporary.write_text(limits.model_dump_json(), encoding="utf-8")
        os.replace(temporary, self.base / "download-limits.json")

    def _count(self, work):
        """One process at a time. Older days are forgotten, and with them the accounts and addresses."""
        connection = sqlite3.connect(self.base / "downloads.sqlite3", timeout=10, isolation_level=None)
        try:
            connection.execute("PRAGMA synchronous=OFF")
            connection.execute("CREATE TABLE IF NOT EXISTS taken(day TEXT, kind TEXT, who TEXT, times INTEGER, bytes INTEGER, PRIMARY KEY(day,kind,who))")
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("DELETE FROM taken WHERE day<>?", (day := today(),))
            row = lambda kind, who="": connection.execute(
                "SELECT times,bytes FROM taken WHERE day=? AND kind=? AND who=?", (day, kind, who)).fetchone() or (0, 0)
            add = lambda kind, who, size: connection.execute(
                "INSERT INTO taken VALUES(?,?,?,1,?) ON CONFLICT DO UPDATE SET times=times+1,bytes=bytes+excluded.bytes", (day, kind, who, size))
            result = work(row, add)
            connection.execute("COMMIT")
            return result
        finally:
            connection.close()

    def view(self) -> dict:
        times, size = self._count(lambda row, add: row("ALL")) if self.base and (self.base / "downloads.sqlite3").is_file() else (0, 0)
        updates = self._count(lambda row, add: row("UPDATES")[1]) if self.base and (self.base / "downloads.sqlite3").is_file() else 0
        return {**self.limits().model_dump(), "times": times, "bytes": size, "updateBytes": updates}

    def open(self, size: int) -> bool:
        """The download page still offers the spare way today."""
        now = self.view()
        return self.base is not None and now["enabled"] and now["bytes"] + size <= now["gigabytes"] * GB

    def take(self, account: str, address: str, size: int) -> str | None:
        """Counts one download, or says why not."""
        limits = self.limits()
        if self.base is None or not limits.enabled:
            return "DOWNLOAD_UNAVAILABLE"

        def work(row, add):
            if row("ALL")[1] + size > limits.gigabytes * GB:
                return "DOWNLOAD_LIMIT_DAY"
            if row("ACCOUNT", account)[0] >= limits.account:
                return "DOWNLOAD_LIMIT_ACCOUNT"
            if row("ADDRESS", address)[0] >= limits.address:
                return "DOWNLOAD_LIMIT_ADDRESS"
            for kind, who in (("ALL", ""), ("ACCOUNT", account), ("ADDRESS", address)):
                add(kind, who, size)
        return self._count(work)

    def update(self, address: str, size: int) -> str | None:
        """Counts a file for an installed program, which needs no sign-in, or says why not."""
        most = self.limits().updates * GB

        def work(row, add):
            if row("UPDATE", address)[1] + size > UPDATE_BYTES:
                return "DOWNLOAD_LIMIT_ADDRESS"
            if row("UPDATES")[1] + size > most:
                add("UPDATES-FULL", "", 0)
                return "DOWNLOAD_LIMIT_DAY"
            add("UPDATE", address, size)
            add("UPDATES", "", size)
            return None
        return self._count(work)

    def updates_full(self) -> dict | None:
        """Somebody was refused an update today because the site's amount is used up."""
        if self.base is None or not (self.base / "downloads.sqlite3").is_file():
            return None
        refused, used = self._count(lambda row, add: (row("UPDATES-FULL")[0], row("UPDATES")[1]))
        return {"bytes": used, "gigabytes": self.limits().updates} if refused else None

    def full(self) -> dict | None:
        """The daily amount is used up: less than one more installer fits."""
        now = self.view()
        size = now["bytes"] // now["times"] if now["times"] else 0
        return now if now["enabled"] and size and now["bytes"] + size > now["gigabytes"] * GB else None
