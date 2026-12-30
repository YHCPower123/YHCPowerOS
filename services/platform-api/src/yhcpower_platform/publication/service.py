"""Change counters for clients and the publication list for the admin."""
from __future__ import annotations
from ..database import connect as pooled_connect

import time

import asyncpg

from .registry import CONTENTS, KINDS

# Clients ask again after this long. A publication therefore reaches a running desktop within
# this time plus the time its own update takes.
CHECK_AFTER_SECONDS = 300
# Many clients asking at once share one database read.
KEEP_SECONDS = 5


class PublicationError(Exception):
    code, status = "PUBLICATION_STORAGE_UNAVAILABLE", 503


class PostgresPublicationRepository:
    def __init__(self, database_url: str):
        self.database_url = database_url

    async def _run(self, action):
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=5, command_timeout=20)
            return await action(connection)
        except (asyncpg.PostgresError, OSError, TimeoutError):
            raise PublicationError() from None
        finally:
            if connection is not None:
                await connection.close()

    async def clock(self) -> dict[str, tuple[int, object]]:
        rows = await self._run(lambda c: c.fetch("SELECT kind,sequence,changed_at FROM public.publication_clock"))
        return {row["kind"]: (row["sequence"], row["changed_at"]) for row in rows}

    async def status(self):
        async def read(connection):
            published = await connection.fetch("SELECT kind,published,last_published FROM public.publication_status()")
            waiting = await connection.fetch("SELECT page,waiting FROM public.admin_waiting_drafts()")
            # Spreadsheets a colleague submitted also wait for the owner.
            imports = await connection.fetch("SELECT page,count(*) AS waiting FROM public.data_import_batch WHERE status='WAITING' GROUP BY page")
            # The map is published as a whole; what waits is counted by its own tables.
            maps = await connection.fetchrow("SELECT count(*) AS published,max(published_at) AS last FROM public.energy_map_publication")
            changes = await connection.fetchval("SELECT (SELECT count(*) FROM public.energy_map_item WHERE changed_at>coalesce($1,'-infinity'))+"
                                                "(SELECT count(*) FROM public.energy_map_company WHERE changed_at>coalesce($1,'-infinity'))", maps["last"])
            tally = {"map-release": changes} if changes else {}
            for row in (*waiting, *imports):
                tally[row["page"]] = tally.get(row["page"], 0) + row["waiting"]
            return ({**{row["kind"]: (row["published"], row["last_published"]) for row in published},
                     **({"ENERGY_MAP": (min(maps["published"], 1), maps["last"])} if maps["last"] else {})}, tally)
        return await self._run(read)


class PublicationService:
    def __init__(self, repository, *, now=time.monotonic):
        self.repository, self._now = repository, now
        self._heads, self._read_at = None, 0.0

    async def heads(self) -> dict:
        """One counter per content; a counter only ever grows, and grows with every publication."""
        if self._heads is None or self._now() - self._read_at >= KEEP_SECONDS:
            clock = await self.repository.clock()
            contents = {content.key: sum(clock.get(kind, (0, None))[0] for kind in content.kinds) for content in CONTENTS}
            # Content a newer server knows and this list does not yet name still moves the total.
            total = sum(sequence for sequence, _ in clock.values())
            self._heads = {"sequence": total, "contents": contents, "checkAfterSeconds": CHECK_AFTER_SECONDS}
            self._read_at = self._now()
        return self._heads

    async def overview(self) -> dict:
        clock = await self.repository.clock()
        published, waiting = await self.repository.status()
        items = []
        for content in CONTENTS:
            times = [value for kind in content.kinds for value in (published.get(kind, (0, None))[1], clock.get(kind, (0, None))[1])
                     if value is not None]
            items.append({
                "key": content.key, "title": content.title, "group": content.group, "page": content.pages[0],
                "delivery": content.delivery,
                "published": sum(published.get(kind, (0, None))[0] for kind in content.kinds),
                "drafts": sum(waiting.get(page, 0) for page in content.pages),
                "lastChangedAt": max(times).isoformat() if times else None,
                "sequence": sum(clock.get(kind, (0, None))[0] for kind in content.kinds),
            })
        return {"items": items, "checkAfterSeconds": CHECK_AFTER_SECONDS,
                "unlisted": sorted((set(clock) | set(published)) - KINDS)}
