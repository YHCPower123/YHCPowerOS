from __future__ import annotations
from ..database import connect as pooled_connect

import asyncio
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
from typing import Any, Protocol
from uuid import UUID, uuid4

from ..catalog_runtime.models import CatalogRuntimeError
from .models import ImportBatchApplyRequest, SaveReviewDraftRequest


_CATALOG_UI_TYPE_ORDER = ("geo-grid", "tou-plans", "proxy-tariffs")
_SHARED_GEO_CATEGORIES = {"ADMIN_REGION", "GRID_AREA", "REGION_GRID_BINDING"}
_CURRENT_ADMIN_REGION_CTE = """WITH latest_region_release AS (
    SELECT DISTINCT ON (release.object_id) release.release_id,release.object_id,release.status
    FROM public.catalog_release release
    JOIN public.catalog_object object ON object.object_id=release.object_id
    WHERE object.category_code='ADMIN_REGION' AND object.scope_type='GLOBAL'
      AND object.owner_oem_id IS NULL AND release.status IN ('PUBLISHED','INACTIVE')
    ORDER BY release.object_id,release.version DESC
), current_admin_region AS (
    SELECT region.*,latest.status,latest.object_id
    FROM latest_region_release latest
    JOIN public.admin_region region ON region.release_id=latest.release_id
)"""


def _published_unique_regions(rows: Any) -> list[Any]:
    seen: set[str] = set()
    published: list[Any] = []
    for row in rows:
        code = str(row["region_code"])
        if code in seen:
            raise CatalogRuntimeError("VERSION_CONFLICT", f"Multiple current formal administrative regions for {code}.", status_code=409)
        seen.add(code)
        if row["status"] == "PUBLISHED" and row["active"]:
            published.append(row)
    return published


def _catalog_ui_types_for_candidates(candidates: Any) -> list[str]:
    affected: set[str] = set()
    for candidate in candidates:
        if hasattr(candidate, "model_dump"):
            candidate = candidate.model_dump(by_alias=True, mode="json")
        catalog_type = candidate.get("targetCatalogType") or candidate.get("target_catalog_type")
        category = candidate.get("targetCategoryCode") or candidate.get("target_category_code")
        if catalog_type == "geo-grid" and category in _SHARED_GEO_CATEGORIES:
            affected.update(_CATALOG_UI_TYPE_ORDER)
        elif catalog_type in _CATALOG_UI_TYPE_ORDER:
            affected.add(catalog_type)
    return [catalog_type for catalog_type in _CATALOG_UI_TYPE_ORDER if catalog_type in affected]


async def _bump_catalog_ui_generation(connection: Any, catalog_types: list[str]) -> None:
    if catalog_types:
        await connection.fetch(
            "SELECT * FROM public.bump_catalog_ui_generation($1::text[])",
            catalog_types,
        )


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat(timespec="microseconds").replace("+00:00", "Z")


def _json_value(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


def _request_digest(request: ImportBatchApplyRequest) -> str:
    payload = request.model_dump(by_alias=True, mode="json")
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _payload_sha256(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _review_audit_value(payload: dict[str, Any], note: str | None) -> dict[str, Any]:
    return {"draftPayload": payload, "reviewNote": note}


def _changed_paths(before: Any, after: Any, path: str = "") -> list[str]:
    if before == after:
        return []
    if isinstance(before, dict) and isinstance(after, dict):
        result: list[str] = []
        for key in sorted(set(before) | set(after)):
            escaped = str(key).replace("~", "~0").replace("/", "~1")
            result.extend(_changed_paths(before.get(key), after.get(key), f"{path}/{escaped}"))
        return result
    if isinstance(before, list) and isinstance(after, list):
        result = []
        for index in range(max(len(before), len(after))):
            old = before[index] if index < len(before) else None
            new = after[index] if index < len(after) else None
            result.extend(_changed_paths(old, new, f"{path}/{index}"))
        return result
    return [path or "/"]


_SEVERITY_RANK = {"INFO": 1, "WARNING": 2, "BLOCK": 3}


def _highest_issue_severity(issues: list[dict[str, Any]]) -> str | None:
    return max((str(issue["severity"]) for issue in issues), key=_SEVERITY_RANK.get, default=None)


def _present_value(source: dict[str, Any], key: str, fallback: Any) -> Any:
    """Preserve explicit empty strings and zero; only absent/null values fall back."""
    value = source.get(key)
    return fallback if value is None else value


def _candidate_summary(
    item: dict[str, Any],
    draft: dict[str, Any] | None = None,
    *,
    published: bool = False,
) -> dict[str, Any]:
    raw = item.get("rawPayload") or {}
    region_code = raw.get("regionCode") or item.get("sourceRecordKey")
    province_name = _present_value(raw, "provinceName", region_code)
    display_name = _present_value(raw, "displayName", province_name)
    return {
        "candidateId": item["candidateId"],
        "targetCatalogType": item["targetCatalogType"],
        "targetCategoryCode": item["targetCategoryCode"],
        "regionCode": region_code,
        "regionDisplayName": display_name,
        "provinceCode": item.get("provinceCode"),
        "gridAreaCode": item.get("gridAreaCode"),
        "classification": item["classification"],
        "candidateStatus": item["candidateStatus"],
        "reviewState": "PUBLISHED" if published else "DRAFT_PENDING" if draft is not None else "SOURCE_CANDIDATE",
        "highestIssueSeverity": _highest_issue_severity(item.get("issues") or []),
        "sourceVersion": item["sourceVersion"],
        "priceAreaObjectId": (draft or {}).get("draftPayload", {}).get("priceAreaObjectId") or raw.get("priceAreaObjectId"),
        "candidateRevision": item["revision"],
        "draftRevision": None if draft is None else draft["revision"],
        "scopeLabel": "按候选原始范围查看",
        "sourceDataScope": raw.get("sourceDataScope"),
        "applicabilitySource": raw.get("applicabilitySource"),
        "specialDateRules": raw.get("specialDateRules"),
        "publishedEffectiveMonth": None,
        "capabilities": {
            "canEditDraft": item["candidateStatus"] == "ACTIVE" and item["classification"] != "MISSING",
            "canPublish": item["candidateStatus"] == "ACTIVE" and item["classification"] != "MISSING",
        },
    }


def _summary_for_items(
    items: list[dict[str, Any]],
    review_drafts: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    classifications = {name: 0 for name in ("VERIFIED_PUBLISHABLE", "PENDING_REVIEW", "MISSING")}
    types = {name: 0 for name in _CATALOG_UI_TYPE_ORDER}
    severities = {name: 0 for name in ("BLOCK", "WARNING", "INFO")}
    review_states = {name: 0 for name in ("PUBLISHED", "DRAFT_PENDING", "SOURCE_CANDIDATE")}
    province_codes: dict[str, int] = {}
    for item in items:
        classifications[item["classification"]] += 1
        types[item["targetCatalogType"]] += 1
        review_states["DRAFT_PENDING" if review_drafts and item["candidateId"] in review_drafts else "SOURCE_CANDIDATE"] += 1
        if item.get("provinceCode"):
            code = str(item["provinceCode"])
            province_codes[code] = province_codes.get(code, 0) + 1
        for issue in item.get("issues") or []:
            severities[str(issue["severity"])] += 1
    return {
        "candidateCount": len(items),
        "classificationCounts": classifications,
        "catalogTypeCounts": types,
        "issueSeverityCounts": severities,
        "reviewStateCounts": review_states,
        "provinceCodeCounts": province_codes,
    }


class CatalogImportRepository(Protocol):
    async def apply_batch(self, request: ImportBatchApplyRequest, actor_id: str) -> dict[str, Any]: ...
    async def list_batches(self) -> list[dict[str, Any]]: ...
    async def list_candidates(self, **filters: Any) -> list[dict[str, Any]]: ...
    async def list_candidates_page(self, *, page: int, page_size: int, **filters: Any) -> dict[str, Any]: ...
    async def get_candidate(self, candidate_id: str) -> dict[str, Any] | None: ...
    async def get_candidate_view_source(self, candidate_id: str) -> dict[str, Any] | None: ...
    async def list_regions(self, parent_region_code: str) -> list[dict[str, Any]]: ...
    async def get_region(self, region_code: str) -> dict[str, Any] | None: ...
    async def summary(self, **filters: Any) -> dict[str, Any]: ...
    async def rollback_batch(self, batch_id: str, actor_id: str, reason: str) -> dict[str, Any]: ...
    async def list_events(self, batch_id: str) -> list[dict[str, Any]]: ...
    async def get_review_draft(self, candidate_id: str) -> dict[str, Any] | None: ...
    async def list_review_drafts(self, candidate_ids: list[str]) -> list[dict[str, Any]]: ...
    async def save_review_draft(self, candidate_id: str, request: SaveReviewDraftRequest, actor_id: str) -> dict[str, Any]: ...
    async def list_review_draft_events(self, candidate_id: str) -> list[dict[str, Any]]: ...
    async def get_ui_generation(self, catalog_type: str) -> tuple[int, str]: ...
    async def get_ui_snapshot_projection(self, catalog_type: str) -> dict[str, Any]: ...


class InMemoryCatalogImportRepository:
    def __init__(self) -> None:
        self._batches: dict[str, dict[str, Any]] = {}
        self._request_digests: dict[str, str] = {}
        self._candidates: dict[str, dict[str, Any]] = {}
        self._events: list[dict[str, Any]] = []
        self._review_drafts: dict[str, dict[str, Any]] = {}
        self._ui_generation = {catalog_type: 1 for catalog_type in _CATALOG_UI_TYPE_ORDER}
        initial_ui_updated_at = _iso(_now())
        self._ui_updated_at = {catalog_type: initial_ui_updated_at for catalog_type in _CATALOG_UI_TYPE_ORDER}
        self._review_draft_events: list[dict[str, Any]] = []
        self._lock = asyncio.Lock()
        self._residential_sessions: dict[str, dict[str, Any]] = {}
        self._residential_locks: dict[str, asyncio.Lock] = {}

    async def apply_batch(self, request: ImportBatchApplyRequest, actor_id: str) -> dict[str, Any]:
        async with self._lock:
            batch_id = str(request.batch_id)
            digest = _request_digest(request)
            matching_batch_id = batch_id if batch_id in self._batches else next((key for key, batch in self._batches.items() if batch["sourceManifestSha256"] == request.source_manifest_sha256 and batch["importerVersion"] == request.importer_version), None)
            if matching_batch_id is not None:
                if matching_batch_id != batch_id or self._request_digests[matching_batch_id] != digest:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Import batch identity was reused with different content.", status_code=409)
                existing = sum(1 for item in self._candidates.values() if item["batchId"] == batch_id)
                return {"batchId": batch_id, "insertedCount": 0, "existingCount": existing, "status": self._batches[batch_id]["status"]}
            now = _now()
            batch = {"batchId": batch_id, "sourceManifestSha256": request.source_manifest_sha256, "importerVersion": request.importer_version, "status": "APPLIED", "summary": deepcopy(request.summary), "createdAt": _iso(now), "createdBy": actor_id, "appliedAt": _iso(now), "appliedBy": actor_id, "rolledBackAt": None, "rolledBackBy": None, "rollbackReason": None}
            staged: dict[str, dict[str, Any]] = {}
            natural_keys: set[tuple[str, str]] = set()
            for model in request.candidates:
                item = model.model_dump(by_alias=True, mode="json")
                candidate_id = item.pop("candidateId")
                item.update({"candidateId": candidate_id, "batchId": batch_id, "candidateStatus": "ACTIVE", "revision": 1, "createdAt": _iso(now), "createdBy": actor_id, "invalidatedAt": None, "invalidatedBy": None, "invalidatedReason": None})
                natural_key = (item["targetCategoryCode"], item["sourceRecordKey"])
                if candidate_id in self._candidates or candidate_id in staged or natural_key in natural_keys:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Candidate identity is duplicated.", status_code=409)
                staged[candidate_id] = item
                natural_keys.add(natural_key)
            self._batches[batch_id] = batch
            self._request_digests[batch_id] = digest
            self._candidates.update(staged)
            self._append_event(batch_id, actor_id, "BATCH_APPLIED", after={"insertedCount": len(staged)})
            for catalog_type in _catalog_ui_types_for_candidates(request.candidates):
                self._ui_generation[catalog_type] += 1
                self._ui_updated_at[catalog_type] = _iso(now)
            return {"batchId": batch_id, "insertedCount": len(staged), "existingCount": 0, "status": "APPLIED"}

    def _append_event(self, batch_id: str, actor_id: str, event_type: str, *, before: Any = None, after: Any = None, reason: str | None = None) -> None:
        sequence = 1 + sum(1 for event in self._events if event["batchId"] == batch_id)
        self._events.append({"eventId": str(uuid4()), "batchId": batch_id, "candidateId": None, "sequence": sequence, "eventType": event_type, "before": deepcopy(before), "after": deepcopy(after), "reason": reason, "actorId": actor_id, "occurredAt": _iso(_now())})

    async def list_batches(self) -> list[dict[str, Any]]:
        return sorted(deepcopy(list(self._batches.values())), key=lambda item: item["createdAt"], reverse=True)

    async def get_ui_generation(self, catalog_type: str) -> tuple[int, str]:
        if catalog_type not in _CATALOG_UI_TYPE_ORDER:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported catalog UI snapshot type.", status_code=422)
        return self._ui_generation[catalog_type], self._ui_updated_at[catalog_type]

    async def get_ui_snapshot_projection(self, catalog_type: str) -> dict[str, Any]:
        if catalog_type not in _CATALOG_UI_TYPE_ORDER:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported catalog UI snapshot type.", status_code=422)
        items = [
            item for item in self._candidates.values()
            if item["targetCatalogType"] == catalog_type and item["candidateStatus"] == "ACTIVE"
        ]
        province_items = [
            item for item in self._candidates.values()
            if item["targetCatalogType"] == "geo-grid"
            and item["targetCategoryCode"] == "ADMIN_REGION"
            and item["candidateStatus"] == "ACTIVE"
            and (item.get("rawPayload") or {}).get("level") == "PROVINCE"
        ]
        provinces = [
            {
                "regionCode": str((item.get("rawPayload") or {}).get("regionCode") or item["sourceRecordKey"]),
                "displayName": str(_present_value(item.get("rawPayload") or {}, "displayName", item["sourceRecordKey"])),
            }
            for item in province_items
        ]
        return {
            "provinces": sorted(provinces, key=lambda item: item["regionCode"]),
            "summary": _summary_for_items(items, self._review_drafts),
        }

    async def list_candidates(self, **filters: Any) -> list[dict[str, Any]]:
        items = list(self._candidates.values())
        key_map = {"target_catalog_type": "targetCatalogType", "classification": "classification", "province_code": "provinceCode", "grid_area_code": "gridAreaCode", "candidate_status": "candidateStatus"}
        for key, value in filters.items():
            if value is not None:
                expected = value.value if hasattr(value, "value") else value
                if key == "issue_severity":
                    items = [item for item in items if any(issue["severity"] == expected for issue in item["issues"])]
                elif key == "grid_area_code":
                    items = [item for item in items if item.get("gridAreaCode") == expected or expected in item.get("rawPayload", {}).get("regionalSupplement", {}).get("gridAreaCodes", [])]
                else:
                    items = [item for item in items if item.get(key_map[key]) == expected]
        return sorted(deepcopy(items), key=lambda item: (item["targetCatalogType"], item.get("provinceCode") or "", item["sourceRecordKey"]))

    async def get_candidate(self, candidate_id: str) -> dict[str, Any] | None:
        item = self._candidates.get(candidate_id)
        return None if item is None else deepcopy(item)

    async def get_candidate_view_source(self, candidate_id: str) -> dict[str, Any] | None:
        candidate = self._candidates.get(candidate_id)
        if candidate is None:
            return None
        draft = self._review_drafts.get(candidate_id)
        return {"candidate": deepcopy(candidate), "draft": None if draft is None else deepcopy(draft)}

    async def list_candidates_page(self, *, page: int, page_size: int, expected_generation: str | None = None, view_region_code: str | None = None, **filters: Any) -> dict[str, Any]:
        items = await self.list_candidates(**filters)
        if view_region_code is not None and filters.get("target_catalog_type") == "geo-grid":
            items = [
                item for item in items
                if item.get("rawPayload", {}).get("regionCode") == view_region_code
                or item.get("rawPayload", {}).get("parentRegionCode") == view_region_code
            ]
        types = [filters["target_catalog_type"]] if filters.get("target_catalog_type") else list(_CATALOG_UI_TYPE_ORDER)
        list_generation = ",".join(f"{catalog_type}:{self._ui_generation[catalog_type]}" for catalog_type in types)
        if expected_generation is not None and expected_generation != list_generation:
            raise CatalogRuntimeError("CATALOG_REVIEW_REFRESH_REQUIRED", "Catalog review list changed while paging.", status_code=409)
        start = (page - 1) * page_size
        page_items = [
            _candidate_summary(item, self._review_drafts.get(item["candidateId"]))
            for item in items[start : start + page_size]
        ]
        return {
            "items": page_items,
            "total": len(items),
            "page": page,
            "pageSize": page_size,
            "summary": _summary_for_items(items, self._review_drafts),
            "listGeneration": list_generation,
        }

    def _region_candidates(self) -> list[dict[str, Any]]:
        return [
            item for item in self._candidates.values()
            if item["targetCatalogType"] == "geo-grid"
            and item["targetCategoryCode"] == "ADMIN_REGION"
            and item["candidateStatus"] == "ACTIVE"
            and isinstance(item.get("rawPayload"), dict)
        ]

    @staticmethod
    def _region_option(item: dict[str, Any], all_items: list[dict[str, Any]]) -> dict[str, Any]:
        raw = item["rawPayload"]
        region_code = str(raw.get("regionCode") or item["sourceRecordKey"])
        return {
            "regionCode": region_code,
            "displayName": str(_present_value(raw, "displayName", region_code)),
            "level": str(raw.get("level") or "UNKNOWN"),
            "parentRegionCode": raw.get("parentRegionCode"),
            "provinceCode": raw.get("provinceCode") or item.get("provinceCode"),
            "hasChildren": any(candidate["rawPayload"].get("parentRegionCode") == region_code for candidate in all_items),
        }

    async def list_regions(self, parent_region_code: str) -> list[dict[str, Any]]:
        all_items = self._region_candidates()
        result = [self._region_option(item, all_items) for item in all_items if item["rawPayload"].get("parentRegionCode") == parent_region_code]
        return sorted(result, key=lambda item: item["regionCode"])

    async def get_region(self, region_code: str) -> dict[str, Any] | None:
        all_items = self._region_candidates()
        match = next((item for item in all_items if str(item["rawPayload"].get("regionCode") or item["sourceRecordKey"]) == region_code), None)
        return None if match is None else self._region_option(match, all_items)

    async def summary(self, **filters: Any) -> dict[str, Any]:
        items = await self.list_candidates(**filters)
        return _summary_for_items(items, self._review_drafts)

    async def rollback_batch(self, batch_id: str, actor_id: str, reason: str) -> dict[str, Any]:
        async with self._lock:
            batch = self._batches.get(batch_id)
            if batch is None:
                raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import batch was not found.", status_code=404)
            if batch["status"] == "ROLLED_BACK":
                return {"batchId": batch_id, "invalidatedCount": 0, "status": "ROLLED_BACK"}
            now = _now()
            count = 0
            for item in self._candidates.values():
                if item["batchId"] == batch_id and item["candidateStatus"] == "ACTIVE":
                    item.update({"candidateStatus": "INVALIDATED", "invalidatedAt": _iso(now), "invalidatedBy": actor_id, "invalidatedReason": reason, "revision": item["revision"] + 1})
                    count += 1
            batch.update({"status": "ROLLED_BACK", "rolledBackAt": _iso(now), "rolledBackBy": actor_id, "rollbackReason": reason})
            self._append_event(batch_id, actor_id, "BATCH_ROLLED_BACK", before={"status": "APPLIED"}, after={"status": "ROLLED_BACK", "invalidatedCount": count}, reason=reason)
            affected = [item for item in self._candidates.values() if item["batchId"] == batch_id]
            for catalog_type in _catalog_ui_types_for_candidates(affected):
                self._ui_generation[catalog_type] += 1
                self._ui_updated_at[catalog_type] = _iso(now)
            return {"batchId": batch_id, "invalidatedCount": count, "status": "ROLLED_BACK"}

    async def list_events(self, batch_id: str) -> list[dict[str, Any]]:
        return deepcopy([event for event in self._events if event["batchId"] == batch_id])

    async def get_review_draft(self, candidate_id: str) -> dict[str, Any] | None:
        item = self._review_drafts.get(candidate_id)
        return None if item is None else deepcopy(item)

    async def list_review_drafts(self, candidate_ids: list[str]) -> list[dict[str, Any]]:
        return [deepcopy(self._review_drafts[candidate_id]) for candidate_id in candidate_ids if candidate_id in self._review_drafts]

    async def save_review_draft(self, candidate_id: str, request: SaveReviewDraftRequest, actor_id: str) -> dict[str, Any]:
        async with self._lock:
            candidate = self._candidates.get(candidate_id)
            if candidate is None:
                raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
            if candidate["candidateStatus"] != "ACTIVE":
                raise CatalogRuntimeError("VERSION_CONFLICT", "Inactive import candidate cannot accept a review draft.", status_code=409)
            if candidate["classification"] == "MISSING":
                raise CatalogRuntimeError("SCHEMA_INVALID", "MISSING is a visible empty scaffold and cannot accept a review draft.", status_code=422)
            if candidate["revision"] != request.base_candidate_revision:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Import candidate changed after the review draft was opened.", status_code=409)
            existing = self._review_drafts.get(candidate_id)
            current_revision = 0 if existing is None else existing["revision"]
            if current_revision != request.expected_draft_revision:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Review draft revision is stale.", status_code=409)
            before_value = None if existing is None else _review_audit_value(existing["draftPayload"], existing["reviewNote"])
            now = _now()
            draft = {
                "candidateId": candidate_id,
                "baseCandidateRevision": request.base_candidate_revision,
                "revision": current_revision + 1,
                "draftPayload": deepcopy(request.draft_payload),
                "reviewNote": request.review_note,
                "createdAt": _iso(now) if existing is None else existing["createdAt"],
                "createdBy": actor_id if existing is None else existing["createdBy"],
                "updatedAt": _iso(now),
                "updatedBy": actor_id,
            }
            self._review_drafts[candidate_id] = draft
            self._review_draft_events.append({
                "eventId": str(uuid4()), "candidateId": candidate_id, "draftRevision": draft["revision"],
                "beforeSha256": None if before_value is None else _payload_sha256(before_value),
                "afterSha256": _payload_sha256(_review_audit_value(draft["draftPayload"], draft["reviewNote"])),
                "changedPaths": ["/"] if before_value is None else _changed_paths(before_value, _review_audit_value(draft["draftPayload"], draft["reviewNote"])),
                "actorId": actor_id, "occurredAt": _iso(now),
            })
            for catalog_type in _catalog_ui_types_for_candidates([candidate]):
                self._ui_generation[catalog_type] += 1
                self._ui_updated_at[catalog_type] = _iso(now)
            return deepcopy(draft)

    async def list_review_draft_events(self, candidate_id: str) -> list[dict[str, Any]]:
        return deepcopy([event for event in self._review_draft_events if event["candidateId"] == candidate_id])


class PostgresCatalogImportRepository:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    async def _connection(self):
        import asyncpg
        return await pooled_connect(self._database_url)

    async def get_ui_generation(self, catalog_type: str) -> tuple[int, str]:
        if catalog_type not in _CATALOG_UI_TYPE_ORDER:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported catalog UI snapshot type.", status_code=422)
        connection = await self._connection()
        try:
            row = await connection.fetchrow(
                "SELECT generation,source_updated_at FROM public.catalog_ui_generation WHERE catalog_type=$1",
                catalog_type,
            )
            if row is None:
                raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Catalog UI generation is unavailable.", status_code=503)
            return int(row["generation"]), _iso(row["source_updated_at"])
        finally:
            await connection.close()

    async def get_ui_snapshot_projection(self, catalog_type: str) -> dict[str, Any]:
        if catalog_type not in _CATALOG_UI_TYPE_ORDER:
            raise CatalogRuntimeError("SCHEMA_INVALID", "Unsupported catalog UI snapshot type.", status_code=422)
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                provinces = await connection.fetch(
                    _CURRENT_ADMIN_REGION_CTE + """ SELECT region.region_code,region.display_name,region.status,region.active
                       FROM current_admin_region region
                       WHERE region.region_level='PROVINCE'
                       ORDER BY region.region_code"""
                )
                classification_rows = await connection.fetch(
                    """SELECT classification,count(*)::bigint AS count
                       FROM public.catalog_import_candidate
                       WHERE target_catalog_type=$1 AND candidate_status='ACTIVE'
                       GROUP BY classification""",
                    catalog_type,
                )
                severity_rows = await connection.fetch(
                    """SELECT issue->>'severity' AS severity,count(*)::bigint AS count
                       FROM public.catalog_import_candidate c
                       CROSS JOIN LATERAL jsonb_array_elements(c.issues_json) issue
                       WHERE c.target_catalog_type=$1 AND c.candidate_status='ACTIVE'
                       GROUP BY issue->>'severity'""",
                    catalog_type,
                )
                province_rows = await connection.fetch(
                    """SELECT province_code,count(*)::bigint AS count
                       FROM public.catalog_import_candidate
                       WHERE target_catalog_type=$1 AND candidate_status='ACTIVE' AND province_code IS NOT NULL
                       GROUP BY province_code ORDER BY province_code""",
                    catalog_type,
                )
                candidate_count = await connection.fetchval(
                    """SELECT count(*)::bigint FROM public.catalog_import_candidate
                       WHERE target_catalog_type=$1 AND candidate_status='ACTIVE'""",
                    catalog_type,
                )
            classifications = {name: 0 for name in ("VERIFIED_PUBLISHABLE", "PENDING_REVIEW", "MISSING")}
            classifications.update({str(row["classification"]): int(row["count"]) for row in classification_rows})
            severities = {name: 0 for name in ("BLOCK", "WARNING", "INFO")}
            severities.update({str(row["severity"]): int(row["count"]) for row in severity_rows})
            return {
                "provinces": [
                    {"regionCode": str(row["region_code"]), "displayName": str(row["display_name"])}
                    for row in _published_unique_regions(provinces)
                ],
                "summary": {
                    "candidateCount": int(candidate_count),
                    "classificationCounts": classifications,
                    "catalogTypeCounts": {
                        current: int(candidate_count) if current == catalog_type else 0
                        for current in _CATALOG_UI_TYPE_ORDER
                    },
                    "issueSeverityCounts": severities,
                    "provinceCodeCounts": {str(row["province_code"]): int(row["count"]) for row in province_rows},
                },
            }
        finally:
            await connection.close()

    async def apply_batch(self, request: ImportBatchApplyRequest, actor_id: str) -> dict[str, Any]:
        connection = await self._connection()
        batch_id = str(request.batch_id)
        digest = _request_digest(request)
        try:
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('catalog-import:active-admin-region-set',0))")
                lock_key = f"{request.source_manifest_sha256}:{request.importer_version}"
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", lock_key)
                existing = await connection.fetchrow("SELECT batch_id,status,request_digest FROM catalog_import_batch WHERE batch_id=$1::uuid OR (source_manifest_sha256=$2 AND importer_version=$3) LIMIT 1", batch_id, request.source_manifest_sha256, request.importer_version)
                if existing is not None:
                    if str(existing["batch_id"]) != batch_id or existing["request_digest"] != digest:
                        raise CatalogRuntimeError("VERSION_CONFLICT", "Import batch identity was reused with different content.", status_code=409)
                    count = await connection.fetchval("SELECT count(*) FROM catalog_import_candidate WHERE batch_id=$1::uuid", batch_id)
                    return {"batchId": batch_id, "insertedCount": 0, "existingCount": count, "status": existing["status"]}
                now = _now()
                await connection.execute("""INSERT INTO catalog_import_batch(batch_id,source_manifest_sha256,importer_version,request_digest,status,summary_json,created_at,created_by,applied_at,applied_by) VALUES($1::uuid,$2,$3,$4,'APPLIED',$5::jsonb,$6,$7::uuid,$6,$7::uuid)""", batch_id, request.source_manifest_sha256, request.importer_version, digest, json.dumps(request.summary, ensure_ascii=False), now, actor_id)
                for model in request.candidates:
                    item = model.model_dump(by_alias=True, mode="json")
                    await connection.execute("""INSERT INTO catalog_import_candidate(candidate_id,batch_id,target_catalog_type,target_category_code,source_asset_id,source_locator,source_version,source_sha256,source_record_key,province_code,grid_area_code,classification,raw_payload,mapped_payload,conflict_group,blocker_codes,issues_json,created_at,created_by) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16::jsonb,$17::jsonb,$18,$19::uuid)""", item["candidateId"], batch_id, item["targetCatalogType"], item["targetCategoryCode"], item["sourceAssetId"], item["sourceLocator"], item["sourceVersion"], item["sourceSha256"], item["sourceRecordKey"], item["provinceCode"], item["gridAreaCode"], item["classification"], json.dumps(item["rawPayload"], ensure_ascii=False), None if item["mappedPayload"] is None else json.dumps(item["mappedPayload"], ensure_ascii=False), item["conflictGroup"], json.dumps(item["blockerCodes"], ensure_ascii=False), json.dumps(item["issues"], ensure_ascii=False), now, actor_id)
                await connection.execute("""INSERT INTO catalog_import_event(event_id,batch_id,sequence,event_type,after_json,actor_id,occurred_at) VALUES($1::uuid,$2::uuid,1,'BATCH_APPLIED',$3::jsonb,$4::uuid,$5)""", str(uuid4()), batch_id, json.dumps({"insertedCount": len(request.candidates)}), actor_id, now)
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_candidates(request.candidates))
                return {"batchId": batch_id, "insertedCount": len(request.candidates), "existingCount": 0, "status": "APPLIED"}
        except CatalogRuntimeError:
            raise
        except Exception as error:
            import asyncpg
            if isinstance(error, asyncpg.UniqueViolationError):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Import batch conflicts with existing review data.", status_code=409) from error
            raise
        finally:
            await connection.close()

    async def list_batches(self) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            rows = await connection.fetch("SELECT * FROM catalog_import_batch ORDER BY created_at DESC")
            return [self._batch(row) for row in rows]
        finally:
            await connection.close()

    async def list_candidates(self, **filters: Any) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            clauses, values = [], []
            columns = {"target_catalog_type":"target_catalog_type", "classification":"classification", "province_code":"province_code", "grid_area_code":"grid_area_code", "candidate_status":"candidate_status"}
            for key, value in filters.items():
                if value is not None:
                    values.append(value.value if hasattr(value, "value") else value)
                    if key == "issue_severity":
                        clauses.append(f"EXISTS (SELECT 1 FROM jsonb_array_elements(issues_json) issue WHERE issue->>'severity'=${len(values)})")
                    elif key == "grid_area_code":
                        clauses.append(f"(grid_area_code=${len(values)} OR COALESCE(raw_payload #> '{{regionalSupplement,gridAreaCodes}}','[]'::jsonb) ? ${len(values)})")
                    else:
                        clauses.append(f"{columns[key]}=${len(values)}")
            where = " WHERE " + " AND ".join(clauses) if clauses else ""
            rows = await connection.fetch("SELECT * FROM catalog_import_candidate" + where + " ORDER BY target_catalog_type,province_code NULLS FIRST,source_record_key", *values)
            return [self._candidate(row) for row in rows]
        finally:
            await connection.close()

    async def get_candidate(self, candidate_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            row = await connection.fetchrow("SELECT * FROM catalog_import_candidate WHERE candidate_id=$1::uuid", candidate_id)
            return None if row is None else self._candidate(row)
        finally:
            await connection.close()

    async def get_candidate_view_source(self, candidate_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                candidate_row = await connection.fetchrow(
                    "SELECT * FROM public.catalog_import_candidate WHERE candidate_id=$1::uuid",
                    candidate_id,
                )
                if candidate_row is None:
                    return None
                draft_row = await connection.fetchrow(
                    "SELECT * FROM public.catalog_import_review_draft WHERE candidate_id=$1::uuid",
                    candidate_id,
                )
            return {
                "candidate": self._candidate(candidate_row),
                "draft": None if draft_row is None else self._review_draft(draft_row),
            }
        finally:
            await connection.close()

    async def list_candidates_page(
        self,
        *,
        page: int,
        page_size: int,
        expected_generation: str | None = None,
        view_region_code: str | None = None,
        **filters: Any,
    ) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction(isolation="repeatable_read", readonly=True):
                requested_type = filters.get("target_catalog_type")
                generation_rows = await connection.fetch(
                    """SELECT catalog_type,generation
                       FROM public.catalog_ui_generation
                       WHERE $1::text IS NULL OR catalog_type=$1
                       ORDER BY CASE catalog_type WHEN 'geo-grid' THEN 1 WHEN 'tou-plans' THEN 2 ELSE 3 END""",
                    requested_type,
                )
                list_generation = ",".join(f"{row['catalog_type']}:{row['generation']}" for row in generation_rows)
                if expected_generation is not None and expected_generation != list_generation:
                    raise CatalogRuntimeError(
                        "CATALOG_REVIEW_REFRESH_REQUIRED",
                        "Catalog review list changed while paging.",
                        status_code=409,
                    )

                clauses: list[str] = []
                values: list[Any] = []
                columns = {
                    "target_catalog_type": "c.target_catalog_type",
                    "classification": "c.classification",
                    "province_code": "c.province_code",
                    "candidate_status": "c.candidate_status",
                }
                for key, value in filters.items():
                    if value is None:
                        continue
                    values.append(value.value if hasattr(value, "value") else value)
                    parameter = len(values)
                    if key == "issue_severity":
                        clauses.append(f"EXISTS (SELECT 1 FROM jsonb_array_elements(c.issues_json) issue WHERE issue->>'severity'=${parameter})")
                    elif key == "grid_area_code":
                        clauses.append(f"(c.grid_area_code=${parameter} OR COALESCE(c.raw_payload #> '{{regionalSupplement,gridAreaCodes}}','[]'::jsonb) ? ${parameter})")
                    else:
                        clauses.append(f"{columns[key]}=${parameter}")
                if view_region_code is not None and requested_type == "geo-grid":
                    values.append(view_region_code)
                    parameter = len(values)
                    clauses.append(f"(COALESCE(c.raw_payload->>'regionCode',c.source_record_key)=${parameter} OR c.raw_payload->>'parentRegionCode'=${parameter})")
                where = " WHERE " + " AND ".join(clauses) if clauses else ""

                count_row = await connection.fetchrow(
                    f"""SELECT count(*) AS candidate_count,
                               count(*) FILTER (WHERE c.classification='VERIFIED_PUBLISHABLE') AS verified_count,
                               count(*) FILTER (WHERE c.classification='PENDING_REVIEW') AS pending_count,
                               count(*) FILTER (WHERE c.classification='MISSING') AS missing_count,
                               count(*) FILTER (WHERE c.target_catalog_type='geo-grid') AS geo_count,
                               count(*) FILTER (WHERE c.target_catalog_type='tou-plans') AS tou_count,
                               count(*) FILTER (WHERE c.target_catalog_type='proxy-tariffs') AS tariff_count
                        FROM public.catalog_import_candidate c{where}""",
                    *values,
                )
                province_rows = await connection.fetch(
                    f"""SELECT c.province_code,count(*) AS candidate_count
                        FROM public.catalog_import_candidate c{where}
                        AND c.province_code IS NOT NULL
                        GROUP BY c.province_code ORDER BY c.province_code""" if where else
                    """SELECT c.province_code,count(*) AS candidate_count
                        FROM public.catalog_import_candidate c
                        WHERE c.province_code IS NOT NULL
                        GROUP BY c.province_code ORDER BY c.province_code""",
                    *values,
                )
                severity_rows = await connection.fetch(
                    f"""SELECT issue->>'severity' AS severity,count(*) AS issue_count
                        FROM public.catalog_import_candidate c
                        CROSS JOIN LATERAL jsonb_array_elements(c.issues_json) issue{where}
                        GROUP BY issue->>'severity'""",
                    *values,
                )
                review_state_row = await connection.fetchrow(
                    f"""SELECT count(*) FILTER (WHERE published) AS published_count,
                               count(*) FILTER (WHERE NOT published AND draft_revision IS NOT NULL) AS draft_count,
                               count(*) FILTER (WHERE NOT published AND draft_revision IS NULL) AS source_count
                        FROM (
                          SELECT d.revision AS draft_revision,
                                 EXISTS(
                                   SELECT 1
                                   FROM public.catalog_review_publication p
                                   LEFT JOIN public.catalog_review_publication_candidate pc
                                     ON pc.publication_id=p.publication_id AND pc.candidate_id=c.candidate_id
                                   WHERE (p.candidate_id=c.candidate_id OR pc.candidate_id IS NOT NULL)
                                     AND CASE WHEN pc.candidate_id IS NULL THEN p.candidate_revision ELSE pc.candidate_revision END=c.revision
                                     AND (CASE WHEN pc.candidate_id IS NULL THEN p.draft_revision ELSE pc.draft_revision END) IS NOT DISTINCT FROM d.revision
                                 ) AS published
                          FROM public.catalog_import_candidate c
                          LEFT JOIN public.catalog_import_review_draft d ON d.candidate_id=c.candidate_id{where}
                        ) review_states""",
                    *values,
                )
                values.extend([page_size, (page - 1) * page_size])
                limit_parameter, offset_parameter = len(values) - 1, len(values)
                rows = await connection.fetch(
                    f"""SELECT c.candidate_id,c.target_catalog_type,c.target_category_code,
                               COALESCE(c.raw_payload->>'regionCode',c.source_record_key) AS region_code,
                               COALESCE(c.raw_payload->>'displayName',c.raw_payload->>'provinceName',c.source_record_key) AS region_display_name,
                               c.province_code,c.grid_area_code,c.classification,c.candidate_status,c.source_version,c.revision,
                               c.raw_payload->>'sourceDataScope' AS source_data_scope,
                               c.raw_payload->>'applicabilitySource' AS applicability_source,
                                c.raw_payload->>'specialDateRules' AS special_date_rules,
                                COALESCE(d.draft_payload->>'priceAreaObjectId',c.raw_payload->>'priceAreaObjectId') AS price_area_object_id,
                               (SELECT to_char(cr.valid_from AT TIME ZONE 'Asia/Shanghai','YYYY-MM')
                                  FROM public.catalog_review_publication p
                                  JOIN public.catalog_review_publication_release pr USING(publication_id)
                                  JOIN public.catalog_release cr USING(release_id)
                                  JOIN public.catalog_object co USING(object_id)
                                 WHERE p.candidate_id=c.candidate_id AND p.status='PUBLISHED'
                                   AND p.candidate_revision=c.revision
                                   AND p.draft_revision IS NOT DISTINCT FROM d.revision
                                   AND co.category_code='TOU_PLAN'
                                 ORDER BY p.published_at DESC,pr.release_order LIMIT 1) AS published_effective_month,
                               d.revision AS draft_revision,
                               (SELECT issue->>'severity' FROM jsonb_array_elements(c.issues_json) issue
                                ORDER BY CASE issue->>'severity' WHEN 'BLOCK' THEN 3 WHEN 'WARNING' THEN 2 ELSE 1 END DESC LIMIT 1) AS highest_issue_severity,
                               EXISTS(
                                 SELECT 1
                                 FROM public.catalog_review_publication p
                                 LEFT JOIN public.catalog_review_publication_candidate pc
                                   ON pc.publication_id=p.publication_id AND pc.candidate_id=c.candidate_id
                                 WHERE (p.candidate_id=c.candidate_id OR pc.candidate_id IS NOT NULL)
                                   AND CASE WHEN pc.candidate_id IS NULL THEN p.candidate_revision ELSE pc.candidate_revision END=c.revision
                                   AND (CASE WHEN pc.candidate_id IS NULL THEN p.draft_revision ELSE pc.draft_revision END) IS NOT DISTINCT FROM d.revision
                               ) AS published
                        FROM public.catalog_import_candidate c
                        LEFT JOIN public.catalog_import_review_draft d ON d.candidate_id=c.candidate_id{where}
                        ORDER BY published DESC,
                                 (d.revision IS NOT NULL) DESC,
                                 (c.classification='MISSING') ASC,
                                 c.target_catalog_type,c.province_code NULLS FIRST,c.source_record_key,c.candidate_id
                        LIMIT ${limit_parameter} OFFSET ${offset_parameter}""",
                    *values,
                )
                items = [{
                    "candidateId": str(row["candidate_id"]),
                    "targetCatalogType": row["target_catalog_type"],
                    "targetCategoryCode": row["target_category_code"],
                    "regionCode": row["region_code"],
                    "regionDisplayName": row["region_display_name"],
                    "provinceCode": row["province_code"],
                    "gridAreaCode": row["grid_area_code"],
                    "classification": row["classification"],
                    "candidateStatus": row["candidate_status"],
                    "reviewState": "PUBLISHED" if row["published"] else "DRAFT_PENDING" if row["draft_revision"] is not None else "SOURCE_CANDIDATE",
                    "highestIssueSeverity": row["highest_issue_severity"],
                    "sourceVersion": row["source_version"],
                    "priceAreaObjectId": row["price_area_object_id"],
                    "candidateRevision": row["revision"],
                    "draftRevision": row["draft_revision"],
                    "scopeLabel": "按候选原始范围查看",
                    "sourceDataScope": row["source_data_scope"],
                    "applicabilitySource": row["applicability_source"],
                    "specialDateRules": row["special_date_rules"],
                    "publishedEffectiveMonth": row["published_effective_month"],
                    "capabilities": {
                        "canEditDraft": row["candidate_status"] == "ACTIVE" and row["classification"] != "MISSING",
                        "canPublish": row["candidate_status"] == "ACTIVE" and row["classification"] != "MISSING",
                    },
                } for row in rows]
                severity_counts = {name: 0 for name in ("BLOCK", "WARNING", "INFO")}
                for row in severity_rows:
                    severity_counts[row["severity"]] = row["issue_count"]
                summary = {
                    "candidateCount": count_row["candidate_count"],
                    "classificationCounts": {
                        "VERIFIED_PUBLISHABLE": count_row["verified_count"],
                        "PENDING_REVIEW": count_row["pending_count"],
                        "MISSING": count_row["missing_count"],
                    },
                    "catalogTypeCounts": {
                        "geo-grid": count_row["geo_count"],
                        "tou-plans": count_row["tou_count"],
                        "proxy-tariffs": count_row["tariff_count"],
                    },
                    "issueSeverityCounts": severity_counts,
                    "reviewStateCounts": {
                        "PUBLISHED": review_state_row["published_count"],
                        "DRAFT_PENDING": review_state_row["draft_count"],
                        "SOURCE_CANDIDATE": review_state_row["source_count"],
                    },
                    "provinceCodeCounts": {row["province_code"]: row["candidate_count"] for row in province_rows},
                }
                return {
                    "items": items,
                    "total": count_row["candidate_count"],
                    "page": page,
                    "pageSize": page_size,
                    "summary": summary,
                    "listGeneration": list_generation,
                }
        finally:
            await connection.close()

    async def list_regions(self, parent_region_code: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            rows = await connection.fetch(
                _CURRENT_ADMIN_REGION_CTE + """ SELECT region.region_code,region.display_name,region.region_level,
                           region.object_id,parent_release.object_id AS parent_object_id,
                           parent.region_code AS parent_region_code,
                          substring(region.region_code from '^CN_[PCD]_([0-9]{2})') AS province_code,
                          region.status,region.active,
                          EXISTS(SELECT 1 FROM current_admin_region child
                                 JOIN public.admin_region child_parent
                                   ON child_parent.release_id=child.parent_region_release_id
                                 WHERE child_parent.region_code=region.region_code
                                   AND child.active AND child.status='PUBLISHED') AS has_children
                    FROM current_admin_region region
                    JOIN public.admin_region parent ON parent.release_id=region.parent_region_release_id
                    JOIN public.catalog_release parent_release ON parent_release.release_id=parent.release_id
                    JOIN current_admin_region current_parent ON current_parent.region_code=parent.region_code
                     AND current_parent.active AND current_parent.status='PUBLISHED'
                   WHERE parent.region_code=$1
                   ORDER BY region.region_code""",
                parent_region_code,
            )
            return [{
                "regionCode": row["region_code"], "displayName": row["display_name"],
                "objectId": str(row["object_id"]), "parentObjectId": str(row["parent_object_id"]),
                "level": row["region_level"], "parentRegionCode": row["parent_region_code"],
                "provinceCode": row["province_code"], "hasChildren": row["has_children"],
            } for row in _published_unique_regions(rows)]
        finally:
            await connection.close()

    async def get_region(self, region_code: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            rows = await connection.fetch(
                _CURRENT_ADMIN_REGION_CTE + """ SELECT region.region_code,region.display_name,region.region_level,
                          parent.region_code AS parent_region_code,
                          substring(region.region_code from '^CN_[PCD]_([0-9]{2})') AS province_code,
                          region.status,region.active,
                          EXISTS(SELECT 1 FROM current_admin_region child
                                 JOIN public.admin_region child_parent
                                   ON child_parent.release_id=child.parent_region_release_id
                                 WHERE child_parent.region_code=region.region_code
                                   AND child.active AND child.status='PUBLISHED') AS has_children
                   FROM current_admin_region region
                   LEFT JOIN public.admin_region parent ON parent.release_id=region.parent_region_release_id
                   WHERE region.region_code=$1""",
                region_code,
            )
            current = _published_unique_regions(rows)
            if not current:
                return None
            row = current[0]
            return {
                "regionCode": row["region_code"], "displayName": row["display_name"],
                "level": row["region_level"], "parentRegionCode": row["parent_region_code"],
                "provinceCode": row["province_code"], "hasChildren": row["has_children"],
            }
        finally:
            await connection.close()

    async def summary(self, **filters: Any) -> dict[str, Any]:
        page = await self.list_candidates_page(page=1, page_size=1, **filters)
        return page["summary"]

    async def rollback_batch(self, batch_id: str, actor_id: str, reason: str) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                await connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('catalog-import:active-admin-region-set',0))")
                batch = await connection.fetchrow("SELECT status FROM catalog_import_batch WHERE batch_id=$1::uuid FOR UPDATE", batch_id)
                if batch is None: raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import batch was not found.", status_code=404)
                if batch["status"] == "ROLLED_BACK": return {"batchId": batch_id, "invalidatedCount": 0, "status": "ROLLED_BACK"}
                affected_rows = await connection.fetch(
                    "SELECT target_catalog_type,target_category_code FROM catalog_import_candidate WHERE batch_id=$1::uuid AND candidate_status='ACTIVE'",
                    batch_id,
                )
                now = _now()
                result = await connection.execute("""UPDATE catalog_import_candidate SET candidate_status='INVALIDATED',invalidated_at=$2,invalidated_by=$3::uuid,invalidated_reason=$4,revision=revision+1 WHERE batch_id=$1::uuid AND candidate_status='ACTIVE'""", batch_id, now, actor_id, reason)
                count = int(result.rsplit(" ", 1)[-1])
                await connection.execute("UPDATE catalog_import_batch SET status='ROLLED_BACK',rolled_back_at=$2,rolled_back_by=$3::uuid,rollback_reason=$4 WHERE batch_id=$1::uuid", batch_id, now, actor_id, reason)
                sequence = await connection.fetchval("SELECT COALESCE(MAX(sequence),0)+1 FROM catalog_import_event WHERE batch_id=$1::uuid", batch_id)
                await connection.execute("""INSERT INTO catalog_import_event(event_id,batch_id,sequence,event_type,before_json,after_json,reason,actor_id,occurred_at) VALUES($1::uuid,$2::uuid,$3,'BATCH_ROLLED_BACK',$4::jsonb,$5::jsonb,$6,$7::uuid,$8)""", str(uuid4()), batch_id, sequence, json.dumps({"status":"APPLIED"}), json.dumps({"status":"ROLLED_BACK","invalidatedCount":count}), reason, actor_id, now)
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_candidates(affected_rows))
                return {"batchId": batch_id, "invalidatedCount": count, "status": "ROLLED_BACK"}
        finally:
            await connection.close()

    async def list_events(self, batch_id: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            rows = await connection.fetch("SELECT * FROM catalog_import_event WHERE batch_id=$1::uuid ORDER BY sequence", batch_id)
            return [{"eventId":str(row["event_id"]),"batchId":str(row["batch_id"]),"candidateId":None if row["candidate_id"] is None else str(row["candidate_id"]),"sequence":row["sequence"],"eventType":row["event_type"],"before":_json_value(row["before_json"]),"after":_json_value(row["after_json"]),"reason":row["reason"],"actorId":str(row["actor_id"]),"occurredAt":_iso(row["occurred_at"])} for row in rows]
        finally:
            await connection.close()

    async def get_review_draft(self, candidate_id: str) -> dict[str, Any] | None:
        connection = await self._connection()
        try:
            row = await connection.fetchrow("SELECT * FROM catalog_import_review_draft WHERE candidate_id=$1::uuid", candidate_id)
            return None if row is None else self._review_draft(row)
        finally:
            await connection.close()

    async def list_review_drafts(self, candidate_ids: list[str]) -> list[dict[str, Any]]:
        if not candidate_ids:
            return []
        connection = await self._connection()
        try:
            rows = await connection.fetch(
                "SELECT * FROM catalog_import_review_draft WHERE candidate_id=ANY($1::uuid[]) ORDER BY candidate_id",
                candidate_ids,
            )
            return [self._review_draft(row) for row in rows]
        finally:
            await connection.close()

    async def save_review_draft(self, candidate_id: str, request: SaveReviewDraftRequest, actor_id: str) -> dict[str, Any]:
        connection = await self._connection()
        try:
            async with connection.transaction():
                candidate = await connection.fetchrow("SELECT revision,candidate_status,classification,target_catalog_type,target_category_code FROM catalog_import_candidate WHERE candidate_id=$1::uuid FOR UPDATE", candidate_id)
                if candidate is None:
                    raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
                if candidate["candidate_status"] != "ACTIVE" or candidate["revision"] != request.base_candidate_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Import candidate changed after the review draft was opened.", status_code=409)
                if candidate["classification"] == "MISSING":
                    raise CatalogRuntimeError("SCHEMA_INVALID", "MISSING is a visible empty scaffold and cannot accept a review draft.", status_code=422)
                existing = await connection.fetchrow("SELECT * FROM catalog_import_review_draft WHERE candidate_id=$1::uuid FOR UPDATE", candidate_id)
                current_revision = 0 if existing is None else existing["revision"]
                if current_revision != request.expected_draft_revision:
                    raise CatalogRuntimeError("VERSION_CONFLICT", "Review draft revision is stale.", status_code=409)
                before_value = None if existing is None else _review_audit_value(_json_value(existing["draft_payload"]), existing["review_note"])
                after_payload = request.draft_payload
                now = _now()
                if existing is None:
                    await connection.execute(
                        """INSERT INTO catalog_import_review_draft(candidate_id,base_candidate_revision,draft_payload,review_note,revision,created_at,created_by,updated_at,updated_by)
                           VALUES($1::uuid,$2,$3::jsonb,$4,1,$5,$6::uuid,$5,$6::uuid)""",
                        candidate_id, request.base_candidate_revision, json.dumps(after_payload, ensure_ascii=False), request.review_note, now, actor_id,
                    )
                else:
                    await connection.execute(
                        """UPDATE catalog_import_review_draft SET base_candidate_revision=$2,draft_payload=$3::jsonb,review_note=$4,revision=revision+1,updated_at=$5,updated_by=$6::uuid WHERE candidate_id=$1::uuid""",
                        candidate_id, request.base_candidate_revision, json.dumps(after_payload, ensure_ascii=False), request.review_note, now, actor_id,
                    )
                revision = current_revision + 1
                await connection.execute(
                    """INSERT INTO catalog_import_review_draft_event(event_id,candidate_id,draft_revision,before_sha256,after_sha256,changed_paths_json,actor_id,occurred_at)
                       VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::jsonb,$7::uuid,$8)""",
                    str(uuid4()), candidate_id, revision,
                    None if before_value is None else _payload_sha256(before_value), _payload_sha256(_review_audit_value(after_payload, request.review_note)),
                    json.dumps(["/"] if before_value is None else _changed_paths(before_value, _review_audit_value(after_payload, request.review_note))), actor_id, now,
                )
                saved = await connection.fetchrow("SELECT * FROM catalog_import_review_draft WHERE candidate_id=$1::uuid", candidate_id)
                await _bump_catalog_ui_generation(connection, _catalog_ui_types_for_candidates([candidate]))
                return self._review_draft(saved)
        finally:
            await connection.close()

    async def list_review_draft_events(self, candidate_id: str) -> list[dict[str, Any]]:
        connection = await self._connection()
        try:
            rows = await connection.fetch("SELECT * FROM catalog_import_review_draft_event WHERE candidate_id=$1::uuid ORDER BY draft_revision", candidate_id)
            return [{
                "eventId": str(row["event_id"]), "candidateId": str(row["candidate_id"]), "draftRevision": row["draft_revision"],
                "beforeSha256": row["before_sha256"], "afterSha256": row["after_sha256"],
                "changedPaths": _json_value(row["changed_paths_json"]), "actorId": str(row["actor_id"]), "occurredAt": _iso(row["occurred_at"]),
            } for row in rows]
        finally:
            await connection.close()

    @staticmethod
    def _batch(row: Any) -> dict[str, Any]:
        return {"batchId":str(row["batch_id"]),"sourceManifestSha256":row["source_manifest_sha256"],"importerVersion":row["importer_version"],"status":row["status"],"summary":_json_value(row["summary_json"]),"createdAt":_iso(row["created_at"]),"createdBy":str(row["created_by"]),"appliedAt":_iso(row["applied_at"]),"appliedBy":None if row["applied_by"] is None else str(row["applied_by"]),"rolledBackAt":_iso(row["rolled_back_at"]),"rolledBackBy":None if row["rolled_back_by"] is None else str(row["rolled_back_by"]),"rollbackReason":row["rollback_reason"]}

    @staticmethod
    def _candidate(row: Any) -> dict[str, Any]:
        return {"candidateId":str(row["candidate_id"]),"batchId":str(row["batch_id"]),"targetCatalogType":row["target_catalog_type"],"targetCategoryCode":row["target_category_code"],"sourceAssetId":row["source_asset_id"],"sourceLocator":row["source_locator"],"sourceVersion":row["source_version"],"sourceSha256":row["source_sha256"],"sourceRecordKey":row["source_record_key"],"provinceCode":row["province_code"],"gridAreaCode":row["grid_area_code"],"classification":row["classification"],"candidateStatus":row["candidate_status"],"rawPayload":_json_value(row["raw_payload"]),"mappedPayload":_json_value(row["mapped_payload"]),"conflictGroup":row["conflict_group"],"blockerCodes":_json_value(row["blocker_codes"]),"issues":_json_value(row["issues_json"]),"revision":row["revision"],"createdAt":_iso(row["created_at"]),"createdBy":str(row["created_by"]),"invalidatedAt":_iso(row["invalidated_at"]),"invalidatedBy":None if row["invalidated_by"] is None else str(row["invalidated_by"]),"invalidatedReason":row["invalidated_reason"]}

    @staticmethod
    def _review_draft(row: Any) -> dict[str, Any]:
        return {
            "candidateId": str(row["candidate_id"]), "baseCandidateRevision": row["base_candidate_revision"], "revision": row["revision"],
            "draftPayload": _json_value(row["draft_payload"]), "reviewNote": row["review_note"],
            "createdAt": _iso(row["created_at"]), "createdBy": str(row["created_by"]),
            "updatedAt": _iso(row["updated_at"]), "updatedBy": str(row["updated_by"]),
        }


class UnavailableCatalogImportRepository:
    def _error(self) -> CatalogRuntimeError:
        return CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Catalog import review storage is not configured.", status_code=503)

    async def apply_batch(self, request: ImportBatchApplyRequest, actor_id: str) -> dict[str, Any]: raise self._error()
    async def list_batches(self) -> list[dict[str, Any]]: raise self._error()
    async def list_candidates(self, **filters: Any) -> list[dict[str, Any]]: raise self._error()
    async def list_candidates_page(self, *, page: int, page_size: int, **filters: Any) -> dict[str, Any]: raise self._error()
    async def get_candidate(self, candidate_id: str) -> dict[str, Any] | None: raise self._error()
    async def get_candidate_view_source(self, candidate_id: str) -> dict[str, Any] | None: raise self._error()
    async def list_regions(self, parent_region_code: str) -> list[dict[str, Any]]: raise self._error()
    async def get_region(self, region_code: str) -> dict[str, Any] | None: raise self._error()
    async def summary(self, **filters: Any) -> dict[str, Any]: raise self._error()
    async def rollback_batch(self, batch_id: str, actor_id: str, reason: str) -> dict[str, Any]: raise self._error()
    async def list_events(self, batch_id: str) -> list[dict[str, Any]]: raise self._error()
    async def get_review_draft(self, candidate_id: str) -> dict[str, Any] | None: raise self._error()
    async def list_review_drafts(self, candidate_ids: list[str]) -> list[dict[str, Any]]: raise self._error()
    async def save_review_draft(self, candidate_id: str, request: SaveReviewDraftRequest, actor_id: str) -> dict[str, Any]: raise self._error()
    async def list_review_draft_events(self, candidate_id: str) -> list[dict[str, Any]]: raise self._error()
    async def get_ui_generation(self, catalog_type: str) -> tuple[int, str]: raise self._error()
    async def get_ui_snapshot_projection(self, catalog_type: str) -> dict[str, Any]: raise self._error()
