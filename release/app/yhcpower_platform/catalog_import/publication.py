from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import math
import re
from typing import Any
from uuid import NAMESPACE_URL, UUID, uuid5
from zoneinfo import ZoneInfo

from ..catalog_runtime.models import CatalogRuntimeError
from ..catalog_runtime.repository import CatalogRepository
from ..catalog_runtime.service import CatalogService
from .models import PublishReviewCandidateRequest
from .repository import CatalogImportRepository


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _uuid(label: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"yhcpower:m25-05:{label}"))


def _issue(code: str, message: str, field_path: str = "/") -> dict[str, str]:
    return {"severity": "BLOCK", "code": code, "message": message, "fieldPath": field_path}


def _warning(code: str, message: str, field_path: str = "/") -> dict[str, str]:
    return {"severity": "WARNING", "code": code, "message": message, "fieldPath": field_path}


def _timestamp(value: str | None, fallback: str) -> str:
    if not value:
        return fallback
    if "T" in value:
        return value
    return f"{value}T00:00:00Z"


def _tou_effective_timestamp(value: Any) -> str | None:
    if not isinstance(value, str) or re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value) is None:
        return None
    year, month = (int(part) for part in value.split("-"))
    try:
        effective = datetime(year, month, 1, tzinfo=ZoneInfo("Asia/Shanghai"))
    except ValueError:
        return None
    return effective.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _instant(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _covers_billing_period(release: dict[str, Any], billing_period: str) -> bool:
    year, month = (int(part) for part in billing_period.split("-"))
    start = datetime(year, month, 1, tzinfo=ZoneInfo("Asia/Shanghai")).astimezone(timezone.utc)
    next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
    end = datetime(next_year, next_month, 1, tzinfo=ZoneInfo("Asia/Shanghai")).astimezone(timezone.utc)
    valid_from = _instant(release["validFrom"])
    valid_to = None if release.get("validTo") is None else _instant(release["validTo"])
    return valid_from <= start and (valid_to is None or valid_to >= end)


def _validation_sha256(issues: list[dict[str, str]], records: list[dict[str, Any]], resolved_blocker_codes: list[str]) -> str:
    payload = {"issues": issues, "releaseIds": [record["release"]["releaseId"] for record in records], "resolvedBlockerCodes": resolved_blocker_codes}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def _publication_id(candidate: dict[str, Any], draft: dict[str, Any] | None) -> str:
    revision = None if draft is None else draft["revision"]
    return _uuid(f"publication:{candidate['candidateId']}:{candidate['revision']}:{revision}:{candidate['sourceSha256']}")


def _geo_publication_id(candidate_snapshots: list[dict[str, Any]]) -> str:
    digest = hashlib.sha256(json.dumps(candidate_snapshots, sort_keys=True).encode("utf-8")).hexdigest()
    return _uuid(f"geo-publication:{digest}")


def _geo_reconciliation_publication_id(source_publication_id: str, candidate_snapshots: list[dict[str, Any]]) -> str:
    digest = hashlib.sha256(json.dumps(candidate_snapshots, sort_keys=True).encode("utf-8")).hexdigest()
    return _uuid(f"geo-reconciliation:{source_publication_id}:{digest}")


def _nullable(value: Any) -> str | None:
    return None if value is None or str(value).strip() == "" else str(value)


class ReviewPayloadError(ValueError):
    def __init__(self, field_path: str) -> None:
        super().__init__(field_path)
        self.field_path = field_path


def _source_list(value: Any, field_path: str) -> list[Any]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ReviewPayloadError(field_path)
    return value


def _source_dict(value: Any, field_path: str, default: dict[str, Any] | None = None) -> dict[str, Any]:
    if value is None:
        return {} if default is None else dict(default)
    if not isinstance(value, dict):
        raise ReviewPayloadError(field_path)
    return dict(value)


def _source_number(value: Any, field_path: str) -> float | None:
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return None
    if isinstance(value, bool):
        raise ReviewPayloadError(field_path)
    try:
        parsed = float(value)
    except (TypeError, ValueError, OverflowError) as error:
        raise ReviewPayloadError(field_path) from error
    if not math.isfinite(parsed):
        raise ReviewPayloadError(field_path)
    return parsed


def _source_billing_period(value: Any, field_path: str) -> str | None:
    normalized = _nullable(value)
    if normalized is not None and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", normalized) is None:
        raise ReviewPayloadError(field_path)
    return normalized


def _review_payload(candidate: dict[str, Any], draft: dict[str, Any] | None) -> tuple[dict[str, Any], str]:
    if draft is not None:
        return dict(draft["draftPayload"]), f"draft-{draft['revision']}"
    source = candidate.get("rawPayload") or {}
    if candidate["targetCatalogType"] == "tou-plans":
        representation = str(source.get("scheduleRepresentation") or ("MONTH_HOUR_12X24" if isinstance(source.get("months"), list) else ""))
        payload: dict[str, Any] = {
            "catalogType": "tou-plans", "scheduleRepresentation": representation,
            "provinceCode": str(candidate.get("provinceCode") or ""), "gridAreaCode": candidate.get("gridAreaCode"),
            "priceAreaObjectId": source.get("priceAreaObjectId"),
            "effectiveFrom": source.get("effectiveFrom"), "effectiveTo": source.get("effectiveTo"),
            "applicableCities": _source_list(source.get("applicableCities"), "/rawPayload/applicableCities"),
            "applicableUserCategories": _source_list(source.get("applicableUserCategories"), "/rawPayload/applicableUserCategories"),
            "applicableUserTypes": _source_list(source.get("applicableUserTypes"), "/rawPayload/applicableUserTypes"),
        }
        if representation == "MONTH_HOUR_12X24":
            allowed = {"SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"}
            months = _source_list(source.get("months"), "/rawPayload/months")
            if any(not isinstance(row, list) for row in months):
                raise ReviewPayloadError("/rawPayload/months")
            normalized_months: list[list[str | None]] = []
            for month_index, row in enumerate(months):
                normalized_row: list[str | None] = []
                for hour_index, value in enumerate(row):
                    if value is None or str(value).strip() == "":
                        normalized_row.append(None)
                        continue
                    tier = str(value).upper()
                    if tier not in allowed:
                        raise ReviewPayloadError(f"/rawPayload/months/{month_index}/{hour_index}")
                    normalized_row.append(tier)
                normalized_months.append(normalized_row)
            payload["months"] = normalized_months
        else:
            periods = _source_list(source.get("periods"), "/rawPayload/periods")
            if any(not isinstance(row, dict) for row in periods):
                raise ReviewPayloadError("/rawPayload/periods")
            payload["periods"] = [dict(row) for row in periods]
        return payload, "source"
    rows = _source_list(source.get("rows"), "/rawPayload/rows")
    normalized_rows: list[dict[str, Any]] = []
    for index, value in enumerate(rows):
        if not isinstance(value, dict):
            raise ReviewPayloadError(f"/rawPayload/rows/{index}")
        row = value
        prices = _source_dict(row.get("pricesCnyPerKwh"), f"/rawPayload/rows/{index}/pricesCnyPerKwh", {"sharp":None,"peak":None,"flat":None,"valley":None,"deepValley":None})
        components = _source_dict(row.get("componentsCnyPerKwh"), f"/rawPayload/rows/{index}/componentsCnyPerKwh")
        normalized_rows.append({
            "rowKey": str(row.get("rowKey") or f"{candidate['sourceRecordKey']}:{index + 1}"),
            "city": _nullable(row.get("city")), "gridZone": _nullable(row.get("gridZone")), "priceAreaObjectId": row.get("priceAreaObjectId"), "billingPeriod": _source_billing_period(row.get("billingPeriod"), f"/rawPayload/rows/{index}/billingPeriod"),
            "userCategory": _nullable(row.get("userCategory")), "userType": _nullable(row.get("userType")), "voltageLevel": _nullable(row.get("voltageLevel")),
            "billingMode": _nullable(row.get("billingMode")), "capacityBand": _nullable(row.get("capacityBand")),
            "pricesCnyPerKwh": {name: _source_number(value, f"/rawPayload/rows/{index}/pricesCnyPerKwh/{name}") for name, value in prices.items()},
            "capacityPriceCnyPerKvaMonth": _source_number(row.get("capacityPriceCnyPerKvaMonth"), f"/rawPayload/rows/{index}/capacityPriceCnyPerKvaMonth"),
            "demandPriceCnyPerKwMonth": _source_number(row.get("demandPriceCnyPerKwMonth"), f"/rawPayload/rows/{index}/demandPriceCnyPerKwMonth"),
            "componentsCnyPerKwh": {name: _source_number(value, f"/rawPayload/rows/{index}/componentsCnyPerKwh/{name}") for name, value in components.items()}, "taxIncluded": row.get("taxIncluded") if isinstance(row.get("taxIncluded"), bool) else True,
            "priceComponent": _nullable(row.get("priceComponent")), "dataStatus": _nullable(row.get("dataStatus")), "sourceLevel": _nullable(row.get("sourceLevel")),
            "sourceName": _nullable(row.get("sourceName")), "sourceUrl": _nullable(row.get("sourceUrl")), "publishDate": _nullable(row.get("publishDate")), "collectDate": _nullable(row.get("collectDate")),
        })
    return {
        "catalogType": "proxy-tariffs", "provinceCode": str(candidate.get("provinceCode") or ""),
        "gridAreaCode": candidate.get("gridAreaCode"), "priceAreaObjectId": source.get("priceAreaObjectId"), "effectiveFrom": source.get("effectiveFrom"), "effectiveTo": source.get("effectiveTo"), "rows": normalized_rows,
    }, "source"


class ReviewPublicationService:
    def __init__(self, import_repository: CatalogImportRepository, catalog_repository: CatalogRepository) -> None:
        self.import_repository = import_repository
        self.catalog_repository = catalog_repository
        self.catalog_service = CatalogService(catalog_repository)

    async def preview(self, candidate_id: str, actor_id: str) -> dict[str, Any]:
        candidate = await self.import_repository.get_candidate(candidate_id)
        if candidate is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
        draft = await self.import_repository.get_review_draft(candidate_id)
        if candidate["targetCatalogType"] == "tou-plans":
            published = await self.catalog_repository.get_review_publication_for_candidate(
                candidate_id, candidate["revision"], None if draft is None else draft["revision"]
            )
            if published is not None:
                release_ids = published.get("releaseIds") or []
                first = None if not release_ids else await self.catalog_repository.get(release_ids[0])
                release = {} if first is None else first[1]["release"]
                source = candidate.get("rawPayload") or {}
                return {
                    "candidateId": candidate_id, "candidateRevision": candidate["revision"],
                    "draftRevision": None if draft is None else draft["revision"],
                    "sourceSha256": candidate["sourceSha256"],
                    "targetCatalogType": "tou-plans", "canPublish": False,
                    "releaseCount": published["releaseCount"],
                    "regionLabel": source.get("regionLabel") or source.get("displayName") or candidate["sourceVersion"],
                    "regionLevel": None, "sourceVersion": candidate["sourceVersion"],
                    "validFrom": release.get("validFrom"), "validTo": release.get("validTo"),
                    "validationSha256": published.get("validationSha256") or _validation_sha256([], [], []),
                    "issues": [], "resolvedBlockerCodes": published.get("resolvedBlockerCodes") or [],
                    "publication": published, "publicationScope": "CANDIDATE",
                    "scopeRootRegionCode": None, "candidateCount": 1,
                    "draftCount": 0 if draft is None else 1, "descendantDraftCount": 0,
                    "activeAdminRegionCandidateCount": None,
                }
        issues, records, resolved_blocker_codes, context = await self._plan(candidate, draft, actor_id)
        digest = _validation_sha256(issues, records, resolved_blocker_codes)
        publication_id = context.get("publicationId") or _publication_id(candidate, draft)
        publication = await self.catalog_repository.get_review_publication(publication_id)
        if publication is None and candidate["targetCatalogType"] == "geo-grid":
            publication = await self.catalog_repository.get_review_publication_for_candidate(
                candidate_id, candidate["revision"], None if draft is None else draft["revision"]
            )
        raw = candidate.get("rawPayload") or {}
        draft_payload = {} if draft is None else draft.get("draftPayload") or {}
        region_code = str(raw.get("regionCode") or candidate["sourceRecordKey"])
        region_name = draft_payload.get("displayName", raw.get("displayName"))
        return {
            "candidateId": candidate_id,
            "candidateRevision": candidate["revision"],
            "draftRevision": None if draft is None else draft["revision"],
            "sourceSha256": candidate["sourceSha256"],
            "targetCatalogType": candidate["targetCatalogType"],
            "canPublish": not any(item["severity"] == "BLOCK" for item in issues),
            "releaseCount": len(records),
            "regionLabel": str(region_name) if region_name not in (None, "") else region_code,
            "regionLevel": raw.get("level"),
            "sourceVersion": candidate["sourceVersion"],
            "validFrom": records[0]["release"]["validFrom"] if records else None,
            "validTo": records[0]["release"]["validTo"] if records else None,
            "validationSha256": digest,
            "issues": issues,
            "resolvedBlockerCodes": resolved_blocker_codes,
            "publication": publication,
            "publicationScope": context["publicationScope"],
            "scopeRootRegionCode": context.get("scopeRootRegionCode"),
            "candidateCount": context["candidateCount"],
            "draftCount": context["draftCount"],
            "descendantDraftCount": context["descendantDraftCount"],
            "activeAdminRegionCandidateCount": context.get("activeAdminRegionCandidateCount"),
        }

    async def publish(self, candidate_id: str, request: PublishReviewCandidateRequest, actor_id: str) -> dict[str, Any]:
        candidate = await self.import_repository.get_candidate(candidate_id)
        if candidate is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
        draft = await self.import_repository.get_review_draft(candidate_id)
        draft_revision = None if draft is None else draft["revision"]
        if candidate["revision"] != request.candidate_revision or draft_revision != request.draft_revision:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Candidate or review draft changed after publication preview.", status_code=409)
        issues, records, resolved_blocker_codes, context = await self._plan(candidate, draft, actor_id)
        validation_sha256 = _validation_sha256(issues, records, resolved_blocker_codes)
        if (
            request.validation_sha256 is not None
            and request.validation_sha256 != validation_sha256
        ) or (
            context["publicationScope"] == "ADMIN_REGION_SUBTREE"
            and request.validation_sha256 is None
        ):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Candidate or review draft changed after publication preview.", status_code=409)
        blocks = [item for item in issues if item["severity"] == "BLOCK"]
        if blocks:
            from ..tou_period import CatalogValidationIssue
            raise CatalogRuntimeError(
                "SCHEMA_INVALID",
                "Publication is blocked by review validation.",
                status_code=422,
                issues=tuple(CatalogValidationIssue.model_validate(item) for item in blocks),
            )
        published_at = records[0]["release"]["publishedAt"]
        publication_id = context.get("publicationId") or _publication_id(candidate, draft)
        publication = {
            "publicationId": publication_id,
            "candidateId": candidate_id,
            "candidateRevision": candidate["revision"],
            "draftRevision": draft_revision,
            "sourceSha256": candidate["sourceSha256"],
            "targetCatalogType": candidate["targetCatalogType"],
            "publishedAt": published_at,
            "publishedBy": str(UUID(actor_id)),
            "validationSha256": validation_sha256,
            "resolvedBlockerCodes": resolved_blocker_codes,
            "resolvedBlockers": context.get("resolvedBlockers", []),
            "candidateSnapshots": context["candidateSnapshots"],
            "publicationScope": context["publicationScope"],
            "scopeRootRegionCode": context.get("scopeRootRegionCode"),
            "candidateCount": context["candidateCount"],
            "draftCount": context["draftCount"],
            "descendantDraftCount": context["descendantDraftCount"],
            "activeAdminRegionCandidateCount": context.get("activeAdminRegionCandidateCount"),
        }
        return await self.catalog_repository.publish_review_batch(publication, records)

    async def reconcile_geo_hierarchy(self, candidate_id: str, source_publication_id: str, actor_id: str, *, apply: bool) -> dict[str, Any]:
        candidate = await self.import_repository.get_candidate(candidate_id)
        if candidate is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
        source_publication = await self.catalog_repository.get_review_publication(source_publication_id)
        root_draft = await self.import_repository.get_review_draft(candidate_id)
        source_root_release = await self.catalog_repository.get_review_publication_candidate_release(source_publication_id, candidate_id)
        if source_publication is None or source_root_release is None:
            raise CatalogRuntimeError("VERSION_CONFLICT", "The exact source publication does not contain the requested root release.", status_code=409)
        root_code = str(candidate.get("rawPayload", {}).get("regionCode") or candidate["sourceRecordKey"])
        issues, records, resolved_blocker_codes, context = await self._plan_geo_tree(
            candidate,
            actor_id,
            reconcile_missing_only=True,
            source_publication_id=source_publication_id,
            pinned_published_releases={root_code: source_root_release},
        )
        blocks = [item for item in issues if item["severity"] == "BLOCK"]
        if blocks:
            from ..tou_period import CatalogValidationIssue
            raise CatalogRuntimeError(
                "SCHEMA_INVALID",
                "Hierarchy reconciliation is blocked by a technical persistence error.",
                status_code=422,
                issues=tuple(CatalogValidationIssue.model_validate(item) for item in blocks),
            )
        summary = {
            "publicationId": context["publicationId"],
            "publicationScope": "HIERARCHY_SEMANTICS_RECONCILIATION",
            "sourcePublicationId": source_publication_id,
            "scopeRootRegionCode": context["scopeRootRegionCode"],
            "candidateCount": context["candidateCount"],
            "releaseCount": len(records),
            "draftCount": context["draftCount"],
            "descendantDraftCount": context["descendantDraftCount"],
        }
        if not records:
            return {**summary, "status": "ALREADY_RECONCILED", "idempotent": True}
        if not apply:
            return {**summary, "status": "DRY_RUN", "idempotent": False}
        publication = {
            **summary,
            "candidateId": candidate_id,
            "candidateRevision": candidate["revision"],
            "draftRevision": None if root_draft is None else root_draft["revision"],
            "sourceSha256": candidate["sourceSha256"],
            "targetCatalogType": "geo-grid",
            "publishedAt": records[0]["release"]["publishedAt"],
            "publishedBy": str(UUID(actor_id)),
            "validationSha256": _validation_sha256(issues, records, resolved_blocker_codes),
            "resolvedBlockerCodes": resolved_blocker_codes,
            "resolvedBlockers": context.get("resolvedBlockers", []),
            "candidateSnapshots": context["candidateSnapshots"],
            "operationCode": "HIERARCHY_SEMANTICS_RECONCILIATION",
            "activeAdminRegionCandidateCount": context.get("activeAdminRegionCandidateCount"),
        }
        return await self.catalog_repository.publish_review_batch(publication, records)

    async def _plan(self, candidate: dict[str, Any], draft: dict[str, Any] | None, actor_id: str) -> tuple[list[dict[str, str]], list[dict[str, Any]], list[str], dict[str, Any]]:
        context = {
            "publicationScope": "CANDIDATE",
            "candidateCount": 1,
            "draftCount": 0 if draft is None else 1,
            "descendantDraftCount": 0,
            # Membership snapshots are reserved for hierarchy publications. A
            # normal candidate publication is pinned by the root publication
            # columns and may legitimately create more than one release.
            "candidateSnapshots": [],
        }
        if candidate["candidateStatus"] != "ACTIVE":
            return [_issue("CANDIDATE_INACTIVE", "Only an active review candidate can be published.")], [], [], context
        if candidate["classification"] == "MISSING":
            return [_issue("MISSING_NOT_PUBLISHABLE", "MISSING is a visible placeholder and cannot be published.", "/classification")], [], [], context
        if candidate["targetCatalogType"] == "geo-grid":
            issues, records, resolved, context = await self._plan_geo_tree(candidate, actor_id)
        elif candidate["targetCatalogType"] == "tou-plans":
            issues, records = await self._plan_tou(candidate, draft, actor_id)
            resolved = sorted(set(candidate.get("blockerCodes") or []))
        else:
            issues, records = await self._plan_tariff(candidate, draft, actor_id)
            resolved = sorted(set(candidate.get("blockerCodes") or []))
        issues.extend(_warning(code, "The authorized administrator accepted this source limitation and chose partial publication.", "/blockerCodes") for code in resolved)
        return issues, records, resolved, context

    def _release(self, candidate: dict[str, Any], actor_id: str, now: str, *, object_suffix: str, release_suffix: str, schema_version: str, valid_from: str, valid_to: str | None) -> dict[str, Any]:
        return {
            "contractVersion": "1.0.0",
            "categoryCode": candidate["targetCategoryCode"],
            "objectId": _uuid(f"object:{candidate['candidateId']}:{object_suffix}"),
            "releaseId": _uuid(f"release:{candidate['candidateId']}:{candidate['revision']}:{release_suffix}:{candidate['sourceSha256']}"),
            "version": 1,
            "scopeType": "GLOBAL",
            "ownerOemId": None,
            "status": "PUBLISHED",
            "validFrom": valid_from,
            "validTo": valid_to,
            "sourceRefs": [{"sourceId": candidate["candidateId"], "sourceTypeCode": "REVIEW_CANDIDATE", "locator": f"review://candidate/{candidate['candidateId']}", "version": candidate["sourceVersion"], "sha256": candidate["sourceSha256"]}],
            "createdAt": now,
            "createdBy": str(UUID(actor_id)),
            "publishedAt": now,
            "publishedBy": str(UUID(actor_id)),
            "schemaVersion": schema_version,
        }

    async def _plan_geo_tree(
        self,
        candidate: dict[str, Any],
        actor_id: str,
        *,
        reconcile_missing_only: bool = False,
        source_publication_id: str | None = None,
        pinned_published_releases: dict[str, dict[str, str]] | None = None,
    ) -> tuple[list[dict[str, str]], list[dict[str, Any]], list[str], dict[str, Any]]:
        if candidate["targetCategoryCode"] != "ADMIN_REGION":
            context = {"publicationScope":"CANDIDATE","candidateCount":1,"draftCount":0,"descendantDraftCount":0,"candidateSnapshots":[]}
            return [_issue("UNSUPPORTED_PUBLICATION_CATEGORY", "This geo/grid category is not yet enabled for review publication.", "/targetCategoryCode")], [], [], context

        candidates = [
            item for item in await self.import_repository.list_candidates(target_catalog_type="geo-grid", candidate_status="ACTIVE")
            if item["targetCategoryCode"] == "ADMIN_REGION" and isinstance(item.get("rawPayload"), dict)
        ]
        by_code: dict[str, list[dict[str, Any]]] = {}
        for item in candidates:
            code = str(item["rawPayload"].get("regionCode") or item["sourceRecordKey"])
            by_code.setdefault(code, []).append(item)
        root_code = str(candidate.get("rawPayload", {}).get("regionCode") or candidate["sourceRecordKey"])
        if len(by_code.get(root_code, [])) != 1:
            context = {"publicationScope":"ADMIN_REGION_SUBTREE","scopeRootRegionCode":root_code,"candidateCount":0,"draftCount":0,"descendantDraftCount":0,"candidateSnapshots":[]}
            return [_issue("REGION_IDENTITY_NOT_UNIQUE", f"Active administrative region identity is not unique: {root_code}.", "/rawPayload/regionCode")], [], [], context

        children: dict[str, list[dict[str, Any]]] = {}
        for item in candidates:
            parent_code = item["rawPayload"].get("parentRegionCode")
            if parent_code is not None:
                children.setdefault(str(parent_code), []).append(item)
        ordered: list[dict[str, Any]] = []
        queue = [by_code[root_code][0]]
        visited: set[str] = set()
        while queue:
            item = queue.pop(0)
            if item is None:
                break
            code = str(item["rawPayload"].get("regionCode") or item["sourceRecordKey"])
            if code in visited:
                context = {"publicationScope":"ADMIN_REGION_SUBTREE","scopeRootRegionCode":root_code,"candidateCount":0,"draftCount":0,"descendantDraftCount":0,"candidateSnapshots":[]}
                issue_code = "REGION_IDENTITY_NOT_UNIQUE" if len(by_code.get(code, [])) > 1 else "REGION_HIERARCHY_CYCLE"
                return [_issue(issue_code, f"Administrative region subtree is ambiguous at {code}.", "/rawPayload/parentRegionCode")], [], [], context
            visited.add(code)
            ordered.append(item)
            queue.extend(sorted(children.get(code, []), key=lambda child: str(child["rawPayload"].get("regionCode") or child["sourceRecordKey"])))

        if str(candidate.get("rawPayload", {}).get("level")) == "COUNTRY" and len(ordered) != len(candidates):
            context = {"publicationScope":"ADMIN_REGION_SUBTREE","scopeRootRegionCode":root_code,"candidateCount":len(ordered),"draftCount":0,"descendantDraftCount":0,"candidateSnapshots":[]}
            return [_issue("REGION_HIERARCHY_DISCONNECTED", "The national administrative hierarchy contains candidates that are not connected to the country root.", "/rawPayload/parentRegionCode")], [], [], context

        now = _now()
        relevant_candidates = list(ordered)
        root_parent_code = ordered[0]["rawPayload"].get("parentRegionCode") if ordered else None
        if root_parent_code is not None and len(by_code.get(str(root_parent_code), [])) == 1:
            relevant_candidates.append(by_code[str(root_parent_code)][0])
        latest_releases = await self.catalog_repository.get_latest_review_releases_for_candidates([item["candidateId"] for item in relevant_candidates])
        published_regions = {
            str(item["rawPayload"].get("regionCode") or item["sourceRecordKey"]): latest_releases[item["candidateId"]]
            for item in relevant_candidates if item["candidateId"] in latest_releases
        }
        published_regions.update(pinned_published_releases or {})
        records: list[dict[str, Any]] = []
        issues: list[dict[str, str]] = []
        resolved: set[str] = set()
        release_ids: dict[str, str] = {}
        snapshots: list[dict[str, Any]] = []
        resolved_details: list[dict[str, Any]] = []
        draft_count = 0
        descendant_draft_count = 0
        drafts = {
            item["candidateId"]: item
            for item in await self.import_repository.list_review_drafts([item["candidateId"] for item in ordered])
        }
        scope_snapshot_digest = hashlib.sha256(json.dumps([
            {
                "candidateId": item["candidateId"],
                "candidateRevision": item["revision"],
                "draftRevision": None if drafts.get(item["candidateId"]) is None else drafts[item["candidateId"]]["revision"],
                "sourceSha256": item["sourceSha256"],
            }
            for item in ordered
        ], sort_keys=True).encode("utf-8")).hexdigest()

        for index, item in enumerate(ordered):
            raw = item["rawPayload"]
            code = str(raw.get("regionCode") or item["sourceRecordKey"])
            existing = published_regions.get(code)
            if reconcile_missing_only and existing is not None:
                release_ids[code] = existing["releaseId"]
                continue
            draft = drafts.get(item["candidateId"])
            if draft is not None:
                draft_count += 1
                descendant_draft_count += int(index > 0)
                payload = dict(draft["draftPayload"])
            else:
                payload = dict(item.get("mappedPayload") or {})
            if item["classification"] == "MISSING" or not payload:
                issues.append(_issue("REGION_SOURCE_NOT_PARSEABLE", f"Administrative region {code} has no persistable source content.", "/mappedPayload"))
                continue
            if payload.get("regionCode") != code or payload.get("level") != raw.get("level"):
                issues.append(_issue("REGION_IDENTITY_CHANGED", f"Administrative region identity changed for {code}.", "/draftPayload"))
                continue
            parent_code = raw.get("parentRegionCode")
            if payload.pop("catalogType", None) not in (None, "geo-grid"):
                issues.append(_issue("REGION_IDENTITY_CHANGED", f"Administrative region type changed for {code}.", "/draftPayload/catalogType"))
                continue
            payload.pop("parentRegionCode", None)
            if parent_code is None:
                parent_release_id = None
            elif str(parent_code) in release_ids:
                parent_release_id = release_ids[str(parent_code)]
            elif str(parent_code) in published_regions:
                parent_release_id = published_regions[str(parent_code)]["releaseId"]
            else:
                issues.append(_issue("REGION_PARENT_UNRESOLVED", f"Administrative region parent cannot be resolved for {code}.", "/rawPayload/parentRegionCode"))
                continue
            payload["parentRegionReleaseId"] = parent_release_id
            revision_label = "source" if draft is None else f"draft-{draft['revision']}"
            release = self._release(item, actor_id, now, object_suffix=f"admin-region:{code}", release_suffix=f"admin-region:{code}:{revision_label}", schema_version="1.0.0", valid_from=now, valid_to=None)
            release["objectId"] = existing["objectId"] if existing is not None else _uuid(f"admin-region-object:{code}")
            release["releaseId"] = str(raw.get("releaseSeedId")) if draft is None and existing is None and raw.get("releaseSeedId") else _uuid(f"admin-region-release:{code}:{item['revision']}:{revision_label}:{item['sourceSha256']}:{scope_snapshot_digest}")
            release_ids[code] = release["releaseId"]
            record = {"release": release, "data": payload}
            try:
                issues.extend(entry.model_dump(by_alias=True, mode="json") for entry in await self.catalog_service.validate_record(record))
            except CatalogRuntimeError as error:
                issues.extend(entry.model_dump(by_alias=True, mode="json") for entry in error.issues)
            records.append(record)
            resolved.update(item.get("blockerCodes") or [])
            resolved_details.extend({
                "candidateId": item["candidateId"],
                "candidateRevision": item["revision"],
                "draftRevision": None if draft is None else draft["revision"],
                "blockerCode": blocker_code,
            } for blocker_code in item.get("blockerCodes") or [])
            snapshots.append({
                "candidateId": item["candidateId"],
                "candidateRevision": item["revision"],
                "draftRevision": None if draft is None else draft["revision"],
                "sourceSha256": item["sourceSha256"],
                "releaseId": release["releaseId"],
                "usedDraft": draft is not None,
            })

        context = {
            "publicationId": _geo_reconciliation_publication_id(source_publication_id, snapshots) if reconcile_missing_only and source_publication_id else _geo_publication_id(snapshots),
            "publicationScope": "HIERARCHY_SEMANTICS_RECONCILIATION" if reconcile_missing_only else "ADMIN_REGION_SUBTREE",
            "sourcePublicationId": source_publication_id,
            "scopeRootRegionCode": root_code,
            "candidateCount": len(ordered),
            "draftCount": draft_count,
            "descendantDraftCount": descendant_draft_count,
            "candidateSnapshots": snapshots,
            "resolvedBlockers": resolved_details,
            "activeAdminRegionCandidateCount": len(candidates),
        }
        return issues, [] if any(item["severity"] == "BLOCK" for item in issues) else records, sorted(resolved), context

    async def _province_release(self, province_code: str) -> str | None:
        expected = f"CN_P_{province_code}"
        matches = [item for item in await self.catalog_repository.list("geo-grid") if item["release"]["status"] == "PUBLISHED" and item["release"]["categoryCode"] == "ADMIN_REGION" and item["data"].get("regionCode") == expected]
        return matches[0]["release"]["releaseId"] if len(matches) == 1 else None

    async def _grid_release(self, grid_area_code: str | None) -> str | None:
        if grid_area_code is None:
            return None
        matches = [item for item in await self.catalog_repository.list("geo-grid") if item["release"]["status"] == "PUBLISHED" and item["release"]["categoryCode"] == "GRID_AREA" and item["data"].get("gridAreaCode") == grid_area_code]
        return matches[0]["release"]["releaseId"] if len(matches) == 1 else None

    async def _price_area_for_source(self, province_code: str, explicit_object_id: str | None, effective_at: str | None = None) -> tuple[dict[str, Any] | None, list[dict[str, str]]]:
        if not province_code:
            return None, [_issue("CANDIDATE_PROVINCE_NOT_BOUND", "The source candidate is not bound to an immutable province scope.", "/provinceCode")]
        # Source grid labels are retained for audit, never used as price-area coverage.
        try:
            instant = _instant(effective_at or _now())
        except ValueError:
            return None, [_issue("PRICE_AREA_EFFECTIVE_TIME_INVALID", "The source effective time cannot be used to select an area version.", "/draftPayload/effectiveFrom")]

        records = await self.catalog_repository.list("geo-grid")
        # ADMIN_REGION is the current administrative identity. Its validFrom
        # is a technical ingestion date and must not erase 2023 source months.
        regions_by_object: dict[str, dict[str, Any]] = {}
        for item in records:
            release = item["release"]
            if release["categoryCode"] != "ADMIN_REGION" or release["status"] not in ("PUBLISHED", "INACTIVE") or release.get("scopeType") != "GLOBAL":
                continue
            previous = regions_by_object.get(release["objectId"])
            if previous is None or int(release["version"]) > int(previous["release"]["version"]):
                regions_by_object[release["objectId"]] = item
        provinces = [item for item in regions_by_object.values() if item["release"]["status"] == "PUBLISHED" and item["data"].get("active") is True and item["data"].get("regionCode") == f"CN_P_{province_code}"]
        if not provinces:
            return None, [_issue("REGION_RELEASE_NOT_PUBLISHED", "The exact province administrative region must be published first.", "/draftPayload/provinceCode")]
        province_object_ids = {item["release"]["objectId"] for item in provinces}
        if len(province_object_ids) != 1:
            return None, [_issue("PRICE_AREA_MAPPING_AMBIGUOUS", "The province has multiple published identities.", "/draftPayload/provinceCode")]
        if explicit_object_id is not None:
            try:
                explicit_object_id = str(UUID(str(explicit_object_id)))
            except (TypeError, ValueError):
                return None, [_issue("PRICE_AREA_ID_INVALID", "The selected actual price-area object ID is not a UUID.", "/draftPayload/priceAreaObjectId")]
        target_code = f"PA_PROVINCE_{province_code}"
        area_versions: dict[str, list[dict[str, Any]]] = {}
        for item in records:
            release = item["release"]
            if release["categoryCode"] == "PRICE_AREA" and release["status"] in ("PUBLISHED", "INACTIVE") and (release.get("validFrom") is None or _instant(release["validFrom"]) <= instant) and (release.get("validTo") is None or instant < _instant(release["validTo"])):
                area_versions.setdefault(release["objectId"], []).append(item)
        current_areas = [max(versions, key=lambda item: (int(item["release"]["version"]), item["release"].get("publishedAt") or "", item["release"]["releaseId"])) for versions in area_versions.values()]
        areas = [item for item in current_areas if item["release"]["status"] == "PUBLISHED" and (item["release"]["objectId"] == explicit_object_id if explicit_object_id else item["data"].get("priceAreaCode") == target_code)]
        if not areas:
            return None, [_issue("PRICE_AREA_RELEASE_NOT_PUBLISHED", "Publish the actual price-area identity and coverage before the source data.", "/draftPayload/priceAreaObjectId")]
        area_ids = {item["release"]["objectId"] for item in areas}
        if len(area_ids) != 1:
            return None, [_issue("PRICE_AREA_MAPPING_AMBIGUOUS", "Multiple price-area identities have the same provincial source code.", "/draftPayload/priceAreaObjectId")]
        selected = areas[0]
        binding_versions: dict[str, list[dict[str, Any]]] = {}
        for item in records:
            if item["release"]["categoryCode"] == "REGION_PRICE_AREA_BINDING" and item["release"].get("schemaVersion") == "2.0.0" and item["release"]["status"] in ("PUBLISHED", "INACTIVE") and (item["release"].get("validFrom") is None or _instant(item["release"]["validFrom"]) <= instant) and (item["release"].get("validTo") is None or instant < _instant(item["release"]["validTo"])):
                binding_versions.setdefault(item["release"]["objectId"], []).append(item)
        current_bindings: list[dict[str, Any]] = []
        for versions in binding_versions.values():
            highest = max(int(item["release"]["version"]) for item in versions)
            latest = [item for item in versions if int(item["release"]["version"]) == highest]
            if len(latest) != 1:
                return None, [_issue("PRICE_AREA_MAPPING_AMBIGUOUS", "The latest published coverage version is not unique.", "/draftPayload/priceAreaObjectId")]
            if latest[0]["release"]["status"] == "PUBLISHED":
                current_bindings.append(latest[0])
        bindings = [item for item in current_bindings if item["data"].get("priceAreaObjectId") == selected["release"]["objectId"]]
        if not bindings:
            return None, [_issue("PRICE_AREA_COVERAGE_NOT_PUBLISHED", "Publish the actual price-area coverage before the source data.", "/draftPayload/priceAreaObjectId")]
        if explicit_object_id is None and not any(item["data"].get("regionObjectId") in province_object_ids and item["data"].get("coverageType") == "PROVINCE_DEFAULT" for item in bindings):
            return None, [_issue("PRICE_AREA_PROVINCE_MISMATCH", "The provincial default price area is not bound to the source province.", "/draftPayload/provinceCode")]
        if explicit_object_id is not None:
            region_by_release = {item["release"]["releaseId"]: item for item in records if item["release"]["categoryCode"] == "ADMIN_REGION"}
            published_regions = {object_id: region for object_id, region in regions_by_object.items() if region["release"]["status"] == "PUBLISHED" and region["data"].get("active") is True}

            def belongs_to_source_province(region_object_id: str | None) -> bool:
                visited: set[str] = set()
                while region_object_id is not None and region_object_id not in visited:
                    if region_object_id in province_object_ids:
                        return True
                    visited.add(region_object_id)
                    current = published_regions.get(region_object_id)
                    parent = None if current is None else region_by_release.get(current["data"].get("parentRegionReleaseId"))
                    region_object_id = None if parent is None else parent["release"]["objectId"]
                return False

            if not any(belongs_to_source_province(binding["data"].get("regionObjectId")) for binding in bindings):
                return None, [_issue("PRICE_AREA_PROVINCE_MISMATCH", "The selected price area does not cover the source province.", "/draftPayload/priceAreaObjectId")]
        return selected, []

    async def _plan_tou(self, candidate: dict[str, Any], draft: dict[str, Any] | None, actor_id: str) -> tuple[list[dict[str, str]], list[dict[str, Any]]]:
        try:
            payload, release_source = _review_payload(candidate, draft)
        except ReviewPayloadError as error:
            return [_issue("SOURCE_PAYLOAD_UNPARSABLE", "The submitted table structure cannot be parsed for persistence.", error.field_path)], []
        issues: list[dict[str, str]] = []
        if not payload["provinceCode"]:
            return [_issue("CANDIDATE_PROVINCE_NOT_BOUND", "The source candidate is not bound to an immutable province scope.", "/provinceCode")], []
        effective_from = _tou_effective_timestamp(payload.get("effectiveFrom"))
        if effective_from is None:
            code = "EFFECTIVE_MONTH_REQUIRED" if not payload.get("effectiveFrom") else "EFFECTIVE_MONTH_INVALID"
            return [_issue(code, "The administrator must confirm the policy effective month as YYYY-MM before publication.", "/draftPayload/effectiveFrom")], []
        applicability = {field: list(payload.get(field) or []) for field in ("applicableCities", "applicableUserCategories", "applicableUserTypes")}
        area, area_issues = await self._price_area_for_source(payload["provinceCode"], payload.get("priceAreaObjectId"), effective_from)
        issues.extend(area_issues)
        if any(item["severity"] == "BLOCK" for item in issues):
            return issues, []
        periods: list[dict[str, Any]] = []
        if payload["scheduleRepresentation"] == "MONTH_HOUR_12X24":
            order = 1
            for month, values in enumerate(payload["months"], start=1):
                for hour, tier in enumerate(values):
                    if tier is not None:
                        periods.append({"month": month, "dayTypeCode": "ALL_DAYS", "startMinute": hour * 60, "endMinute": (hour + 1) * 60, "tierCode": tier, "order": order})
                        order += 1
        else:
            if any(item.get("condition") not in (None, "") for item in payload["periods"]):
                return [_issue("TOU_CONDITION_UNREPRESENTED", "A source condition has no field in the approved TOU release structure; it cannot be silently discarded.", "/draftPayload/periods")], []
            periods = [{key: value for key, value in item.items() if key != "condition"} for item in payload["periods"]]
        now = _now()
        release = self._release(candidate, actor_id, now, object_suffix="tou", release_suffix=release_source, schema_version="3.0.0", valid_from=effective_from, valid_to=None if not payload.get("effectiveTo") else _timestamp(payload["effectiveTo"], now))
        record = {"release": release, "data": {"priceAreaObjectId": area["release"]["objectId"], "priceAreaReleaseId": area["release"]["releaseId"], "displayName": f"{payload['provinceCode']}省分时时段", "applicableCities": applicability["applicableCities"], "applicableUserCategories": applicability["applicableUserCategories"], "applicableUserTypes": applicability["applicableUserTypes"], "periods": periods}}
        try:
            issues.extend(item.model_dump(by_alias=True, mode="json") for item in await self.catalog_service.validate_record(record))
        except CatalogRuntimeError as error:
            issues.extend(item.model_dump(by_alias=True, mode="json") for item in error.issues)
        return issues, [] if any(item["severity"] == "BLOCK" for item in issues) else [record]

    async def _plan_tariff(self, candidate: dict[str, Any], draft: dict[str, Any] | None, actor_id: str) -> tuple[list[dict[str, str]], list[dict[str, Any]]]:
        try:
            payload, release_source = _review_payload(candidate, draft)
        except ReviewPayloadError as error:
            return [_issue("SOURCE_PAYLOAD_UNPARSABLE", "The submitted table structure cannot be parsed for persistence.", error.field_path)], []
        rows = payload.get("rows") or []
        issues: list[dict[str, str]] = []
        if not rows:
            issues.append(_warning("EMPTY_TARIFF_TABLE_PUBLISHED", "The administrator approved an explicit empty tariff table.", "/draftPayload/rows"))
            rows = [{"rowKey":f"{candidate['sourceRecordKey']}:EMPTY","city":None,"gridZone":None,"billingPeriod":None,"userCategory":None,"userType":None,"voltageLevel":None,"billingMode":None,"capacityBand":None,"pricesCnyPerKwh":{"sharp":None,"peak":None,"flat":None,"valley":None,"deepValley":None},"capacityPriceCnyPerKvaMonth":None,"demandPriceCnyPerKwMonth":None,"componentsCnyPerKwh":{},"taxIncluded":True,"priceComponent":None,"dataStatus":None,"sourceLevel":None,"sourceName":None,"sourceUrl":None,"publishDate":None,"collectDate":None}]
        keys = [row["rowKey"] for row in rows]
        if len(keys) != len(set(keys)):
            issues.append(_warning("DUPLICATE_ROW_KEY", "Duplicate source row keys were disambiguated by row order during publication.", "/draftPayload/rows"))
        if any(item["severity"] == "BLOCK" for item in issues):
            return issues, []
        if not payload["provinceCode"]:
            return [_issue("CANDIDATE_PROVINCE_NOT_BOUND", "The source candidate is not bound to an immutable province scope.", "/provinceCode")], []
        tou_records = [item for item in await self.catalog_repository.list("tou-plans") if item["release"]["status"] == "PUBLISHED" and item["release"].get("schemaVersion") == "3.0.0"]
        records: list[dict[str, Any]] = []
        now = _now()
        area_cache: dict[tuple[str | None, str], tuple[dict[str, Any] | None, list[dict[str, str]]]] = {}
        for index, row in enumerate(rows):
            explicit_area = row.get("priceAreaObjectId") or payload.get("priceAreaObjectId")
            source_effective_from = payload.get("effectiveFrom")
            valid_from = (_tou_effective_timestamp(source_effective_from) or _timestamp(source_effective_from, now)) if source_effective_from else (_tou_effective_timestamp(row.get("billingPeriod")) or now)
            area_key = (explicit_area, valid_from)
            if area_key not in area_cache:
                area_cache[area_key] = await self._price_area_for_source(payload["provinceCode"], explicit_area, valid_from)
            area, area_issues = area_cache[area_key]
            issues.extend({**item, "fieldPath": f"/draftPayload/rows/{index}"} for item in area_issues)
            if area is None:
                continue
            dimension_matches = [item for item in tou_records if item["data"].get("priceAreaObjectId") == area["release"]["objectId"] and row.get("userCategory") is not None and row.get("userType") is not None and row["userCategory"] in item["data"]["applicableUserCategories"] and row["userType"] in item["data"]["applicableUserTypes"]]
            city_matches = [item for item in dimension_matches if row.get("city") is not None and ("ALL" in item["data"]["applicableCities"] or row["city"] in item["data"]["applicableCities"])]
            compatible = [item for item in city_matches if row.get("billingPeriod") is not None and _covers_billing_period(item["release"], row["billingPeriod"])]
            if len(compatible) != 1:
                if not city_matches:
                    issues.append(_warning("TOU_CITY_NOT_APPLICABLE", "No exact published TOU release applies to this tariff city/dimensions; the tariff is still published.", f"/draftPayload/rows/{index}/city"))
                elif not compatible:
                    issues.append(_warning("TOU_NOT_EFFECTIVE_FOR_BILLING_PERIOD", "No exact TOU release covers this billing period; the tariff is still published.", f"/draftPayload/rows/{index}/billingPeriod"))
                else:
                    issues.append(_warning("TOU_RELEASE_NOT_UNIQUE", "Multiple TOU releases match; no implicit TOU link was selected.", f"/draftPayload/rows/{index}"))
            rates = [{"tierCode": name.upper().replace("DEEPVALLEY", "DEEP_VALLEY"), "energyPrice": float(value)} for name, value in row["pricesCnyPerKwh"].items() if value is not None]
            components = [{"componentCode": key, "energyPrice": float(value)} for key, value in row["componentsCnyPerKwh"].items() if value is not None]
            suffix = f"{row['rowKey']}:{index}"
            release = self._release(candidate, actor_id, now, object_suffix=suffix, release_suffix=f"{release_source}:{suffix}", schema_version="3.0.0", valid_from=valid_from, valid_to=None if not payload.get("effectiveTo") else _timestamp(payload["effectiveTo"], now))
            record = {"release": release, "data": {"priceAreaObjectId": area["release"]["objectId"], "priceAreaReleaseId": area["release"]["releaseId"], "city": row.get("city"), "gridZone": row.get("gridZone"), "userCategory": row.get("userCategory"), "userType": row.get("userType"), "voltageLevel": row.get("voltageLevel"), "billingMode": row.get("billingMode"), "capacityBand": row.get("capacityBand"), "billingPeriod": row.get("billingPeriod"), "touPlanReleaseId": compatible[0]["release"]["releaseId"] if len(compatible) == 1 else None, "currency": "CNY", "energyUnit": "CNY/kWh", "taxIncluded": row.get("taxIncluded") is not False, "rates": rates, "capacityPriceCnyPerKvaMonth": None if row.get("capacityPriceCnyPerKvaMonth") is None else float(row["capacityPriceCnyPerKvaMonth"]), "demandPriceCnyPerKwMonth": None if row.get("demandPriceCnyPerKwMonth") is None else float(row["demandPriceCnyPerKwMonth"]), "components": components, "priceComponent": row.get("priceComponent"), "dataStatus": row.get("dataStatus"), "sourceLevel": row.get("sourceLevel"), "sourceName": row.get("sourceName"), "sourceUrl": row.get("sourceUrl"), "publishDate": row.get("publishDate"), "collectDate": row.get("collectDate")}}
            try:
                issues.extend(item.model_dump(by_alias=True, mode="json") for item in await self.catalog_service.validate_record(record))
            except CatalogRuntimeError as error:
                issues.extend(item.model_dump(by_alias=True, mode="json") for item in error.issues)
            records.append(record)
        return issues, [] if any(item["severity"] == "BLOCK" for item in issues) else records
