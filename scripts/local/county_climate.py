"""本机开发库的区县气候目录：安装包只带省和市的目录，区县的逐时数据在，目录要重建。

只给 dev_catalog.py 使用。逐时数据原样采用；包里没有的内容这样补：
- 省、市目录本来就取自某个区县的坐标、参考倾角和发电修正系数，这个区县直接用回它们。
- 其余区县用所在城市的坐标和修正系数，倾角按自己的辐射计算。
- 所在城市也没有坐标的，不补坐标，只能用于风速、气温等，不能测算光伏。
"""
import gzip
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path
from types import SimpleNamespace

REPOSITORY = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY / 'apps/desktop/load-engine'))
from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore  # noqa: E402
from yhcpower_platform.weather_resource.irradiance_correction import prepare_city_reference_copy, seal_metadata  # noqa: E402
from yhcpower_platform.weather_resource.reference_tilt import reference_tilt  # noqa: E402
from yhcpower_platform.weather_resource.service import _summary  # noqa: E402

RADIATION = ('ghi_w_m2', 'dni_w_m2', 'dhi_w_m2')


def _files(folder):
    return sorted(path.name.removesuffix('.json.gz') for path in folder.glob('*.json.gz'))


def _read(folder, places, digest):
    """What the catalog keeps about one annual file; None for a province or a city."""
    store = WeatherArtifactStore(folder)
    series = store.read(digest)
    if series.level != 'COUNTY':
        return None
    # The first and last hours of the year can be missing. They are night hours: no radiation.
    filled = SimpleNamespace(year=series.year, hours=series.hours, values={**series.values, **{
        field: tuple(0. if value is None else value for value in series.values[field]) for field in RADIATION}})
    tilt = reference_tilt(filled, coordinates=places.get(series.location_key), artifact_sha256=digest)
    proofs = json.loads(gzip.decompress(store.read_bytes(digest)))['proofHashes']
    return series.location_key, series.year, digest, proofs, _summary(series), tilt


def county_rows(folder, manifest, kept):
    """The first time takes minutes, so the result is kept beside the other local files."""
    if not kept.is_file():
        print('正在整理区县气候目录，只有第一次需要几分钟', flush=True)
        rows, missing = county_metadata(folder, manifest)
        kept.with_suffix('.part').write_bytes(gzip.compress(json.dumps(dict(rows=rows, missing=missing), ensure_ascii=False).encode()))
        kept.with_suffix('.part').replace(kept)
    return json.loads(gzip.decompress(kept.read_bytes()))['rows']


def county_metadata(folder, manifest):
    """Rows for the counties, and the names of those that stay without coordinates."""
    regions = {row['regionObjectId']: row for row in manifest['regions']}
    bases = {row['regionObjectId']: row for row in manifest['baseResources']}
    shared = json.loads((REPOSITORY / 'apps/desktop/shared/government-seat-coordinates.v1.json').read_text(encoding='utf-8'))
    points = {row['regionObjectId']: row for row in [*shared['records'], *(row for row in bases.values() if row.get('coordinates'))]}
    # The county that a province or city took its place from, by the name of its annual file.
    sources = {row['pvReferenceTilt']['sourceArtifactSha256']: row for row in bases.values() if row.get('pvReferenceTilt') and row.get('coordinates')}
    parents = {key: row['parentRegionObjectId'] for key, row in regions.items() if row['level'] == 'COUNTY'}
    places = {key: points[parent]['coordinates'] for key, parent in parents.items() if parent in points}
    annual, known = folder / 'annual', {row['regionObjectId'] for row in manifest['resources'] if row['level'] == 'COUNTY'}
    with ProcessPoolExecutor() as pool:
        found = [row for row in pool.map(partial(_read, annual, places), _files(annual), chunksize=32) if row and row[0] in known]
    rows, missing = [], []
    for key, year, digest, proofs, summary, tilt in found:
        region, parent, source = regions[key], bases.get(parents[key]), sources.get(digest)
        point = source or points.get(parents[key])
        row = dict(countryCode=manifest['countryCode'], regionObjectId=key, regionReleaseId=region['regionReleaseId'], year=year,
                   displayName=region['displayName'], level='COUNTY', sourceAdminCode=region['regionCode'].rsplit('_', 1)[-1],
                   artifactSha256=digest, summary=summary, proofHashes=proofs, boundaryGaps=[], expectedMembers=1, expectedLeaves=1,
                   evidenceLevel='LOCAL_REBUILD', formalParentObjectId=parents[key],
                   formalGeoSnapshotSha256=manifest['baseResources'][0]['formalGeoSnapshotSha256'],
                   normalizationRule='LST_VERIFIED_TO_BJT_START_0_23_V1', aggregationRule='VALID_COUNTY_MEAN_THEN_EQUAL_VALID_CITY_MEAN_V1')
        if point:
            row.update(coordinates=point['coordinates'], coordinateSource=point['coordinateSource'] if source else '所在城市坐标')
            row['pvReferenceTilt'] = source['pvReferenceTilt'] if source else tilt
        else:
            missing.append(region['displayName'])
        correction = (source or {}).get('pvIrradianceCorrection')
        if correction:
            row['pvIrradianceCorrection'] = {name: value for name, value in correction.items() if name != 'sourceReference'}
        elif parent and parent['level'] == 'CITY' and parent.get('pvIrradianceCorrection'):
            yearly = summary['ghi_w_m2']['mean'] * summary['ghi_w_m2']['expectedHours'] / 1000
            grade = 1 + sum(yearly < limit for limit in (1750, 1400, 1050))
            row = prepare_city_reference_copy({**row, 'pvIrradianceCorrection': dict(reference=dict(resourceClass=grade))}, parent)
        rows.append(seal_metadata(row))
    return rows, missing


