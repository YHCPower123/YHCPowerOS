"""Preview only: real objects and lifecycle rows must never be released."""
import asyncio
import os
from datetime import datetime,timedelta,timezone
from pathlib import Path
from uuid import uuid4
import pytest
from yhcpower_platform.temporary_cleanup import cleanup_policy,TemporaryCleanupPreview
from test_product_commerce import owned_database,fixture_admin,seed_account,repositories,MIGRATIONS
from account_access_fixture import add_account_access

NOW=datetime(2026,12,1,tzinfo=timezone.utc)
def row(**changes):
 value=dict(version_id=uuid4(),owner_user_id=uuid4(),local_project_id=uuid4(),package_sha256='a'*64,
   created_at=NOW-timedelta(days=15),expires_at=NOW,status='ACTIVE',cleanup_state='RETAINED',claimed_at=None,receipt_sha256=None,visual_sha256=None)
 return value|changes

def test_preview_uses_exact_server_deadline_and_never_turns_on_physical_release():
 value=row();assert cleanup_policy(value,value,NOW-timedelta(microseconds=1))=='NOT_DUE'
 assert cleanup_policy(value,value,NOW)=='EXPIRED'
 claimed=row(status='ACKED',claimed_at=NOW-timedelta(seconds=1),receipt_sha256='b'*64,created_at=NOW-timedelta(days=1),expires_at=NOW+timedelta(days=14))
 assert cleanup_policy(claimed,claimed,NOW)=='ACKED'
 assert cleanup_policy(value,{**value,'version_id':uuid4()},NOW)=='SUPERSEDED'
 with pytest.raises(ValueError):cleanup_policy(value,value,NOW.replace(tzinfo=None))
 assert cleanup_policy({**value,'expires_at':value['created_at']},value,NOW)=='INVALID_LIFECYCLE'
 kept={**value,'status':'KEPT'};assert cleanup_policy(kept,kept,NOW)=='KEPT'

class Relay:
 def __init__(self,owner):self.owner=owner;self.sandbox=True
 def acceptance(self,owner):
  if not self.sandbox or owner!=self.owner:raise ValueError('TEMPORARY_ACCEPTANCE_ACCOUNT_REQUIRED')
class Repo:
 def __init__(self,path):self.root=path

def test_dry_run_keeps_unknown_shared_objects_and_is_idempotent_without_touching_files(tmp_path):
 async def run():
  owner=uuid4();value=row(owner_user_id=owner);folder=tmp_path/str(owner);folder.mkdir();file=folder/('a'*64+'.zip');file.write_bytes(b'existing synthetic object')
  before=file.stat();relay=Relay(owner)
  class Preview(TemporaryCleanupPreview):
   async def snapshot(self,owner,versions):return NOW,{value['version_id']:(value,value)}
  preview=Preview(relay,Repo(tmp_path));a=await preview.inspect(owner,[value['version_id']]);b=await preview.inspect(owner,[value['version_id']])
  assert a==b and a['physicalCleanupEnabled'] is False and a['releaseReady'] is False
  assert a['records'][0]['policy']=='EXPIRED' and a['records'][0]['objectAction']=='KEEP_UNVERIFIED_REFERENCES'
  assert file.read_bytes()==b'existing synthetic object' and file.stat().st_mtime_ns==before.st_mtime_ns
  with pytest.raises(ValueError):await preview.inspect(owner,[value['version_id']],dry_run=False)
  with pytest.raises(ValueError):await preview.inspect(uuid4(),[value['version_id']])
  with pytest.raises(ValueError):await preview.inspect(owner,[value['version_id']]*2)
  assert file.exists()
 asyncio.run(run())

def test_changed_head_during_metadata_check_is_kept_without_release(tmp_path):
 async def run():
  owner=uuid4();value=row(owner_user_id=owner);calls=0
  class Preview(TemporaryCleanupPreview):
   async def snapshot(self,owner,versions):
    nonlocal calls;calls+=1
    head=value if calls==1 else {**value,'version_id':uuid4()}
    return NOW,{value['version_id']:(value,head)}
  result=await Preview(Relay(owner),Repo(tmp_path)).inspect(owner,[value['version_id']])
  assert result['records'][0]['policy']=='CHANGED_DURING_PREVIEW' and result['releaseReady'] is False
 asyncio.run(run())

def test_unknown_version_and_linked_object_are_retained(tmp_path):
 async def run():
  owner=uuid4();known=row(owner_user_id=owner);unknown=uuid4();folder=tmp_path/str(owner);folder.mkdir()
  source=tmp_path/'shared-sentinel';source.write_bytes(b'synthetic shared bytes');file=folder/('a'*64+'.zip');file.hardlink_to(source)
  class Preview(TemporaryCleanupPreview):
   async def snapshot(self,owner,versions):return NOW,{known['version_id']:(known,known)}
  result=await Preview(Relay(owner),Repo(tmp_path)).inspect(owner,[known['version_id'],unknown])
  assert result['records'][0]['objectAction']=='KEEP_UNSAFE_OR_MISSING'
  assert result['records'][1]['policy']=='UNKNOWN_OR_FOREIGN'
  assert source.read_bytes()==b'synthetic shared bytes' and file.exists()
 asyncio.run(run())

def test_preview_route_requires_normal_admin_and_explicit_sandbox_scope(monkeypatch,tmp_path):
 import httpx
 from fastapi import FastAPI,HTTPException
 from contextlib import asynccontextmanager
 from yhcpower_platform import temporary_relay_routes as routes
 owner,version=uuid4(),uuid4();calls=[]
 class Audit:
  async def execute(self,*args):calls.append(('audit',args))
 class ScopedRelay(Relay):
  @asynccontextmanager
  async def connection(self):yield Audit()
 class Gate:
  async def require_platform_administrator(self,request):
   if request.headers.get('x-synthetic-admin')!='test-only':raise HTTPException(403,'PLATFORM_ADMIN_REQUIRED')
   return {'subject':{'user':{'userId':str(owner)}}}
 class Preview:
  def __init__(self,relay,repository):self.relay=relay
  async def inspect(self,user,versions,*,dry_run):
   self.relay.acceptance(user)
   if not dry_run:raise ValueError('PHYSICAL_CLEANUP_DISABLED')
   calls.append(('preview',user,versions));return {'auditKey':'a'*64,'dryRun':True,'physicalCleanupEnabled':False,'releaseReady':False,'records':[]}
 monkeypatch.setattr(routes,'TemporaryCleanupPreview',Preview,raising=False)
 async def run():
  app=FastAPI();app.include_router(routes.create_temporary_router(ScopedRelay(owner),None,Gate(),Repo(tmp_path)))
  async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
   body={'acceptanceUserId':str(owner),'versionIds':[str(version)],'dryRun':True};url='/api/v2/admin/messages/cleanup-preview'
   assert (await client.post(url,json=body)).status_code==403 and calls==[]
   headers={'x-synthetic-admin':'test-only'}
   assert (await client.post(url,headers=headers,json={**body,'dryRun':False})).status_code==409 and calls==[]
   assert (await client.post(url,headers=headers,json={**body,'acceptanceUserId':str(uuid4())})).status_code==409 and calls==[]
   result=await client.post(url,headers=headers,json=body)
   assert result.status_code==200 and result.json()['physicalCleanupEnabled'] is False
   assert calls[0][0]=='preview' and calls[1][0]=='audit'
   assert (await client.post(url+'?owner=other',headers=headers,json=body)).status_code==403
 asyncio.run(run())

@pytest.mark.skipif(os.getenv('YHC_PRODUCT_COMMERCE_PG')!='1',reason='maintained owned disposable PostgreSQL opt-in')
def test_normal_runtime_reads_fixed_sandbox_versions_without_locking_writes_during_inspection(owned_database,tmp_path,monkeypatch):
 async def run():
  import threading
  from yhcpower_platform.temporary_relay import TemporaryRelay
  from yhcpower_platform.cloud_project import CloudProjectRepository,build_h5_package
  from yhcpower_platform import temporary_cleanup as module
  async with fixture_admin(owned_database) as db:
   await add_account_access(db)
   owner=await seed_account(db)
  billing,_=repositories(owned_database);relay=TemporaryRelay(billing.database_url,sandbox=True,acceptance_users=[owner])
  repo=CloudProjectRepository(billing.database_url,tmp_path,relay);project=uuid4()
  staged,digest,size=build_h5_package(tmp_path,project,'Synthetic cleanup preview',[])
  await repo.save(owner,project,digest,size,staged,'H5',temporary_transfer=True)
  head=(await relay.heads(owner))[0];version=__import__('uuid').UUID(head['version_id']);preview=TemporaryCleanupPreview(relay,repo)
  before=await preview.inspect(owner,[version]);assert before['records'][0]['policy']=='NOT_DUE'
  async with fixture_admin(owned_database) as db:
   await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '16 days',expires_at=expires_at-interval '16 days' WHERE version_id=$1",version)
  expired=await preview.inspect(owner,[version]);assert expired['records'][0]['policy']=='EXPIRED' and expired['releaseReady'] is False
  path=tmp_path/str(owner)/(digest+'.zip');original=path.read_bytes()
  started,release=threading.Event(),threading.Event();inspect=module.object_metadata
  def delayed(*args):started.set();assert release.wait(5);return inspect(*args)
  monkeypatch.setattr(module,'object_metadata',delayed)
  task=asyncio.create_task(preview.inspect(owner,[version]))
  try:
   assert await asyncio.to_thread(started.wait,3)
   async with fixture_admin(owned_database) as db:
    # Must complete while filesystem inspection is deliberately suspended.
    await db.execute("UPDATE public.cloud_temporary_version SET visual_sha256=$2 WHERE version_id=$1",version,'d'*64,timeout=1)
  finally:release.set()
  result=await task;assert result['records'][0]['policy']=='CHANGED_DURING_PREVIEW'
  assert path.read_bytes()==original
  async with relay.connection() as db:
   actual=await db.fetchrow('SELECT status,cleanup_state FROM public.cloud_temporary_version WHERE version_id=$1',version)
   assert dict(actual)=={'status':'ACTIVE','cleanup_state':'RETAINED'}
 asyncio.run(run())
