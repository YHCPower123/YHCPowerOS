from __future__ import annotations

import pytest
from pydantic import ValidationError

from yhcpower_platform.catalog_import.models import (
    ImportBatchApplyRequest,
    ImportCandidateInput,
    ImportIssue,
    SaveReviewDraftRequest,
)


def uid(value: int) -> str:
    return f"00000000-0000-4000-8000-{value:012d}"


def candidate(**overrides: object) -> dict[str, object]:
    value: dict[str, object] = {
        "candidateId": uid(2),
        "targetCatalogType": "tou-plans",
        "targetCategoryCode": "TOU_PLAN",
        "sourceAssetId": "national-release",
        "sourceLocator": "file:///source.json",
        "sourceVersion": "2026.09",
        "sourceSha256": "a" * 64,
        "sourceRecordKey": "TOU:44:ALL",
        "provinceCode": "44",
        "gridAreaCode": None,
        "classification": "PENDING_REVIEW",
        "rawPayload": {"formalExecutionAllowed": False},
        "mappedPayload": None,
        "conflictGroup": None,
        "blockerCodes": ["INDEPENDENT_POLICY_REVIEW_REQUIRED"],
        "issues": [{"severity": "BLOCK", "code": "REVIEW_REQUIRED", "message": "needs review", "fieldPath": "/rawPayload"}],
    }
    value.update(overrides)
    return value


def test_import_models_preserve_three_states_and_quality_severity() -> None:
    issue = ImportIssue.model_validate({"severity": "WARNING", "code": "PARTIAL", "message": "partial", "fieldPath": "/rawPayload"})
    parsed = ImportCandidateInput.model_validate(candidate())
    assert issue.severity.value == "WARNING"
    assert parsed.classification.value == "PENDING_REVIEW"
    assert parsed.raw_payload == {"formalExecutionAllowed": False}
    assert parsed.mapped_payload is None


@pytest.mark.parametrize("value", ["VERIFIED", "READY", "PUBLISHED", "UNKNOWN"])
def test_import_models_reject_unapproved_classifications(value: str) -> None:
    with pytest.raises(ValidationError):
        ImportCandidateInput.model_validate(candidate(classification=value))


def test_batch_requires_deterministic_identity_and_nonempty_candidates() -> None:
    parsed = ImportBatchApplyRequest.model_validate(
        {
            "batchId": uid(1),
            "sourceManifestSha256": "b" * 64,
            "importerVersion": "m2.5-03-v1",
            "summary": {"candidateCount": 1},
            "candidates": [candidate()],
        }
    )
    assert parsed.batch_id.int != 0
    with pytest.raises(ValidationError):
        ImportBatchApplyRequest.model_validate(
            {"batchId": uid(1), "sourceManifestSha256": "not-a-sha", "importerVersion": "m2.5-03-v1", "summary": {}, "candidates": []}
        )


def tou_draft_payload() -> dict[str, object]:
    return {
        "catalogType": "tou-plans",
        "scheduleRepresentation": "MONTH_HOUR_12X24",
        "provinceCode": "44",
        "gridAreaCode": None,
        "effectiveFrom": "2026-01-01",
        "effectiveTo": None,
        "applicableCities": ["ALL"],
        "applicableUserCategories": ["INDUSTRIAL_COMMERCIAL"],
        "applicableUserTypes": ["GENERAL"],
        "months": [["FLAT"] * 24 for _ in range(12)],
    }


def test_review_draft_models_accept_exact_matrix_and_reject_invalid_shape() -> None:
    parsed = SaveReviewDraftRequest.model_validate(
        {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": tou_draft_payload(), "reviewNote": "人工核对中"}
    )
    assert parsed.draft_payload["months"][0][0] == "FLAT"

    invalid = tou_draft_payload()
    invalid["months"] = [["FLAT"] * 23 for _ in range(12)]
    with pytest.raises(ValidationError):
        SaveReviewDraftRequest.model_validate(
            {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": invalid, "reviewNote": None}
        )


def test_review_draft_models_accept_geo_name_including_explicit_empty_value() -> None:
    payload = {
        "catalogType": "geo-grid",
        "regionCode": "CN_P_44",
        "displayName": "",
        "level": "PROVINCE",
        "parentRegionCode": "CN",
        "active": True,
    }

    parsed = SaveReviewDraftRequest.model_validate(
        {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": payload, "reviewNote": "管理员确认空名称"}
    )

    assert parsed.draft_payload == payload


def test_review_draft_models_reject_negative_tariff_and_unknown_top_level_field() -> None:
    tariff = {
        "catalogType": "proxy-tariffs",
        "provinceCode": "44",
        "gridAreaCode": None,
        "effectiveFrom": "2026-01-01",
        "effectiveTo": None,
        "rows": [{
            "rowKey": "44|2026-01", "city": "深圳市", "gridZone": "PROVINCE_44", "billingPeriod": "2026-01",
            "userCategory": "INDUSTRIAL", "userType": "GENERAL", "voltageLevel": "10KV", "billingMode": "ENERGY_ONLY",
            "capacityBand": None, "pricesCnyPerKwh": {"sharp": None, "peak": "1.2", "flat": "-0.3", "valley": "0.2", "deepValley": None},
            "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None, "componentsCnyPerKwh": {},
            "taxIncluded": None, "priceComponent": None, "dataStatus": "parsed", "sourceLevel": "official", "sourceName": "source",
            "sourceUrl": None, "publishDate": None, "collectDate": None,
        }],
        "unexpected": True,
    }
    with pytest.raises(ValidationError):
        SaveReviewDraftRequest.model_validate(
            {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": tariff, "reviewNote": None}
        )


def test_review_draft_models_allow_negative_component_adjustments() -> None:
    tariff = {
        "catalogType": "proxy-tariffs",
        "provinceCode": "44",
        "gridAreaCode": None,
        "effectiveFrom": "2026-01-01",
        "effectiveTo": None,
        "rows": [{
            "rowKey": "44|2026-01", "city": "深圳市", "gridZone": "PROVINCE_44", "billingPeriod": "2026-01",
            "userCategory": "INDUSTRIAL", "userType": "GENERAL", "voltageLevel": "10KV", "billingMode": "ENERGY_ONLY",
            "capacityBand": None, "pricesCnyPerKwh": {"sharp": None, "peak": "1.2", "flat": "0.6", "valley": "0.2", "deepValley": None},
            "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
            "componentsCnyPerKwh": {"transmissionDistribution": "-0.0132"},
            "taxIncluded": None, "priceComponent": None, "dataStatus": "parsed", "sourceLevel": "official", "sourceName": "source",
            "sourceUrl": None, "publishDate": None, "collectDate": None,
        }],
    }
    parsed = SaveReviewDraftRequest.model_validate(
        {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": tariff, "reviewNote": None}
    )
    assert parsed.draft_payload["rows"][0]["componentsCnyPerKwh"]["transmissionDistribution"] == "-0.0132"


@pytest.mark.parametrize(
    "field",
    (
        "capacityBand",
        "priceComponent",
        "dataStatus",
        "sourceLevel",
        "sourceName",
        "sourceUrl",
        "publishDate",
        "collectDate",
    ),
)
def test_review_draft_rejects_blank_optional_tariff_text(field: str) -> None:
    tariff = {
        "catalogType": "proxy-tariffs",
        "provinceCode": "44",
        "gridAreaCode": None,
        "effectiveFrom": None,
        "effectiveTo": None,
        "rows": [{
            "rowKey": "44|2026-01", "city": None, "gridZone": None, "billingPeriod": None,
            "userCategory": None, "userType": None, "voltageLevel": None, "billingMode": None,
            "capacityBand": None, "pricesCnyPerKwh": {"sharp": None, "peak": None, "flat": None, "valley": None, "deepValley": None},
            "capacityPriceCnyPerKvaMonth": None, "demandPriceCnyPerKwMonth": None,
            "componentsCnyPerKwh": {}, "taxIncluded": True, "priceComponent": None,
            "dataStatus": None, "sourceLevel": None, "sourceName": None, "sourceUrl": None,
            "publishDate": None, "collectDate": None,
        }],
    }
    tariff["rows"][0][field] = "   "

    with pytest.raises(ValidationError):
        SaveReviewDraftRequest.model_validate(
            {"baseCandidateRevision": 1, "expectedDraftRevision": 0, "draftPayload": tariff, "reviewNote": None}
        )
