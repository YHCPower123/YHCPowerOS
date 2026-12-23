"""One synthetic site, one bound phone, one real WeChat subscription delivery.

Staging only. No enrolment, no billing, no service credential in the mini-program.
Trial activation, pulse and teardown are private operator actions, never HTTP.
"""
from contextlib import contextmanager
from datetime import datetime,timedelta,timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
import threading
import time

from .wechat_identity import WechatIdentity

MINI = 'wx0000000000000001'
ORIGIN = 'https://staging.example.com'
ROOT = Path('/tmp/yhc-alarms-084')
FIELDS = ('告警名称:{{thing1.DATA}}\n告警设备:{{thing2.DATA}}\n告警级别:{{thing3.DATA}}\n'
          '发生时间:{{time4.DATA}}\n备注:{{thing5.DATA}}')
_LOCK = threading.RLock()


def require(ok):
    if not ok:
        raise PermissionError('Unavailable')


def approved_template(rows):
    matches=[r for r in rows if r.get('title')=='故障告警通知' and r.get('type')==2
             and r.get('content','').strip()==FIELDS and r.get('priTmplId')]
    if len(matches)!=1:
        raise ValueError('Template mismatch')
    return matches[0]['priTmplId']


def digest(*args):
    return hashlib.sha256(json.dumps(args,separators=(',',':')).encode()).hexdigest()


def recipient(who,owner):
    require(isinstance(who,WechatIdentity) and who.app_id==MINI and who.open_id and owner)
    return digest(who.app_id,who.open_id,str(owner))


def view(s):
    event=s['data']
    return dict(event=event['event'],label='仿真示例进线 · P02',grade='重要',
                title='仿真 · 累计购电高于上限',reading='累计电量越过仿真阈值',
                at=datetime.fromtimestamp(event['started'],timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S'),
                state='ack' if s['state']=='ack' else 'new')


def payload(s,who):
    row=view(s)
    return dict(touser=who.open_id,template_id=s['template'],lang='zh_CN',miniprogram_state='trial',
                page='pages/alarm/index?message='+str(s['id']),
                data={'thing1':{'value':row['title']},'thing2':{'value':row['label']},
                      'thing3':{'value':row['grade']},'time4':{'value':row['at']},
                      'thing5':{'value':'仿真联验，请点开确认本条告警'}})


class Trial:
    def __init__(self,root=ROOT,now=time.time):
        self.root=Path(root)
        self.path=self.root/'round.json'
        self.now=now

    @contextmanager
    def lock(self):
        with _LOCK:
            require(not self.root.is_symlink() and self.root.is_dir())
            if os.name!='nt':
                import fcntl
                info=self.root.stat()
                require(info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o700)
                with self.root.joinpath('lock').open('ab') as f:
                    fcntl.flock(f.fileno(),fcntl.LOCK_EX)
                    yield
            else: # Windows unit tests stay in one process.
                yield

    def save(self,s):
        with tempfile.NamedTemporaryFile('w',dir=self.root,delete=False) as f:
            json.dump(s,f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(f.name,self.path)
        if os.name!='nt':
            fd=os.open(self.root,os.O_RDONLY|os.O_DIRECTORY)
            try:os.fsync(fd)
            finally:os.close(fd)

    def begin(self,mid,pin,event,template):
        require(type(mid) is int and 10**14<=mid<2**53 and re.fullmatch('[0-9]{8}',pin)
                and template and set(event)=={'event','started','plan','point','type','level'}
                and event==dict(event=event['event'],started=event['started'],plan=13,
                                point='P02',type='high',level=2)
                and type(event['event']) is int and event['event']>0 and type(event['started']) is int
                and 0<=self.now()-event['started']<180)
        self.root.mkdir(mode=0o700,exist_ok=True)
        with self.lock():
            if self.path.exists():
                old=json.loads(self.path.read_text())
                require(old['state']=='closed' and old['data']['event']!=event['event']
                        and mid!=old['id'])
            # Salt and slow hash. The operator displays the PIN locally, never in logs.
            self.save(dict(id=mid,code=self.code(mid,pin),fail=0,created=self.now(),
                           data=event,state='waiting',pulse=self.now(),template=template))

    @staticmethod
    def code(mid,pin):
        return hashlib.pbkdf2_hmac('sha256',pin.encode(),str(mid).encode(),200000).hex()

    def current(self,mid=None,live=True):
        require(self.path.is_file())
        s=json.loads(self.path.read_text())
        now=self.now()
        require(s['state']!='closed' and s['created']<=now<s['created']+1200
                and (mid is None or mid==s['id']))
        if live:require(0<=now-s['pulse']<=35)
        return s

    def pulse(self,mid,event):
        with self.lock():
            s=self.current(mid,False)
            require(s['data']==event)
            s['pulse']=self.now()
            self.save(s)
            return s['state']

    def close(self,mid):
        with self.lock():
            s=json.loads(self.path.read_text())
            require(s['id']==mid)
            self.save(dict(id=mid,data={'event':s['data']['event']},state='closed',closed=self.now()))

    def preflight(self,mid):
        with self.lock():
            s=self.current(mid)
            if mid is None:require(s['state']=='waiting' and s['fail']<5)

    def pair(self,who,owner,pin):
        bind=recipient(who,owner)
        with self.lock():
            s=self.current()
            require(s['state']=='waiting' and s['fail']<5 and re.fullmatch('[0-9]{8}',pin))
            if not secrets.compare_digest(s['code'],self.code(s['id'],pin)):
                s['fail']+=1
                self.save(s)
                raise PermissionError('Unavailable')
            s.pop('code')
            s.update(state='paired',bind=bind)
            self.save(s)
            return dict(message=str(s['id']),template=s['template'],stage='paired')

    def act(self,who,owner,mid,op,send):
        bind=recipient(who,owner)
        with self.lock():
            s=self.current(mid)
            require(s.get('bind')==bind and op in ('subscribe','read','confirm'))
            if op=='subscribe':
                require(s['state']=='paired')
                s.update(state='reserved',attempt=self.now())
                self.save(s)
                # A timeout leaves this attempt reserved. Never replay implicitly.
                reply=send('/cgi-bin/message/subscribe/send',payload(s,who))
                require(isinstance(reply,dict) and type(reply.get('errcode')) is int and reply['errcode']==0)
                s.update(state='sent',accepted=self.now())
                self.save(s)
            require(s['state'] in ('sent','ack'))
            if op=='confirm' and s['state']=='sent':
                s.update(state='ack',ack=self.now())
                self.save(s)
            return dict(notice=view(s))


def trial_router(origin,client,accounts,trial=None):
    from fastapi import APIRouter, HTTPException, Request
    from starlette.concurrency import run_in_threadpool
    require(origin==ORIGIN and client and accounts)
    trial=trial or Trial()
    router=APIRouter()

    @router.post('/api/v2/energy/alarms/mini',include_in_schema=False)
    async def alarm(request:Request):
        try:
            require(request.headers.get('content-type','').split(';')[0].strip()=='application/json'
                    and 0<int(request.headers.get('content-length','0'))<=1024)
            body=await request.json()
            require(isinstance(body,dict) and isinstance(body.get('code'),str) and 1<=len(body['code'])<=256)
            op=body['op']
            if op=='pair':
                require(set(body)=={'code','op','pin'} and re.fullmatch('[0-9]{8}',body['pin']))
                mid=None
            else:
                require(op in ('subscribe','confirm','read') and set(body)=={'code','op','message'}
                        and re.fullmatch('[1-9][0-9]{14,15}',body['message']))
                mid=int(body['message'])
            await run_in_threadpool(trial.preflight,mid)
            accounts.throttle('energy-alarm-trial')
            identity=await run_in_threadpool(client.mini_program_identity,body['code'])
            require(identity.app_id==MINI and identity.open_id)
            owner=await accounts.mini_phone_owner(identity)
            if op=='pair':
                return await run_in_threadpool(trial.pair,identity,owner,body['pin'])
            return await run_in_threadpool(trial.act,identity,owner,mid,op,client.send_mini_alarm)
        except Exception as e:
            if getattr(e,'code','')=='MINI_PHONE_LINK_REQUIRED':
                raise HTTPException(403,detail='BINDING_REQUIRED') from None
            raise HTTPException(403,detail='ALARM_UNAVAILABLE') from None

    return router
