"""Only maintained disposable local PostgreSQL; synthetic accounts and notices."""
import asyncio,json,os
from datetime import timedelta
from uuid import UUID,uuid4
import pytest
from yhcpower_platform.temporary_relay import TemporaryRelay,MockNoticeChannel
from test_product_commerce import owned_database,fixture_admin,seed_account,repositories,MIGRATIONS
from account_access_fixture import add_account_access
from yhcpower_platform.acceptance.policy import PROFILES

pytestmark=pytest.mark.skipif(os.getenv('YHC_PRODUCT_COMMERCE_PG')!='1',reason='owned disposable database opt-in')

def test_saved_visual_revision_is_atomic_and_inherited_by_attachment_version(owned_database,tmp_path):
 async def run():
  import hashlib
  from yhcpower_platform.cloud_project import CloudProjectRepository,build_h5_package
  async with fixture_admin(owned_database) as db:
   await add_account_access(db)
   owner=await seed_account(db)
  billing,_=repositories(owned_database);project=uuid4();root=tmp_path/'cloud';root.mkdir()
  started=asyncio.Event();release=asyncio.Event();first_sha=None
  class Relay(TemporaryRelay):
   async def visual_revision(self,user,pid,digest,**kwargs):
    if digest==first_sha and not kwargs.get('db'):
     started.set();await release.wait()
    return await super().visual_revision(user,pid,digest,**kwargs)
  relay=Relay(billing.database_url);repo=CloudProjectRepository(billing.database_url,root,relay)
  package,sha,size=build_h5_package(root,project,'Synthetic visual inheritance',[],attachment_budget=64*1024*1024)
  await repo.save(owner,project,sha,size,package,'H5',temporary_transfer=True);package.unlink(missing_ok=True)
  first=json.dumps({'version':1,'draft':{'schema':'yhc.site.canvas.v1','scene':{'schema':'yhc.site.v1','name':'A'}},'capacity':{}}).encode()
  second=first.replace(b'"A"',b'"B"');first_sha=hashlib.sha256(first).hexdigest();second_sha=hashlib.sha256(second).hexdigest()
  saving=asyncio.create_task(repo.save_visual(owner,project,first,None));waiting=asyncio.create_task(started.wait())
  try:
   await asyncio.wait({saving,waiting},return_when=asyncio.FIRST_COMPLETED)
   if saving.done():assert await saving==first_sha
   assert await repo.save_visual(owner,project,second,first_sha)==second_sha
  finally:release.set();waiting.cancel()
  await saving
  assert (await relay.heads(owner))[0]['visual_sha256']==second_sha,'late A must not overwrite the revision of already-saved B'
  previous,current=await repo.package(owner,project)
  import base64
  package,new_sha,size=build_h5_package(root,project,'Synthetic visual inheritance',[dict(name='synthetic.txt',base64=base64.b64encode(b'synthetic').decode())],previous,attachment_budget=64*1024*1024)
  await repo.save(owner,project,new_sha,size,package,'H5',current,temporary_transfer=True);package.unlink(missing_ok=True)
  head=(await relay.heads(owner))[0];assert head['visual_sha256']==second_sha,'new version inherits the actual saved scene without another user save'
  result=await relay.acknowledge(owner,project,UUID(head['version_id']),dict(sha256=new_sha,reopened_sha256=new_sha,visual_sha256=second_sha),visual_snapshot=repo.prepare_visual_receipt(owner,project))
  assert result['status']=='ACKED'
 asyncio.run(run())

def test_fixed_versions_claims_notice_identity_and_unknown_retry(owned_database):
 async def run():
  async with fixture_admin(owned_database) as db:
   await add_account_access(db)
   a=await seed_account(db);b=await seed_account(db);c=await seed_account(db);outsider=await seed_account(db)
  billing,_=repositories(owned_database)
  async with TemporaryRelay(billing.database_url).connection() as db:
   async with db.transaction():
    transaction_time=await db.fetchval('SELECT transaction_timestamp()')
    await db.execute('SELECT pg_sleep(0.04)')
    assert (await TemporaryRelay(billing.database_url).server_now(db))-transaction_time>timedelta(seconds=.02)
  mini=[dict(kind='MINI_PROGRAM',app_id='mini-only',openid='never-send-this',verified=True,authorized=True)]
  official=dict(kind='OFFICIAL_ACCOUNT',app_id='wx'+'a'*16,openid='verified-for-exact-app',verified=True,authorized=True)
  async def bindings(owner):
   if owner==c:
    head=(await relay.heads(c))[0]
    await relay.acknowledge(c,UUID(head['local_project_id']),UUID(head['version_id']),dict(sha256=head['package_sha256'],reopened_sha256=head['package_sha256'],visual_sha256=None))
   return mini if owner==a else [*mini,official]
  channel=MockNoticeChannel('lost-response')
  relay=TemporaryRelay(billing.database_url,sandbox=True,acceptance_users=[a,b,c],bindings=bindings,channel=channel)
  async def upload(owner,pid,sha,base=None,temporary=True):
   async with relay.connection() as db:
    if temporary:return json.loads(await db.fetchval('SELECT public.cloud_project_register_temporary_upload($1,$2,$3,10,$4)',owner,pid,sha,base))
    return json.loads(await db.fetchval("SELECT public.cloud_project_register_upload($1,$2,$3,10,'H5',$4)",owner,pid,sha,base))
  legacy=uuid4();await upload(a,legacy,'f'*64,temporary=False)
  p1,p2,p3=uuid4(),uuid4(),uuid4()
  await upload(a,p1,'a'*64);await upload(a,p2,'b'*64);await upload(b,p3,'c'*64)
  await upload(c,uuid4(),'d'*64)
  heads=await relay.heads(a);assert len(heads)==2
  original=heads[0];assert __import__('datetime').datetime.fromisoformat(original['expires_at'])-__import__('datetime').datetime.fromisoformat(original['created_at'])==timedelta(days=15)
  await upload(a,UUID(original['local_project_id']),original['package_sha256'])
  assert next(v for v in await relay.heads(a) if v['version_id']==original['version_id'])['expires_at']==original['expires_at']
  assert (await relay.settings())['enabled'] is False and await relay.queue(a) is None
  async with fixture_admin(owned_database) as db:
   # Time travel is confined to this disposable synthetic fixture.
   await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '13 days',expires_at=expires_at-interval '13 days'")
  await relay.configure(a,enabled=True,days_before=3,sending_app_id=official['app_id'],template_id='approved-mock-template')
  notice=await relay.queue(a);assert notice
  assert (await relay.notices(a))[0]['payload']['count']==2
  assert (await relay.dispatch(a,notice))['state']=='INAPP' and channel.calls==[]
  lost=await relay.queue(b);assert lost
  assert (await relay.dispatch(b,lost))['state']=='UNKNOWN'
  assert channel.calls[0]['app_id']==official['app_id'] and 'never-send-this' not in str(channel.calls)
  async with fixture_admin(owned_database) as db:
   await db.execute("UPDATE public.cloud_temporary_notice SET beijing_date=beijing_date-1 WHERE notice_id=$1",UUID(lost))
  assert await relay.queue(b) is None
  assert (await relay.dispatch(b,lost,retry=True))['state']=='UNKNOWN' and len(channel.calls)==1
  canceled=await relay.queue(c)
  assert (await relay.dispatch(c,canceled))['state']=='CANCELED' and len(channel.calls)==1
  with pytest.raises(ValueError):await relay.queue(outsider)
  head=next(v for v in await relay.heads(a) if v['local_project_id']==str(p1))
  proof=dict(sha256=head['package_sha256'],reopened_sha256=head['package_sha256'],visual_sha256=None)
  with pytest.raises(ValueError):await relay.acknowledge(outsider,p1,UUID(head['version_id']),proof)
  with pytest.raises(ValueError):await relay.acknowledge(a,p1,UUID(head['version_id']),{**proof,'reopened_sha256':'d'*64})
  accepted=await asyncio.gather(*(relay.acknowledge(a,p1,UUID(head['version_id']),proof) for _ in range(3)))
  assert all(v['status']=='ACKED' for v in accepted)
  async with relay.connection() as db:
   assert await db.fetchval('SELECT public.cloud_project_upload_package($1,$2)',a,p1) is None
   state=json.loads(await db.fetchval('SELECT public.cloud_project_upload_state($1)',a))
   assert str(legacy) in state['webProjectIds'] and str(p1) not in state['webProjectIds'] and state['limit']==10
  old=next(v for v in await relay.heads(a) if v['local_project_id']==str(p2))
  await upload(a,p2,'e'*64,old['package_sha256'])
  with pytest.raises(ValueError):await relay.acknowledge(a,p2,UUID(old['version_id']),dict(sha256=old['package_sha256'],reopened_sha256=old['package_sha256'],visual_sha256=None))
  async with fixture_admin(owned_database) as db:
   await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '20 days',expires_at=expires_at-interval '20 days' WHERE local_project_id=$1 AND status='ACTIVE'",p2)
  async with relay.connection() as db:
   assert await db.fetchval('SELECT public.cloud_project_upload_package($1,$2)',a,p2) is None
   state=json.loads(await db.fetchval('SELECT public.cloud_project_upload_state($1)',a));assert str(p2) not in state['webProjectIds'] and str(legacy) in state['webProjectIds']
  # Normal account authentication, own-user scope and platform-admin gate.
  import httpx
  from fastapi import FastAPI,HTTPException
  from types import SimpleNamespace
  from yhcpower_platform.identity_oem.account_service import AccountService
  from yhcpower_platform.identity_oem.account_repository import PostgresAccountRepository
  from yhcpower_platform.temporary_relay_routes import create_temporary_router
  async with fixture_admin(owned_database) as db:
   signed=await seed_account(db,issue_session=True,session_token='t'*43)
  class Gate:
   async def require_platform_administrator(self,request):
    if request.headers.get('x-synthetic-admin')!='yes':raise HTTPException(403)
    return {'subject':{'user':{'userId':str(a)}}}
  app=FastAPI();app.include_router(create_temporary_router(relay,AccountService(PostgresAccountRepository(billing.database_url)),Gate(),SimpleNamespace(visual_path=lambda *args:__import__('pathlib').Path('/nonexistent-synthetic-visual'))))
  async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
   assert (await client.get('/api/v2/projects/cloud/temporary/notices')).status_code==401
   own=await client.get('/api/v2/projects/cloud/temporary/notices',headers={'Authorization':'Bearer '+'t'*43})
   assert own.status_code==200 and own.json()==[]
   assert (await client.get('/api/v2/admin/messages')).status_code==403
   adm={'x-synthetic-admin':'yes'}
   assert (await client.get('/api/v2/admin/messages',headers=adm)).status_code==200
   assert (await client.post('/api/v2/admin/messages/mock-test',headers=adm,json={'acceptanceUserId':str(signed)})).status_code==409
   assert (await client.put('/api/v2/admin/messages/rules',headers=adm,json={'enabled':True,'daysBefore':3,'sendingAppId':'','templateId':'','realSendingEnabled':True})).status_code==422
 asyncio.run(run())

def test_full_local_app_normal_account_and_configured_mock_boundary(owned_database,tmp_path,monkeypatch):
 async def run():
  import httpx,hashlib
  from yhcpower_platform.main import create_app
  from yhcpower_platform.settings import Settings
  from test_knowledge_export_rights import Publication
  from yhcpower_platform.cloud_project import CloudProjectRepository,build_h5_package
  root=tmp_path/'cloud';root.mkdir();project=uuid4()
  package,digest,size=build_h5_package(root,project,'Synthetic relay',[])
  async with fixture_admin(owned_database) as db:
   for number in ('000134','000135'):
    file=next(MIGRATIONS.glob(number+'*.up.sql'))
    if not await db.fetchval('SELECT EXISTS(SELECT 1 FROM public.schema_migration WHERE version=$1)',file.stem.removesuffix('.up')):await db.execute(file.read_text(encoding='utf-8'))
   owner=await seed_account(db,issue_session=True,session_token='n'*43)
   CloudProjectRepository('unused',root)._persist(owner,digest,package)
   package.unlink()
   await db.fetchval('SELECT public.cloud_project_register_temporary_upload($1,$2,$3,$4,NULL)',owner,project,digest,size)
   await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '13 days',expires_at=expires_at-interval '13 days' WHERE owner_user_id=$1",owner)
   version=await db.fetchval('SELECT version_id FROM public.cloud_temporary_version WHERE owner_user_id=$1',owner)
  billing,_=repositories(owned_database)
  monkeypatch.setenv('YHCPOWER_TEMPORARY_PROJECTS','1');monkeypatch.setenv('YHCPOWER_TEMPORARY_SANDBOX','1');monkeypatch.setenv('YHCPOWER_TEMPORARY_ACCEPTANCE_USERS',str(owner))
  profile_file=tmp_path/'synthetic-bindings.json';profile_file.write_text(json.dumps({'format':'YHC_TEMPORARY_NOTICE_MOCK_BINDINGS_V1','synthetic':True,'users':{str(owner):[dict(kind='MINI_PROGRAM',app_id='wx'+'b'*16,openid='mock_mini_only',verified=True,authorized=True)]}}),encoding='utf-8')
  monkeypatch.setenv('YHCPOWER_TEMPORARY_MOCK_BINDINGS_FILE',str(profile_file));monkeypatch.setenv('YHCPOWER_TEMPORARY_MOCK_BINDINGS_SHA256',hashlib.sha256(profile_file.read_bytes()).hexdigest())
  registry=tmp_path/'unused-registry.json';profile=PROFILES['local']
  app=create_app(settings=Settings(environment='dev',version_manifest_path=tmp_path/'unused.json',database_url=billing.database_url,cloud_project_dir=root,acceptance_profile='local',acceptance_registry_file=registry),knowledge_repository=Publication())
  async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app,client=(profile.proxy_peer,54321)),base_url=profile.origin) as client:
   signed={'Authorization':'Bearer '+'n'*43,'X-YHCPower-Client-Id':profile.client_id('DESKTOP')}
   quote=await client.get('/api/v2/knowledge/export/TEST-READ',headers=signed)
   assert quote.status_code==200,quote.text
   assert (await client.get('/api/v2/knowledge/member-assets',headers=signed)).status_code==403
   assert (await client.get('/api/v2/knowledge/export/TEST-READ',headers={**signed,'Origin':'https://wrong.invalid'})).status_code==403
   # Configure the isolated service fixture with a trusted actor UUID that has
   # no product account. Real platform-admin login is separately UI-gated;
   # this test does not replace its filesystem/authentication policy.
   actor=uuid4()
   async with fixture_admin(owned_database) as db:assert await db.fetchval('SELECT count(*) FROM public.product_user_account WHERE user_id=$1',actor)==0
   configured=TemporaryRelay.configured(billing.database_url,sandbox=True,acceptance_users=[owner])
   await configured.configure(actor,enabled=True,days_before=3,sending_app_id='wx'+'a'*16,template_id='mock-template')
   notice=await configured.queue(owner)
   assert (await configured.dispatch(owner,notice))['state']=='INAPP'
   state=await client.get('/api/v2/projects/cloud',headers=signed)
   assert state.status_code==200 and state.json()['temporaryNotices'][0]['count']==1,state.text
   download=await client.get(f'/api/v2/projects/cloud/{project}',headers=signed)
   assert download.status_code==200 and hashlib.sha256(download.content).hexdigest()==digest,download.text
   body=dict(sha256=digest,reopenedSha256=digest,visualSha256=None)
   path=f'/api/v2/projects/cloud/{project}/temporary-receipt/{version}'
   assert (await client.post(path,json=body)).status_code==401
   client.cookies.clear()
   result=await client.post(path,headers=signed,json=body)
   assert result.status_code==200 and result.json()['status']=='ACKED',result.text
   assert (await client.post(path,headers=signed,json=body)).status_code==200
 asyncio.run(run())

def test_actual_dispatch_day_coalesces_after_binding_wait_and_preserves_unknown(owned_database):
 async def run():
  from datetime import datetime,timezone
  async with fixture_admin(owned_database) as db:
   file=MIGRATIONS/'000135_temporary_project_relay.up.sql'
   await add_account_access(db)
   owner=await seed_account(db)
  billing,_=repositories(owned_database)
  class ControlledServerClock(TemporaryRelay):
   async def server_now(self,db):return self.now
  channel=MockNoticeChannel('lost-response');calls=0
  async def upload(digest):
   project=uuid4()
   async with fixture_admin(owned_database) as db:
    await db.fetchval('SELECT public.cloud_project_register_temporary_upload($1,$2,$3,10,NULL)',owner,project,digest)
    await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '13 days',expires_at=expires_at-interval '13 days' WHERE local_project_id=$1",project)
  async def bindings(identity):
   nonlocal calls
   calls+=1
   if calls==1:
    relay.now+=timedelta(seconds=2)  # Bound lookup crosses Beijing midnight.
    await upload('2'*64)
    assert await relay.queue(owner)
   return [dict(kind='OFFICIAL_ACCOUNT',app_id='wx'+'a'*16,openid='mock_exact_service',verified=True,authorized=True)]
  relay=ControlledServerClock(billing.database_url,sandbox=True,acceptance_users=[owner],bindings=bindings,channel=channel)
  async with relay.connection() as db:actual=await db.fetchval('SELECT now()')
  relay.now=actual.replace(hour=15,minute=59,second=59,microsecond=0)
  await relay.configure(uuid4(),enabled=True,days_before=3,sending_app_id='wx'+'a'*16,template_id='mock-template')
  await upload('1'*64);before=await relay.queue(owner)
  result=await relay.dispatch(owner,before)
  assert result['state']=='UNKNOWN' and len(channel.calls)==1 and channel.calls[0]['payload']['count']==2
  assert result['noticeId']!=before
  assert (await relay.dispatch(owner,result['noticeId'],retry=True))['state']=='UNKNOWN'
  assert len(channel.calls)==1
  await upload('3'*64);assert await relay.queue(owner)==result['noticeId']
  assert (await relay.dispatch(owner,before))['state']=='CANCELED'
  assert len(channel.calls)==1
  # A rollover combined with a now-claimed version must persist CANCELED,
  # rather than returning canceled while leaving a PREPARED row behind.
  async with fixture_admin(owned_database) as db:other=await seed_account(db)
  relay.acceptance_users.add(other);relay.now=relay.now.replace(hour=15,minute=59,second=59)
  pid=uuid4()
  async with fixture_admin(owned_database) as db:
   await db.fetchval('SELECT public.cloud_project_register_temporary_upload($1,$2,$3,10,NULL)',other,pid,'4'*64)
   await db.execute("UPDATE public.cloud_temporary_version SET created_at=created_at-interval '13 days',expires_at=expires_at-interval '13 days' WHERE local_project_id=$1",pid)
  canceled=await relay.queue(other)
  async def claimed_during_wait(identity):
   relay.now+=timedelta(seconds=2)
   head=(await relay.heads(other))[0]
   await relay.acknowledge(other,pid,UUID(head['version_id']),dict(sha256='4'*64,reopened_sha256='4'*64,visual_sha256=None))
   return [dict(kind='OFFICIAL_ACCOUNT',app_id='wx'+'a'*16,openid='mock_exact_service',verified=True,authorized=True)]
  relay.bindings=claimed_during_wait
  assert (await relay.dispatch(other,canceled))['state']=='CANCELED'
  async with relay.connection() as db:assert await db.fetchval('SELECT state FROM public.cloud_temporary_notice WHERE notice_id=$1',UUID(canceled))=='CANCELED'
  assert len(channel.calls)==1
 asyncio.run(run())
