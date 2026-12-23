"""Read results kept only while the published catalog revision is unchanged.

The revision row is bumped in the same transaction as every formal catalog
change, so one small query decides whether a stored projection is still exact.
Stored values are shared between requests and must be treated as immutable.
"""
from collections import OrderedDict


class RevisionCache:
    def __init__(self, read_revision, *, size=32):
        self._read_revision, self._size = read_revision, size
        self._entries = OrderedDict()

    async def get(self, key, compute):
        revision = await self._read_revision()
        entry = self._entries.get(key)
        if entry is not None and entry[0] == revision:
            self._entries.move_to_end(key)
            return entry[1]
        value = await compute()
        # Keep the value only when no publication landed while it was computed.
        if revision == await self._read_revision():
            self._entries[key] = (revision, value)
            self._entries.move_to_end(key)
            while len(self._entries) > self._size:
                self._entries.popitem(last=False)
        return value
