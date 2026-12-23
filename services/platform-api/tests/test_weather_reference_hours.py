"""Reference hours by province, city and county: inheritance, own values and own weather hours."""
import asyncio
from copy import deepcopy
import hashlib
from uuid import UUID

import pytest

from yhcpower_platform.weather_resource import reference_hours as module
from yhcpower_platform.weather_resource.irradiance_correction import sample_statistics, seal_metadata
from yhcpower_platform.weather_resource.models import FIELDS
from yhcpower_platform.weather_resource.reference_hours import ReferenceHoursError, WeatherReferenceHoursService
from yhcpower_platform.weather_resource.repository import InMemoryWeatherRepository

ACTOR = '00000000-0000-4000-8000-000000000001'
ids = {name: str(UUID(int=number)) for number, name in enumerate(('province', 'city', 'seat', 'county', 'other', 'far'), 1)}
P, CITY, SEAT, COUNTY, OTHER, FAR = ids.values()
REGIONS = [(P, None, 'PROVINCE', '甲省'), (CITY, P, 'CITY', '乙市'), (SEAT, CITY, 'COUNTY', '乙区'), (COUNTY, CITY, 'COUNTY', '丙县'),
           (OTHER, P, 'CITY', '丁市'), (FAR, OTHER, 'DISTRICT', '丁区')]
HOURS = {SEAT: '1200', COUNTY: '1100', FAR: '1400'}
digest = lambda text: hashlib.sha256(text.encode()).hexdigest()

SAMPLE = dict(year=2024, hours='1044', included=True, sampleId='S1', plantName='甲电站', sourceRefs=[dict(url='https://example.com/a', locator='第1页')])


class Geo:
    async def current_publication_revision(self):
        return 0

    async def list_published_geo_options(self, country, *_args, **_kwargs):
        return dict(countryCode=country, status='RESOLVED', regions=[
            dict(regionObjectId=key, parentRegionObjectId=parent, level=level, displayName=name) for key, parent, level, name in REGIONS])


def row(key, level, name, source):
    return seal_metadata(dict(
        countryCode='CN', regionObjectId=key, regionReleaseId=key, year=2024, level=level, displayName=name, artifactSha256=digest(key),
        formalGeoSnapshotSha256=digest('geo'), proofHashes=[digest('proof')], coordinates=[30.0, 110.0],
        summary={field: dict(quality='INFO', mean=160.0, expectedHours=8784) for field in FIELDS},
        pvReferenceTilt=dict(status='AVAILABLE', tiltDeg='25.00', sourceArtifactSha256=digest(source), albedo='0.2', solarSourceSha256=digest('solar'),
                             methodVersion='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1')))


def baseline(source, _annual):
    return dict(generationHours=HOURS[source['regionObjectId']], efficiencyRatio='0.82', hourCount=8760, azimuthDeg='180', includesFirstYearLid=True,
                referenceYear=2024, solarSourceSha256=digest('solar'), sourceArtifactSha256=source['artifactSha256'],
                sourceResourceVersion=source['resourceVersion'])


@pytest.fixture
def service(monkeypatch):
    monkeypatch.setattr(module, 'resource_baseline', baseline)
    weather = InMemoryWeatherRepository()
    sources = {P: SEAT, CITY: SEAT, OTHER: FAR}
    rows = [row(key, 'COUNTY' if level == 'DISTRICT' else level, name, sources.get(key, key)) for key, _, level, name in REGIONS]
    asyncio.run(weather.publish_batch(rows, country_code='CN', year=2024, actor_id=ACTOR))

    async def seats(_country):
        return sources
    return WeatherReferenceHoursService(weather, Geo(), type('Store', (), dict(read=staticmethod(lambda _digest: None)))(), seats)


async def state(service):
    found = await service.list('CN', 2024, '2026-12', P)
    return found['revision'], {item['regionObjectId']: item for item in found['items']}


async def publish(service, region, hours):
    revision, items = await state(service)
    saved = await service.save('CN', 2024, '2026-12', region, revision, items[region]['draftRevision'], dict(hours=hours, sourceNote='实际项目'), ACTOR)
    return await service.publish('CN', 2024, '2026-12', region, saved['revision'], saved['item']['draftRevision'], ACTOR)


def test_regions_without_a_value_use_the_one_above_and_keep_their_own_weather_hours(service):
    async def run():
        await publish(service, COUNTY, '1210')
        await publish(service, P, '1320')
        _, items = await state(service)
        assert items[P]['correctionRatio'] == items[OTHER]['correctionRatio'] == items[FAR]['correctionRatio'] == '1.1'
        assert items[P]['inheritedFrom'] is None and items[P]['resourceHours'] == '1200'
        assert items[FAR]['inheritedFrom'] == dict(regionObjectId=P, displayName='甲省', level='PROVINCE')
        # The county had its own weather hours and its own value before the province was published.
        assert (items[COUNTY]['referenceHours'], items[COUNTY]['resourceHours'], items[COUNTY]['inheritedFrom']) == ('1210', '1100', None)
        assert items[FAR]['resourceHours'] is None
        assert (await service.resource_hours('CN', 2024, '2026-12', FAR))['resourceHours'] == '1400'
    asyncio.run(run())


def test_a_city_value_reaches_its_counties_and_its_removal_returns_to_the_province(service):
    async def run():
        await publish(service, P, '1320')
        await publish(service, CITY, '1260')
        _, items = await state(service)
        assert items[CITY]['correctionRatio'] == items[SEAT]['correctionRatio'] == items[COUNTY]['correctionRatio'] == '1.05'
        assert items[SEAT]['inheritedFrom']['displayName'] == '乙市' and items[OTHER]['correctionRatio'] == '1.1'
        assert items[SEAT]['resourceHours'] == '1200'
        await publish(service, P, '1440')
        revision, items = await state(service)
        assert items[CITY]['correctionRatio'] == '1.05' and items[OTHER]['correctionRatio'] == '1.2'
        await service.delete('CN', 2024, '2026-12', CITY, revision, items[CITY]['draftRevision'], True, ACTOR)
        _, items = await state(service)
        assert items[CITY]['correctionRatio'] == items[COUNTY]['correctionRatio'] == '1.2'
        assert items[CITY]['inheritedFrom']['displayName'] == '甲省' and items[CITY]['resourceHours'] == '1200'
    asyncio.run(run())


def test_removing_the_province_value_keeps_the_city_value(service):
    async def run():
        await publish(service, P, '1320')
        await publish(service, CITY, '1260')
        revision, items = await state(service)
        await service.delete('CN', 2024, '2026-12', P, revision, items[P]['draftRevision'], True, ACTOR)
        _, items = await state(service)
        assert items[P]['sourceKind'] == items[OTHER]['sourceKind'] == 'REMOVED' and items[CITY]['correctionRatio'] == '1.05'
    asyncio.run(run())


def test_unknown_regions_and_a_changed_draft_are_refused(service):
    async def run():
        with pytest.raises(ReferenceHoursError):
            await service.list('CN', 2024, '2026-12', CITY)
        with pytest.raises(ReferenceHoursError):
            await service.save('CN', 2024, '2026-12', str(UUID(int=99)), 1, 0, dict(hours='1', sourceNote='x'), ACTOR)
        with pytest.raises(ReferenceHoursError):
            await service.publish('CN', 2024, '2026-12', CITY, 1, 0, ACTOR)
        assert [item['regionObjectId'] for item in (await service.list('CN', 2024, '2026-12'))['items']] == [P]
    asyncio.run(run())


def test_earlier_data_that_shared_hours_takes_the_coefficient_above(service):
    async def run():
        await publish(service, P, '1320')
        _, rows, _ = await service.repo.read('CN', 2024, {key for key, *_ in REGIONS})
        parents = {key: parent for key, parent, *_ in REGIONS}
        # As published earlier: the hours of the province over the weather hours of the city.
        old = deepcopy(rows[OTHER])
        old['pvIrradianceCorrection']['ratio'], old['pvGenerationReference']['correctionRatio'] = '0.942857142857', '0.942857142857'
        old = seal_metadata(old)
        measured = deepcopy(rows[CITY])
        measured.pop('pvGenerationReference')
        measured['pvIrradianceCorrection'] = dict(
            methodVersion='PV_IRRADIANCE_EMPIRICAL_V1', baseline=measured['pvIrradianceCorrection']['baseline'], notes=['实测'],
            **sample_statistics([SAMPLE], baseline_hours='1200'))
        changed = {row['regionObjectId']: row for row in module.share_coefficients({**rows, OTHER: old, CITY: measured}, parents)}
        assert changed[OTHER]['pvIrradianceCorrection']['ratio'] == '1.1' and changed[OTHER]['resourceVersion'] != old['resourceVersion']
        # A city with its own measured coefficient stays, and its counties follow it.
        assert CITY not in changed and P not in changed
        assert changed[COUNTY]['pvIrradianceCorrection']['ratio'] == '0.87' and module.origin(changed[COUNTY]) == CITY
        assert module.share_coefficients({**rows, OTHER: old, CITY: measured, **changed}, parents) == []
    asyncio.run(run())
