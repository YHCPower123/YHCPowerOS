"""Existing project relay lifecycle. No real notification or object-delete adapter."""
from .database import connect as pooled_connect
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from hashlib import sha256
import json
import re
import os
from pathlib import Path
from uuid import UUID
import asyncpg
from .temporary_purge import enabled as purge_enabled
from .project_retention import BJT, validate_claim, recipient, notice_payload, dispatch_outcome, retry_allowed

def record(row):
    return dict(owner=str(row['owner_user_id']),project=str(row['local_project_id']),version=str(row['version_id']),
        sha256=row['package_sha256'],created_at=timestamp(row['created_at']),expires_at=timestamp(row['expires_at']),
        status=row['status'],visual_sha256=row.get('visual_sha256'))

def timestamp(value):
    return datetime.fromisoformat(value) if isinstance(value,str) else value

class MockNoticeChannel:
    """Deterministic local test transport; never owns a network client."""
    def __init__(self,outcome='accepted'):
        if outcome not in ('accepted','lost-response','rejected'):raise ValueError('MOCK_OUTCOME_INVALID')
        self.outcome=outcome;self.calls=[]
    async def send(self,identity,payload,key):
        self.calls.append(dict(key=key,payload=payload,app_id=identity.get('app_id')))
        return dict(accepted=self.outcome!='rejected',response_received=self.outcome!='lost-response')

class TemporaryRelay:
    def __init__(self,url,*,sandbox=False,acceptance_users=(),bindings=None,channel=None):
        self.url=url;self.sandbox=sandbox;self.acceptance_users={UUID(str(v)) for v in acceptance_users}
        self.bindings=bindings;self.channel=channel or MockNoticeChannel()
        if not isinstance(self.channel,MockNoticeChannel):raise ValueError('REAL_NOTICE_CHANNEL_DISABLED')
    @classmethod
    def configured(cls,url,*,sandbox=False,acceptance_users=()):
        accepted={UUID(str(value)) for value in acceptance_users}
        file=os.getenv('YHCPOWER_TEMPORARY_MOCK_BINDINGS_FILE');pin=os.getenv('YHCPOWER_TEMPORARY_MOCK_BINDINGS_SHA256')
        bindings=None
        if file or pin:
            if not sandbox or not file or not pin or not re.fullmatch('[a-f0-9]{64}',pin):raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
            path=Path(file);info=path.lstat()
            if path.is_symlink() or getattr(info,'st_file_attributes',0)&0x400 or not path.is_file():raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
            with path.open('rb') as stream:data=stream.read(65537)
            if len(data)>65536 or sha256(data).hexdigest()!=pin:raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
            value=json.loads(data)
            if value.get('format')!='YHC_TEMPORARY_NOTICE_MOCK_BINDINGS_V1' or value.get('synthetic') is not True or not isinstance(value.get('users'),dict):raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
            for owner,rows in value['users'].items():
                if UUID(owner) not in accepted or not isinstance(rows,list) or len(rows)>8:raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
                for row in rows:
                    if set(row)!={'kind','app_id','openid','verified','authorized'} or row['kind'] not in ('MINI_PROGRAM','OFFICIAL_ACCOUNT') or not isinstance(row['openid'],str) or not row['openid'].startswith('mock_') or len(row['openid'])>128 or type(row['verified']) is not bool or type(row['authorized']) is not bool:raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
            async def bindings(owner):return value['users'].get(str(owner),[])
        outcome=os.getenv('YHCPOWER_TEMPORARY_MOCK_OUTCOME','accepted')
        if outcome!='accepted' and not sandbox:raise ValueError('TEMPORARY_MOCK_PROFILE_INVALID')
        return cls(url,sandbox=sandbox,acceptance_users=accepted,bindings=bindings,channel=MockNoticeChannel(outcome))
    @asynccontextmanager
    async def connection(self):
        db=await pooled_connect(self.url,timeout=5)
        try:yield db
        finally:await db.close()
    async def server_now(self,db):
        return await db.fetchval('SELECT clock_timestamp()')
    async def clock(self):
        async with self.connection() as db:return await self.server_now(db)
    async def recover_pending_dispatches(self):
        if not self.sandbox or not self.acceptance_users:return
        async with self.connection() as db:
            await db.execute("UPDATE public.cloud_temporary_notice SET state='UNKNOWN',updated_at=now() WHERE state='DISPATCHING' AND owner_user_id=ANY($1::uuid[])",list(self.acceptance_users))
    async def heads(self,owner,db=None):
        if db is None:
            async with self.connection() as db:return await self.heads(owner,db)
        return json.loads(await db.fetchval('SELECT public.cloud_project_temporary_heads($1)',owner))
    async def state(self,owner):
        async with self.connection() as db:
            now=await self.server_now(db);rows=await self.heads(owner,db)
            terms=json.loads(await db.fetchval('SELECT public.cloud_project_terms($1)',owner))
            active={row['version_id']:row for row in rows}
            events=await db.fetch("SELECT e.version_id,e.notice_id FROM public.cloud_temporary_notice_event e JOIN public.cloud_temporary_notice n USING(notice_id) WHERE n.owner_user_id=$1 AND n.state='INAPP' AND e.version_id=ANY($2::uuid[])",owner,[UUID(v) for v in active]) if active else []
            groups={}
            for event in events:groups.setdefault(str(event['notice_id']),[]).append(record(active[str(event['version_id'])]))
            days=await db.fetchval('SELECT days_before FROM public.cloud_temporary_message_settings')
            inapp=[]
            for notice,versions in list(groups.items())[:10]:
                payload=notice_payload(versions,now,days_before=days)
                if payload:inapp.append({'noticeId':notice,**payload})
            return dict(serverTime=now.isoformat(),retentionDays=terms['keepDays'],temporaryRelayEnabled=True,
                temporaryNotices=inapp,
                temporaryProjects=[dict(projectId=row['local_project_id'],versionId=row['version_id'],sha256=row['package_sha256'],
                    expiresAt=timestamp(row['expires_at']).isoformat(),status='EXPIRED' if row['status']=='ACTIVE' and timestamp(row['expires_at'])<=now else row['status'],
                    visualSha256=row.get('visual_sha256'),source=row.get('source')) for row in rows])
    async def acknowledge(self,owner,project,version,proof,*,visual_exists=None,visual_snapshot=None):
        async with self.connection() as db:
            async with db.transaction():
                await db.execute('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',f'project-visual:{owner}:{project}')
                await db.execute("SELECT pg_advisory_xact_lock(hashtextextended('cloud-project:' || $1::text,0))",str(owner))
                # Hash/parse outside the transaction; only recheck the immutable
                # file identity under the same visual lock used by its writer.
                if visual_snapshot is not None:visual_snapshot.verify(proof.get('visual_sha256'))
                elif visual_exists is not None and visual_exists():raise ValueError('TEMPORARY_VISUAL_REOPEN_VERIFICATION_REQUIRED')
                raw=await db.fetchval('SELECT public.cloud_project_temporary_head($1,$2)',owner,project)
                head=json.loads(raw) if raw else None
                if head is None or head['version_id']!=str(version):raise ValueError('TEMPORARY_SAVED_VERSION_CHANGED')
                row=await db.fetchrow('SELECT * FROM public.cloud_temporary_version WHERE version_id=$1 AND owner_user_id=$2 FOR UPDATE',version,owner)
                current=record(dict(row));body={**proof,'owner':str(owner),'project':str(project),'version':str(version)}
                digest=sha256(json.dumps(body,sort_keys=True,separators=(',',':')).encode()).hexdigest()
                if row['status']=='ACKED':
                    if row['receipt_sha256']!=digest:raise ValueError('TEMPORARY_SAVED_VERSION_CHANGED')
                    return {'status':'ACKED','versionId':str(version),'sha256':row['package_sha256']}
                validate_claim(current,body,await self.server_now(db))
                await db.execute("UPDATE public.cloud_temporary_version SET status='ACKED',receipt_sha256=$2,claimed_at=now() WHERE version_id=$1",version,digest)
                return {'status':'ACKED','versionId':str(version),'sha256':row['package_sha256']}
    async def visual_revision(self,owner,project,digest,*,db=None):
        if db is None:
            async with self.connection() as connection:
                async with connection.transaction():
                    await connection.execute('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',f'project-visual:{owner}:{project}')
                    return await self.visual_revision(owner,project,digest,db=connection)
        await db.execute("SELECT pg_advisory_xact_lock(hashtextextended('cloud-project:' || $1::text,0))",str(owner))
        heads=await self.heads(owner,db)
        for row in heads:
            if row['local_project_id']==str(project) and row['status']=='ACTIVE':
                await db.execute("UPDATE public.cloud_temporary_version SET visual_sha256=$2 WHERE version_id=$1 AND status='ACTIVE'",UUID(row['version_id']),digest)
    def acceptance(self,owner):
        if not self.sandbox or owner not in self.acceptance_users:raise ValueError('TEMPORARY_ACCEPTANCE_ACCOUNT_REQUIRED')
    async def settings(self):
        async with self.connection() as db:
            row=dict(await db.fetchrow('SELECT enabled,days_before,sending_app_id,template_id FROM public.cloud_temporary_message_settings'))
        return {**row,'realSendingEnabled':False,'physicalCleanupEnabled':purge_enabled(),'sandbox':self.sandbox,'mockBindingProfileConfigured':self.bindings is not None}
    async def configure(self,actor,*,enabled,days_before,sending_app_id,template_id):
        if type(enabled) is not bool or type(days_before) is not int or not 1<=days_before<=7:
            raise ValueError('TEMPORARY_MESSAGE_RULE_INVALID')
        if sending_app_id and not re.fullmatch(r'wx[0-9a-f]{16}',sending_app_id) or template_id and not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',template_id):
            raise ValueError('TEMPORARY_MESSAGE_TEMPLATE_INVALID')
        async with self.connection() as db:
            async with db.transaction():
                await db.execute('UPDATE public.cloud_temporary_message_settings SET enabled=$1,days_before=$2,sending_app_id=$3,template_id=$4,updated_at=now(),updated_by=$5',enabled,days_before,sending_app_id,template_id,actor)
                await db.execute("INSERT INTO public.cloud_temporary_message_audit(actor_id,action) VALUES($1,'MESSAGE_RULE_UPDATED')",actor)
        return await self.settings()
    async def queue(self,owner):
        self.acceptance(owner)
        async with self.connection() as db:
            async with db.transaction():
                await db.execute("SELECT pg_advisory_xact_lock(hashtextextended('cloud-project:' || $1::text,0))",str(owner))
                settings=await db.fetchrow('SELECT * FROM public.cloud_temporary_message_settings')
                if not settings['enabled']:return None
                now=await self.server_now(db);heads=await self.heads(owner,db)
                due=[row for row in heads if row['status']=='ACTIVE' and now<timestamp(row['expires_at'])<=now+timedelta(days=settings['days_before'])]
                if not due:return None
                date=now.astimezone(BJT).date()
                existing=await db.fetchrow('SELECT * FROM public.cloud_temporary_notice WHERE owner_user_id=$1 AND beijing_date=$2 FOR UPDATE',owner,date)
                if existing and existing['state']!='PREPARED':return str(existing['notice_id'])
                unassigned=[]
                for row in due:
                    assigned=await db.fetchval('SELECT notice_id FROM public.cloud_temporary_notice_event WHERE version_id=$1',UUID(row['version_id']))
                    if assigned is None or existing and assigned==existing['notice_id']:unassigned.append(row)
                if not unassigned:return None
                payload=notice_payload([record(row) for row in unassigned],now,days_before=settings['days_before'])
                if existing:
                    notice=existing['notice_id'];await db.execute('UPDATE public.cloud_temporary_notice SET payload=$2,updated_at=now() WHERE notice_id=$1',notice,json.dumps(payload))
                else:
                    notice=await db.fetchval("INSERT INTO public.cloud_temporary_notice(owner_user_id,beijing_date,payload,state) VALUES($1,$2,$3,'PREPARED') RETURNING notice_id",owner,date,json.dumps(payload))
                for row in unassigned:
                    await db.execute('INSERT INTO public.cloud_temporary_notice_event VALUES($1,$2) ON CONFLICT(version_id) DO NOTHING',UUID(row['version_id']),notice)
                return str(notice)
    async def dispatch(self,owner,notice,*,retry=False,_rollovers=0):
        self.acceptance(owner);notice=UUID(str(notice))
        async with self.connection() as db:
            async with db.transaction():
                await db.execute("SELECT pg_advisory_xact_lock(hashtextextended('cloud-project:' || $1::text,0))",str(owner))
                row=await db.fetchrow('SELECT * FROM public.cloud_temporary_notice WHERE notice_id=$1 AND owner_user_id=$2 FOR UPDATE',notice,owner)
                if row is None:raise ValueError('TEMPORARY_NOTICE_NOT_FOUND')
                if row['state']!='PREPARED' and not(retry and retry_allowed(row['state'],row['attempts'])):return {'noticeId':str(notice),'state':row['state']}
                day=(await self.server_now(db)).astimezone(BJT).date()
                today=await db.fetchrow('SELECT * FROM public.cloud_temporary_notice WHERE owner_user_id=$1 AND beijing_date=$2 FOR UPDATE',owner,day)
                if today and today['notice_id']!=notice:
                    if today['state'] not in ('PREPARED','FAILED_BEFORE_ACCEPTANCE'):return {'noticeId':str(notice),'state':'DEFERRED_DAILY_LIMIT'}
                    notice=today['notice_id'];row=today
                elif row['beijing_date']!=day:
                    await db.execute('UPDATE public.cloud_temporary_notice SET beijing_date=$2 WHERE notice_id=$1',notice,day)
                donors=await db.fetch("SELECT notice_id FROM public.cloud_temporary_notice WHERE owner_user_id=$1 AND notice_id<>$2 AND state='PREPARED' FOR UPDATE",owner,notice)
                for donor in donors:
                    await db.execute('UPDATE public.cloud_temporary_notice_event SET notice_id=$2 WHERE notice_id=$1',donor['notice_id'],notice)
                    await db.execute("UPDATE public.cloud_temporary_notice SET state='CANCELED',updated_at=now() WHERE notice_id=$1",donor['notice_id'])
                if row['state']!='PREPARED' and not(retry and retry_allowed(row['state'],row['attempts'])):return {'noticeId':str(notice),'state':row['state']}
                settings=await db.fetchrow('SELECT * FROM public.cloud_temporary_message_settings')
                now=await self.server_now(db);heads=await self.heads(owner,db)
                events=await db.fetch('SELECT version_id FROM public.cloud_temporary_notice_event WHERE notice_id=$1',notice)
                ids={str(event['version_id']) for event in events}
                active=[record(v) for v in heads if v['version_id'] in ids]
                payload=notice_payload(active,now,days_before=settings['days_before']) if settings['enabled'] else None
                if not payload:
                    await db.execute("UPDATE public.cloud_temporary_notice SET state='CANCELED',updated_at=now() WHERE notice_id=$1",notice)
                    return {'noticeId':str(notice),'state':'CANCELED'}
                await db.execute('INSERT INTO public.cloud_temporary_notice_day VALUES($1,$2,$3) ON CONFLICT(owner_user_id,beijing_date) DO NOTHING',owner,day,notice)
                occupied=await db.fetchval('SELECT notice_id FROM public.cloud_temporary_notice_day WHERE owner_user_id=$1 AND beijing_date=$2',owner,day)
                if occupied!=notice:return {'noticeId':str(notice),'state':'DEFERRED_DAILY_LIMIT'}
                await db.execute("UPDATE public.cloud_temporary_notice SET state='DISPATCHING',attempts=attempts+1,payload=$2,updated_at=now() WHERE notice_id=$1",notice,json.dumps(payload))
        # No database/write lock spans the replaceable channel. A crash leaves a
        # durable uncertain dispatch; it is never eligible for automatic retry.
        try:
            bindings=await self.bindings(owner) if self.bindings else []
            identity=recipient(bindings,settings['sending_app_id']) if settings['template_id'] else {'channel':'INAPP'}
            # Membership/recipient lookup never spans a project write lock.
            # Recheck the exact event versions immediately before the mock send.
            async with self.connection() as db:
                async with db.transaction():
                    await db.execute("SELECT pg_advisory_xact_lock(hashtextextended('cloud-project:' || $1::text,0))",str(owner))
                    current=await db.fetchrow('SELECT * FROM public.cloud_temporary_message_settings')
                    heads=await self.heads(owner,db);now=await self.server_now(db)
                    rollover=now.astimezone(BJT).date()!=day
                    payload=notice_payload([record(v) for v in heads if v['version_id'] in ids],now,days_before=current['days_before']) if current['enabled'] else None
                    if not payload:
                        await db.execute("UPDATE public.cloud_temporary_notice SET state='CANCELED',updated_at=now() WHERE notice_id=$1 AND state='DISPATCHING'",notice)
                        return {'noticeId':str(notice),'state':'CANCELED'}
                    if rollover:
                        # Read a fresh wall clock after the lock, not transaction
                        # start time. No channel was called; re-coalesce unlocked.
                        await db.execute("UPDATE public.cloud_temporary_notice SET state='PREPARED',attempts=greatest(attempts-1,0),updated_at=now() WHERE notice_id=$1 AND state='DISPATCHING'",notice)
                    if current['sending_app_id']!=settings['sending_app_id'] or current['template_id']!=settings['template_id']:
                        identity={'channel':'INAPP'}
                    await db.execute('UPDATE public.cloud_temporary_notice SET payload=$2 WHERE notice_id=$1',notice,json.dumps(payload))
            if rollover:
                if _rollovers>=2:return {'noticeId':str(notice),'state':'PREPARED'}
                return await self.dispatch(owner,notice,retry=retry,_rollovers=_rollovers+1)
            if identity['channel']=='INAPP':state='INAPP'
            else:state=dispatch_outcome(**await self.channel.send(identity,payload,str(notice)))
        except Exception:state='UNKNOWN'
        async with self.connection() as db:
            async with db.transaction():
                await db.execute("UPDATE public.cloud_temporary_notice SET state=$2,channel=$3,sending_app_id=$4,updated_at=now() WHERE notice_id=$1 AND state='DISPATCHING'",notice,state,identity.get('channel','INAPP') if 'identity' in locals() else 'INAPP',identity.get('app_id') if 'identity' in locals() else None)
                await db.execute("INSERT INTO public.cloud_temporary_message_audit(action,notice_id) VALUES('MOCK_NOTICE_ATTEMPT',$1)",notice)
        return {'noticeId':str(notice),'state':state}
    async def notices(self,owner=None):
        async with self.connection() as db:
            rows=await db.fetch('SELECT notice_id,owner_user_id,state,attempts,channel,payload,created_at FROM public.cloud_temporary_notice WHERE ($1::uuid IS NULL OR owner_user_id=$1) ORDER BY created_at DESC LIMIT 100',owner)
        return [dict(noticeId=str(row['notice_id']),ownerHash=sha256(str(row['owner_user_id']).encode()).hexdigest()[:12],state=row['state'],attempts=row['attempts'],channel=row['channel'],payload=json.loads(row['payload']),createdAt=row['created_at'].isoformat()) for row in rows]
