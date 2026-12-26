"""WIND transport and original PRODUCT_CATALOG permission boundary only."""
from fastapi import APIRouter,HTTPException,Query,Request
from pydantic import ValidationError

from ..catalog_access import PRODUCT_FEATURE_CODE
from .wind_parameters import WindParametersError


def create_wind_parameters_router(service,access_gate):
    router=APIRouter()
    country_query=Query(...,alias='countryCode',pattern='^[A-Z]{2}$')

    async def authorize(request,country,operation,extra=()):
        if request.query_params.get('scopeType','GLOBAL')!='GLOBAL' or 'ownerOemId' in request.query_params:
            raise HTTPException(403,'DENIED_OWNER')
        pairs=list(request.query_params.multi_items())
        if (len({key for key,_ in pairs})!=len(pairs)
                or any(key not in {'countryCode','scopeType',*extra} for key,_ in pairs)):
            raise HTTPException(422,'WIND_PARAMETER_INPUT_INVALID')
        context=await access_gate.require(request,PRODUCT_FEATURE_CODE,operation,country)
        if operation=='MAINTAIN':await access_gate.require_platform_administrator(request)
        return context

    async def call(action,*args):
        try:return await action(*args)
        except WindParametersError as error:raise HTTPException(error.status,error.code) from None
        except (ValidationError,ValueError,TypeError):raise HTTPException(422,'WIND_PARAMETER_INPUT_INVALID') from None

    def body(value,keys):
        if type(value) is not dict or set(value)!=set(keys):raise HTTPException(422,'WIND_PARAMETER_INPUT_INVALID')
        return value

    @router.get('/api/v2/catalog/wind-parameters/head')
    async def head(request:Request,country:str=country_query):
        await authorize(request,country,'READ')
        return await call(service.head,country)

    @router.get('/api/v2/catalog/wind-parameters/changes')
    async def changes(request:Request,country:str=country_query,
            after:int=Query(...,alias='afterRevision',ge=0,le=9007199254740991),
            through:int=Query(...,alias='throughRevision',ge=0,le=9007199254740991),
            limit:int=Query(200,ge=1,le=200)):
        await authorize(request,country,'READ',('afterRevision','throughRevision','limit'))
        return await call(service.changes,country,after,through,limit)

    @router.get('/api/v2/catalog/wind-parameters/{parameter_id}')
    async def current(request:Request,parameter_id:str,country:str=country_query):
        await authorize(request,country,'READ')
        return await call(service.current,country,parameter_id)

    @router.get('/api/v2/admin/wind-parameters/{parameter_id}')
    async def state(request:Request,parameter_id:str,country:str=country_query):
        await authorize(request,country,'MAINTAIN')
        return await call(service.state,country,parameter_id)

    @router.get('/api/v2/admin/wind-parameters')
    async def list_parameters(request:Request,country:str=country_query,kind:str=Query(...),limit:int=Query(50,ge=1,le=200),offset:int=Query(0,ge=0,le=10000)):
        await authorize(request,country,'MAINTAIN',('kind','limit','offset'))
        return await call(service.list,country,kind,limit,offset)

    @router.get('/api/v2/admin/wind-parameters/{parameter_id}/delete-preview')
    async def preview_delete(request:Request,parameter_id:str,country:str=country_query):
        await authorize(request,country,'MAINTAIN')
        return await call(service.preview_delete,country,parameter_id)

    @router.delete('/api/v2/admin/wind-parameters/{parameter_id}')
    async def delete(request:Request,parameter_id:str,value:dict,country:str=country_query):
        context=await authorize(request,country,'MAINTAIN')
        body(value,('expectedRevision','fingerprint'))
        return await call(service.delete,country,parameter_id,value['expectedRevision'],value['fingerprint'],context['subject']['user']['userId'])

    @router.put('/api/v2/admin/wind-parameters/{parameter_id}')
    async def save(request:Request,parameter_id:str,value:dict,country:str=country_query):
        context=await authorize(request,country,'MAINTAIN')
        body(value,('expectedRevision','configuration'))
        return await call(service.save,country,parameter_id,value['configuration'],value['expectedRevision'],
            context['subject']['user']['userId'])

    @router.post('/api/v2/admin/wind-parameters/{parameter_id}/publish')
    async def publish(request:Request,parameter_id:str,value:dict,country:str=country_query):
        context=await authorize(request,country,'MAINTAIN')
        body(value,('expectedRevision',))
        return await call(service.publish,country,parameter_id,value['expectedRevision'],context['subject']['user']['userId'])

    @router.post('/api/v2/admin/wind-parameters/{parameter_id}/stop')
    async def stop(request:Request,parameter_id:str,value:dict,country:str=country_query):
        context=await authorize(request,country,'MAINTAIN')
        body(value,('expectedRevision',))
        return await call(service.stop,country,parameter_id,value['expectedRevision'],context['subject']['user']['userId'])

    return router
