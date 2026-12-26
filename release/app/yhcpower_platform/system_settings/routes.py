from fastapi import APIRouter, HTTPException, Query, Request, Response

from ..catalog_access import PRODUCT_FEATURE_CODE
from .models import SavePlatformContactSettings, SaveSettings, SaveStorageThresholdSettings, SystemSettingsError


def create_system_settings_router(service, access_gate):
    router = APIRouter()

    async def call(action, *args):
        try:
            return await action(*args)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get('/api/v2/system/update-settings')
    async def read(request: Request, countryCode: str = Query(..., pattern='^[A-Z]{2}$')):
        await access_gate.require(request, 'GEO_GRID', 'READ', countryCode)
        return await call(service.get)

    @router.get('/api/v2/admin/system/update-settings')
    async def admin_read(request: Request):
        await access_gate.require_platform_administrator(request)
        return await call(service.get)

    @router.put('/api/v2/admin/system/update-settings')
    async def save(request: Request, body: SaveSettings):
        context = await access_gate.require_platform_administrator(request)
        return await call(service.save, body.model_dump(exclude={'expectedRevision'}),
            body.expectedRevision, context['subject']['user']['userId'])

    return router


def create_simulation_preview_defaults_router(service,access_gate):
    from .models import SaveSimulationPreviewDefaults
    from ..catalog_access import PRODUCT_FEATURE_CODE
    from pydantic import ValidationError
    router=APIRouter()
    async def call(action,*args):
        try:return await action(*args)
        except SystemSettingsError as error:raise HTTPException(error.status,error.code) from None
        except ValidationError:raise HTTPException(422,'SIMULATION_DEFAULTS_INPUT_INVALID') from None
    @router.get('/api/v2/system/simulation-preview-defaults/{model_code}')
    async def read(request:Request,model_code:str,countryCode:str=Query(...,pattern='^[A-Z]{2}$')):
        await access_gate.require(request,PRODUCT_FEATURE_CODE,'READ',countryCode)
        if model_code=='STORAGE':await access_gate.require(request,'GEO_GRID','READ',countryCode)
        return await call(service.get,model_code)
    @router.get('/api/v2/admin/system/simulation-preview-defaults/{model_code}')
    async def admin_read(request:Request,model_code:str):
        await access_gate.require_platform_administrator(request)
        return await call(service.get,model_code)
    @router.put('/api/v2/admin/system/simulation-preview-defaults/{model_code}')
    async def save(request:Request,model_code:str,body:SaveSimulationPreviewDefaults):
        actor=await access_gate.require_platform_administrator(request)
        return await call(service.save,model_code,body.model_dump(mode='json'),actor['subject']['user']['userId'])
    return router


def create_storage_threshold_router(service, access_gate):
    router = APIRouter()

    async def call(action, *args):
        try:
            return await action(*args)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get('/api/v2/system/storage-threshold-settings')
    async def read(request: Request, countryCode: str = Query(..., pattern='^[A-Z]{2}$')):
        await access_gate.require(request, 'GEO_GRID', 'READ', countryCode)
        return await call(service.get)

    @router.get('/api/v2/admin/system/storage-threshold-settings')
    async def admin_read(request: Request):
        await access_gate.require_platform_administrator(request)
        return await call(service.get)

    @router.put('/api/v2/admin/system/storage-threshold-settings')
    async def save(request: Request, body: SaveStorageThresholdSettings):
        context = await access_gate.require_platform_administrator(request)
        return await call(service.save, body.model_dump(exclude={'expectedRevision'}),
            body.expectedRevision, context['subject']['user']['userId'])

    return router


def create_platform_contact_router(service, access_gate):
    router = APIRouter()
    admin_path = '/api/v2/admin/system/platform-contact'

    async def call(action, *args):
        try:
            return await action(*args)
        except SystemSettingsError as error:
            raise HTTPException(error.status, detail=error.code) from None

    @router.get('/api/v2/system/platform-contact')
    async def read(request: Request, response: Response, countryCode: str = Query(..., pattern='^[A-Z]{2}$')):
        if request.query_params.multi_items() != [('countryCode', countryCode)]:
            raise HTTPException(422, detail='PLATFORM_CONTACT_QUERY_INVALID')
        await access_gate.require(request, PRODUCT_FEATURE_CODE, 'READ', countryCode)
        response.headers['Cache-Control'] = 'no-store'
        value = await call(service.get)
        result = {key: value[key] for key in ('revision', 'phone', 'groupQrCode', 'customerServiceQrCode')}
        if request.headers.get('x-yhc-platform-contact-contract') == '2':
            result.update(officialAccountQrCode=value.get('officialAccountQrCode'),
                          miniProgramQrCode=value.get('miniProgramQrCode'))
        return result

    @router.get('/api/v2/system/platform-contact/wechat-support')
    async def public_wechat_support(request: Request, response: Response):
        if request.query_params:
            raise HTTPException(422, detail='PLATFORM_CONTACT_QUERY_INVALID')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.get_wechat_support)

    @router.get(admin_path)
    async def admin_read(request: Request, response: Response):
        await access_gate.require_platform_administrator(request)
        if request.query_params:
            raise HTTPException(422, detail='PLATFORM_CONTACT_QUERY_INVALID')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.get)

    @router.put(admin_path)
    async def save(request: Request, response: Response, body: SavePlatformContactSettings):
        context = await access_gate.require_platform_administrator(request)
        if request.query_params:
            raise HTTPException(422, detail='PLATFORM_CONTACT_QUERY_INVALID')
        response.headers['Cache-Control'] = 'no-store'
        return await call(service.save, body.model_dump(exclude={'expectedRevision'}, exclude_unset=True),
                          body.expectedRevision, context['subject']['user']['userId'])

    return router
