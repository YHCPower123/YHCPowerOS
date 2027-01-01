"""Only the approved account and owned-product endpoints use real user sessions."""
import re
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from ..catalog_access import PRODUCT_FEATURE_CODE
from ..product_catalog.private import PrivateSave
from ..product_catalog.private_scene import PrivateSceneSave
from ..product_catalog.service import ProductError
from ..request_guard import request_address
from .account_models import ActivationRequest, LoginRequest, ProvisionRequest, RenameAccountRequest
from .account_service import AccountError


UUID_TEXT=r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
SALE='/api/v2/account/projects/'+UUID_TEXT+'/sale'
def is_sale_request(method,path):
    """电费结算和分配; each route signs the caller in and checks what is theirs."""
    ways={'GET':r'(?:/prices/\d{4}-\d{2}|/bills/ID)?','PUT':r'/bills/ID(?:/invoice)?','DELETE':r'/parties/ID/link',
          'POST':r'/(?:agreements|bills|shares|bills/ID/(?:state|receipts(?:/ID/back)?)|parties/ID/(?:code|payouts(?:/ID/back)?))'}
    return bool(method in ways and re.fullmatch(SALE+ways[method].replace('ID',UUID_TEXT),path)
        or method=='GET' and path=='/api/v2/account/project-shares' or method=='POST' and path in ('/api/v2/account/project-shares/look','/api/v2/account/project-shares/accept'))

def is_review_request(method,path):
    """后评估 of a project; each route signs the caller in and checks what is theirs."""
    ways={'GET':'','POST':'/forecasts','PUT':r'(?:/months/\d{4}-\d{2}|/years/\d{1,2})?'}
    return bool(method in ways and re.fullmatch('/api/v2/account/projects/'+UUID_TEXT+'/review'+ways[method],path))

def is_pack_request(method,path):
    """融资资料 and 绿证 of a project; each route signs the caller in and lets only whoever answers for the project through."""
    return bool(re.fullmatch('(?:(?:GET|POST) {b}/financing|DELETE {b}/financing/{u}|(?:GET|POST) {b}/green|(?:PUT|DELETE) {b}/green/{u}|POST {b}/green/{u}/files|GET {b}/green/files/{u})'
        .format(b='/api/v2/account/projects/'+UUID_TEXT,u=UUID_TEXT),method+' '+path))

def is_team_request(method,path):
    """团队钱包 and 团队知识库; each route looks up the team of whoever is signed in."""
    article='TEAM-'+UUID_TEXT
    ways={'GET':'/wallet|/knowledge(?:/A(?:/files/ID)?)?','PUT':'/wallet(?:/members/ID)?|/knowledge/A(?:/shown)?','POST':'/knowledge(?:/A/files)?','DELETE':'/knowledge/A(?:/files/ID)?'}
    return bool(method in ways and re.fullmatch('/api/v2/team(?:'+ways[method].replace('ID',UUID_TEXT).replace('/A','/'+article)+')',path))

HALL='/api/v2/account/hall'
def is_hall_request(method,path):
    """项目大厅; each route signs the caller in, asks whether the account was let in, and masks what it may not see."""
    ways={'GET':r'(?:/map|/listings/ID(?:/files/ID)?)?','PUT':r'/listings/ID(?:/(?:files|roles)/ID)?','DELETE':r'/listings/ID/(?:files|roles|quotes)/ID',
          'POST':r'/accept|/listings(?:/ID/(?:submit|withdraw|invite|choose|roles|deposit|quotes|files))?'}
    return bool(method in ways and re.fullmatch(HALL+'(?:'+ways[method].replace('ID',UUID_TEXT)+')',path))

def is_account_consumer_request(request, *, local_checkout=False):
    path,method=request.url.path,request.method
    uuid=r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    article=r'[A-Za-z0-9][A-Za-z0-9-]{0,63}'
    if method=='GET' and re.fullmatch(r'/api/v2/projects/cloud(?:/'+uuid+r')?',path):return True
    # The desktop reads its own received scene with the same live product
    # session as the package. The route still authenticates and checks owner.
    if method=='GET' and re.fullmatch(r'/api/v2/projects/cloud/'+uuid+r'/visual-design',path):return True
    if method=='POST' and re.fullmatch(r'/api/v2/projects/cloud/'+uuid+r'/temporary-receipt/'+uuid,path):return True
    if method=='GET' and path=='/api/v2/projects/cloud/temporary/notices':return True
    if method=='GET' and (re.fullmatch(r'/api/v2/knowledge/export/'+article,path)
        or path in ('/api/v2/knowledge/member-articles','/api/v2/knowledge/member-assets')
        or re.fullmatch(r'/api/v2/knowledge/member-image/'+article+r'/[1-9][0-9]{0,15}/(?:thumbs|covers)',path)
        or re.fullmatch(r'/api/v2/knowledge/member-demo/'+article+r'/[1-9][0-9]{0,15}/(?:access|document|script|style)',path)
        or re.fullmatch(r'/api/v2/knowledge/member-assets/[a-f0-9]{64}/(?:metadata|content)/[A-Za-z0-9_./-]{1,200}',path)):
        return True
    if (method=='GET' and re.fullmatch(r'/api/v2/models-3d/interior/[0-9a-f]{32}',path)
            or method in ('GET','PUT','DELETE') and re.fullmatch(r'/api/v2/account/(?:models-3d(?:/'+uuid+r'(?:/file)?)?|twins-3d(?:/'+uuid+r')?)',path)):
        return True
    if method=='GET' and re.fullmatch(r'/api/v2/account/power-ledger(?:/'+uuid+r'(?:/days/\d{4}-\d{2}-\d{2}|/readings/[A-Z]{2,9}/\d{1,16})?)?',path):return True
    # The own team and the own projects; each route signs the caller in and checks what is theirs.
    if (method in ('GET','POST','PUT','DELETE') and path=='/api/v2/team' or (method,path) in (('POST','/api/v2/team/invites'),('POST','/api/v2/team/join'))
            or is_team_request(method,path)
            or method=='DELETE' and re.fullmatch(r'/api/v2/team/invites/'+uuid,path) or method in ('PUT','DELETE') and re.fullmatch(r'/api/v2/team/members/'+uuid,path)):
        return True
    if (method in ('GET','POST') and path=='/api/v2/account/projects' or method=='PUT' and re.fullmatch(r'/api/v2/account/projects/'+uuid,path)
            or method=='POST' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/stages',path) or method in ('PUT','DELETE') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/retired',path)
            or method in ('POST','DELETE') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/transfer',path) or method=='POST' and path in ('/api/v2/account/projects/transfer/look','/api/v2/account/projects/transfer/accept')):
        return True
    # 工程记录: the list of a project, its steps and files, and the templates.
    if (method in ('GET','POST') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/build(?:/steps)?',path) and (method,path[-6:])!=('GET','/steps')
            or method=='PUT' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/build/steps/'+uuid,path)
            or method=='POST' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/build/steps/'+uuid+r'/files',path)
            or method in ('GET','DELETE') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/build/files/'+uuid,path)
            or method in ('GET','POST') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/orders',path) or method in ('GET','PUT') and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/orders/'+uuid,path)
            or method=='GET' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/upkeep(?:/devices/'+uuid+r')?',path) or method=='POST' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/upkeep/(?:devices|dates)',path)
            or method=='PUT' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/upkeep/(?:devices|dates)/'+uuid+r'(?:/handled)?',path) or method=='DELETE' and re.fullmatch(r'/api/v2/account/projects/'+uuid+r'/upkeep/(?:devices|dates)/'+uuid,path)
            or is_sale_request(method,path) or is_review_request(method,path) or is_pack_request(method,path) or is_hall_request(method,path)
            or method in ('GET','POST') and path=='/api/v2/account/build-templates' or method in ('PUT','DELETE') and re.fullmatch(r'/api/v2/account/build-templates/'+uuid,path)):
        return True
    if method=='GET' and re.fullmatch(r'/api/v2/energy-map(?:/files/[a-z]+(?:-[0-9]{6})?|/items/[1-9][0-9]{0,18}|/private/[0-9]{2}0000)?',path):return True
    if method=='POST' and re.fullmatch(r'/api/v2/knowledge/export/'+uuid+r'/(?:reserve|settle|cancel)',path):return True
    entries={('/api/v2/account/login','POST'),('/api/v2/account/activate','POST'),
             ('/api/v2/account/access','GET'),('/api/v2/account/session','GET'),('/api/v2/account/session','PATCH'),('/api/v2/account/logout','POST'),
             ('/api/v2/account/payment','GET'),
             ('/api/v2/account/energy-workspace','GET'),('/api/v2/account/energy-workspace','PUT'),
             ('/api/v2/account/enquiries','POST'),
             ('/api/v2/products/private','GET'),('/api/v2/product-scenes/private','GET')}
    if method == 'POST' and re.fullmatch(
        r'/api/v2/account/payment/project-input-export/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(?:reserve|settle|cancel)',
        path,
    ):
        return True
    if local_checkout and method == 'POST' and (
        path == '/api/v2/account/payment/orders' or re.fullmatch(
            r'/api/v2/account/payment/orders/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(?:check|open)',
            path,
        )
    ):
        return True
    return (path,method) in entries or (method in ('GET','PUT','DELETE') and bool(re.fullmatch(
        r'/api/v2/(?:products|product-scenes)/private/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',path)))


def create_account_router(accounts,private,gate,private_scenes=None):
    def no_store(response:Response):
        response.headers['Cache-Control']='no-store'
    router=APIRouter(dependencies=[Depends(no_store)])

    async def call(action,*args,**kwargs):
        try:
            return await action(*args,**kwargs)
        except (AccountError,ProductError) as error:
            raise HTTPException(error.status,error.code) from None

    async def owner(request,allowed=()):
        if any(key not in allowed for key in request.query_params):
            raise HTTPException(403,'DENIED_OWNER')
        return (await call(accounts.authenticate,request))['userId']

    async def scene_owner(request,allowed=()):
        if len(request.query_params.multi_items()) != len(request.query_params):
            raise HTTPException(403,'DENIED_OWNER')
        return await owner(request,allowed)

    def attempt(request):
        accounts.throttle(request_address(request))

    @router.get('/api/v2/admin/product-accounts')
    async def public_list(request:Request,country:str=Query(...,alias='countryCode',pattern='^[A-Z]{2}$'),
                          status:Literal['PENDING_ACTIVATION','ACTIVE']|None=None,
                          brand:str|None=Query(None,max_length=120),search:str|None=Query(None,max_length=120),
                          tier:Literal['REGISTERED','OEM','TEAM_OEM']|None=None,registeredFrom:date|None=None,registeredTo:date|None=None,
                          limit:int=Query(50,ge=1,le=200),offset:int=Query(0,ge=0,le=9223372036854775807)):
        allowed={'countryCode','status','brand','search','tier','registeredFrom','registeredTo','limit','offset'}
        if any(key not in allowed for key in request.query_params) or len(request.query_params.multi_items()) != len(request.query_params):
            raise HTTPException(403,'DENIED_OWNER')
        await gate.require(request,PRODUCT_FEATURE_CODE,'MAINTAIN',country)
        await gate.require_platform_administrator(request)
        return await call(accounts.list_public,status=status,brand=brand,search=search,tier=tier,
                          registeredFrom=registeredFrom,registeredTo=registeredTo,limit=limit,offset=offset)

    @router.post('/api/v2/admin/product-accounts')
    async def provision(request:Request,body:ProvisionRequest,country:str=Query(...,alias='countryCode',pattern='^[A-Z]{2}$')):
        await gate.require(request,PRODUCT_FEATURE_CODE,'MAINTAIN',country)
        await gate.require_platform_administrator(request)
        result=await call(accounts.provision,body.loginName,body.displayName)
        # Activation value is returned once to the authorized administrator, not in logs/history.
        request.state.account_secret_response=True
        return result

    @router.post('/api/v2/account/activate')
    async def activate(request:Request,body:ActivationRequest):
        try: attempt(request)
        except AccountError as error: raise HTTPException(error.status,error.code) from None
        return await call(accounts.activate,body.loginName,body.activationToken.get_secret_value(),body.password.get_secret_value())

    @router.post('/api/v2/account/login')
    async def login(request:Request,body:LoginRequest):
        try: attempt(request)
        except AccountError as error: raise HTTPException(error.status,error.code) from None
        return await call(accounts.login,body.loginName,body.password.get_secret_value())

    @router.get('/api/v2/account/session')
    async def session(request:Request):
        await owner(request)
        return request.state.product_account

    @router.patch('/api/v2/account/session')
    async def rename(request:Request,body:RenameAccountRequest):
        if request.query_params:
            raise HTTPException(403,'DENIED_OWNER')
        return await call(accounts.rename,request,body.displayName)

    @router.post('/api/v2/account/logout')
    async def logout(request:Request):
        await owner(request)
        await call(accounts.logout,request.headers['authorization'][7:])
        return {'loggedOut':True}

    @router.get('/api/v2/products/private')
    async def changes(request:Request,afterRevision:int=Query(0,ge=0),limit:int=Query(50,ge=1,le=200)):
        return await call(private.changes,await owner(request,('afterRevision','limit')),afterRevision,limit)

    @router.get('/api/v2/products/private/{identity}')
    async def get(request:Request,identity:UUID,includeDeleted:bool=Query(False)):
        return await call(private.get,await owner(request,('includeDeleted',)),str(identity),includeDeleted)

    @router.put('/api/v2/products/private/{identity}')
    async def save(request:Request,identity:UUID,body:PrivateSave):
        return await call(private.save,await owner(request),str(identity),body.model_dump(mode='json'))

    @router.delete('/api/v2/products/private/{identity}')
    async def delete(request:Request,identity:UUID,expectedRevision:int=Query(...,ge=1)):
        return await call(private.delete,await owner(request,('expectedRevision',)),str(identity),expectedRevision)

    if private_scenes is not None:
        @router.get('/api/v2/product-scenes/private')
        async def scene_changes(request:Request,afterRevision:int=Query(0,ge=0,le=9223372036854775807),limit:int=Query(50,ge=1,le=200)):
            return await call(private_scenes.changes,await scene_owner(request,('afterRevision','limit')),afterRevision,limit)

        @router.get('/api/v2/product-scenes/private/{identity}')
        async def scene_get(request:Request,identity:UUID,includeDeleted:Literal['true','false']='false'):
            return await call(private_scenes.get,await scene_owner(request,('includeDeleted',)),str(identity),includeDeleted=='true')

        @router.put('/api/v2/product-scenes/private/{identity}')
        async def scene_save(request:Request,identity:UUID,body:PrivateSceneSave):
            return await call(private_scenes.save,await scene_owner(request),str(identity),body.model_dump(mode='json',exclude_unset=True))

        @router.delete('/api/v2/product-scenes/private/{identity}')
        async def scene_delete(request:Request,identity:UUID,expectedRevision:int=Query(...,ge=1,le=9223372036854775807)):
            return await call(private_scenes.delete,await scene_owner(request,('expectedRevision',)),str(identity),expectedRevision)

    return router
