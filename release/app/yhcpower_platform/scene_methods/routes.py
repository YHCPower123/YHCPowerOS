"""Transport and existing product-scene permission boundary only."""
from fastapi import APIRouter,HTTPException,Query,Request
from ..catalog_access import PRODUCT_FEATURE_CODE
from ..product_catalog.service import ProductError
from .models import SaveMethods,PublishMethods,MethodHead
from .service import SceneMethodsError

def create_scene_methods_router(service,access_gate,preview_service=None):
    router=APIRouter()
    country_query=Query(...,alias="countryCode",pattern="^[A-Z]{2}$")
    async def authorize(request,country,operation):
        if request.query_params.get("scopeType","GLOBAL")!="GLOBAL" or "ownerOemId" in request.query_params:
            raise HTTPException(403,"DENIED_OWNER")
        context=await access_gate.require(request,PRODUCT_FEATURE_CODE,operation,country)
        if operation=="MAINTAIN":
            await access_gate.require_platform_administrator(request)
        return context
    async def call(action,*args):
        try:
            return await action(*args)
        except (SceneMethodsError,ProductError) as error:
            raise HTTPException(error.status,error.code) from None
    @router.get("/api/v2/catalog/product-scenes/methods/head",response_model=MethodHead)
    async def head(request:Request,country:str=country_query):
        await authorize(request,country,"READ")
        return await call(service.head,country)
    @router.get("/api/v2/catalog/product-scenes/methods/changes")
    async def changes(request:Request,country:str=country_query,
        after:int=Query(...,alias="afterRevision",ge=0,le=9007199254740991),
        through:int=Query(...,alias="throughRevision",ge=0,le=9007199254740991),
        limit:int=Query(200,ge=1,le=200)):
        await authorize(request,country,"READ")
        return await call(service.changes,country,after,through,limit)
    @router.get("/api/v2/admin/product-scenes/{scene_id}/methods")
    async def state(request:Request,scene_id:str,country:str=country_query):
        await authorize(request,country,"MAINTAIN")
        return await call(service.admin_state,country,scene_id)
    @router.put("/api/v2/admin/product-scenes/{scene_id}/methods")
    async def save(request:Request,scene_id:str,body:SaveMethods,country:str=country_query):
        context=await authorize(request,country,"MAINTAIN")
        return await call(service.save,country,scene_id,body.configuration,body.expectedRevision,
            context["subject"]["user"]["userId"])
    @router.post("/api/v2/admin/product-scenes/{scene_id}/methods/publish")
    async def publish(request:Request,scene_id:str,body:PublishMethods,country:str=country_query):
        context=await authorize(request,country,"MAINTAIN")
        return await call(service.publish,country,scene_id,body.expectedRevision,
            context["subject"]["user"]["userId"])
    @router.get("/api/v2/catalog/product-scenes/{scene_id}/methods")
    async def current(request:Request,scene_id:str,country:str=country_query):
        await authorize(request,country,"READ")
        value=await call(service.current,country,scene_id)
        if value is None:
            raise HTTPException(404,"SCENE_METHODS_NOT_PUBLISHED")
        return value
    @router.post("/api/v2/admin/product-scenes/{scene_id}/preview")
    async def preview(request:Request,scene_id:str,body:dict,country:str=country_query):
        # Existing highest-admin boundary remains in transport; no request may
        # select a module path, executable, catalog fallback or write action.
        await authorize(request,country,"MAINTAIN")
        if (set(body)!={"modelCode","inputs"} or type(body["inputs"]) is not dict
                or not (body["modelCode"] in ("PV","WIND") or (body["modelCode"]=="STORAGE"
                    and body["inputs"].get("operation")=="STORAGE_WINDOW_BUDGET_ESTIMATE"))):
            raise HTTPException(422,"SCENE_PREVIEW_INPUT_INVALID")
        if preview_service is None:
            raise HTTPException(503,"SCENE_PREVIEW_RUNTIME_UNAVAILABLE")
        return await call(preview_service.preview,country,scene_id,body["modelCode"],body["inputs"])
    return router
