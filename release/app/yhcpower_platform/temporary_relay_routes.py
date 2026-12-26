"""Normal account/admin entry points; mock-only delivery and no cleanup switch."""
from uuid import UUID
import asyncpg
from fastapi import APIRouter,HTTPException,Request,Response
from pydantic import BaseModel,ConfigDict,Field
from starlette.concurrency import run_in_threadpool
from .identity_oem.account_service import AccountError
from .temporary_cleanup import TemporaryCleanupPreview

class StrictInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
class ReopenReceipt(StrictInput):
    sha256:str=Field(pattern=r'^[a-f0-9]{64}$')
    reopenedSha256:str=Field(pattern=r'^[a-f0-9]{64}$')
    visualSha256:str|None=Field(default=None,pattern=r'^[a-f0-9]{64}$')
class MessageRules(StrictInput):
    enabled:bool=Field(strict=True)
    daysBefore:int=Field(strict=True,ge=1,le=7)
    sendingAppId:str=Field(max_length=18)
    templateId:str=Field(max_length=128)
class MockTest(StrictInput):
    acceptanceUserId:UUID
    noticeId:UUID|None=None
    retry:bool=Field(default=False,strict=True)
class CleanupPreview(StrictInput):
    acceptanceUserId:UUID
    versionIds:list[UUID]=Field(min_length=1,max_length=20)
    dryRun:bool=Field(default=True,strict=True)

def create_temporary_router(relay,accounts,access_gate,repository):
    router=APIRouter()
    cleanup=TemporaryCleanupPreview(relay,repository)
    async def invoke(action):
        try:return await action
        except ValueError as error:raise HTTPException(409,str(error)) from None
        except (asyncpg.PostgresError,OSError,TimeoutError):raise HTTPException(503,'TEMPORARY_STORAGE_UNAVAILABLE') from None
    async def admin(request):
        context=await access_gate.require_platform_administrator(request)
        return UUID(context['subject']['user']['userId'])
    @router.post('/api/v2/projects/cloud/{project}/temporary-receipt/{version}')
    async def receipt(project:UUID,version:UUID,body:ReopenReceipt,request:Request,response:Response):
        if request.query_params:raise HTTPException(403,'DENIED_OWNER')
        try:owner=UUID((await accounts.authenticate(request))['userId'])
        except AccountError as error:raise HTTPException(error.status,error.code) from None
        response.headers['Cache-Control']='no-store'
        try:snapshot=await run_in_threadpool(repository.prepare_visual_receipt,owner,project)
        except OSError:raise HTTPException(503,'TEMPORARY_STORAGE_UNAVAILABLE') from None
        return await invoke(relay.acknowledge(owner,project,version,dict(sha256=body.sha256,reopened_sha256=body.reopenedSha256,visual_sha256=body.visualSha256),
            visual_snapshot=snapshot))
    @router.get('/api/v2/projects/cloud/temporary/notices')
    async def own_notices(request:Request,response:Response):
        try:owner=UUID((await accounts.authenticate(request))['userId'])
        except AccountError as error:raise HTTPException(error.status,error.code) from None
        response.headers['Cache-Control']='no-store';return await invoke(relay.notices(owner))
    @router.get('/api/v2/admin/messages')
    async def overview(request:Request,response:Response):
        await admin(request);response.headers['Cache-Control']='no-store'
        return {'rules':await invoke(relay.settings()),'records':await invoke(relay.notices())}
    @router.put('/api/v2/admin/messages/rules')
    async def configure(body:MessageRules,request:Request,response:Response):
        actor=await admin(request);response.headers['Cache-Control']='no-store'
        return await invoke(relay.configure(actor,enabled=body.enabled,days_before=body.daysBefore,sending_app_id=body.sendingAppId,template_id=body.templateId))
    @router.post('/api/v2/admin/messages/mock-test')
    async def mock_test(body:MockTest,request:Request,response:Response):
        actor=await admin(request);response.headers['Cache-Control']='no-store'
        try:relay.acceptance(body.acceptanceUserId)
        except ValueError as error:raise HTTPException(409,str(error)) from None
        notice=body.noticeId or await invoke(relay.queue(body.acceptanceUserId))
        if notice is None:return {'state':'NO_DUE_NOTICE'}
        result=await invoke(relay.dispatch(body.acceptanceUserId,notice,retry=body.retry))
        async with relay.connection() as db:
            await db.execute("INSERT INTO public.cloud_temporary_message_audit(actor_id,action,notice_id) VALUES($1,'ADMIN_MOCK_TEST',$2)",actor,UUID(result['noticeId']))
        return result
    @router.post('/api/v2/admin/messages/cleanup-preview')
    async def cleanup_preview(body:CleanupPreview,request:Request,response:Response):
        actor=await admin(request)
        if request.query_params:raise HTTPException(403,'DENIED_OWNER')
        response.headers['Cache-Control']='no-store'
        result=await invoke(cleanup.inspect(body.acceptanceUserId,body.versionIds,dry_run=body.dryRun))
        async with relay.connection() as db:
            await db.execute('INSERT INTO public.cloud_temporary_message_audit(actor_id,action) VALUES($1,$2)',actor,'CLEANUP_PREVIEW:'+result['auditKey'][:24])
        return result
    return router
