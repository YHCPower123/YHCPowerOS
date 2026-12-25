"""Read-only formal artifact distribution with explicit production activation."""

from __future__ import annotations

import inspect
import json
import re
from typing import Any, Awaitable, Callable

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from .artifacts import ArtifactError, ArtifactStore, _json_bytes, _sha
from .capabilities import CAPABILITIES
from .projection import require_projection
from ..catalog_access import CatalogAccessGate, FEATURES
from ..consumption_billing import metering_token, record_trial
from .updates import CatalogUpdateService,CheckRequest,DeltaRequest
from ..system_settings.models import SystemSettingsError
from pydantic import ValidationError


RevisionProvider = Callable[[], int | Awaitable[int]]


def create_distribution_router(store: ArtifactStore | None, revision_provider: RevisionProvider | None,
                               *, production: bool, production_enabled: bool = False,
                               access_gate: CatalogAccessGate | None = None,
                               settings_service=None, billing=None) -> APIRouter:
    router = APIRouter()
    gate = access_gate or CatalogAccessGate(None)

    async def authorized_store(request: Request, operation: str) -> ArtifactStore:
        projection = request.query_params.get('projection', 'legacy')
        try:
            require_projection(projection)
        except ValueError:
            raise HTTPException(422, detail='UNKNOWN_PROJECTION') from None
        country = request.query_params.get('countryCode', '')
        scope_type = request.query_params.get('scopeType', 'GLOBAL')
        owner = request.query_params.get('ownerOemId')
        # The new category is additive, never silently enlarge an older request.
        default_features = ','.join(value for key,value in FEATURES.items() if key != 'realtime-tariffs')
        features = sorted(set(request.query_params.get('featureCodes', default_features).split(',')))
        for feature in features:
            await gate.require(request, feature, operation, country, scope_type, owner)
        distribution_available()
        assert store is not None
        return store.for_projection(projection).scoped({'countryCode': country, 'scopeType': scope_type,
                             'ownerOemId': owner, 'featureCodes': features})

    async def revision() -> int:
        if revision_provider is None:
            raise HTTPException(503, detail="FORMAL_REVISION_UNAVAILABLE")
        try:
            result = revision_provider()
            value = await result if inspect.isawaitable(result) else result
            if not isinstance(value, int) or isinstance(value, bool) or value < 1:
                raise ValueError("invalid formal revision")
            return value
        except Exception:
            raise HTTPException(503, detail="FORMAL_REVISION_UNAVAILABLE") from None

    def global_only(scope_type: str) -> None:
        if scope_type != "GLOBAL":
            raise HTTPException(403, detail="OEM_DISTRIBUTION_REQUIRES_AUTHORIZATION")

    def distribution_available() -> None:
        if production and not production_enabled:
            raise HTTPException(503, detail="DISTRIBUTION_AUTH_NOT_CONFIGURED")
        if store is None:
            raise HTTPException(503, detail="ARTIFACT_STORE_UNAVAILABLE")

    async def ready(selected: ArtifactStore) -> tuple[int, dict[str, Any]]:
        formal = await revision()
        if store is None:
            raise HTTPException(503, detail="ARTIFACT_STORE_UNAVAILABLE")
        try:
            status = selected.status(formal)
        except (ArtifactError, OSError, ValueError, KeyError):
            raise HTTPException(503, detail="ARTIFACT_STORE_INVALID") from None
        if status["status"] != "READY":
            raise HTTPException(409, detail="FORMAL_ARTIFACT_NOT_CURRENT")
        return formal, status

    async def update_body(request: Request,model):
        # Only platform digests are accepted; never project/personal inventories.
        size=0
        parts=[]
        async for part in request.stream():
            size+=len(part)
            if size>8*1024*1024:
                raise HTTPException(413,detail='UPDATE_INVENTORY_TOO_LARGE')
            parts.append(part)
        try:
            return model.model_validate(json.loads(b''.join(parts)))
        except (ValidationError,ValueError,TypeError):
            raise HTTPException(422,detail='UPDATE_INVENTORY_INVALID') from None

    async def update_call(action,*args):
        try:
            return await action(*args)
        except SystemSettingsError as error:
            raise HTTPException(error.status,detail=error.code) from None
        except ArtifactError as error:
            code=str(error)
            status=409 if code=='UPDATE_TARGET_CHANGED' else 422 if code=='UPDATE_INVENTORY_INVALID' else 503
            raise HTTPException(status,detail=code) from None
        except (OSError,ValueError,KeyError,TypeError):
            raise HTTPException(503,detail='UPDATE_HEADS_INVALID') from None

    @router.post('/api/v1/catalog-data/updates/check')
    async def check_updates(request: Request,countryCode: str=Query(...,pattern='^[A-Z]{2}$')) -> Response:
        selected=await authorized_store(request,'MANIFEST')
        body=await update_body(request,CheckRequest)
        if settings_service is None:
            raise HTTPException(503,detail='SYSTEM_SETTINGS_STORAGE_UNAVAILABLE')
        result=await update_call(CatalogUpdateService(selected).check,revision,settings_service,body.installedHeads)
        return Response(content=_json_bytes(result),media_type='application/json',headers={'Cache-Control':'private, no-store'})

    @router.post('/api/v1/catalog-data/updates/delta')
    async def fetch_delta(request: Request,countryCode: str=Query(...,pattern='^[A-Z]{2}$')) -> Response:
        selected=await authorized_store(request,'CHUNK')
        body=await update_body(request,DeltaRequest)
        result=await update_call(CatalogUpdateService(selected).fetch_delta,revision,body.targetPackageId,
            {key:value.model_dump() for key,value in body.inventory.items()})
        return Response(content=_json_bytes(result),media_type='application/json',headers={'Cache-Control':'private, no-store'})

    @router.get("/api/v1/admin/data-capabilities")
    async def capabilities(request: Request) -> dict[str, Any]:
        selected = await authorized_store(request, "READ")
        formal = await revision()
        data_status = (selected.status(formal) if store is not None
                       else {"formalRevision": formal, "readyRevision": None,
                             "packageId": None, "status": "PENDING", "chunks": [],
                             "coverage": None, "error": None})
        requested = request.query_params.get('featureCodes', '').split(',')
        descriptors = tuple(row for row in CAPABILITIES
                            if row['capabilityId'] != 'REALTIME_TARIFF' or 'REALTIME_TARIFF' in requested)
        return {"contractVersion": "1.0.0", "capabilities": descriptors,
                "dataContent": data_status}

    @router.get("/api/v1/catalog-data/status")
    async def status(request: Request) -> dict[str, Any]:
        selected = await authorized_store(request, "MANIFEST")
        return selected.status(await revision())  # type: ignore[union-attr]

    @router.get("/api/v1/catalog-data/manifest")
    async def manifest(request: Request) -> Response:
        selected = await authorized_store(request, "MANIFEST")
        _, status = await ready(selected)
        assert store is not None
        try:
            value = selected.current_manifest()
            if value is None or value["packageId"] != status["packageId"]:
                raise ArtifactError("PACKAGE_NOT_CURRENT")
            return Response(content=_json_bytes(value), media_type="application/json",
                            headers={"ETag": f'"{value["packageId"]}"', "Cache-Control": "no-store"})
        except (ArtifactError, OSError, ValueError, KeyError):
            raise HTTPException(503, detail="ARTIFACT_STORE_INVALID") from None

    @router.get("/api/v1/catalog-data/packages/{package_id}/chunks/{chunk_id}")
    async def chunk(request: Request, package_id: str, chunk_id: str) -> Response:
        selected = await authorized_store(request, "CHUNK")
        _, status = await ready(selected)
        if not re.fullmatch(r"[0-9a-f]{64}", package_id) or package_id != status["packageId"]:
            raise HTTPException(404, detail="PACKAGE_NOT_CURRENT")
        assert store is not None
        try:
            contents = selected.chunk(package_id, chunk_id)
            token = metering_token(request) if billing is not None else None
            if token is not None:
                await record_trial(billing, token, "catalog-data", deliveries=[{
                    "category": chunk_id.removesuffix(".json"), "version": package_id,
                    "bytes": len(contents), "included": True,
                }])
            return Response(content=contents, media_type="application/json",
                            headers={"ETag": f'"{_sha(contents)}"', "Cache-Control": "private, no-store",
                                     "X-Content-SHA256": _sha(contents)})
        except ArtifactError as error:
            if str(error) in ("PACKAGE_NOT_CURRENT", "CHUNK_NOT_LISTED"):
                raise HTTPException(404, detail=str(error)) from None
            raise HTTPException(503, detail=str(error)) from None
        except (OSError, ValueError, KeyError):
            raise HTTPException(503, detail="ARTIFACT_STORE_INVALID") from None

    return router
