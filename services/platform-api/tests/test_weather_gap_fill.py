"""Missing hours at the turn of the year are filled from the hours beside them."""
import asyncio
from copy import deepcopy
import hashlib
from uuid import UUID

import pytest
from fastapi import HTTPException

from yhcpower_platform.weather_resource import gap_fill
from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore
from yhcpower_platform.weather_resource.irradiance_correction import seal_metadata
from yhcpower_platform.weather_resource.models import AnnualSeries, Coverage, FIELDS
from yhcpower_platform.weather_resource.query_service import WeatherQueryService
from yhcpower_platform.weather_resource.repository import InMemoryWeatherRepository
from yhcpower_platform.weather_resource.service import _summary
from yhcpower_platform.weather_resource.time_axis import year_hours

HOURS = year_hours(2024)
PROVINCE, COUNTY, WHOLE = (str(UUID(int=number)) for number in (1, 2, 3))
digest = lambda text: hashlib.sha256(text.encode()).hexdigest()


class Geo:
    def __init__(self, weather):
        self.weather, self.busy = weather, True

    async def current_publication_revision(self):
        # The first answer is already out of date: a price was published in between.
        busy, self.busy = self.busy, False
        return self.weather._catalog_revision + busy


def series(key, missing=(), level='COUNTY'):
    good, none = Coverage(1, 1, 1, 1), Coverage(0, 1, 0, 1)
    values = {field: [0. if field in gap_fill.RADIATION else 10. for _ in HOURS] for field in FIELDS}
    values['temp_c'][:5], values['temp_c'][-2:] = [1., 2., 3., 4., 5.], [7., 8.]
    for field in FIELDS:
        for index in missing:
            values[field][index] = None
    return AnnualSeries(key, level, 2024, HOURS, values, {f: [none if v is None else good for v in values[f]] for f in FIELDS}, frozenset({key}))


@pytest.mark.parametrize('missing,expected', [
    ([0], {0: (8 + 2) / 2}),                     # the hour before 1 January is the last one of December
    ([8783], {8783: (7 + 1) / 2}),
    ([100], {100: 10.}),
    ([0, 1, 2], {0: 7., 1: 6., 2: 5.}),          # from 8 to 4 in even steps
    ([8783, 0], {8783: 5.3333, 0: 3.6667}),      # one gap across the turn of the year: from 7 to 2
])
def test_short_gaps_take_the_values_beside_them(missing, expected):
    before = series(COUNTY, missing)
    after, notes = gap_fill.fill(before)
    assert {index: after.values['temp_c'][index] for index in missing} == expected
    assert all(after.values[field][index] == 0 for field in gap_fill.RADIATION for index in missing)
    assert _summary(after)['temp_c']['validHours'] == 8784 and _summary(after)['temp_c']['quality'] == 'INFO'
    assert [(note['hours'], note['fields']) for note in notes] == [(len(missing), list(FIELDS))]
    for field in FIELDS:  # observations stay exactly as they were
        assert all(new == old for new, old in zip(after.values[field], before.values[field]) if old is not None)


def test_long_gaps_and_daylight_stay_empty():
    after, notes = gap_fill.fill(series(COUNTY, [0, 1, 2, 3]))
    assert notes == [] and after.values['temp_c'][0] is None
    day = series(COUNTY, [0])
    ghi = list(day.values['ghi_w_m2'])
    ghi[1] = 5.
    day = AnnualSeries(COUNTY, 'COUNTY', 2024, HOURS, {**day.values, 'ghi_w_m2': ghi}, day.coverage, day.leaf_keys)
    after, _ = gap_fill.fill(day)
    assert after.values['ghi_w_m2'][0] is None and after.values['temp_c'][0] == 5.


def row(store, value, level, seat=None):
    proof = [digest('proof')]
    artifact = store.write(value, proof_hashes=proof)
    return seal_metadata(dict(
        countryCode='CN', regionObjectId=value.location_key, regionReleaseId=value.location_key, year=2024, level=level, displayName='甲',
        artifactSha256=artifact, formalGeoSnapshotSha256=digest('geo'), proofHashes=proof, summary=_summary(value), boundaryGaps=[dict(hours=1)],
        pvReferenceTilt=dict(status='AVAILABLE', tiltDeg='25.00', sourceArtifactSha256=seat or artifact),
        pvResourceBaseline=dict(generationHours='1200', sourceArtifactSha256=seat or artifact)))


def test_publishes_once_and_keeps_the_adopted_version(tmp_path):
    async def scenario():
        store, weather = WeatherArtifactStore(tmp_path / 'annual'), InMemoryWeatherRepository()
        county = row(store, series(COUNTY, [0]), 'COUNTY')
        province = row(store, series(PROVINCE, level='PROVINCE'), 'PROVINCE', county['artifactSha256'])
        whole = row(store, series(WHOLE), 'COUNTY')
        await weather.publish_batch([county, province, whole], country_code='CN', year=2024, actor_id=gap_fill.SITE)
        assert await gap_fill.run(weather, Geo(weather), store, store) == 2  # the county, and the province that uses its tilt
        new, above = await weather.get('CN', COUNTY, 2024), await weather.get('CN', PROVINCE, 2024)
        assert store.read(new['artifactSha256']).values['temp_c'][0] == 5.
        assert new['boundaryGaps'] == [] and new['filledHours'][0]['start'] == '2024-01-01T00:00'
        for changed, old in ((new, county), (above, province)):
            assert changed['pvReferenceTilt'] == {**old['pvReferenceTilt'], 'sourceArtifactSha256': new['artifactSha256']}
            assert changed['pvResourceBaseline'] == {**old['pvResourceBaseline'], 'sourceArtifactSha256': new['artifactSha256']}
        assert await weather.get('CN', WHOLE, 2024) == whole
        revision = await weather.revision()
        assert await gap_fill.run(weather, Geo(weather), store, store) == 0 and await weather.revision() == revision
        # A project that adopted the earlier version still reads exactly that version.
        service = WeatherQueryService(weather, store, None)
        old = await service.metadata('CN', COUNTY, 2024, county['resourceVersion'])
        assert old['metadata'] == county
        assert (await service.annual('CN', COUNTY, 2024, county['resourceVersion']))[0] == county['artifactSha256']
        with pytest.raises(HTTPException) as refused:
            await service.metadata('CN', COUNTY, 2024, digest('unknown'))
        assert refused.value.status_code == 409
    asyncio.run(scenario())


def test_starts_again_when_someone_published_meanwhile(tmp_path):
    class Busy(InMemoryWeatherRepository):
        interrupted = False

        async def publish_batch(self, rows, **options):
            if options.get('expected_weather_revision') is not None and not self.interrupted:
                self.interrupted = True
                other = seal_metadata({**deepcopy(self._rows['CN', COUNTY, 2024]), 'displayName': '乙'})
                await super().publish_batch([other], country_code='CN', year=2024, actor_id=gap_fill.SITE)
            return await super().publish_batch(rows, **options)

    async def scenario():
        store, weather = WeatherArtifactStore(tmp_path / 'annual'), Busy()
        await weather.publish_batch([row(store, series(COUNTY, [0]), 'COUNTY')], country_code='CN', year=2024, actor_id=gap_fill.SITE)
        assert await gap_fill.run(weather, Geo(weather), store, store) == 1
        found = await weather.get('CN', COUNTY, 2024)
        assert found['displayName'] == '乙' and found['summary']['temp_c']['validHours'] == 8784
    asyncio.run(scenario())
