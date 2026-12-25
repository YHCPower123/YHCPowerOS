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


def test_simultaneous_requests_share_one_read_and_one_may_leave():
    async def scenario():
        source, ready = Source(), asyncio.Event()

        async def slow():
            source.reads += 1
            await ready.wait()
            return source.reads
        cache = RevisionCache(source.current)
        waiting = [asyncio.create_task(cache.get('CN', slow)) for _ in range(5)]
        await asyncio.sleep(0.01)
        waiting[0].cancel()
        await asyncio.sleep(0)
        ready.set()
        assert await asyncio.gather(*waiting[1:]) == [1, 1, 1, 1]
        assert source.reads == 1
    asyncio.run(scenario())


def test_failed_read_reaches_everyone_and_is_tried_again():
    async def scenario():
        source = Source()

        async def broken():
            source.reads += 1
            raise ValueError('down')
        cache = RevisionCache(source.current)
        results = await asyncio.gather(*(cache.get('CN', broken) for _ in range(3)), return_exceptions=True)
        assert [str(error) for error in results] == ['down'] * 3 and source.reads == 1
        assert await cache.get('CN', source.read) == 0
    asyncio.run(scenario())


def test_a_province_with_several_price_areas_uses_the_one_of_its_government_seat():
    from test_country_catalog import record, seeded_service, uid

    async def run():
        service = await seeded_service()
        repo = service.repository
        await repo.save('geo-grid', record('PRICE_AREA', 13, 113, dict(priceAreaCode='SYNTHETIC_SEAT', displayName='合成省会价区')))
        for number, code, level, parent in ((30, 'CN_C_4401', 'CITY', 102), (31, 'CN_D_440104000000', 'COUNTY', 130)):
            await repo.save('geo-grid', record('ADMIN_REGION', number, 100 + number, dict(
                regionCode=code, displayName=code, level=level, parentRegionReleaseId=uid(parent), active=True)))
        await repo.save('geo-grid', record('REGION_PRICE_AREA_BINDING', 40, 140, dict(regionObjectId=uid(30),
            gridAreaObjectId=None, priceAreaObjectId=uid(13), coverageType='COMBINATION', isDefault=False), schema_version='2.0.0'))
        asked = dict(country_code='CN', province_object_id=uid(2), city_object_id=None, county_object_id=None,
                     grid_area_object_id=None, catalog_type='tou-plans')

        async def month(**more):
            return await service.resolve_price_area_month(**{**asked, **more}, business_month='2026-08',
                                                          effective_at='2026-08-01T00:00:00Z')
        assert (await month())['status'] == 'AMBIGUOUS_MATCH'

        async def seats(_country):
            return {uid(2): uid(31)}
        service.region_seats = seats
        found = await month()
        assert (found['status'], found['priceAreaObjectId']) == ('RESOLVED', uid(13))
        assert found['provinceReleaseId'] and found['cityReleaseId'] is found['countyReleaseId'] is None
        year = await service.resolve_price_area_months(['2026-07', '2026-08'], **asked)
        assert [row['priceAreaObjectId'] for row in year['months']] == [uid(13)] * 2
        assert [row['businessMonth'] for row in year['months']] == ['2026-07', '2026-08']
        # The admin maintains exact areas, so it is still asked to choose.
        assert await service._seat_selection({**asked, 'catalog_type': 'proxy-tariffs-maintenance'}) is None
        assert (await month(include_navigation=True))['status'] == 'AMBIGUOUS_MATCH'
    asyncio.run(run())
