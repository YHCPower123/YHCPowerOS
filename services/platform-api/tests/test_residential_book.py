import asyncio
from io import BytesIO

import pytest
from openpyxl import load_workbook

from yhcpower_platform.catalog_runtime.models import CatalogRuntimeError
from yhcpower_platform.residential_book import workbook
from yhcpower_platform.residential_book.format import BookError, Price, check, from_record, scheme, to_record
from yhcpower_platform.residential_book.service import ResidentialBook
from yhcpower_platform.residential_tariff import ResidentialTariffData, select_automatic_residential

AREA, PROVINCE, CITY, OTHER = (f"00000000-0000-4000-8000-00000000000{n}" for n in range(1, 5))


def price(**changes):
    tiers = [{"upTo": "2160", "price": "0.50"}, {"upTo": "4200", "price": "0.55"}, {"price": "0.80"}]
    return {"name": "示例省", "priceAreaObjectId": AREA, "fromMonth": "2026-01", "tierBasis": "YEAR", "timeOfUse": "NONE",
            "seasons": [{"months": list(range(1, 13)), "tiers": tiers}], **changes}


def with_periods():
    tiers = [{"upTo": "180", "price": "0.52", "FLAT": "0.52", "VALLEY": "0.175"}, {"price": "0.62", "FLAT": "0.62"}]
    hours = {"FLAT": [[420, 1380]], "VALLEY": [[1380, 1440], [0, 420]]}
    return price(tierBasis="MONTH", timeOfUse="YES", source="示例文件", note="第二档谷价待补", regionObjectIds=[CITY],
                 seasons=[{"months": [11, 12, 1, 2, 3], "tiers": tiers, "hours": hours}, {"months": [4, 5, 6, 7, 8, 9, 10], "tiers": tiers, "hours": hours}])


@pytest.mark.parametrize("content", [price(), price(timeOfUse="UNKNOWN", toMonth="2026-12"), with_periods()])
def test_a_price_survives_the_store_and_the_workbook(content):
    checked = check(Price.model_validate(content))
    data = to_record(checked, OTHER)
    ResidentialTariffData.model_validate(data)
    assert from_record(data) == checked.model_dump(mode="json")
    raw = workbook.write([from_record(data)], {AREA: "示例电网"}, {CITY: "示例市"})
    [found] = workbook.read(raw, {"示例电网": AREA}, {"示例市": [CITY]})
    assert found["problem"] is None
    assert found["price"] == checked.model_dump()


def test_a_missing_price_stays_missing_instead_of_zero():
    data = to_record(check(Price.model_validate(with_periods())), OTHER)
    assert data["seasons"][0]["tiers"][1]["prices"]["VALLEY"] == {"status": "UNKNOWN", "value": None}
    assert data["seasons"][0]["tiers"][1]["prices"]["PEAK"]["status"] == "NOT_APPLICABLE"


def test_the_end_month_is_the_last_month_that_applies():
    data = to_record(check(Price.model_validate(price(toMonth="2026-12"))), OTHER)
    assert data["effectiveToMonthExclusive"] == "2027-01"


@pytest.mark.parametrize("change, sentence", [
    ({"seasons": [{"months": [1, 2], "tiers": [{"price": "0.5"}]}]}, "还缺"),
    ({"seasons": [{"months": list(range(1, 13)), "tiers": [{"upTo": "10"}, {"price": "0.5"}]}]}, "没有填电价"),
    ({"seasons": [{"months": list(range(1, 13)), "tiers": [{"upTo": "10", "price": "1"}, {"upTo": "10", "price": "1"}, {"price": "1"}]}]}, "大于前一档"),
    ({"timeOfUse": "YES", "seasons": [{"months": list(range(1, 13)), "tiers": [{"price": "1", "PEAK": "1"}], "hours": {"PEAK": [[0, 60]]}}]}, "24 小时"),
    ({"toMonth": "2025-12"}, "不能早于"),
])
def test_what_is_wrong_is_said_in_words(change, sentence):
    with pytest.raises(BookError, match=sentence):
        check(Price.model_validate(price(**change)))


def test_the_workbook_reads_months_and_periods_as_people_write_them():
    assert workbook.read_months("11-3月") == [11, 12, 1, 2, 3]
    assert workbook.read_hours("22:00-8:00", "谷时段") == [(1320, 1440), (0, 480)]
    sheet = load_workbook(BytesIO(workbook.write([], {}, {}))).worksheets[0]
    assert [cell.value for cell in sheet[1]] == workbook.COLUMNS


def test_a_bad_row_is_reported_and_the_others_are_kept():
    raw = workbook.write([check(Price.model_validate(price())).model_dump(), check(Price.model_validate(price(name="错", priceAreaObjectId=OTHER))).model_dump()], {AREA: "示例电网", OTHER: "没有的电网"}, {})
    found = workbook.read(raw, {"示例电网": AREA}, {})
    assert [row["problem"] for row in found] == [None, "没有叫“没有的电网”的电价区域"]


def record(object_id, code="HOME"):
    data = to_record(check(Price.model_validate(price())), OTHER)
    return {"release": {"objectId": object_id, "releaseId": object_id, "status": "PUBLISHED", "categoryCode": "RETAIL_TOU_TARIFF", "schemaVersion": "2.0.0"}, "data": {**data, "schemeCode": code}}


def test_a_city_uses_its_own_price_and_every_other_place_the_shared_one():
    regions = [{"release": {"releaseId": key, "objectId": key}, "data": {"parentRegionReleaseId": parent}} for key, parent in ((PROVINCE, None), (CITY, PROVINCE), (OTHER, PROVINCE))]
    bindings = [{"countryCode": "CN", "objectId": "city", "regionObjectIds": [CITY], "excludedRegionObjectIds": []}]
    rows = [record("shared"), record("city", "HOME_0000000000")]
    chosen = lambda region: select_automatic_residential(rows, "2026-02", region_object_id=region, regions=regions, bindings=bindings)["record"]["release"]["objectId"]
    assert [chosen(region) for region in (CITY, OTHER, PROVINCE, None)] == ["city", "shared", "shared", "shared"]


class Store:
    def __init__(self, records):
        self.rows, self.settled = records, []

    async def records(self):
        return self.rows

    async def places(self):
        return [(AREA, PROVINCE)]

    async def settle(self, *args):
        self.settled.append(args)


class Catalog:
    async def list_published_geo_options(self, *args, **kwargs):
        return {"regions": [{"regionObjectId": PROVINCE, "displayName": "示例省", "level": "PROVINCE", "regionCode": "P", "parentRegionObjectId": None},
                            {"regionObjectId": CITY, "displayName": "示例市", "level": "CITY", "regionCode": "C", "parentRegionObjectId": PROVINCE}],
                "priceAreas": [{"priceAreaObjectId": AREA, "priceAreaReleaseId": OTHER, "displayName": "示例电网", "priceAreaCode": "A"}]}

    async def create_draft(self, kind, request, actor, *, schema_version):
        self.request = request
        return {"release": {"releaseId": "new", "objectId": str(request.object_id), "status": "DRAFT"}}

    async def publish(self, kind, release_id, actor):
        return {"release": {"releaseId": release_id, "objectId": str(self.request.object_id), "status": "PUBLISHED"}}


def stored(code, status="PUBLISHED", release="old", regions=()):
    data = to_record(check(Price.model_validate(price(regionObjectIds=list(regions)))), OTHER)
    return {"releaseId": release, "objectId": OTHER, "status": status, "changedAt": "", "data": {**data, "schemeCode": code or data["schemeCode"]}}


def test_publishing_takes_the_earlier_records_of_the_area_out_of_use():
    store, catalog = Store([stored("STANDARD_INDIV")]), Catalog()
    asyncio.run(ResidentialBook(store, catalog).save(Price.model_validate(price()), "actor", publish=True))
    assert store.settled == [(str(catalog.request.object_id), [], ["old"])]


def test_a_draft_changes_nothing_that_is_in_use():
    store = Store([stored("STANDARD_INDIV")])
    asyncio.run(ResidentialBook(store, Catalog()).save(Price.model_validate(price()), "actor", publish=False))
    assert store.settled == []


def test_one_city_cannot_have_two_prices():
    book = ResidentialBook(Store([stored("HOME_0000000000", regions=[CITY])]), Catalog())
    with pytest.raises(CatalogRuntimeError, match="已经包含"):
        asyncio.run(book.save(Price.model_validate(price(regionObjectIds=[CITY])), "actor", publish=True))


def test_the_list_counts_earlier_records_and_shows_a_stopped_price_once():
    listing = asyncio.run(ResidentialBook(Store([stored("STANDARD_INDIV"), stored(None, "INACTIVE", "a"), stored(None, "INACTIVE", "b")]), Catalog()).listing())
    assert listing["earlier"] == 1
    assert [(row["id"], row["status"]) for row in listing["items"]] == [("b", "INACTIVE")]
    assert scheme(Price.model_validate(price())) == "HOME"
