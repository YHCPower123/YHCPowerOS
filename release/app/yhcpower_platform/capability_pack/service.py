import re
from uuid import UUID
from .repository import fingerprint


class PackService:
    """What every plugin does the same way. A plugin whose published content differs by project type sets
    `pack.by_project`, and its reads then name the project type."""

    def __init__(self, pack, repository): self.pack = pack; self.repository = repository

    def _country(self, value):
        if not isinstance(value, str) or not re.fullmatch('[A-Z]{2}', value): raise self.pack.error('INPUT_INVALID', 422)
        return value

    def _revision(self, value):
        if type(value) is not int or not 0 <= value < 9007199254740991: raise self.pack.error('INPUT_INVALID', 422)
        return value

    async def state(self, c, key=None):
        if key is not None and key != self.pack.key: raise self.pack.error('NOT_FOUND', 404)
        row = await self.repository.state(self._country(c))
        return {**row, 'template': self.pack.initial_template(c) if row['objectId'] is None else None}

    async def list(self, c):
        return {'items': [r for r in await self.repository.states(self._country(c)) if r['status'] != 'REMOVED']}

    async def current(self, c, project=None):
        if self.pack.by_project and project not in self.pack.projects: raise self.pack.error('INPUT_INVALID', 422)
        row = await self.repository.state(self._country(c))
        record = row['current'] if row['status'] == 'PUBLISHED' else None
        if record:
            normalized = self.pack.normalize_configuration(record['configuration'])
            if normalized != record['configuration'] or self.pack.publication_missing_fields(normalized): raise self.pack.error('RECORD_INVALID', 409)
        return dict(countryCode=c, category=self.pack.category, **({'projectType': project} if self.pack.by_project else {}), revision=row['revision'],
            status='MISSING' if row['status'] == 'DRAFT' else row['status'], items=[record] if record else [])

    async def head(self, c, project=None):
        value = await self.current(c, project); record = value.pop('items')
        return {**value, 'releaseId': record[0]['releaseId'] if record else None, 'contentSha256': record[0]['contentSha256'] if record else None}

    async def history(self, c, release):
        if str(UUID(release)) != release: raise self.pack.error('INPUT_INVALID', 422)
        return await self.repository.history(self._country(c), release)

    async def save(self, c, key, expected, configuration, actor):
        if key != self.pack.key: raise self.pack.error('NOT_FOUND', 404)
        normalized = self.pack.normalize_configuration(configuration)
        if normalized['countryCode'] != self._country(c): raise self.pack.error('INPUT_INVALID', 422)
        return await self.repository.write('save', c, self._revision(expected), normalized, actor)

    async def validate(self, c, key, expected):
        row = await self.state(c, key)
        if row['revision'] != self._revision(expected): raise self.pack.error('REVISION_CONFLICT')
        if row['status'] == 'REMOVED': raise self.pack.error('REMOVED')
        if not row['draft']: raise self.pack.error('DRAFT_MISSING', 422)
        missing = self.pack.publication_missing_fields(row['draft']['configuration'])
        if missing: raise self.pack.error('INCOMPLETE', 422, missing)
        return {'revision': expected, 'validationFingerprint': fingerprint(self.pack, row)}

    async def publish(self, c, key, expected, proof, actor):
        if key != self.pack.key or not isinstance(proof, str) or not re.fullmatch('[a-f0-9]{64}', proof): raise self.pack.error('INPUT_INVALID', 422)
        return await self.repository.write('publish', self._country(c), self._revision(expected), None, actor, proof=proof)

    async def stop(self, c, key, expected, release, actor):
        return await self._end('stop', c, key, expected, release, actor)

    async def remove(self, c, key, expected, release, actor):
        return await self._end('remove', c, key, expected, release, actor)

    async def _end(self, action, c, key, expected, release, actor):
        if key != self.pack.key: raise self.pack.error('NOT_FOUND', 404)
        if release is not None and str(UUID(release)) != release: raise self.pack.error('INPUT_INVALID', 422)
        return await self.repository.write(action, self._country(c), self._revision(expected), None, actor, release=release)
