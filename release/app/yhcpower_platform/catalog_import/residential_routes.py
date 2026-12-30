"""Country scoped upload using the existing catalog maintenance access gate."""
from typing import Annotated,Literal
from uuid import UUID
from fastapi import APIRouter,Depends,HTTPException,Query,Request,Response
from pydantic import BaseModel,ConfigDict,Field
from starlette.concurrency import run_in_threadpool
from .residential_excel import MAX_BYTES,template_bytes
from .residential import ResidentialImportService

MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


class ConfirmImport(BaseModel):
    model_config=ConfigDict(extra='forbid')
    previewSha256:str=Field(pattern=r'^[0-9a-f]{64}$')
    groupIds:list[str]=Field(min_length=1,max_length=10000)
    updateGroupIds:list[str]=Field(max_length=10000)


def create_residential_import_router(service:ResidentialImportService,*,access_gate):
    async def authorize(request:Request,country:Annotated[Literal['CN','VN'],Query(alias='countryCode')]):
        await access_gate.require_maintenance_context(request,'RETAIL_TOU_TARIFF')
        context=await access_gate.require(request,'RETAIL_TOU_TARIFF','MAINTAIN',country,'GLOBAL',None)
        return country,context['subject']['user']['userId']
    router=APIRouter(prefix='/api/v2/admin/catalog/retail-tou-tariffs/imports',tags=['residential-import'])

    @router.get('/template')
    async def template(auth=Depends(authorize)):
        from .residential_collected import expand_collected
        snapshot=await service.repository.read_geo_snapshot()
        collected=expand_collected(snapshot,country=auth[0])
        raw=await run_in_threadpool(template_bytes,auth[0],collected=collected)
        return Response(raw,media_type=MIME,headers={'Content-Disposition':'attachment; filename="residential-tariff-template-v1.xlsx"','Cache-Control':'no-store'})

    @router.post('/preview')
    async def preview(request:Request,auth=Depends(authorize)):
        if request.headers.get('content-type','').split(';',1)[0].strip()!=MIME:
            raise HTTPException(415,detail='IMPORT_XLSX_REQUIRED')
        length=request.headers.get('content-length')
        if length and (not length.isdigit() or int(length)>MAX_BYTES):raise HTTPException(413,detail='IMPORT_FILE_TOO_LARGE')
        raw=bytearray()
        async for chunk in request.stream():
            if len(raw)+len(chunk)>MAX_BYTES:raise HTTPException(413,detail='IMPORT_FILE_TOO_LARGE')
            raw.extend(chunk)
        return await service.preview(bytes(raw),*auth)

    @router.get('/batches')
    async def batches(auth=Depends(authorize)):return {'items':await service.list(auth[0])}

    @router.get('/{batch_id}')
    async def receipt(batch_id:UUID,auth=Depends(authorize)):return await service.get(str(batch_id),auth[0])

    @router.post('/{batch_id}/confirm')
    async def confirm(batch_id:UUID,payload:ConfirmImport,auth=Depends(authorize)):
        return await service.confirm(str(batch_id),auth[0],payload.model_dump(),auth[1])
    return router
