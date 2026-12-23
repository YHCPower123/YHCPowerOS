"""Complete-project transport preserves saved records; never runs a model."""
import base64
import hashlib
import json
import os
from pathlib import Path
from uuid import UUID
import zipfile
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from yhcpower_platform.cloud_project import build_h5_package

TABLES=('project','project_meter_scope','project_working_draft','project_attachment',
 'project_load_initialization','project_load_defaults','project_meter_load','project_meter_load_result',
 'project_version','project_coupling_archive','project_location_snapshot','project_location_resource_snapshot',
 'project_location_issue','project_location_issue_detail','project_data_choice','project_data_snapshot',
 'project_data_snapshot_item','project_proposal_settings','project_proposal','project_meter_proposal')

def input_only_full(tmp_path):
 project=UUID('10000041-817e-4c41-b3e5-1b9916253c41');created='2026-12-01T00:00:00.000Z'
 body={f'records/{table}.jsonl':b'' for table in TABLES}
 body['project.json']=json.dumps(dict(format='YHC_DESKTOP_PROJECT_V1',projectId=str(project),name='Synthetic complete input',source='H5',scopeState='ALL_ACTIVE_V1',createdAt=created,attachments=[],missingAttachments=[])).encode()
 body['records/project.jsonl']=(json.dumps(dict(project_id=str(project),project_kind='SINGLE_ENTERPRISE',created_at=created,load_initialization_operation_id=None))+'\n').encode()
 body['records/project_working_draft.jsonl']=(json.dumps(dict(project_id=str(project),revision=1,saved_at=created,draft_json=json.dumps(dict(schemaVersion=1,projectName='Synthetic complete input',objectiveText='Saved original input must survive attachment append'))))+'\n').encode()
 path=tmp_path/'complete-input.zip'
 with zipfile.ZipFile(path,'w') as archive:
  for name,value in body.items():archive.writestr(name,value)
 return project,path

def check_append_preserves(project,previous,tmp_path):
 original=previous.read_bytes()
 with zipfile.ZipFile(previous) as archive:
  before={name:archive.read(name) for name in archive.namelist()}
  meta=json.loads(before['project.json'])
 result,_,_=build_h5_package(tmp_path,project,meta['name'],[dict(name='synthetic-new.txt',base64=base64.b64encode(b'new approved synthetic attachment').decode())],previous,attachment_budget=64*1024*1024)
 try:
  with zipfile.ZipFile(result) as archive:
   after={name:archive.read(name) for name in archive.namelist()}
  for name,value in before.items():
   if name not in ('project.json','records/project_attachment.jsonl'):
    assert after.get(name)==value,f'attachment append lost or rewrote {name}'
  assert previous.read_bytes()==original
  files=[json.loads(row) for row in after['records/project_attachment.jsonl'].splitlines()]
  assert any(row['name']=='synthetic-new.txt' and row['project_id']==str(project) for row in files)
 finally:result.unlink()

def test_complete_input_survives_h5_attachment_append(tmp_path):
 project,path=input_only_full(tmp_path);check_append_preserves(project,path,tmp_path)

def test_full_h5_retry_is_deterministic_and_two_appends_keep_native_attachment_order(tmp_path,monkeypatch):
 from yhcpower_platform.cloud_project import prepare_h5_saved_package
 project,path=input_only_full(tmp_path)
 monkeypatch.setattr(zipfile.time,'localtime',lambda *args:(2026,11,1,1,1,0,0,1,-1))
 a,_,sha_a,_=prepare_h5_saved_package(tmp_path,path)
 monkeypatch.setattr(zipfile.time,'localtime',lambda *args:(2026,12,1,2,2,4,0,1,-1))
 b,_,sha_b,_=prepare_h5_saved_package(tmp_path,path)
 try:
  assert sha_a==sha_b,'the same complete upload must not become a new version on retry'
  first,_,_=build_h5_package(tmp_path,project,'Synthetic complete input',[dict(name='z.txt',base64=base64.b64encode(b'a').decode())],a)
  try:
   second,_,_=build_h5_package(tmp_path,project,'Synthetic complete input',[dict(name='a.txt',base64=base64.b64encode(b'z').decode())],first)
   try:
    with zipfile.ZipFile(second) as archive:
     meta=json.loads(archive.read('project.json'))
     rows=[json.loads(line) for line in archive.read('records/project_attachment.jsonl').splitlines()]
     assert meta['attachments']==sorted(meta['attachments'],key=lambda row:(row['name'],row['sha256']))
     assert rows==sorted(rows,key=lambda row:(row['project_id'],row['sha256'],row['name']))
   finally:second.unlink()
  finally:first.unlink()
 finally:a.unlink();b.unlink()

def test_h5_full_upload_uses_the_existing_web_identity_and_preserves_saved_records(tmp_path):
 from yhcpower_platform.cloud_project import CloudProjectRepository,create_cloud_project_router
 from uuid import uuid4
 project,path=input_only_full(tmp_path);owner=uuid4();saved=[]
 class Accounts:
  async def authenticate(self,request):raise AssertionError('not a desktop bearer flow')
 class Web:
  async def current_user(self,request):
   if request.headers.get('origin')!='https://approved-local.invalid':raise HTTPException(403,'WEB_LOGIN_ORIGIN_REJECTED')
   return {'userId':str(owner)}
  def check(self,request,write=False):
   if request.headers.get('origin')!='https://approved-local.invalid':raise HTTPException(403,'WEB_LOGIN_ORIGIN_REJECTED')
 class Repository(CloudProjectRepository):
  async def save(self,user,pid,digest,size,temporary,source='DESKTOP',base=None,**options):
   assert user==owner and pid==project and source=='H5' and options=={'temporary_transfer':True}
   saved.append(temporary.read_bytes());return {'used':1}
 app=FastAPI();app.include_router(create_cloud_project_router(Accounts(),Repository('',tmp_path,temporary=object()),Web()))
 data=path.read_bytes();headers={'Content-Type':'application/zip','X-Project-SHA256':hashlib.sha256(data).hexdigest(),'X-YHCPower-Temporary-Transfer':'true','Origin':'https://approved-local.invalid'}
 client=TestClient(app)
 assert client.post('/api/v2/projects/cloud/h5',headers={**headers,'Origin':'https://wrong.invalid'},content=data).status_code==403
 response=client.post('/api/v2/projects/cloud/h5',headers=headers,content=data)
 assert response.status_code==200,response.text
 import io
 with zipfile.ZipFile(path) as original,zipfile.ZipFile(io.BytesIO(saved[0])) as received:
  for name in original.namelist():
   if name!='project.json':assert original.read(name)==received.read(name)
  assert json.loads(received.read('project.json'))['source']=='H5'
 assert client.post('/api/v2/projects/cloud/h5',headers={**headers,'X-Project-SHA256':'0'*64},content=data).status_code==422
 assert len(saved)==1

@pytest.mark.skipif(not os.getenv('YHC_FULL_CLOUD_PROTOCOL_FIXTURE'),reason='explicit previously approved engine fixture opt-in')
def test_real_saved_engine_archive_survives_h5_attachment_append(tmp_path):
 source=Path(os.environ['YHC_FULL_CLOUD_PROTOCOL_FIXTURE'])
 assert source==Path(r'C:\example\acceptance\phase41-complete-relay-20261201\approved-real-engine-v1-active-scopes.zip')
 data=source.read_bytes();assert hashlib.sha256(data).hexdigest()=='01f751e30881e8035fb376034ae8a9e5da929cdb5a45882199be9c89448c001f'
 with zipfile.ZipFile(source) as archive:body={name:archive.read(name) for name in archive.namelist()}
 meta=json.loads(body['project.json']);project=UUID(meta['projectId'])
 # The same immutable business records entered through the authenticated H5
 # transport; only its transport metadata differs from a desktop-produced ZIP.
 records=[json.loads(row) for row in body['records/project.jsonl'].splitlines()]
 meta.update(source='H5',createdAt=next(row['created_at'] for row in records if row['project_id']==str(project)))
 body['project.json']=json.dumps(meta,ensure_ascii=False).encode()
 previous=tmp_path/'h5-complete-engine.zip'
 with zipfile.ZipFile(previous,'w') as archive:
  for name,value in body.items():archive.writestr(name,value)
 check_append_preserves(project,previous,tmp_path)


def test_interrupted_full_h5_stream_and_hash_failure_preserve_prior_version_before_retry(tmp_path):
 """Real ASGI disconnect events, no phone, COS multipart or live identity."""
 import asyncio
 from starlette.requests import ClientDisconnect
 from yhcpower_platform.cloud_project import CloudProjectRepository,create_cloud_project_router
 project,source=input_only_full(tmp_path);owner=UUID('20000041-817e-4c41-b3e5-1b9916253c41')
 data=source.read_bytes();prior='a'*64
 class Accounts:
  async def authenticate(self,request):raise AssertionError('normal H5 cookie flow expected')
 class Web:
  async def current_user(self,request):
   self.check(request);return {'userId':str(owner)}
  def check(self,request,write=False):
   if request.headers.get('origin')!='https://approved-local.invalid':raise HTTPException(403,'WEB_LOGIN_ORIGIN_REJECTED')
 class Repository(CloudProjectRepository):
  def __init__(self):super().__init__('unused',tmp_path,temporary=object());self.current=prior;self.saved=[]
  async def save(self,user,pid,digest,size,temporary,source='DESKTOP',base=None,**options):
   assert user==owner and pid==project and source=='H5' and options=={'temporary_transfer':True}
   if base!=self.current:raise HTTPException(409,'CLOUD_PROJECT_VERSION_CHANGED')
   body=temporary.read_bytes();assert len(body)==size and hashlib.sha256(body).hexdigest()==digest
   self.saved.append(body);self.current=digest;return {'sha256':digest}
 repo=Repository();app=FastAPI();app.include_router(create_cloud_project_router(Accounts(),repo,Web()))
 headers={'content-type':'application/zip','content-length':str(len(data)),'x-project-sha256':hashlib.sha256(data).hexdigest(),'x-yhcpower-temporary-transfer':'true','if-match':prior,'origin':'https://approved-local.invalid'}
 before={p.name:hashlib.sha256(p.read_bytes()).hexdigest()for p in tmp_path.iterdir()}
 async def interrupted():
  events=[{'type':'http.request','body':data[:len(data)//3],'more_body':True},{'type':'http.disconnect'}];messages=[]
  async def receive():return events.pop(0)
  async def send(message):messages.append(message)
  scope=dict(type='http',asgi={'version':'3.0'},http_version='1.1',method='POST',scheme='https',path='/api/v2/projects/cloud/h5',raw_path=b'/api/v2/projects/cloud/h5',query_string=b'',headers=[(k.encode(),v.encode())for k,v in headers.items()],server=('approved-local.invalid',443),client=('127.0.0.1',1),root_path='')
  with pytest.raises(ClientDisconnect):await app(scope,receive,send)
  assert not any(m.get('type')=='http.response.start' and m.get('status')==200 for m in messages)
 asyncio.run(interrupted())
 assert repo.current==prior and repo.saved==[]
 assert {p.name:hashlib.sha256(p.read_bytes()).hexdigest()for p in tmp_path.iterdir()}==before
 client=TestClient(app)
 bad=client.post('/api/v2/projects/cloud/h5',headers={**headers,'x-project-sha256':'f'*64},content=data)
 assert bad.status_code==422 and repo.current==prior and repo.saved==[]
 assert {p.name:hashlib.sha256(p.read_bytes()).hexdigest()for p in tmp_path.iterdir()}==before
 retry=client.post('/api/v2/projects/cloud/h5',headers=headers,content=data)
 assert retry.status_code==200 and len(repo.saved)==1 and retry.json()['sha256']==repo.current
 import io
 with zipfile.ZipFile(io.BytesIO(repo.saved[0]))as restored,zipfile.ZipFile(source)as original:
  for name in original.namelist():
   if name!='project.json':assert restored.read(name)==original.read(name)
