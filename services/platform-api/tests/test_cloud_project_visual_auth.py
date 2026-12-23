"""Native visual reads use the owned-product session, never catalog acceptance."""
from starlette.requests import Request
from yhcpower_platform.identity_oem.account_routes import is_account_consumer_request

def request(path,method='GET'):
 return Request(dict(type='http',path=path,method=method,headers=[],query_string=b''))

def test_native_scene_read_is_owned_product_session_only():
 path='/api/v2/projects/cloud/65db204a-1b55-412b-8a21-2576401e0332/visual-design'
 assert is_account_consumer_request(request(path))
 for method in ('POST','PUT','DELETE','PATCH'):
  assert not is_account_consumer_request(request(path,method))
 for wrong in (path+'/',path+'/files',path.replace('65db204a','65DB204A'),path.replace('65db204a-1b55-412b-8a21-2576401e0332','other-owner')):
  assert not is_account_consumer_request(request(wrong))


def test_scene_route_keeps_authentication_owner_and_query_checks(tmp_path):
 from uuid import UUID
 from fastapi import FastAPI
 from fastapi.responses import JSONResponse
 from fastapi.testclient import TestClient
 from yhcpower_platform.cloud_project import CloudProjectRepository,create_cloud_project_router
 from yhcpower_platform.identity_oem.account_service import AccountError
 owner=UUID('10000041-817e-4c41-b3e5-1b9916253c41')
 project=UUID('65db204a-1b55-412b-8a21-2576401e0332')
 package=tmp_path/'synthetic.zip';package.write_bytes(b'synthetic non-exported route fixture')
 class Accounts:
  async def authenticate(self,request):
   if request.headers.get('authorization')!='Bearer synthetic-unit-only':raise AccountError('ACCOUNT_SESSION_REQUIRED')
   return {'userId':str(owner)}
 class Repository(CloudProjectRepository):
  async def package(self,user,pid):
   if user!=owner or pid!=project:return None
   return package,'a'*64
 app=FastAPI()
 @app.middleware('http')
 async def expired_catalog_registration(request,next):
  if not is_account_consumer_request(request):return JSONResponse({'detail':'SYNTHETIC_CATALOG_EXPIRED'},status_code=401)
  return await next(request)
 app.include_router(create_cloud_project_router(Accounts(),Repository('',tmp_path)))
 client=TestClient(app);path=f'/api/v2/projects/cloud/{project}/visual-design'
 assert client.get(path).json()=={'detail':'ACCOUNT_SESSION_REQUIRED'}
 headers={'Authorization':'Bearer synthetic-unit-only'}
 assert client.get(path,headers=headers).json()=={'revision':None,'design':None}
 assert client.get(path.replace(str(project),str(owner)),headers=headers).status_code==404
 assert client.get(path+'?owner='+str(owner),headers=headers).status_code==403
 assert client.put(path,headers=headers,json={}).json()=={'detail':'SYNTHETIC_CATALOG_EXPIRED'}
