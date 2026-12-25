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
    return {"ready": ready, "lastAt": last.isoformat() if last else None}


def read_machine():
    used = shutil.disk_usage("/")
    percent = round(100 * used.used / (used.used + used.free)) if used.used + used.free else 0
    return {"startedAt": STARTED.isoformat(),
            "disk": {"ready": percent < DISK_LIMIT_PERCENT, "usedPercent": percent, "freeBytes": used.free},
            "backup": read_backup(os.environ.get("YHC_BACKUP_DIR"), datetime.now(timezone.utc))}
