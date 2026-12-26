"""Collects hourly climate data for places that have none: python -m yhcpower_platform.weather_resource.collect

    table <file.xlsx>   lists the districts and counties without climate data; people fill in the coordinates
    check <file.xlsx>   checks the filled table, downloads nothing
    run <file.xlsx>     downloads, checks and publishes

Source: NASA POWER hourly point data (CC BY 4.0, no account needed), always the year 2024, which every
reference tilt and resource hour in the platform is based on. The hours are asked for in UTC with one day
before the year, so the Beijing-time year is complete. Published places are never replaced, so a run that
was interrupted can simply be started again. A city or province without data gets the climate of the county
where its government sits. The rules for people are in docs/data-collection.
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import timedelta
import hashlib
import json
from math import isfinite
from pathlib import Path
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .artifacts import WeatherArtifactStore
from .gap_fill import SITE, fill
from .importer import PARAMS
from .irradiance_correction import seal_metadata
from .models import AnnualSeries, Coverage, FIELDS
from .reference_hours import share_coefficients
from .reference_tilt import reference_tilt
from .service import _summary
from .time_axis import verify_power_response_point, year_hours

ADDRESS = "https://power.larc.nasa.gov/api/temporal/hourly/point"
YEAR = 2024
RULE = "NASA_EXPLICIT_UTC_TO_BJT_COMPLETE_WINDOW_V1"
UNITS = dict(zip(FIELDS, ("Wh/m^2", "Wh/m^2", "Wh/m^2", "C", "m/s", "%", "kPa")))
# Physically possible values; anything outside is a damaged answer, not weather.
LIMITS = dict(zip(FIELDS, ((0, 1500), (0, 1000), (0, 1200), (-70, 60), (0, 90), (0, 100.5), (40, 110))))
HEADERS = ("省", "市", "区县", "纬度", "经度", "坐标来源")
BATCH = 10
PAUSE = 2.0
WAITS = (10, 30, 60)


class CollectError(Exception):
    """A sentence for the person who runs the command."""


@dataclass(frozen=True)
class Place:
    region: dict
    names: tuple[str, str, str]
    latitude: float
    longitude: float
    source: str

    @property
    def title(self) -> str:
        return " ".join(filter(None, self.names))


def names_of(regions: dict[str, dict], identity: str) -> tuple[str, str, str]:
    found, seen = {}, set()
    while identity in regions and identity not in seen:
        seen.add(identity)
        found[regions[identity]["level"]] = regions[identity]["displayName"]
        identity = regions[identity].get("parentRegionObjectId")
    return found.get("PROVINCE", ""), found.get("CITY", ""), found.get("COUNTY", found.get("DISTRICT", ""))


def counties(regions: dict[str, dict]) -> dict[tuple[str, str, str], dict]:
    return {names_of(regions, key): row for key, row in regions.items() if row["level"] in ("COUNTY", "DISTRICT")}


def write_table(path: Path, regions: dict[str, dict], known: set[str]) -> int:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    book = Workbook()
    sheet = book.active
    sheet.title = "采集地点"
    sheet.append(HEADERS)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    missing = sorted(names for names, row in counties(regions).items() if row["regionObjectId"] not in known)
    for names in missing:
        sheet.append((*names, None, None, None))
    sheet.freeze_panes = "A2"
    for column, width in zip("ABCDEF", (16, 20, 20, 12, 12, 40)):
        sheet.column_dimensions[column].width = width
    book.save(path)
    return len(missing)


def _number(value) -> float | None:
    try:
        number = float(str(value).strip())
    except ValueError:
        return None
    return number if isfinite(number) else None


def read_table(path: Path, regions: dict[str, dict]) -> list[Place]:
    """The filled rows. Rows without coordinates are left out; every mistake is named with its row."""
    from openpyxl import load_workbook
    try:
        rows = list(load_workbook(path, read_only=True, data_only=True).worksheets[0].iter_rows(values_only=True))
    except Exception as error:
        raise CollectError("表格打不开，请用 .xlsx 格式") from error
    header = [str(value or "").strip() for value in (rows[0] if rows else ())]
    if any(name not in header for name in HEADERS):
        raise CollectError("表头要有：" + "、".join(HEADERS))
    index, places, wrong, seen = [header.index(name) for name in HEADERS], [], [], set()
    known = counties(regions)
    for line, row in enumerate(rows[1:], start=2):
        values = [row[i] if i < len(row) else None for i in index]
        names = tuple(str(value or "").strip() for value in values[:3])
        filled = [value is not None and str(value).strip() != "" for value in values[3:5]]
        if not any(filled):
            continue
        latitude, longitude = _number(values[3]), _number(values[4])
        source = str(values[5] or "").strip()
        region = known.get(names)
        problem = ("找不到这个区县，名称要与地点表一致" if region is None
                   else "同一个区县写了两次" if names in seen
                   else "纬度和经度都要填数字，例如 36.123" if latitude is None or longitude is None
                   else "纬度和经度填反了" if 73 <= latitude <= 136 and 3 <= longitude <= 54
                   else "坐标不在中国范围内" if not (3 <= latitude <= 54 and 73 <= longitude <= 136)
                   else "请填写坐标来源" if not source else None)
        seen.add(names)
        if problem:
            wrong.append(f"第 {line} 行 {' '.join(filter(None, names))}：{problem}")
        else:
            places.append(Place(region, names, latitude, longitude, source[:500]))
    if wrong:
        raise CollectError("\n".join([*wrong[:30], *([f"还有 {len(wrong) - 30} 行有问题"] if len(wrong) > 30 else [])]))
    if not places:
        raise CollectError("表格里还没有填坐标")
    return places


def address(latitude: float, longitude: float) -> str:
    return ADDRESS + "?" + urlencode({
        "parameters": ",".join(PARAMS.values()), "community": "RE", "latitude": latitude, "longitude": longitude,
        "start": f"{YEAR - 1}1231", "end": f"{YEAR}1231", "format": "JSON", "time-standard": "UTC"})


def download(url: str) -> bytes:
    """One place. A busy or briefly unreachable service is asked again, with longer and longer pauses."""
    broken = 0
    for wait in (*WAITS, None):
        try:
            with urlopen(Request(url, headers={"Accept": "application/json", "User-Agent": "climate-collector"}), timeout=180) as answer:
                return answer.read(64 * 1024 * 1024)
        except HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or wait is None:
                raise CollectError(f"气象数据网站拒绝了请求（{error.code}）") from error
        except (URLError, OSError) as error:
            broken += 1
            if wait is None or broken == 2:
                raise CollectError("连不上气象数据网站 power.larc.nasa.gov") from error
        time.sleep(wait)
    raise AssertionError


def read_answer(body: bytes, place: Place) -> AnnualSeries:
    """The Beijing-time year of one place, checked: right point, right units, possible values, complete."""
    try:
        answer = json.loads(body)
        verify_power_response_point(answer, request_latitude=place.latitude, request_longitude=place.longitude)
        head, source = answer["header"], answer["properties"]["parameter"]
        if head["time_standard"] != "UTC":
            raise ValueError("time standard")
        units = {field: answer["parameters"][name]["units"] for field, name in PARAMS.items()}
        missing, hours = head["fill_value"], year_hours(YEAR)
        vectors = {field: [source[name].get((hour - timedelta(hours=8)).strftime("%Y%m%d%H"), missing) for hour in hours]
                   for field, name in PARAMS.items()}
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise CollectError("返回的内容不完整或不是这个地点的") from error
    if units != UNITS:
        raise CollectError("返回的单位与规则不一致")
    values, coverage = {}, {}
    for field, vector in vectors.items():
        low, high = LIMITS[field]
        # An hourly sum in Wh/m² is the mean power of that hour in W/m².
        numbers = tuple(None if value in (missing, -999, -9999) else value for value in vector)
        if any(type(value) not in (int, float) or not low <= value <= high for value in numbers if value is not None):
            raise CollectError("返回的数值超出合理范围")
        values[field] = numbers
        coverage[field] = tuple(Coverage(int(value is not None), 1, int(value is not None), 1) for value in numbers)
    identity = place.region["regionObjectId"]
    series, _ = fill(AnnualSeries(identity, "COUNTY", YEAR, hours, values, coverage, frozenset({identity})))
    if any(value is None for field in FIELDS for value in series.values[field]):
        raise CollectError("这个地点的数据缺得太多，没有采用")
    if not sum(series.values["ghi_w_m2"]):
        raise CollectError("全年没有日照，数据不可用")
    return series


def county_row(place: Place, body: bytes, store: WeatherArtifactStore, *, geo_hash: str, country: str = "CN") -> dict:
    series, proof, region = read_answer(body, place), hashlib.sha256(body).hexdigest(), place.region
    digest, point = store.write(series, proof_hashes=[proof]), [place.latitude, place.longitude]
    return seal_metadata(dict(
        countryCode=country, regionObjectId=region["regionObjectId"], regionReleaseId=region["regionReleaseId"], year=YEAR,
        displayName=region["displayName"], level="COUNTY", sourceAdminCode=region["regionCode"].rsplit("_", 1)[-1],
        artifactSha256=digest, summary=_summary(series), proofHashes=[proof], boundaryGaps=[], expectedMembers=1, expectedLeaves=1,
        evidenceLevel="SELF_COLLECTED", formalParentObjectId=region.get("parentRegionObjectId"), formalGeoSnapshotSha256=geo_hash,
        normalizationRule=RULE, aggregationRule="SINGLE_POINT_V1", coordinates=point, coordinateSource=place.source,
        pvReferenceTilt=reference_tilt(series, coordinates=point, artifact_sha256=digest)))


def seat_row(region: dict, county: dict, store: WeatherArtifactStore) -> dict:
    """A city or province with the climate of the county where its government sits."""
    series = store.read(county["artifactSha256"])
    copy = AnnualSeries(region["regionObjectId"], region["level"], YEAR, series.hours, series.values, series.coverage, series.leaf_keys)
    row = {name: value for name, value in county.items() if not name.startswith("pv") or name.startswith("pvReferenceTilt")}
    row.update(regionObjectId=region["regionObjectId"], regionReleaseId=region["regionReleaseId"], displayName=region["displayName"],
               level=region["level"], sourceAdminCode=region["regionCode"].rsplit("_", 1)[-1], formalParentObjectId=region.get("parentRegionObjectId"),
               artifactSha256=store.write(copy, proof_hashes=county["proofHashes"]), aggregationRule="GOVERNMENT_SEAT_COUNTY_V1")
    return seal_metadata(row)


class Collector:
    def __init__(self, repository, geo, reference, store: WeatherArtifactStore, *, fetch=download, country: str = "CN", pause: float = PAUSE, say=print):
        self.repository, self.geo, self.reference, self.store = repository, geo, reference, store
        self.fetch, self.country, self.pause, self.say = fetch, country, pause, say

    async def regions(self) -> dict[str, dict]:
        from ..data_import.pv_reference import business_month
        return (await self.reference.regions(self.country, YEAR, business_month()))[0]

    async def rows(self) -> dict[str, dict]:
        found = [*await self.repository.list_base_metadata(self.country, YEAR), *await self.repository.list_county_metadata(self.country, YEAR)]
        return {row["regionObjectId"]: row for row in found}

    async def publish(self, new: list[dict], regions: dict[str, dict]) -> int:
        """Adds regions; one that got data meanwhile keeps it. They use the correction of the region above them."""
        parents = {key: row.get("parentRegionObjectId") for key, row in regions.items()}
        for attempt in range(5):
            revision, rows = await self.repository.revision(), await self.rows()
            fresh = {row["regionObjectId"]: row for row in new if row["regionObjectId"] not in rows}
            if not fresh:
                return 0
            for row in share_coefficients({**rows, **fresh}, parents):
                if row["regionObjectId"] in fresh:
                    fresh[row["regionObjectId"]] = row
            try:
                await self.repository.publish_batch(list(fresh.values()), country_code=self.country, year=YEAR, actor_id=SITE,
                    expected_weather_revision=revision, expected_catalog_revision=await self.geo.current_publication_revision())
                return len(fresh)
            except ValueError as error:
                if attempt == 4 or str(error) not in ("WEATHER_REVISION_CHANGED_BEFORE_PUBLICATION", "GEO_REVISION_CHANGED_BEFORE_PUBLICATION"):
                    raise
        return 0

    async def follow_seats(self, seats: dict[str, str], regions: dict[str, dict]) -> int:
        """Cities and provinces that have no data while the county of their government has."""
        rows = await self.rows()
        missing = [(regions[key], rows[seat]) for key, seat in seats.items()
                   if key in regions and key not in rows and seat in rows and regions[key]["level"] in ("CITY", "PROVINCE")]
        new = await asyncio.to_thread(lambda: [seat_row(region, county, self.store) for region, county in missing])
        return await self.publish(new, regions) if new else 0

    async def run(self, places: list[Place], regions: dict[str, dict]) -> tuple[int, list[str]]:
        known = set(await self.rows())
        seats = await self.reference.seats(self.country)
        geo_hash = hashlib.sha256(json.dumps(sorted((key, row["regionReleaseId"]) for key, row in regions.items())).encode()).hexdigest()
        waiting = [place for place in places if place.region["regionObjectId"] not in known]
        if len(places) > len(waiting):
            self.say(f"{len(places) - len(waiting)} 个区县已有气候数据，保持不变")
        if waiting:
            self.say(f"开始采集 {len(waiting)} 个区县，每个几秒钟")
        published, failed, ready, in_a_row = 0, [], [], 0
        for number, place in enumerate(waiting, start=1):
            try:
                body = await asyncio.to_thread(self.fetch, address(place.latitude, place.longitude))
                ready.append(await asyncio.to_thread(county_row, place, body, self.store, geo_hash=geo_hash, country=self.country))
                in_a_row = 0
                self.say(f"{number}/{len(waiting)} {place.title}：完成")
            except CollectError as error:
                failed.append(f"{place.title}：{error}")
                in_a_row += 1
                self.say(f"{number}/{len(waiting)} {place.title}：没有成功，{error}")
            if len(ready) >= BATCH or number == len(waiting) or in_a_row == 5:
                published += await self.publish(ready, regions) if ready else 0
                ready = []
            if in_a_row == 5:
                self.say("连续 5 个地点没有成功，先停下。检查网络后再运行同一条命令，会接着采集")
                break
            if number < len(waiting):
                await asyncio.sleep(self.pause)
        return published + await self.follow_seats(seats, regions), failed


async def command(action: str, path: Path) -> int:
    from ..main import create_app
    state = create_app().state
    weather = state.weather
    if weather.artifact_store is None:
        raise CollectError("没有配置气候文件的位置")
    collector = Collector(weather.repository, weather.geo_service, state.weather_reference, weather.artifact_store,
                          say=lambda text: print(text, flush=True))
    regions = await collector.regions()
    if action == "table":
        count = write_table(path, regions, set(await collector.rows()))
        print(f"还没有气候数据的区县：{count} 个" if count else "所有区县都已有气候数据")
        return 0
    places = read_table(path, regions)
    if action == "check":
        print(f"表格检查通过，填了 {len(places)} 个区县")
        return 0
    published, failed = await collector.run(places, regions)
    print(f"已结束：发布 {published} 个地区" + (f"，{len(failed)} 个没有成功，再运行一次会重新采集它们" if failed else ""), flush=True)
    return 1 if failed else 0


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in ("table", "check", "run"):
        raise SystemExit(__doc__)
    try:
        code = asyncio.run(command(sys.argv[1], Path(sys.argv[2])))
    except CollectError as error:
        raise SystemExit(str(error)) from error
    raise SystemExit(code)


if __name__ == "__main__":
    main()
