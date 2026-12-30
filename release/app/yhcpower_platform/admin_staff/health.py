"""How the service, its database, its disk and its daily backup are doing, for the admin home page."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import shutil
import time

STARTED = datetime.now(timezone.utc)
# The same limits as the alerts in deploy/production/watch.sh.
DISK_LIMIT_PERCENT = 85
BACKUP_LIMIT = timedelta(hours=26)


async def read_database(connection):
    started = time.perf_counter()
    await connection.fetchval("SELECT 1")
    took = (time.perf_counter() - started) * 1000
    return {"ready": True, "answerMs": round(took, 1), "sizeBytes": await connection.fetchval("SELECT pg_database_size(current_database())")}


def read_backup(directory: str | None, now: datetime):
    """None when this service has not been told where the backups are (YHC_BACKUP_DIR, readable for the service)."""
    if not directory:
        return None
    folder = Path(directory)
    try:
        last = datetime.fromtimestamp((folder / "LAST_OK").stat().st_mtime, timezone.utc)
    except OSError:
        last = None
    ready = last is not None and now - last <= BACKUP_LIMIT and not (folder / "FAILED").exists()
    # Written by deploy/production/offsite.sh. Neither file exists while a copy away from this server was never tried.
    try:
        away = datetime.fromtimestamp((folder / "OFFSITE_OK").stat().st_mtime, timezone.utc)
    except OSError:
        away = None
    failed = (folder / "OFFSITE_FAILED").exists()
    offsite = {"ready": away is not None and now - away <= BACKUP_LIMIT and not failed,
               "lastAt": away.isoformat() if away else None} if away or failed else None
    return {"ready": ready, "lastAt": last.isoformat() if last else None, "offsite": offsite}


WATCH_SECONDS = 10


def watched_addresses(environment=os.environ) -> list[str]:
    """Other sites this one looks after (YHCPOWER_WATCH_ADDRESSES, separated by commas), https only."""
    return [item for item in (part.strip() for part in environment.get("YHCPOWER_WATCH_ADDRESSES", "").split(",")) if item.startswith("https://")]


def unreachable(addresses: list[str], fetch=None) -> list[str]:
    """Host names that did not answer twice in a row, so a restart of a few seconds is not reported."""
    from urllib.parse import urlsplit
    from urllib.request import Request, urlopen

    def answers(address):
        try:
            with urlopen(Request(address, headers={"User-Agent": "YHCPowerOS-watch"}), timeout=WATCH_SECONDS) as reply:
                return 200 <= reply.status < 400
        except (OSError, ValueError):
            return False
    fetch, down = fetch or answers, []
    for address in addresses:
        if not fetch(address):
            time.sleep(3 if fetch is answers else 0)
            if not fetch(address):
                down.append(urlsplit(address).hostname or address)
    return down


def read_machine():
    used = shutil.disk_usage("/")
    percent = round(100 * used.used / (used.used + used.free)) if used.used + used.free else 0
    return {"startedAt": STARTED.isoformat(),
            "disk": {"ready": percent < DISK_LIMIT_PERCENT, "usedPercent": percent, "freeBytes": used.free},
            "backup": read_backup(os.environ.get("YHC_BACKUP_DIR"), datetime.now(timezone.utc))}
