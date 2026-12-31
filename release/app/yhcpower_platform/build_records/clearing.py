"""Clears the contents of 工程记录 and of the files of 项目大厅 from the server once their days are over. The entries stay: what the file was, its sha256,
who sent it and when.

Only a content with a day in keep_until that is over is ever cleared. Files sent with OEM, in a paying team or with bought room have no day.
The days are those of the cloud projects (build_space_terms), decided when a file is sent. Whoever pays in the meantime
keeps for good what is still there; when the membership or the pack ends, nothing that was kept gets a day again (build_file_keep in the
database, which also runs at the moment of paying). Runs under the same switch as the clearing of cloud
projects, YHCPOWER_TEMPORARY_PURGE=1, because a deleted file cannot be brought back.
"""
from __future__ import annotations

import asyncio
import logging

from ..database import connect
from ..temporary_purge import BATCH, SECONDS
from . import storage

log = logging.getLogger(__name__)
# Asked once more at the moment of clearing, so that a payment in the same second counts.
STILL_DUE = ("content_gone_at IS NULL AND keep_until<=now() AND (SELECT public.build_space_terms(coalesce(t.owner_user_id,p.owner_user_id))->>'keepDays' IS NOT NULL "
             "FROM public.build_step s JOIN public.platform_project p USING(project_id) LEFT JOIN public.team t ON t.team_id=p.team_id WHERE s.step_id=build_file.step_id)")
HALL_DUE = "content_gone_at IS NULL AND keep_until<=now() AND public.build_space_terms(account_id)->>'keepDays' IS NOT NULL"


async def clear(database_url: str) -> int:
    """One round. A content that cannot be deleted stays listed and is tried again in the next round."""
    connection = await connect(database_url, timeout=5, command_timeout=60)
    cleared = 0
    try:
        await connection.execute("SELECT public.build_file_keep(NULL)")
        due = await connection.fetch("SELECT * FROM (SELECT file_id,place,sha256,keep_until,false AS hall FROM public.build_file WHERE content_gone_at IS NULL AND keep_until<=now() "
                                     "UNION ALL SELECT file_id,place,sha256,keep_until,true FROM public.hall_file WHERE content_gone_at IS NULL AND keep_until<=now()) x ORDER BY keep_until LIMIT $1", BATCH)
        for row in due:
            try:
                async with connection.transaction():
                    # The lock of the uploads: nobody begins to use the same content while it goes.
                    await connection.execute("SELECT pg_advisory_xact_lock(192)")
                    if await connection.fetchval(f"UPDATE public.{'hall_file' if row['hall'] else 'build_file'} SET content_gone_at=clock_timestamp() WHERE file_id=$1 AND {HALL_DUE if row['hall'] else STILL_DUE} RETURNING 1", row["file_id"]) is None:
                        continue
                    if not await connection.fetchval("SELECT EXISTS(SELECT 1 FROM public.kept_file WHERE place=$1 AND sha256=$2 AND content_gone_at IS NULL)", row["place"], row["sha256"]):
                        await storage.remove(row["place"], row["sha256"])
                cleared += 1
            except storage.ContentError as error:
                log.warning("build records: a content could not be cleared: %s", error)
    finally:
        await connection.close()
    if cleared:
        log.info("build records: cleared the contents of %d files", cleared)
    return cleared


async def run(database_url: str) -> None:
    while True:
        more = False
        try:
            more = await clear(database_url) == BATCH
        except asyncio.CancelledError:
            raise
        except Exception as error:
            log.warning("build records: the clearing did not run: %s", type(error).__name__)
        await asyncio.sleep(1 if more else SECONDS)
