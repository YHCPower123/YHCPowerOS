"""Provinces first, one province later, and reads kept only for one revision."""
import asyncio

from starlette.testclient import TestClient

from yhcpower_platform.catalog_runtime.region_scope import scope_regions
from yhcpower_platform.catalog_runtime.revision_cache import RevisionCache
from yhcpower_platform.response_compression import CatalogCompression


def region(identity, level, parent=None):
    return {'regionObjectId': identity, 'level': level, 'parentRegionObjectId': parent}


REGIONS = [region('a', 'PROVINCE'), region('b', 'PROVINCE'), region('a1', 'CITY', 'a'),
           region('b1', 'CITY', 'b'), region('a1x', 'COUNTY', 'a1')]


def test_region_scope_returns_provinces_or_one_complete_tree():
    assert scope_regions(REGIONS) is REGIONS
    assert [row['regionObjectId'] for row in scope_regions(REGIONS, provinces_only=True)] == ['a', 'b']
    assert [row['regionObjectId'] for row in scope_regions(REGIONS, province_object_id='a')] == ['a', 'a1', 'a1x']
    assert scope_regions(REGIONS, province_object_id='missing') == []


def test_region_scopes_together_cover_every_region():
    provinces = [row['regionObjectId'] for row in scope_regions(REGIONS, provinces_only=True)]
    found = [row['regionObjectId'] for item in provinces for row in scope_regions(REGIONS, province_object_id=item)]
    assert sorted(found) == sorted(row['regionObjectId'] for row in REGIONS)


class Source:
    def __init__(self):
        self.revision = self.reads = 0
        self.publish_during_read = False

    async def current(self):
        return self.revision

    async def read(self):
        self.reads += 1
        value = self.revision
        if self.publish_during_read:
            self.revision += 1
        return value


def test_kept_read_is_dropped_by_the_next_publication():
    async def scenario():
        source = Source()
        cache = RevisionCache(source.current)
        assert [await cache.get('CN', source.read) for _ in range(3)] == [0, 0, 0]
        assert source.reads == 1
        source.revision = 1
        assert await cache.get('CN', source.read) == 1
        assert source.reads == 2
    asyncio.run(scenario())


def test_read_overtaken_by_a_publication_is_not_kept():
    async def scenario():
        source = Source()
        cache = RevisionCache(source.current)
        source.publish_during_read = True
        await cache.get('CN', source.read)
        source.publish_during_read = False
        assert await cache.get('CN', source.read) == 1
        assert source.reads == 2
    asyncio.run(scenario())


def test_kept_reads_are_bounded_by_least_recent_use():
    async def scenario():
        source = Source()
        cache = RevisionCache(source.current, size=2)
        for key in ('a', 'b', 'a', 'c', 'a'):
            await cache.get(key, source.read)
        assert source.reads == 3
        await cache.get('b', source.read)
        assert source.reads == 4
    asyncio.run(scenario())


def test_only_listed_catalog_reads_are_compressed_and_only_on_request():
    body = b'{"rows":"' + b'x' * 5000 + b'"}'

    async def app(scope, receive, send):
        await send({'type': 'http.response.start', 'status': 200,
                    'headers': [(b'content-type', b'application/json'), (b'content-length', str(len(body)).encode())]})
        await send({'type': 'http.response.body', 'body': body})

    client = TestClient(CatalogCompression(app))
    listed, other = '/api/v2/catalog/geo-grid/options', '/api/v2/session'
    small = client.get(listed, headers={'accept-encoding': 'gzip'})
    assert small.headers['content-encoding'] == 'gzip' and small.content == body
    assert 'content-encoding' not in client.get(listed, headers={'accept-encoding': 'identity'}).headers
    assert 'content-encoding' not in client.get(other, headers={'accept-encoding': 'gzip'}).headers
