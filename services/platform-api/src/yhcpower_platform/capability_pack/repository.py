"""One draft, check, publish, stop and history store for every country-owned plugin; memory is a test port."""
from ..database import connect as pooled_connect
import asyncio
import json
from copy import deepcopy
from uuid import UUID, uuid4


def empty(pack, country):
    return dict(countryCode=country, category=pack.category, presetKey=pack.key, objectId=None,
                revision=0, status='MISSING', draft=None, current=None)


def fingerprint(pack, row):
    return pack.content_sha256(dict(revision=row['revision'], contentSha256=row['draft']['contentSha256'], contractVersion='1.0.0'))


class UnavailableRepository:
    def __init__(self, pack): self.pack = pack

    async def state(self, *args):
        raise self.pack.error('STORAGE_UNAVAILABLE', 503)
    states = state
    history = state
    write = state


class InMemoryRepository:
    def __init__(self, pack):
        self.pack = pack; self.rows = {}; self.releases = {}; self.lock = asyncio.Lock()

    async def state(self, country):
        async with self.lock:
            return deepcopy(self.rows.get(country, empty(self.pack, country)))

    async def states(self, country):
        return [await self.state(country)] if country in self.rows else []

    async def history(self, country, release):
        async with self.lock:
            record = self.releases.get(release)
            if not record or record['countryCode'] != country or record['status'] not in ('PUBLISHED', 'INACTIVE'):
                raise self.pack.error('RELEASE_NOT_FOUND', 404)
            return deepcopy(record)

    async def write(self, action, country, expected, configuration, actor, proof=None, release=None):
        async with self.lock:
            row = deepcopy(self.rows.get(country, empty(self.pack, country)))
            if row['status'] == 'REMOVED': raise self.pack.error('REMOVED')
            if row['revision'] != expected: raise self.pack.error('REVISION_CONFLICT')
            if action == 'save':
                row['objectId'] = row['objectId'] or str(uuid4())
                draft = row['draft'] or dict(objectId=row['objectId'], releaseId=str(uuid4()),
                    version=max([r['version'] for r in self.releases.values() if r['objectId'] == row['objectId']], default=0)+1,
                    countryCode=country, category=self.pack.category, presetKey=self.pack.key, status='DRAFT')
                draft.update(configuration=deepcopy(configuration), contentSha256=self.pack.content_sha256(configuration), updatedBy=actor)
                row['draft'] = draft
                if row['current'] is None: row['status'] = 'DRAFT'
            elif action == 'publish':
                if row['draft'] is None: raise self.pack.error('DRAFT_MISSING', 422)
                if proof != fingerprint(self.pack, row): raise self.pack.error('VALIDATION_CONFLICT')
                missing = self.pack.publication_missing_fields(row['draft']['configuration'])
                if missing: raise self.pack.error('INCOMPLETE', 422, missing)
                if row['current']:
                    old = deepcopy(row['current']); old['status'] = 'INACTIVE'; self.releases[old['releaseId']] = old
                current = deepcopy(row['draft']); current.update(status='PUBLISHED', publishedBy=actor)
                self.releases[current['releaseId']] = deepcopy(current)
                row.update(current=current, draft=None, status='PUBLISHED')
            elif action in ('stop', 'remove'):
                if (row['current'] or {}).get('releaseId') != release: raise self.pack.error('RELEASE_CONFLICT')
                if row['objectId'] is None: raise self.pack.error('NOT_FOUND', 404)
                if action == 'stop' and row['status'] != 'PUBLISHED': raise self.pack.error('NOT_PUBLISHED', 422)
                if row['current']:
                    row['current']['status'] = 'INACTIVE'; self.releases[release] = deepcopy(row['current'])
                row['status'] = 'STOPPED' if action == 'stop' else 'REMOVED'
            else: raise self.pack.error('INPUT_INVALID', 422)
            row['revision'] += 1; self.rows[country] = row
            return deepcopy(row)


class PostgresRepository:
    def __init__(self, pack, database_url): self.pack = pack; self.database_url = database_url

    async def _call(self, operation):
        import asyncpg
        connection = None
        try:
            connection = await pooled_connect(self.database_url, timeout=10)
            return await operation(connection)
        except self.pack.error_type: raise
        except Exception as error:
            # Never expose connection strings, credentials or SQL to the client.
            message = str(error)
            codes = ('REVISION_CONFLICT', 'VALIDATION_CONFLICT', 'RELEASE_CONFLICT', 'REMOVED', 'DRAFT_MISSING', 'NOT_PUBLISHED', 'INPUT_INVALID', 'INCOMPLETE', 'NOT_FOUND')
            suffix = next((x for x in codes if self.pack.prefix+'_'+x in message), None)
            if suffix:
                raise self.pack.error(suffix, 404 if suffix == 'NOT_FOUND' else 422 if suffix in ('INPUT_INVALID','INCOMPLETE','DRAFT_MISSING','NOT_PUBLISHED') else 409) from None
            raise self.pack.error('STORAGE_UNAVAILABLE', 503) from None
        finally:
            if connection is not None: await connection.close()

    async def state(self, country):
        async def query(c):
            raw = await c.fetchval('SELECT public.simulation_preset_state($1,$2,$3)', country, self.pack.category, self.pack.key)
            return json.loads(raw) if raw else empty(self.pack, country)
        return await self._call(query)

    async def states(self, country):
        row = await self.state(country)
        return [] if row['objectId'] is None else [row]

    async def history(self, country, release):
        async def query(c):
            raw = await c.fetchval('SELECT public.simulation_preset_history($1,$2,$3)', country, self.pack.category, UUID(release))
            if not raw: raise self.pack.error('RELEASE_NOT_FOUND', 404)
            return json.loads(raw)
        return await self._call(query)

    async def write(self, action, country, expected, configuration, actor, proof=None, release=None):
        async def query(c):
            raw = await c.fetchval(f'SELECT public.{self.pack.write_function}($1,$2,$3,$4::jsonb,$5,$6,$7)',
                action, country, expected, json.dumps(configuration, ensure_ascii=False) if configuration is not None else None,
                UUID(actor), proof, UUID(release) if release else None)
            return json.loads(raw)
        return await self._call(query)
