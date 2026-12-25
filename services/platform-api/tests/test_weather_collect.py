"""Climate data that a self-hosted site collects itself. The answers here are invented."""
import asyncio
from datetime import datetime, timedelta
import json
from math import pi, sin
from pathlib import Path
import sys

from openpyxl import load_workbook
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "apps/desktop/load-engine"))

from yhcpower_platform.weather_resource import collect
from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore
from yhcpower_platform.weather_resource.collect import CollectError, Collector, Place
from yhcpower_platform.weather_resource.repository import InMemoryWeatherRepository

IDS = {name: f"00000000-0000-4000-8000-00000000000{number}" for number, name in enumerate(("示例省", "示例市", "甲区", "乙县"), start=1)}


def regions():
    def region(name, level, parent):
        return dict(regionObjectId=IDS[name], displayName=name, level=level, parentRegionObjectId=IDS.get(parent),
                    regionReleaseId=IDS[name], regionCode="CN_990000000000")
    rows = [region("示例省", "PROVINCE", None), region("示例市", "CITY", "示例省"), region("甲区", "COUNTY", "示例市"), region("乙县", "COUNTY", "示例市")]
    return {row["regionObjectId"]: row for row in rows}


def answer(latitude=36.5, longitude=117.5, *, holes=(), units=None, **change):
    start, parameter = datetime(2023, 12, 31), {}
    keys = [(start + timedelta(hours=hour)) for hour in range(367 * 24)]
    for field, name in collect.PARAMS.items():
        values = {}
        for moment in keys:
            sun = max(0.0, sin((moment.hour + 8 - 6) % 24 / 12 * pi)) if (moment.hour + 8 - 6) % 24 < 12 else 0.0
            values[moment.strftime("%Y%m%d%H")] = dict(ghi_w_m2=600 * sun, dhi_w_m2=200 * sun, dni_w_m2=500 * sun, temp_c=12.0,
                                                      wind_10m_m_s=3.0, rh_pct=60.0, pressure_kpa=99.0)[field]
        for hole in holes:
            values[hole] = -999.0
        parameter[name] = values
    return json.dumps({"header": {"time_standard": "UTC", "fill_value": -999.0, **change}, "geometry": {"coordinates": [longitude, latitude, 100]},
                       "parameters": {name: {"units": (units or collect.UNITS)[field]} for field, name in collect.PARAMS.items()},
                       "properties": {"parameter": parameter}}).encode()


def place(name="甲区"):
    return Place(regions()[IDS[name]], ("示例省", "示例市", name), 36.5, 117.5, "示例来源")


class Reference:
    async def seats(self, _country): return {IDS["示例省"]: IDS["甲区"], IDS["示例市"]: IDS["甲区"]}
    async def regions(self, *_): return regions(), 0


class Geo:
    async def current_publication_revision(self): return 0


def collector(tmp_path, fetch):
    said = []
    return Collector(InMemoryWeatherRepository(), Geo(), Reference(), WeatherArtifactStore(tmp_path / "annual"), fetch=fetch, pause=0, say=said.append), said


def filled(tmp_path, *rows):
    path = tmp_path / "places.xlsx"
    collect.write_table(path, regions(), set())
    book = load_workbook(path)
    for number, row in enumerate(rows, start=2):
        for column, value in enumerate(row, start=1):
            book.active.cell(number, column, value)
    book.save(path)
    return path


def test_the_table_lists_places_without_data(tmp_path):
    path = tmp_path / "places.xlsx"
    assert collect.write_table(path, regions(), {IDS["甲区"]}) == 1
    rows = list(load_workbook(path).active.iter_rows(values_only=True))
    assert rows[0] == collect.HEADERS and rows[1][:3] == ("示例省", "示例市", "乙县")


def test_mistakes_are_named_with_their_row(tmp_path):
    good = ("示例省", "示例市", "甲区", 36.5, "117.5", "示例来源")
    assert collect.read_table(filled(tmp_path, good), regions())[0].longitude == 117.5
    for row, words in ((("示例省", "示例市", "丙区", 36.5, 117.5, "x"), "找不到"), (("示例省", "示例市", "甲区", 117.5, 36.5, "x"), "填反"),
                       (("示例省", "示例市", "甲区", 36.5, "", "x"), "都要填"), (("示例省", "示例市", "甲区", 60, 117.5, "x"), "不在中国"),
                       (("示例省", "示例市", "甲区", 36.5, 117.5, " "), "坐标来源")):
        with pytest.raises(CollectError, match="第 2 行.*" + words):
            collect.read_table(filled(tmp_path, row), regions())
    with pytest.raises(CollectError, match="还没有填"):
        collect.read_table(filled(tmp_path), regions())


def test_hours_are_beijing_time_and_short_gaps_are_filled():
    body = json.loads(answer(holes=("2024030118",)))
    for values in body["properties"]["parameter"].values():
        values["2023123116"] = values["2023123116"] + 1  # 2024-01-01 00:00 in Beijing
    series = collect.read_answer(json.dumps(body).encode(), place())
    assert len(series.hours) == 8784 and series.values["temp_c"][0] == 13.0 and series.values["temp_c"][1] == 12.0
    assert max(range(24), key=lambda hour: series.values["ghi_w_m2"][hour]) == 12
    assert None not in series.values["temp_c"]


@pytest.mark.parametrize("body", [
    b"{}", b"not json", answer(latitude=30.0), answer(time_standard="LST"), answer(units={**collect.UNITS, "temp_c": "F"}),
    answer(holes=[f"20240301{hour:02d}" for hour in range(12)]), answer().replace(b"99.0", b"990.0"), answer().replace(b"12.0,", b"null,")])
def test_damaged_answers_are_refused(body):
    with pytest.raises(CollectError):
        collect.read_answer(body, place())


def test_publishes_the_county_and_the_places_governed_from_it_once(tmp_path):
    asked = []
    work, _ = collector(tmp_path, lambda url: asked.append(url) or answer())
    assert asyncio.run(work.run([place(), place("乙县")], regions())) == (4, [])
    rows = asyncio.run(work.rows())
    assert {row["displayName"]: row["level"] for row in rows.values()} == {"示例省": "PROVINCE", "示例市": "CITY", "甲区": "COUNTY", "乙县": "COUNTY"}
    county = rows[IDS["甲区"]]
    for row in rows.values():
        series = work.store.read(row["artifactSha256"])
        assert (series.location_key, series.level) == (row["regionObjectId"], row["level"])
    assert rows[IDS["示例市"]]["pvReferenceTilt"]["sourceArtifactSha256"] == county["artifactSha256"]
    assert "time-standard=UTC" in asked[0] and "start=20231231" in asked[0]
    assert asyncio.run(work.run([place(), place("乙县")], regions())) == (0, []) and len(asked) == 2


def test_a_failed_place_is_reported_and_an_outage_stops_the_run(tmp_path):
    def fail(_url): raise CollectError("连不上")
    work, said = collector(tmp_path, fail)
    published, failed = asyncio.run(work.run([place()] * 7, regions()))
    assert published == 0 and len(failed) == 5 and "连续 5 个" in said[-1]


def test_a_city_gets_the_data_that_its_seat_already_has(tmp_path):
    work, _ = collector(tmp_path, lambda _url: answer())
    asyncio.run(work.run([place()], regions()))
    del work.repository._rows[("CN", IDS["示例市"], 2024)]
    assert asyncio.run(work.run([place()], regions())) == (1, []) and IDS["示例市"] in asyncio.run(work.rows())
