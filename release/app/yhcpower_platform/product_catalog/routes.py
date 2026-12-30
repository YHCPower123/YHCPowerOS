"""Transport/permission boundary. Product decisions remain in ProductService."""
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import Field, StrictInt, StrictBool
from typing import Literal
from uuid import UUID

from ..catalog_access import PRODUCT_FEATURE_CODE
from .models import ProductDraft, ProductValue, SceneAssociation, SceneConfigurationDraft, Category
from .private_scene import PrivateSceneDraft
from .service import ProductError
from .distribution import consumer_record, product_changes, scene_changes, configuration_changes


class ExpectedRevision(ProductValue):
    expectedRevision: int = Field(ge=1)


class SaveProduct(ExpectedRevision):
    draft: ProductDraft


class SaveScene(ProductValue):
    expectedRevision: int | None = Field(default=None, ge=1)
    association: SceneAssociation


class DeleteProduct(ProductValue):
    previewDigest: str = Field(pattern=r"^[0-9a-f]{64}$")
    confirmed: bool


class ConfigurationCreate(ProductValue):
    draft: SceneConfigurationDraft


class ConfigurationRevision(ProductValue):
    expectedRevision: StrictInt = Field(ge=1, le=9223372036854775807)


class ConfigurationSave(ConfigurationRevision):
    draft: SceneConfigurationDraft


class AdminPrivateSave(ConfigurationRevision):
    draft: PrivateSceneDraft


class ConfigurationDelete(ProductValue):
    previewDigest: str = Field(pattern=r"^[0-9a-f]{64}$")
    confirmed: StrictBool


def create_product_router(service, access_gate):
    router = APIRouter()
    country_query = Query(..., alias="countryCode", pattern="^[A-Z]{2}$")

    async def authorized(request, country, operation):
        if request.query_params.get("scopeType", "GLOBAL") != "GLOBAL" or "ownerOemId" in request.query_params:
            raise HTTPException(403, "DENIED_OWNER")
        context = await access_gate.require(request, PRODUCT_FEATURE_CODE, operation, country)
        if operation == "MAINTAIN":
            await access_gate.require_platform_administrator(request)
        return context

    async def call(action, *args, **kwargs):
        try:
            return await action(*args, **kwargs)
        except ProductError as error:
            raise HTTPException(error.status, error.code) from None

    def scene_query(request, allowed):
        allowed = {"countryCode", "scopeType", "projection", *allowed}
        if any(key not in allowed or len(request.query_params.getlist(key)) != 1 for key in request.query_params):
            raise HTTPException(422, "PRODUCT_INPUT_INVALID")

    def configuration_boundary(request, *identities):
        if any(key not in {"countryCode", "scopeType"} or len(request.query_params.getlist(key)) != 1 for key in request.query_params):
            raise HTTPException(422, "PRODUCT_INPUT_INVALID")
        try:
            if any(str(UUID(identity)) != identity for identity in identities):
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise HTTPException(422, "PRODUCT_INPUT_INVALID") from None

    async def scene_page(request, projection, admin, filters, through_revision):
        if projection == "reference":
            scene_query(request, {"modelCode", "primaryClass", "baseSceneId", "search", "limit", "offset", "throughRevision"})
            if filters["status"] is not None:
                raise HTTPException(422, "PRODUCT_INPUT_INVALID")
            return await call(service.repository.scene_reference_list,
                **{key:value for key,value in filters.items() if key != "status"}, throughRevision=through_revision)
        if projection == "configuration":
            scene_query(request, {"modelCode", "primaryClass", "baseSceneId", "search", "limit", "offset", *({"status", "ownership", "ownerUserId", "userSearch"} if admin else set())})
            if through_revision is not None or (not admin and filters["status"] is not None):
                raise HTTPException(422, "PRODUCT_INPUT_INVALID")
            if admin:
                return await call(service.admin_scene_list, **filters,
                    ownership=request.query_params.get("ownership"),ownerUserId=request.query_params.get("ownerUserId"),userSearch=request.query_params.get("userSearch"))
            return await call(service.repository.scene_configuration_list, admin=False, **filters)
        scene_query(request, set())
        return await call(service.repository.scenes, admin)

    @router.get("/api/v2/catalog/products")
    async def current_list(request: Request, country: str = country_query, category: Category | None = None,
                           subcategory: str | None = Query(None, max_length=100), brand: str | None = Query(None, max_length=300),
                           search: str | None = Query(None, max_length=500), limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
        await authorized(request, country, "READ")
        result = await call(service.repository.list_current, category=category, subcategory=subcategory,
                            brand=brand, search=search, limit=limit, offset=offset)
        return {**result, "items": [consumer_record(row) for row in result["items"]]}

    @router.get("/api/v2/catalog/products/head")
    async def head(request: Request, country: str = country_query):
        await authorized(request, country, "READ")
        return await call(service.repository.head)

    @router.get("/api/v2/catalog/products/changes")
    async def changes(request: Request, country: str = country_query, afterRevision: int = Query(...,ge=0),
                      limit:int=Query(200,ge=1,le=200),throughRevision:int|None=Query(None,ge=0)):
        await authorized(request, country, "READ")
        result = await call(service.repository.changes, afterRevision,limit=limit,through_revision=throughRevision)
        return product_changes(result)

    @router.get('/api/v2/catalog/product-scenes/changes')
    async def changed_scenes(request:Request,country:str=country_query,afterRevision:int=Query(...,ge=0),
                             projection:Literal['association','configuration']='association',
                             limit:int=Query(200,ge=1,le=200),throughRevision:int|None=Query(None,ge=0)):
        await authorized(request,country,'READ')
        if projection=='configuration':
            scene_query(request, {'afterRevision','limit','throughRevision'})
            return configuration_changes(await call(service.repository.scene_configuration_changes,afterRevision,
                limit=limit,through_revision=throughRevision))
        return scene_changes(await call(service.repository.scene_changes,afterRevision))

    @router.get("/api/v2/catalog/products/{product_id}")
    async def current(request: Request, product_id: str, country: str = country_query):
        await authorized(request, country, "READ")
        return consumer_record(await call(service.current, product_id))

    @router.post("/api/v2/admin/products")
    async def create(request: Request, body: ProductDraft, country: str = country_query):
        context = await authorized(request, country, "MAINTAIN")
        return await call(service.save_platform, body, actor_id=context["subject"]["user"]["userId"])

    @router.get("/api/v2/admin/products")
    async def admin_list(request: Request, country: str = country_query, category: Category | None = None,
                         subcategory: str | None = Query(None, max_length=100),
                         brand: str | None = Query(None,max_length=300), search: str | None = Query(None,max_length=500),
                         status: str | None = Query(None,pattern="^(DRAFT|PUBLISHED|STOPPED)$"),
                         limit: int = Query(50,ge=1,le=200), offset: int = Query(0,ge=0)):
        await authorized(request,country,"MAINTAIN")
        return await call(service.repository.list_admin, category=category,subcategory=subcategory,brand=brand,search=search,status=status,limit=limit,offset=offset)

    @router.get("/api/v2/admin/products/{product_id}")
    async def admin_details(request: Request, product_id: str, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        draft = await call(service.repository.get_draft,product_id)
        if draft is None:
            raise HTTPException(404,"PRODUCT_NOT_FOUND")
        return {"draft":draft,"current":await call(service.repository.get_current,product_id),
                "source":await call(service.repository.source,product_id)}

    @router.put("/api/v2/admin/products/{product_id}")
    async def save(request: Request, product_id: str, body: SaveProduct, country: str = country_query):
        context = await authorized(request,country,"MAINTAIN")
        return await call(service.save_platform,body.draft,product_id=product_id,expected_revision=body.expectedRevision,
                          actor_id=context["subject"]["user"]["userId"])

    @router.post("/api/v2/admin/products/{product_id}/publish")
    async def publish(request: Request, product_id: str, body: ExpectedRevision, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        return await call(service.publish,product_id,body.expectedRevision)

    @router.post("/api/v2/admin/products/{product_id}/stop")
    async def stop(request: Request, product_id: str, body: ExpectedRevision, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        return await call(service.stop,product_id,body.expectedRevision)

    @router.post("/api/v2/admin/products/{product_id}/delete-preview")
    async def delete_preview(request: Request, product_id: str, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        return await call(service.delete_preview,product_id)

    @router.delete("/api/v2/admin/products/{product_id}")
    async def delete(request: Request, product_id: str, body: DeleteProduct, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        if body.confirmed is not True:
            raise HTTPException(422,"PRODUCT_DELETE_CONFIRMATION_REQUIRED")
        return await call(service.delete,product_id,body.previewDigest)

    @router.get("/api/v2/admin/product-scenes")
    async def scenes(request: Request, country: str = country_query,
                     projection:Literal['association','reference','configuration']='association',
                     modelCode:Literal['PV','WIND','STORAGE','CHARGING','DIESEL']|None=None,
                     primaryClass:Literal['户用','工商业','集中式']|None=None,baseSceneId:str|None=Query(None,max_length=160),
                     search:str|None=Query(None,max_length=500),status:Literal['DRAFT','PUBLISHED','STOPPED']|None=None,
                     limit:int=Query(50,ge=1,le=200),offset:int=Query(0,ge=0),throughRevision:int|None=Query(None,ge=0)):
        await authorized(request,country,"MAINTAIN")
        if projection == 'configuration':
            owner=request.query_params.get('ownerUserId')
            if owner is not None:
                try:
                    if str(UUID(owner)) != owner: raise ValueError()
                except ValueError:
                    raise HTTPException(422,'PRODUCT_INPUT_INVALID') from None
            if len(request.query_params.get('userSearch',''))>500:
                raise HTTPException(422,'PRODUCT_INPUT_INVALID')
        return await scene_page(request,projection,True,dict(modelCode=modelCode,primaryClass=primaryClass,
            baseSceneId=baseSceneId,search=search,status=status,limit=limit,offset=offset),throughRevision)

    @router.get("/api/v2/catalog/product-scenes")
    async def current_scenes(request: Request, country: str = country_query,
                             projection:Literal['association','reference','configuration']='association',
                             modelCode:Literal['PV','WIND','STORAGE','CHARGING','DIESEL']|None=None,
                             primaryClass:Literal['户用','工商业','集中式']|None=None,baseSceneId:str|None=Query(None,max_length=160),
                             search:str|None=Query(None,max_length=500),status:Literal['DRAFT','PUBLISHED','STOPPED']|None=None,
                             limit:int=Query(50,ge=1,le=200),offset:int=Query(0,ge=0),throughRevision:int|None=Query(None,ge=0)):
        await authorized(request,country,"READ")
        return await scene_page(request,projection,False,dict(modelCode=modelCode,primaryClass=primaryClass,
            baseSceneId=baseSceneId,search=search,status=status,limit=limit,offset=offset),throughRevision)

    @router.get("/api/v2/catalog/product-scenes/{configuration_id}")
    async def current_configuration(request:Request,configuration_id:str,country:str=country_query,
                                    projection:Literal['configuration']='configuration'):
        await authorized(request,country,'READ')
        scene_query(request,set())
        try:
            if str(UUID(configuration_id))!=configuration_id:
                raise ValueError()
        except ValueError:
            raise HTTPException(422,'PRODUCT_INPUT_INVALID') from None
        return await call(service.current_scene_configuration,configuration_id)

    @router.post("/api/v2/admin/product-scenes/configurations")
    async def create_configuration(request:Request,body:ConfigurationCreate,country:str=country_query):
        context=await authorized(request,country,'MAINTAIN')
        configuration_boundary(request)
        return await call(service.save_scene_configuration,body.draft,actor_id=context['subject']['user']['userId'])

    @router.get("/api/v2/admin/product-scenes/configurations/{identity}")
    async def configuration_detail(request:Request,identity:str,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        return await call(service.admin_scene_configuration,identity)

    @router.put("/api/v2/admin/product-scenes/configurations/{identity}")
    async def save_configuration(request:Request,identity:str,body:ConfigurationSave,country:str=country_query):
        context=await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        return await call(service.save_scene_configuration,body.draft,configuration_id=identity,
            expected_revision=body.expectedRevision,actor_id=context['subject']['user']['userId'])

    @router.post("/api/v2/admin/product-scenes/configurations/{identity}/publish")
    async def publish_configuration(request:Request,identity:str,body:ConfigurationRevision,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        return await call(service.publish_scene_configuration,identity,body.expectedRevision)

    @router.post("/api/v2/admin/product-scenes/configurations/{identity}/stop")
    async def stop_configuration(request:Request,identity:str,body:ConfigurationRevision,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        return await call(service.stop_scene_configuration,identity,body.expectedRevision)

    @router.post("/api/v2/admin/product-scenes/configurations/{identity}/delete-preview")
    async def configuration_delete_preview(request:Request,identity:str,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        if await request.body(): raise HTTPException(422,'PRODUCT_INPUT_INVALID')
        return await call(service.preview_scene_configuration,identity)

    @router.delete("/api/v2/admin/product-scenes/configurations/{identity}")
    async def delete_configuration(request:Request,identity:str,body:ConfigurationDelete,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,identity)
        if body.confirmed is not True: raise HTTPException(422,'PRODUCT_DELETE_CONFIRMATION_REQUIRED')
        return await call(service.delete_scene_configuration,identity,body.previewDigest)

    @router.get("/api/v2/admin/product-scenes/private/{owner}/{identity}")
    async def private_configuration_detail(request:Request,owner:str,identity:str,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,owner,identity)
        return await call(service.admin_private_scene,owner,identity)

    @router.put("/api/v2/admin/product-scenes/private/{owner}/{identity}")
    async def save_private_configuration(request:Request,owner:str,identity:str,body:AdminPrivateSave,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,owner,identity)
        return await call(service.admin_save_private_scene,owner,identity,body.model_dump(mode='json'))

    @router.post("/api/v2/admin/product-scenes/private/{owner}/{identity}/delete-preview")
    async def private_delete_preview(request:Request,owner:str,identity:str,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,owner,identity)
        if await request.body(): raise HTTPException(422,'PRODUCT_INPUT_INVALID')
        return await call(service.preview_private_scene,owner,identity)

    @router.delete("/api/v2/admin/product-scenes/private/{owner}/{identity}")
    async def delete_private_configuration(request:Request,owner:str,identity:str,body:ConfigurationDelete,country:str=country_query):
        await authorized(request,country,'MAINTAIN');configuration_boundary(request,owner,identity)
        if body.confirmed is not True: raise HTTPException(422,'PRODUCT_DELETE_CONFIRMATION_REQUIRED')
        return await call(service.delete_private_scene,owner,identity,body.previewDigest)

    @router.put("/api/v2/admin/product-scenes/{scene_id}")
    async def save_scene(request: Request, scene_id: str, body: SaveScene, country: str = country_query):
        context = await authorized(request,country,"MAINTAIN")
        if scene_id != body.association.sceneId:
            raise HTTPException(422,"PRODUCT_INPUT_INVALID")
        return await call(service.save_scene,body.association,expected_revision=body.expectedRevision,
                          actor_id=context["subject"]["user"]["userId"])

    @router.post("/api/v2/admin/product-scenes/{scene_id}/publish")
    async def publish_scene(request: Request, scene_id: str, body: ExpectedRevision, country: str = country_query):
        await authorized(request,country,"MAINTAIN")
        return await call(service.publish_scene,scene_id,body.expectedRevision)

    return router
