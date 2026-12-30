"""Preset transport only; existing product READ and platform-admin MAINTAIN."""
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import ValidationError

from ..catalog_access import PRODUCT_FEATURE_CODE
from .models import SimulationPresetError


def create_simulation_presets_router(service, access_gate, suites=None):
    router = APIRouter()
    country_query = Query(..., alias='countryCode', pattern='^[A-Z]{2}$')
    admin_path = '/api/v2/admin/system/simulation-presets'
    read_path = '/api/v2/system/simulation-presets'

    async def authorize(request, country, operation, extra=()):
        if request.query_params.get('scopeType', 'GLOBAL') != 'GLOBAL' or 'ownerOemId' in request.query_params:
            raise HTTPException(403, 'DENIED_OWNER')
        pairs = list(request.query_params.multi_items())
        if (len({key for key, _ in pairs}) != len(pairs)
                or any(key not in {'countryCode', 'scopeType', *extra} for key, _ in pairs)):
            raise HTTPException(422, 'SIMULATION_PRESET_INPUT_INVALID')
        context = await access_gate.require(request, PRODUCT_FEATURE_CODE, operation, country)
        if operation == 'MAINTAIN':
            await access_gate.require_platform_administrator(request)
        return context

    async def call(action, *args):
        try:
            return await action(*args)
        except SimulationPresetError as error:
            detail = error.code
            if error.missing_fields:
                detail = {'code': error.code, 'missingFields': error.missing_fields}
            raise HTTPException(error.status, detail) from None
        except (ValidationError, ValueError, TypeError):
            raise HTTPException(422, 'SIMULATION_PRESET_INPUT_INVALID') from None

    def body(value, keys):
        if type(value) is not dict or set(value) != set(keys):
            raise HTTPException(422, 'SIMULATION_PRESET_INPUT_INVALID')

    @router.get(read_path)
    async def current(request: Request, country: str = country_query,
                      category: str = Query(...), project_type: str = Query(..., alias='projectType')):
        await authorize(request, country, 'READ', ('category', 'projectType'))
        return await call(service.current, country, category, project_type)

    @router.get(read_path + '/releases/{release_id}')
    async def history(request: Request, release_id: str, country: str = country_query,
                      category: str = Query(...)):
        await authorize(request, country, 'READ', ('category',))
        return await call(service.history, country, category, release_id)

    @router.get(admin_path)
    async def list_presets(request: Request, country: str = country_query, category: str = Query(...),
                           limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0, le=10000)):
        await authorize(request, country, 'MAINTAIN', ('category', 'limit', 'offset'))
        return await call(service.list, country, category, limit, offset)

    @router.get(admin_path + '/{category}/{preset_key}')
    async def state(request: Request, category: str, preset_key: str, country: str = country_query):
        await authorize(request, country, 'MAINTAIN')
        return await call(service.state, country, category, preset_key)

    @router.put(admin_path + '/{category}/{preset_key}')
    async def save(request: Request, category: str, preset_key: str, value: dict, country: str = country_query):
        context = await authorize(request, country, 'MAINTAIN')
        body(value, ('expectedRevision', 'configuration'))
        return await call(service.save, country, category, preset_key, value['expectedRevision'],
                          value['configuration'], context['subject']['user']['userId'])

    @router.post(admin_path + '/{category}/{preset_key}/publish')
    async def publish(request: Request, category: str, preset_key: str, value: dict, country: str = country_query):
        context = await authorize(request, country, 'MAINTAIN')
        body(value, ('expectedRevision',))
        return await call(service.publish, country, category, preset_key, value['expectedRevision'],
                          context['subject']['user']['userId'])

    @router.post(admin_path + '/{category}/{preset_key}/stop')
    async def stop(request: Request, category: str, preset_key: str, value: dict, country: str = country_query):
        context = await authorize(request, country, 'MAINTAIN')
        body(value, ('expectedRevision',))
        return await call(service.stop, country, category, preset_key, value['expectedRevision'],
                          context['subject']['user']['userId'])

    if suites is not None:
        suite_admin='/api/v2/admin/system/coupled-parameter-suites'
        suite_read='/api/v2/system/coupled-parameter-suites'

        @router.get(suite_read+'/head')
        async def suite_head(request:Request,country:str=country_query):
            await authorize(request,country,'READ')
            return await call(suites.head,country)

        @router.get(suite_read+'/releases/{release_id}')
        async def suite_history(request:Request,release_id:str,country:str=country_query):
            await authorize(request,country,'READ')
            await access_gate.require(request,'GEO_GRID','READ',country)
            return await call(suites.history,country,release_id)

        @router.get(suite_read)
        async def suite_current(request:Request,country:str=country_query,project_type:str=Query(...,alias='projectType')):
            await authorize(request,country,'READ',('projectType',))
            await access_gate.require(request,'GEO_GRID','READ',country)
            return await call(suites.current,country,project_type)

        @router.get(suite_admin)
        async def suite_list(request:Request,country:str=country_query):
            await authorize(request,country,'MAINTAIN')
            return await call(suites.list,country)

        @router.get(suite_admin+'/{preset_key}')
        async def suite_state(request:Request,preset_key:str,country:str=country_query,project_type:str|None=Query(None,alias='projectType')):
            await authorize(request,country,'MAINTAIN',('projectType',))
            return await call(suites.state,country,preset_key,project_type)

        @router.put(suite_admin+'/{preset_key}')
        async def suite_save(request:Request,preset_key:str,value:dict,country:str=country_query):
            context=await authorize(request,country,'MAINTAIN')
            body(value,('expectedRevision','draft'))
            return await call(suites.save,country,preset_key,value['expectedRevision'],value['draft'],context['subject']['user']['userId'])

        @router.post(suite_admin+'/{preset_key}/validate')
        async def suite_validate(request:Request,preset_key:str,value:dict,country:str=country_query):
            await authorize(request,country,'MAINTAIN');body(value,('expectedRevision',))
            return await call(suites.validate,country,preset_key,value['expectedRevision'])

        @router.post(suite_admin+'/{preset_key}/publish')
        async def suite_publish(request:Request,preset_key:str,value:dict,country:str=country_query):
            context=await authorize(request,country,'MAINTAIN');body(value,('expectedRevision','validationFingerprint'))
            return await call(suites.publish,country,preset_key,value['expectedRevision'],value['validationFingerprint'],context['subject']['user']['userId'])

        @router.post(suite_admin+'/{preset_key}/stop')
        async def suite_stop(request:Request,preset_key:str,value:dict,country:str=country_query):
            context=await authorize(request,country,'MAINTAIN');body(value,('expectedRevision',))
            return await call(suites.stop,country,preset_key,value['expectedRevision'],context['subject']['user']['userId'])

        @router.post(suite_admin+'/{preset_key}/remove')
        async def suite_remove(request:Request,preset_key:str,value:dict,country:str=country_query):
            context=await authorize(request,country,'MAINTAIN');body(value,('expectedRevision','expectedReleaseId'))
            return await call(suites.remove,country,preset_key,value['expectedRevision'],value['expectedReleaseId'],context['subject']['user']['userId'])
    return router
