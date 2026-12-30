"""Owned personal actions use trusted LOAD consumption access, not catalog writes."""
from uuid import UUID
from fastapi import APIRouter,HTTPException,Query,Request
from .models import LoadPolicyError

def create_personal_router(service,gate):
    router=APIRouter()
    country_query=Query(...,alias='countryCode',pattern='^[A-Z]{2}$')
    async def owner(request,country,admin=False,target=None):
        if getattr(request.state,'acceptance_verified',None) is not None:
            raise HTTPException(503,detail='LOAD_PERSONAL_ACCOUNT_REQUIRED')
        allowed={'countryCode','ownerUserId'} if admin else {'countryCode','expectedRevision'}
        if any(key not in allowed for key in request.query_params):
            raise HTTPException(403,detail='DENIED_OWNER')
        context=await gate.require(request,'LOAD_POLICY','MAINTAIN' if admin else 'READ',country)
        return str(target) if admin else context['subject']['user']['userId']
    async def call(method,*args):
        try:return await method(*args)
        except LoadPolicyError as error:raise HTTPException(error.status,detail=error.code) from None
    @router.get('/api/v2/load-configurations/personal')
    async def listing(request:Request,country:str=country_query):
        return await call(service.list,await owner(request,country),country)
    @router.get('/api/v2/load-configurations/personal/{id}')
    async def read(request:Request,id:UUID,country:str=country_query):
        return await call(service.get,await owner(request,country),country,str(id))
    @router.post('/api/v2/load-configurations/personal')
    async def create(request:Request,body:dict,country:str=country_query):
        return await call(service.create,await owner(request,country),country,body)
    @router.put('/api/v2/load-configurations/personal/{id}')
    async def update(request:Request,id:UUID,body:dict,country:str=country_query):
        return await call(service.update,await owner(request,country),country,str(id),body)
    @router.delete('/api/v2/load-configurations/personal/{id}')
    async def delete(request:Request,id:UUID,country:str=country_query,expectedRevision:int=Query(...,ge=1)):
        await call(service.delete,await owner(request,country),country,str(id),expectedRevision)
        return {'deleted':True}
    @router.get('/api/v2/admin/load-configurations/personal')
    async def admin_list(request:Request,country:str=country_query,ownerUserId:UUID=Query(...)):
        return await call(service.list,await owner(request,country,True,ownerUserId),country)
    @router.post('/api/v2/admin/load-configurations/personal')
    async def admin_create(request:Request,body:dict,country:str=country_query,ownerUserId:UUID=Query(...)):
        return await call(service.create,await owner(request,country,True,ownerUserId),country,body)
    @router.put('/api/v2/admin/load-configurations/personal/{id}')
    async def admin_update(request:Request,id:UUID,body:dict,country:str=country_query,ownerUserId:UUID=Query(...)):
        return await call(service.update,await owner(request,country,True,ownerUserId),country,str(id),body)
    @router.delete('/api/v2/admin/load-configurations/personal/{id}')
    async def admin_delete(request:Request,id:UUID,country:str=country_query,ownerUserId:UUID=Query(...),expectedRevision:int=Query(...,ge=1)):
        # Revision is allowed only for this administrative delete action.
        if any(key not in {'countryCode','ownerUserId','expectedRevision'} for key in request.query_params):raise HTTPException(403,detail='DENIED_OWNER')
        if getattr(request.state,'acceptance_verified',None) is not None:raise HTTPException(503,detail='LOAD_PERSONAL_ACCOUNT_REQUIRED')
        await gate.require(request,'LOAD_POLICY','MAINTAIN',country)
        await call(service.delete,str(ownerUserId),country,str(id),expectedRevision);return {'deleted':True}
    return router
