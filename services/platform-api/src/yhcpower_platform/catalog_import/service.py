from __future__ import annotations

from copy import deepcopy
import hashlib
import json
from typing import Any

from ..catalog_runtime.models import CatalogRuntimeError
from ..tou_period import CatalogValidationIssue
from .models import ImportBatchApplyRequest, PublishReviewCandidateRequest, SaveReviewDraftRequest
from .publication import ReviewPublicationService
from .region_groups import list_review_region_groups
from .repository import CatalogImportRepository
from .ui_snapshot import CatalogUiSnapshotCache, CatalogUiSnapshotResult
from ..catalog_runtime.repository import CatalogRepository


class CatalogImportService:
    def __init__(
        self,
        repository: CatalogImportRepository,
        catalog_repository: CatalogRepository,
        ui_snapshot_cache: CatalogUiSnapshotCache | None = None,
    ) -> None:
        self.repository = repository
        self.catalog_repository = catalog_repository
        self.ui_snapshot_cache = ui_snapshot_cache or CatalogUiSnapshotCache()
        self.publication = ReviewPublicationService(repository, catalog_repository)

    async def apply(self, request: ImportBatchApplyRequest, actor_id: str) -> dict[str, Any]:
        candidate_ids = [str(item.candidate_id) for item in request.candidates]
        if len(candidate_ids) != len(set(candidate_ids)):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Candidate identities must be unique inside one batch.", status_code=409)
        return await self.repository.apply_batch(request, actor_id)

    async def list_batches(self) -> dict[str, Any]:
        return {"items": await self.repository.list_batches()}

    async def list_regions(self, parent_region_code: str) -> dict[str, Any]:
        parent = await self.repository.get_region(parent_region_code)
        if parent is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Review region was not found.", status_code=404)
        return {"items": await self.repository.list_regions(parent_region_code)}

    async def list_region_groups(self, province_code: str | None = None, *, records: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        return {"items": list_review_region_groups(province_code, records if records is not None else await self.catalog_repository.list("geo-grid"))}

    async def ui_snapshot(self, catalog_type: str) -> CatalogUiSnapshotResult:
        async def build(selected_type: str, generation: int, source_updated_at: str) -> dict[str, Any]:
            projection = await self.repository.get_ui_snapshot_projection(selected_type)
            region_records = await self.catalog_repository.list_ui_region_group_records()
            price_areas = await self.catalog_repository.list_ui_price_area_options()
            return {
                "catalogType": selected_type,
                "generation": generation,
                "sourceUpdatedAt": source_updated_at,
                "provinces": projection["provinces"],
                "regionGroups": list_review_region_groups(None, region_records),
                "priceAreas": price_areas,
                "summary": projection["summary"],
            }

        return await self.ui_snapshot_cache.get(
            catalog_type,
            self.repository.get_ui_generation,
            build,
        )

    async def _region_context(self, region_code: str | None) -> dict[str, Any] | None:
        if region_code is None:
            return None
        selected = await self.repository.get_region(region_code)
        if selected is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Review region was not found.", status_code=404)
        path: list[dict[str, Any]] = []
        current: dict[str, Any] | None = selected
        visited: set[str] = set()
        while current is not None:
            code = current["regionCode"]
            if code in visited:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Review region hierarchy contains a cycle.", status_code=409)
            visited.add(code)
            path.append(current)
            parent_code = current.get("parentRegionCode")
            current = None if parent_code is None else await self.repository.get_region(str(parent_code))
            if parent_code is not None and current is None:
                raise CatalogRuntimeError("VERSION_CONFLICT", "Review region hierarchy is incomplete.", status_code=409)
        path.reverse()
        return {**selected, "path": [item["displayName"] for item in path], "pathItems": path}

    @staticmethod
    def _decorate(item: dict[str, Any], region: dict[str, Any] | None, draft: dict[str, Any] | None = None, publication: dict[str, Any] | None = None) -> dict[str, Any]:
        result = deepcopy(item)
        raw = deepcopy(item.get("rawPayload") or {})
        result["projectedPayload"] = raw
        result["scopeRelation"] = "EXACT"
        result["scopeLabel"] = "按候选原始范围查看"
        result["reviewDraft"] = deepcopy(draft)
        result["reviewPublication"] = deepcopy(publication)
        result["reviewState"] = "PUBLISHED" if publication is not None else "DRAFT_PENDING" if draft is not None else "SOURCE_CANDIDATE"
        if region is None or item["targetCatalogType"] == "geo-grid":
            return result

        level = region.get("level")
        province_name = next((entry["displayName"] for entry in region.get("pathItems", []) if entry.get("level") == "PROVINCE"), region.get("displayName"))
        if level == "PROVINCE":
            result["scopeRelation"] = "PROVINCE_SCOPE"
            result["scopeLabel"] = f"{province_name}省级维护候选"
            return result

        if item["targetCatalogType"] == "tou-plans":
            applicable = raw.get("applicableCities") or []
            city_name = next((entry["displayName"] for entry in region.get("pathItems", []) if entry.get("level") == "CITY"), None)
            if "ALL" in applicable:
                result["scopeRelation"] = "PROVINCE_SCOPE"
                result["scopeLabel"] = "省级维护候选；来源声明全省适用，仍不是市区级记录"
            elif city_name in applicable:
                result["scopeRelation"] = "PROVINCE_SCOPE" if level == "CITY" else "UNRESOLVED"
                result["scopeLabel"] = "省级维护候选；所选城市在来源适用范围内" if level == "CITY" else "省级维护候选；区县适用关系仍需审核"
            else:
                result["scopeRelation"] = "UNRESOLVED"
                result["scopeLabel"] = "来源未确认对所选地区的精确适用关系"
            return result

        if item["targetCatalogType"] == "proxy-tariffs":
            rows = raw.get("rows") if isinstance(raw.get("rows"), list) else []
            city_name = next((entry["displayName"] for entry in region.get("pathItems", []) if entry.get("level") == "CITY"), None)
            matching_rows = [row for row in rows if isinstance(row, dict) and row.get("city") == city_name]
            if city_name and matching_rows:
                result["projectedPayload"]["rows"] = matching_rows
                result["scopeRelation"] = "PROVINCE_SCOPE" if level == "CITY" else "UNRESOLVED"
                result["scopeLabel"] = "省级候选中的所选城市价格行" if level == "CITY" else "已投影所属城市价格行；区县适用关系仍需审核"
            else:
                result["scopeRelation"] = "UNRESOLVED"
                result["scopeLabel"] = "来源没有可无损匹配到所选地区的价格行"
            return result
        return result

    async def _scoped_candidates(self, view_region_code: str | None = None, **filters: Any) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
        region = await self._region_context(view_region_code)
        query = dict(filters)
        catalog_type = query.get("target_catalog_type")
        if region is not None and catalog_type != "geo-grid":
            province_code = region.get("provinceCode")
            if province_code is not None:
                query["province_code"] = province_code
        items = await self.repository.list_candidates(**query)
        if region is not None and catalog_type == "geo-grid":
            selected_code = region["regionCode"]
            items = [item for item in items if item.get("rawPayload", {}).get("regionCode") == selected_code or item.get("rawPayload", {}).get("parentRegionCode") == selected_code]
        return items, region

    async def list_candidates(self, *, page: int = 1, page_size: int = 25, expected_generation: str | None = None, view_region_code: str | None = None, **filters: Any) -> dict[str, Any]:
        region = await self._region_context(view_region_code)
        query = dict(filters)
        catalog_type = query.get("target_catalog_type")
        if region is not None and catalog_type != "geo-grid" and region.get("provinceCode") is not None:
            query["province_code"] = region["provinceCode"]
        result = await self.repository.list_candidates_page(
            page=page,
            page_size=page_size,
            expected_generation=expected_generation,
            view_region_code=view_region_code,
            **query,
        )
        selected = None if region is None else {key: value for key, value in region.items() if key != "pathItems"}
        if region is not None and catalog_type != "geo-grid":
            province_name = next(
                (entry["displayName"] for entry in region.get("pathItems", []) if entry.get("level") == "PROVINCE"),
                region.get("displayName"),
            )
            for item in result["items"]:
                item["scopeLabel"] = f"{province_name}省级维护候选"
        return {**result, "selectedRegion": selected}

    async def get_candidate(self, candidate_id: str) -> dict[str, Any]:
        item = await self.repository.get_candidate(candidate_id)
        if item is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
        return item

    async def candidate_view(
        self,
        candidate_id: str,
        *,
        page: int,
        page_size: int,
        expected_detail_revision: str | None,
        year: int | None,
        month: int | None,
        **business_filters: str | None,
    ) -> dict[str, Any]:
        source = await self.repository.get_candidate_view_source(candidate_id)
        if source is None:
            raise CatalogRuntimeError("NO_EFFECTIVE_RELEASE", "Import candidate was not found.", status_code=404)
        candidate = source["candidate"]
        draft = source["draft"]
        payload = deepcopy((draft or {}).get("draftPayload") or candidate.get("rawPayload") or {})
        encoded_payload = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        draft_revision = 0 if draft is None else int(draft["revision"])
        detail_revision = f'{candidate["revision"]}:{draft_revision}:{hashlib.sha256(encoded_payload).hexdigest()}'
        if expected_detail_revision is not None and expected_detail_revision != detail_revision:
            raise CatalogRuntimeError(
                "CATALOG_DETAIL_REFRESH_REQUIRED",
                "Catalog candidate detail changed while paging.",
                status_code=409,
            )

        catalog_type = candidate["targetCatalogType"]
        items: list[dict[str, Any]]
        if catalog_type == "tou-plans":
            months = payload.get("months") if isinstance(payload, dict) else None
            if isinstance(months, list):
                selected = range(1, len(months) + 1) if month is None else (month,)
                items = [
                    {"month": selected_month, "hourTiers": deepcopy(months[selected_month - 1])}
                    for selected_month in selected
                    if 1 <= selected_month <= len(months)
                ]
            else:
                periods = payload.get("periods") if isinstance(payload, dict) else None
                indexed = [
                    (index, deepcopy(item)) for index, item in enumerate(periods or []) if isinstance(item, dict)
                    and (month is None or item.get("month") == month)
                ]
                indexed.sort(key=lambda pair: (
                    pair[1].get("month") or 0,
                    pair[1].get("dayTypeCode") or "",
                    pair[1].get("startMinute") or 0,
                    pair[1].get("order") or 0,
                    pair[0],
                ))
                items = [item for _, item in indexed]
        elif catalog_type == "proxy-tariffs":
            rows = payload.get("rows") if isinstance(payload, dict) else None
            indexed = []
            for index, row in enumerate(rows or []):
                if not isinstance(row, dict):
                    continue
                billing_period = str(row.get("billingPeriod") or "")
                if year is not None and not billing_period.startswith(f"{year:04d}-"):
                    continue
                if month is not None:
                    expected_period = f"{year:04d}-{month:02d}" if year is not None else None
                    if expected_period is not None and billing_period != expected_period:
                        continue
                    if expected_period is None and not billing_period.endswith(f"-{month:02d}"):
                        continue
                if any(value is not None and row.get(field) != value for field, value in business_filters.items()):
                    continue
                indexed.append((index, deepcopy(row)))
            indexed.sort(key=lambda pair: (
                pair[1].get("billingPeriod") or "",
                pair[1].get("city") or "",
                pair[1].get("userCategory") or pair[1].get("userCategoryCode") or "",
                pair[1].get("userType") or "",
                pair[1].get("billingMode") or "",
                pair[1].get("voltageLevel") or pair[1].get("voltageLevelCode") or "",
                pair[1].get("capacityBand") or "",
                pair[0],
            ))
            items = [item for _, item in indexed]
        else:
            items = [payload] if isinstance(payload, dict) else []

        total = len(items)
        start = (page - 1) * page_size
        response = {
            "candidateId": candidate_id,
            "catalogType": catalog_type,
            "candidateRevision": candidate["revision"],
            "draftRevision": None if draft is None else draft["revision"],
            "detailRevision": detail_revision,
            "page": page,
            "pageSize": page_size,
            "total": total,
            "items": items[start : start + page_size],
        }
        response_size = len(json.dumps(response, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8"))
        if response_size > 2 * 1024 * 1024:
            recommended = max(1, page_size // 2)
            raise CatalogRuntimeError(
                "DETAIL_PAGE_TOO_LARGE",
                f"Detail page exceeds 2 MiB; retry with pageSize={recommended}.",
                status_code=413,
                issues=(CatalogValidationIssue(
                    severity="WARNING",
                    code="DETAIL_PAGE_TOO_LARGE",
                    message=f"Retry with pageSize={recommended}.",
                    fieldPath="/pageSize",
                ),),
            )
        return response

    async def get_review_draft(self, candidate_id: str) -> dict[str, Any]:
        await self.get_candidate(candidate_id)
        return {"draft": await self.repository.get_review_draft(candidate_id)}

    async def save_review_draft(self, candidate_id: str, request: SaveReviewDraftRequest, actor_id: str) -> dict[str, Any]:
        candidate = await self.get_candidate(candidate_id)
        if candidate["classification"] == "MISSING":
            raise CatalogRuntimeError("SCHEMA_INVALID", "MISSING is a visible empty scaffold and cannot accept a review draft.", status_code=422)
        draft_payload = request.draft_payload
        if draft_payload.get("catalogType") != candidate["targetCatalogType"]:
            raise CatalogRuntimeError("VERSION_CONFLICT", "Review draft catalog type does not match its source candidate.", status_code=409)
        if candidate["targetCatalogType"] == "geo-grid":
            source = candidate.get("rawPayload") or {}
            immutable_fields = {
                "regionCode": source.get("regionCode") or candidate["sourceRecordKey"],
                "level": source.get("level"),
                "parentRegionCode": source.get("parentRegionCode"),
                "active": source.get("active", True),
            }
            if any(draft_payload.get(field) != value for field, value in immutable_fields.items()):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Administrative region identity and hierarchy cannot be changed in a name review draft.", status_code=409)
        elif draft_payload.get("provinceCode") != candidate.get("provinceCode") or draft_payload.get("gridAreaCode") != candidate.get("gridAreaCode"):
            raise CatalogRuntimeError("VERSION_CONFLICT", "Review draft scope must match its immutable source candidate.", status_code=409)
        if candidate["targetCatalogType"] == "tou-plans":
            source_representation = (candidate.get("rawPayload") or {}).get("scheduleRepresentation")
            draft_representation = draft_payload.get("scheduleRepresentation")
            if source_representation not in {"MONTH_HOUR_12X24", "MINUTE_INTERVALS"} or (
                draft_representation != source_representation
                and (source_representation, draft_representation) != ("MONTH_HOUR_12X24", "MINUTE_INTERVALS")
            ):
                raise CatalogRuntimeError("VERSION_CONFLICT", "TOU review draft cannot change or invent an unsupported source schedule representation.", status_code=409)
            if "UNSUPPORTED_POLICY_REPRESENTATION" in candidate.get("blockerCodes", []):
                raise CatalogRuntimeError("VERSION_CONFLICT", "Unsupported TOU source representation cannot be converted in a review draft.", status_code=409)
        saved = await self.repository.save_review_draft(candidate_id, request, actor_id)
        return {"draft": saved}

    async def publication_preview(self, candidate_id: str, actor_id: str) -> dict[str, Any]:
        return await self.publication.preview(candidate_id, actor_id)

    async def publish_candidate(self, candidate_id: str, request: PublishReviewCandidateRequest, actor_id: str) -> dict[str, Any]:
        return await self.publication.publish(candidate_id, request, actor_id)

    async def summary(self, *, view_region_code: str | None = None, **filters: Any) -> dict[str, Any]:
        page = await self.list_candidates(
            page=1,
            page_size=1,
            view_region_code=view_region_code,
            **filters,
        )
        return page["summary"]

    async def rollback(self, batch_id: str, actor_id: str, reason: str) -> dict[str, Any]:
        return await self.repository.rollback_batch(batch_id, actor_id, reason)

    async def events(self, batch_id: str) -> dict[str, Any]:
        return {"items": await self.repository.list_events(batch_id)}
