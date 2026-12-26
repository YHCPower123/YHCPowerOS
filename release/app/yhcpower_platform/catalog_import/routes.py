from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response

from .models import Classification, ImportBatchApplyRequest, IssueSeverity, PublishReviewCandidateRequest, RollbackRequest, SaveReviewDraftRequest
from .service import CatalogImportService
from ..catalog_access import CatalogAccessGate
from ..catalog_runtime.service import CatalogService


ActorId = Annotated[UUID, Header(alias="X-YHCPower-Actor-Id", description="M2.5 local audit reference only; not authentication.")]
CatalogType = Literal["geo-grid", "tou-plans", "proxy-tariffs"]
CandidateStatus = Literal["ACTIVE", "INVALIDATED"]


def create_catalog_import_router(service: CatalogImportService, *, access_gate: CatalogAccessGate | None = None) -> APIRouter:
    gate=access_gate or CatalogAccessGate(None)
    async def authorize_legacy(request: Request):
        if request.url.path.endswith('/region-groups'):
            await gate.require_maintenance_context(request,'GEO_GRID')
            catalog=CatalogService(service.catalog_repository)
            allowed=[]
            for record in await service.catalog_repository.list('geo-grid'):
                country=await catalog.record_country(record)
                if country is None:continue
                release=record['release']
                try:
                    await gate.require(request,'GEO_GRID','MAINTAIN',country,release['scopeType'],release.get('ownerOemId'))
                except HTTPException as error:
                    if error.status_code!=403:raise
                    continue
                allowed.append(record)
            request.state.authorized_geo_records=allowed
            return
        await gate.reject_unscoped_legacy(request)
    router = APIRouter(prefix="/api/v1/admin/catalog-import", tags=["catalog-import-review"], dependencies=[Depends(authorize_legacy)])

    @router.post("/batches", status_code=201)
    async def apply_batch(payload: ImportBatchApplyRequest, actor_id: ActorId):
        return await service.apply(payload, str(actor_id))

    @router.get("/batches")
    async def list_batches(actor_id: ActorId):
        return await service.list_batches()

    @router.get("/ui-snapshot")
    async def ui_snapshot(
        request: Request,
        actor_id: ActorId,
        catalog_type: CatalogType = Query(..., alias="catalogType"),
    ) -> Response:
        snapshot = await service.ui_snapshot(catalog_type)
        headers = {
            "ETag": snapshot.etag,
            "Cache-Control": "private, no-cache",
            "X-YHCPower-Snapshot-Cache": snapshot.cache_status,
            "X-YHCPower-Snapshot-Bytes": str(snapshot.snapshot_cache_bytes),
            "X-YHCPower-Snapshot-Total-Bytes": str(snapshot.total_cache_bytes),
            "X-YHCPower-Snapshot-Bypass-Count": str(snapshot.snapshot_bypass_count),
        }
        if snapshot.stale:
            headers["Warning"] = '110 - "Response is stale"'
            headers["X-YHCPower-Snapshot-Refresh"] = "failed"
        if request.headers.get("if-none-match") == snapshot.etag:
            return Response(status_code=304, headers=headers)
        return Response(content=snapshot.body, media_type="application/json", headers=headers)

    @router.get("/batches/{batch_id}/events")
    async def list_events(batch_id: UUID, actor_id: ActorId):
        return await service.events(str(batch_id))

    @router.post("/batches/{batch_id}/rollback")
    async def rollback_batch(batch_id: UUID, payload: RollbackRequest, actor_id: ActorId):
        return await service.rollback(str(batch_id), str(actor_id), payload.reason)

    @router.get("/summary")
    async def summary(
        actor_id: ActorId,
        target_catalog_type: CatalogType | None = Query(None, alias="targetCatalogType"),
        classification: Classification | None = Query(None),
        province_code: str | None = Query(None, alias="provinceCode"),
        grid_area_code: str | None = Query(None, alias="gridAreaCode"),
        issue_severity: IssueSeverity | None = Query(None, alias="issueSeverity"),
        candidate_status: CandidateStatus | None = Query("ACTIVE", alias="candidateStatus"),
        view_region_code: str | None = Query(None, alias="viewRegionCode"),
    ):
        return await service.summary(view_region_code=view_region_code, target_catalog_type=target_catalog_type, classification=classification, province_code=province_code, grid_area_code=grid_area_code, issue_severity=issue_severity, candidate_status=candidate_status)

    @router.get("/regions")
    async def list_regions(
        actor_id: ActorId,
        parent_region_code: str = Query("CN", alias="parentRegionCode"),
    ):
        return await service.list_regions(parent_region_code)

    @router.get("/region-groups")
    async def list_region_groups(
        request: Request,
        actor_id: ActorId,
        province_code: str | None = Query(None, alias="provinceCode"),
    ):
        return await service.list_region_groups(province_code, records=request.state.authorized_geo_records)

    @router.get("/candidates")
    async def list_candidates(
        actor_id: ActorId,
        target_catalog_type: CatalogType | None = Query(None, alias="targetCatalogType"),
        classification: Classification | None = Query(None),
        province_code: str | None = Query(None, alias="provinceCode"),
        grid_area_code: str | None = Query(None, alias="gridAreaCode"),
        issue_severity: IssueSeverity | None = Query(None, alias="issueSeverity"),
        candidate_status: CandidateStatus | None = Query("ACTIVE", alias="candidateStatus"),
        view_region_code: str | None = Query(None, alias="viewRegionCode"),
        expected_generation: str | None = Query(None, alias="expectedGeneration"),
        page: int = Query(1, ge=1),
        page_size: int = Query(25, alias="pageSize", ge=1, le=100),
    ):
        return await service.list_candidates(page=page, page_size=page_size, expected_generation=expected_generation, view_region_code=view_region_code, target_catalog_type=target_catalog_type, classification=classification, province_code=province_code, grid_area_code=grid_area_code, issue_severity=issue_severity, candidate_status=candidate_status)

    @router.get("/candidates/{candidate_id}")
    async def get_candidate(candidate_id: UUID, actor_id: ActorId):
        return await service.get_candidate(str(candidate_id))

    @router.get("/candidates/{candidate_id}/view")
    async def candidate_view(
        candidate_id: UUID,
        actor_id: ActorId,
        page: int = Query(1, ge=1),
        page_size: int = Query(100, alias="pageSize", ge=1, le=500),
        expected_detail_revision: str | None = Query(None, alias="expectedDetailRevision"),
        year: int | None = Query(None, ge=2023, le=9998),
        month: int | None = Query(None, ge=1, le=12),
        city: str | None = Query(None),
        grid_zone: str | None = Query(None, alias="grid"),
        user_category: str | None = Query(None, alias="userCategory"),
        user_type: str | None = Query(None, alias="userType"),
        billing_mode: str | None = Query(None, alias="billingMode"),
        voltage_level: str | None = Query(None, alias="voltageLevel"),
        capacity_band: str | None = Query(None, alias="capacityBand"),
    ):
        return await service.candidate_view(
            str(candidate_id),
            page=page,
            page_size=page_size,
            expected_detail_revision=expected_detail_revision,
            year=year,
            month=month,
            **{
                "city": city,
                "gridZone": grid_zone,
                "userCategory": user_category,
                "userType": user_type,
                "billingMode": billing_mode,
                "voltageLevel": voltage_level,
                "capacityBand": capacity_band,
            },
        )

    @router.get("/candidates/{candidate_id}/review-draft")
    async def get_review_draft(candidate_id: UUID, actor_id: ActorId):
        return await service.get_review_draft(str(candidate_id))

    @router.put("/candidates/{candidate_id}/review-draft")
    async def save_review_draft(candidate_id: UUID, payload: SaveReviewDraftRequest, actor_id: ActorId):
        return await service.save_review_draft(str(candidate_id), payload, str(actor_id))

    @router.get("/candidates/{candidate_id}/publication-preview")
    async def publication_preview(candidate_id: UUID, actor_id: ActorId):
        return await service.publication_preview(str(candidate_id), str(actor_id))

    @router.post("/candidates/{candidate_id}/publish")
    async def publish_candidate(candidate_id: UUID, payload: PublishReviewCandidateRequest, actor_id: ActorId):
        return await service.publish_candidate(str(candidate_id), payload, str(actor_id))

    return router
