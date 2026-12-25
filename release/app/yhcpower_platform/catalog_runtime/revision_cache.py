"""Read results kept only while the published catalog revision is unchanged.

The revision row is bumped in the same transaction as every formal catalog
change, so one small query decides whether a stored projection is still exact.
Stored values are shared between requests and must be treated as immutable.
Requests that ask for the same value while it is being read wait for that one read.
"""
import asyncio
from collections import OrderedDict


class RevisionCache:
    def __init__(self, read_revision, *, size=32):
        self._read_revision, self._size = read_revision, size
        self._entries = OrderedDict()
        self._reading = {}

    async def get(self, key, compute):
        revision = await self._read_revision()
        entry = self._entries.get(key)
        if entry is not None and entry[0] == revision:
            self._entries.move_to_end(key)
            return entry[1]
        reading = self._reading.get((key, revision))
        if reading is None:
            reading = asyncio.create_task(self._read(key, revision, compute))
            self._reading[key, revision] = reading
            reading.add_done_callback(lambda task: self._finish(key, revision, task))
        # A visitor who leaves must not take the read away from the others.
        return await asyncio.shield(reading)

    def _finish(self, key, revision, task):
        self._reading.pop((key, revision), None)
        if not task.cancelled():
            task.exception()

    async def _read(self, key, revision, compute):
        value = await compute()
        # Keep the value only when no publication landed while it was computed.
        if revision == await self._read_revision():
            self._entries[key] = (revision, value)
            self._entries.move_to_end(key)
            while len(self._entries) > self._size:
                self._entries.popitem(last=False)
        return value
