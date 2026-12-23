from __future__ import annotations

from yhcpower_platform.catalog_import.approved_tou_workbook import parse_approved_tou_rows, resolve_area_label
from yhcpower_platform.catalog_import.publication import ReviewPublicationService
from yhcpower_platform.catalog_runtime.service import CatalogService
import asyncio


def test_approved_workbook_excludes_single_part_shanghai_and_moves_qinghai_to_month_boundary() -> None:
    versions = [
        ("SH-2023-T", "上海电网", "一般工商业及大工业两部制用电", "沪文", "2023-01-01", None,
         "普通日", "假日深谷需逐日判断", "档案甲", "补充甲", "已核验"),
        ("SH-2023-S", "上海电网", "一般工商业及其他单一制用电", "沪文", "2023-01-01", None),
        ("QH-2023-FILL", "青海省网", "工商业用电", "青文", "2023-01-01", "2023-11-14"),
        ("QH-2023-A", "青海省网", "工商业用电", "青文", "2023-11-15", None),
    ]
    rows = [
        ("SH-2023-T", "上海电网", "一般工商业及大工业两部制用电", "2023-01-01", None, 1, "00:00", "00:30", "低谷"),
        ("SH-2023-S", "上海电网", "一般工商业及其他单一制用电", "2023-01-01", None, 1, "00:00", "01:00", "平段"),
        ("QH-2023-FILL", "青海省网", "工商业用电", "2023-01-01", "2023-11-14", 11, "00:00", "12:00", "平段"),
        ("QH-2023-A", "青海省网", "工商业用电", "2023-11-15", None, 11, "00:00", "12:00", "高峰"),
    ]

    parsed = parse_approved_tou_rows(versions, rows)

    assert [item["versionId"] for item in parsed] == ["SH-2023-T", "QH-2023-FILL", "QH-2023-A"]
    assert parsed[0]["applicableUserTypes"] == ["两部制"]
    assert parsed[0]["ordinaryDateNotes"] == "普通日"
    assert parsed[0]["specialDateRules"] == "假日深谷需逐日判断"
    assert parsed[0]["policyArchive"] == "档案甲"
    assert parsed[0]["supplementaryMaterial"] == "补充甲"
    assert parsed[0]["sourceValidation"] == "已核验"
    assert parsed[0]["periods"] == [
        {"month": 1, "dayTypeCode": "ALL_DAYS", "startMinute": 0, "endMinute": 30, "tierCode": "VALLEY", "order": 1}
    ]
    assert parsed[1]["sourceEffectiveTo"] == "2023-11-14"
    assert parsed[1]["effectiveTo"] == "2023-10-31"
    assert parsed[2]["sourceEffectiveFrom"] == "2023-11-15"
    assert parsed[2]["effectiveFrom"] == "2023-11-01"
    assert sum(len(item["periods"]) for item in parsed) == 3


def test_approved_area_labels_use_administrative_areas_not_grid_matching() -> None:
    assert resolve_area_label("广东省网（不含深圳）") == ("44", "PA_PROVINCE_44", ())
    assert resolve_area_label("深圳电网") == ("44", "PA_SHENZHEN", ("CN_C_4403",))
    assert resolve_area_label("河北南网") == ("13", "PA_PROVINCE_13", ())
    assert resolve_area_label("冀北电网") == (
        "13", "PA_JIBEI", ("CN_C_1302", "CN_C_1303", "CN_C_1307", "CN_C_1308", "CN_C_1310")
    )
    assert resolve_area_label("蒙东电网") == (
        "15", "PA_MENGDONG", ("CN_C_1507", "CN_C_1522", "CN_C_1505", "CN_C_1504")
    )


def test_published_tou_review_preview_reads_publication_without_replanning() -> None:
    candidate = {"candidateId": "00000000-0000-4000-8000-000000000001", "revision": 1,
                 "sourceSha256": "a" * 64, "targetCatalogType": "tou-plans",
                 "sourceVersion": "BJ-2023-A", "rawPayload": {"regionLabel": "北京电网"}}
    publication = {"publicationId": "00000000-0000-4000-8000-000000000003", "status": "PUBLISHED",
                   "releaseIds": ["00000000-0000-4000-8000-000000000004"], "releaseCount": 1}

    class ImportRepo:
        async def get_candidate(self, candidate_id):
            return candidate
        async def get_review_draft(self, candidate_id):
            return None

    class CatalogRepo:
        async def get_review_publication_for_candidate(self, candidate_id, revision, draft_revision):
            return publication
        async def get(self, release_id):
            return ("tou-plans", {"release": {"validFrom": "2023-01-01T00:00:00Z", "validTo": None}})

    service = ReviewPublicationService(ImportRepo(), CatalogRepo())
    async def fail_if_replanned(*args):
        raise AssertionError("A published candidate must not be re-planned")
    service._plan = fail_if_replanned
    result = asyncio.run(service.preview(candidate["candidateId"], "00000000-0000-4000-8000-000000000002"))
    assert result["publication"] == publication
    assert result["canPublish"] is False
    assert result["releaseCount"] == 1


def test_approved_base_table_effective_response_exposes_unmodeled_special_rules() -> None:
    area_id = "00000000-0000-4000-8000-000000000010"
    record = {"release": {"releaseId": "00000000-0000-4000-8000-000000000012",
                          "objectId": "00000000-0000-4000-8000-000000000011", "status": "PUBLISHED",
                          "schemaVersion": "3.0.0", "scopeType": "GLOBAL", "ownerOemId": None,
                          "version": 1, "validFrom": "2023-01-01T00:00:00+08:00", "validTo": None,
                          "publishedAt": "2026-09-25T00:00:00Z",
                          "sourceRefs": [{"sourceTypeCode": "APPROVED_BASE_TABLE"}]},
              "data": {"priceAreaObjectId": area_id, "applicableCities": ["ALL"],
                       "applicableUserCategories": ["工商业用电"], "applicableUserTypes": ["两部制"],
                       "periods": [{"month": 1}]}}

    class Repo:
        async def get_price_area_locale(self, price_area_object_id):
            assert price_area_object_id == area_id
            return {"countryCode": "CN", "timeZone": "Asia/Shanghai"}

        async def get_tou_effective_snapshot(self, price_area_object_id):
            return price_area_object_id, [record], []

    result = asyncio.run(CatalogService(Repo()).select_price_area_effective(
        "tou-plans", area_id, "2023-01", country_code="CN", city="北京市", user_type="两部制"
    ))
    assert result["status"] == "RESOLVED"
    assert result["dataScope"] == "STANDARD_DAY_BASE"
    assert "SPECIAL_DAY_RULES_NOT_CALCULATED" in result["notes"]

    # The workbook's applicability prose is source context, not a selector for
    # the approved ordinary-day base table. Shanghai's sole approved table must
    # remain available even when a caller supplies a different user type.
    with_other_type = asyncio.run(CatalogService(Repo()).select_price_area_effective(
        "tou-plans", area_id, "2023-01", country_code="CN", city="北京市",
        user_category="other category", user_type="单一制",
    ))
    assert with_other_type["status"] == "RESOLVED"
    assert with_other_type["record"]["release"]["releaseId"] == record["release"]["releaseId"]

    missing_month = asyncio.run(CatalogService(Repo()).select_price_area_effective(
        "tou-plans", area_id, "2023-02", country_code="CN", user_type="单一制",
    ))
    assert missing_month["status"] == "MISSING"
