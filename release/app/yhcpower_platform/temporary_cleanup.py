"""Bounded sandbox preview; no unlink, rename, release flag or lifecycle update.

It describes the lifecycle of single versions and never deletes. Ended projects are deleted by temporary_purge,
where the database knows every remaining reference to a package.
"""
from hashlib import sha256
import json
from pathlib import Path
import stat
from uuid import UUID
from starlette.concurrency import run_in_threadpool
from .project_retention import aware,SHA,BJT

def cleanup_policy(row,head,now):
 now=aware(now)
 try:
  created,expires=aware(row['created_at']),aware(row['expires_at'])
  if expires<=created or row['status'] not in ('ACTIVE','EXPIRED','ACKED','KEPT') or not SHA.fullmatch(row['package_sha256']):return 'INVALID_LIFECYCLE'
  if row['status']=='ACKED':
   claimed=aware(row['claimed_at'])
   if not created<=claimed<expires or claimed>now or not SHA.fullmatch(row.get('receipt_sha256') or ''):return 'INVALID_LIFECYCLE'
  elif row.get('claimed_at') is not None or row.get('receipt_sha256') is not None:return 'INVALID_LIFECYCLE'
  if not head or any(str(row.get(key))!=str(head.get(key)) for key in ('owner_user_id','local_project_id','version_id','package_sha256','visual_sha256')):return 'SUPERSEDED'
  if row['status']=='KEPT':return 'KEPT'
  if row['cleanup_state']!='RETAINED':return 'ALREADY_MARKED'
  if row['status']=='ACKED':return 'ACKED'
  if now>=expires:return 'EXPIRED'
  return 'NOT_DUE' if row['status']=='ACTIVE' else 'INVALID_LIFECYCLE'
 except (KeyError,TypeError,ValueError):return 'INVALID_LIFECYCLE'

def fingerprint(value):
 return sha256(json.dumps(value,sort_keys=True,separators=(',',':'),default=str).encode()).hexdigest()

def object_metadata(root,owner,digest):
 try:
  root=Path(root).absolute();folder=root/str(owner)
  for parent in (folder,*folder.parents):
   info=parent.lstat()
   if not stat.S_ISDIR(info.st_mode) or getattr(info,'st_file_attributes',0)&0x400:raise OSError('redirect')
  info=(folder/(digest+'.zip')).lstat()
  if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or getattr(info,'st_file_attributes',0)&0x400 or not 0<info.st_size<=512*1024*1024:raise OSError('unsafe')
  return {'objectAction':'KEEP_UNVERIFIED_REFERENCES','objectBytes':info.st_size,'contentHashVerified':False}
 except (OSError,ValueError):return {'objectAction':'KEEP_UNSAFE_OR_MISSING','objectBytes':None,'contentHashVerified':False}

class TemporaryCleanupPreview:
 def __init__(self,relay,repository):self.relay=relay;self.repository=repository
 async def snapshot(self,owner,versions):
  async with self.relay.connection() as db:
   # Metadata only. No row/advisory write lock survives filesystem inspection.
   async with db.transaction(isolation='repeatable_read',readonly=True):
    now=await self.relay.server_now(db)
    rows=await db.fetch('SELECT * FROM public.cloud_temporary_version WHERE owner_user_id=$1 AND version_id=ANY($2::uuid[])',owner,versions,timeout=10)
    result={}
    for item in rows:
     row=dict(item)
     raw=await db.fetchval('SELECT public.cloud_project_temporary_head($1,$2)',owner,row['local_project_id'],timeout=10)
     result[row['version_id']]=(row,json.loads(raw) if raw else None)
    return now,result
 async def inspect(self,owner,versions,*,dry_run=True):
  if dry_run is not True:raise ValueError('PHYSICAL_CLEANUP_DISABLED')
  if not isinstance(owner,UUID):raise ValueError('TEMPORARY_CLEANUP_SCOPE_INVALID')
  self.relay.acceptance(owner)
  if not isinstance(versions,list) or not 1<=len(versions)<=20 or any(not isinstance(v,UUID) for v in versions) or len(set(versions))!=len(versions):raise ValueError('TEMPORARY_CLEANUP_SCOPE_INVALID')
  _,before=await self.snapshot(owner,versions)
  objects={}
  for version,(row,_) in before.items():
   if str(row['owner_user_id'])!=str(owner) or not SHA.fullmatch(row['package_sha256']):continue
   objects[version]=await run_in_threadpool(object_metadata,self.repository.root,owner,row['package_sha256'])
  now,after=await self.snapshot(owner,versions);now=aware(now)
  records=[]
  for version in versions:
   old,new=before.get(version),after.get(version)
   policy='UNKNOWN_OR_FOREIGN' if old is None or new is None else 'CHANGED_DURING_PREVIEW' if fingerprint(old)!=fingerprint(new) else cleanup_policy(*new,now)
   record={'versionId':str(version),'policy':policy,**objects.get(version,{'objectAction':'KEEP','objectBytes':None,'contentHashVerified':False})}
   if policy in ('UNKNOWN_OR_FOREIGN','CHANGED_DURING_PREVIEW'):record.update(objectAction='KEEP',objectBytes=None)
   records.append(record)
  return {'dryRun':True,'physicalCleanupEnabled':False,'releaseReady':False,'serverTime':now.isoformat(),'beijingTime':now.astimezone(BJT).isoformat(),
    'auditKey':fingerprint({'owner':str(owner),'records':records}),'records':records}
