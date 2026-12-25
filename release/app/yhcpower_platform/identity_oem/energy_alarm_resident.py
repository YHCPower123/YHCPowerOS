"""Persistent staging simulator binding. Explicit enrollment only, no product grants or account writes."""
import hashlib
import hmac
import json
import math
import re
import secrets
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

from .energy_alarm_trial import MINI, ORIGIN, Trial, recipient, require
from .wechat_identity import WechatIdentity

HOME = Path.home()/'.energy-notifications-v1'
KINDS = dict(high='高于上限', low='低于下限', offline='设备离线', missing='点位断采',
             invalid='读数无效', rollback='累计读数回退', interrupt='采集中断')


def mid():
    return str(10**14+secrets.randbelow(9*10**14))


def notice(msg):
    row=msg['row']
    val=row['value']
    return dict(event=row['id'],title='仿真 · '+KINDS[row['kind']],
                grade=('提示','重要','紧急')[row['level']-1],label='仿真点位 '+row['code'],
                reading='未收到有效读数' if val is None else str(val)+' '+row['unit'],
                at=datetime.fromtimestamp(row['at'],timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S'),
                state='ack' if msg.get('ack') else 'ended' if msg.get('closed') else 'new')


def validate(body,now,packs):
    require(isinstance(body,dict) and set(body)=={'seq','epoch','plan','points','state','events','levels','link'})
    require(all(type(body[k]) is int and 0<=body[k]<2**53 for k in ('seq','epoch','plan','points')))
    levels,events=body['levels'],body['events']
    require(type(levels) is list and all(type(i) is int and 1<=i<=3 for i in levels)
            and levels==sorted(set(levels)) and type(events) is list and len(events)<=512)
    if body['state']=='revoke':
        require(not levels and not events and not body['link'])
        return
    require(body['state']=='active' and levels and body['plan'] and 0<body['points']<=packs*100)
    require(body['link']=='' or re.fullmatch('[0-9a-f]{64}',body['link']))
    for e in events:
        require(isinstance(e,dict) and set(e)=={'id','at','kind','level','code','unit','value','limit'}
                and type(e['id']) is int and 0<e['id']<2**53 and type(e['at']) is int and 0<e['at']<=now+60
                and type(e['level']) is int and e['level'] in levels and e['kind'] in KINDS
                and re.fullmatch('[A-Za-z][A-Za-z0-9_-]{0,12}',e['code'])
                and re.fullmatch('[a-zA-Z0-9³/℃%冷热]{0,8}',e['unit'])
                and all(x is None or type(x) in (float,int) and math.isfinite(x) for x in (e['value'],e['limit'])))
    require(len({x['id'] for x in events})==len(events))


class Hub(Trial):
    """One operator-approved device. Serialize state changes; never hold the lock over network I/O."""
    def __init__(self,root=HOME,now=time.time):
        super().__init__(root,now)
        self.path=self.root/'state.json'

    def enroll(self,device,template,until,packs,cap):
        require(re.fullmatch('[0-9a-f]{64}',device) and template and self.now()<until<=self.now()+366*86400
                and packs==1 and cap==2)
        self.root.mkdir(mode=0o700,exist_ok=True)
        with self.lock():
            require(not self.path.exists())
            self.save(dict(device=device,template=template,until=until,packs=packs,cap=cap,seq=0,
                           epoch=-1,pulse=0,attempts=0,credits=0,events=[],messages={},active=False))

    def current(self):
        require(self.path.is_file() and not self.path.is_symlink())
        s=json.loads(self.path.read_bytes())
        require(self.now()<s['until'])
        return s

    def fresh(self,s):
        return s['active'] and 0<=self.now()-s['pulse']<45

    def ready(self,s):
        return s.get('pin') and self.now()<s['expires'] and s['tries']<5 and not s.get('bind')

    def status(self,s):
        if not s['active']:return 'revoked'
        if self.ready(s):return 'waiting'
        if not s.get('bind'):return 'needs_binding'
        if s['credits']:return 'subscribed'
        return s.get('last','paired')

    def update(self,token,body):
        with self.lock():
            s=self.current()
            require(re.fullmatch('[0-9a-f]{64}',token) and
                    hmac.compare_digest(s['device'],hashlib.sha256(token.encode()).hexdigest()))
            now=int(self.now())
            validate(body,now,s['packs'])
            require(body['seq']>s['seq'] and body['epoch']>=s['epoch'])
            active=body['state']=='active'
            if active and s['active'] and body['epoch']==s['epoch']:
                require((body['plan'],body['points'],body['levels'])==(s['plan'],s['points'],s['levels']))
            if not active or (s['active'] and body['plan']!=s['plan']):
                for k in ('bind','openid','union','pin','pair','last','subscription'):
                    s.pop(k,None)
                s.update(credits=0,messages={})
            for k in ('plan','levels','points','events','seq','epoch'):
                s[k]=body[k]
            s.update(active=active,pulse=now)
            if active and not s.get('bind'):
                if body['link'] and body['link']!=s.get('last_link'):
                    s.update(last_link=body['link'],pin=body['link'],tries=0,expires=now+600)
                elif not body['link']:s.pop('pin',None)
            acks=[]
            for msg in s['messages'].values():
                if msg['row'] not in s['events'] or s['epoch']!=msg['epoch']:msg['closed']=True
                if msg.get('ack') and not msg.get('closed'):acks.append(msg['row'])
            self.save(s)
            return dict(seq=s['seq'],epoch=s['epoch'],bound=bool(s.get('bind')),status=self.status(s),
                        credits=s['credits'],acks=acks)

    def inbox(self,who,owner):
        """Existing sent cards only. Browsing never pairs, claims, subscribes or acknowledges."""
        if not self.path.is_file():
            return []
        user=recipient(who,owner)
        with self.lock():
            try:
                s=self.current()
            except PermissionError:
                return []
            if not s['active'] or s.get('bind')!=user:
                return []
            return [dict(kind='alarm',message=k,title=notice(m)['title'],at=m['row']['at'],
                         state=notice(m)['state']) for k,m in s['messages'].items()
                    if m.get('state')=='sent']

    def preflight(self,op,key):
        with self.lock():
            s=self.current()
            if op=='pair':
                require(self.fresh(s) and self.ready(s))
            else:
                require(s['active'] and s.get('bind') and (key in s['messages'] or key==s.get('pair')))

    def phone(self,who,owner,op,key):
        user=recipient(who,owner)
        with self.lock():
            s=self.current()
            if op=='pair':
                require(self.fresh(s) and self.ready(s) and re.fullmatch('[0-9]{8}',key))
                if not hmac.compare_digest(s['pin'],hashlib.sha256(key.encode()).hexdigest()):
                    s['tries']+=1
                    self.save(s)
                    raise PermissionError()
                s.pop('pin')
                s.update(pair=mid(),bind=user,openid=who.open_id,union=who.union_id)
                self.save(s)
                return dict(message=s['pair'],template=s['template'],stage='paired')
            require(s['active'] and user==s.get('bind'))
            message=s['messages'].get(key)
            if op=='subscribe':
                require((message and message['state']=='sent' or key==s.get('pair')) and s['attempts']<s['cap'])
                if s.get('subscription')!=key:
                    s.update(subscription=key,credits=1)
                    self.save(s)
                return dict(notice=notice(message) if message else dict(state='subscribed'))
            require(op in ('confirm','read') and message and message['state']=='sent')
            if op=='confirm' and not message.get('ack'):
                require(not message.get('closed') and message['row'] in s['events'] and s['epoch']==message['epoch'])
                message['ack']=int(self.now())
                self.save(s)
            return dict(notice=notice(message),template=s['template'] if s['attempts']<s['cap']
                        and not s['credits'] and key!=s.get('subscription') else '')

    def reserve(self):
        with self.lock():
            s=self.current()
            if not self.fresh(s) or not s.get('bind') or not s['credits'] or s['attempts']>=s['cap']:return
            seen={m['row']['id'] for m in s['messages'].values()}
            # The only authorized test delivery is the controlled P02 high alarm.
            row=next((e for e in s['events'] if e['id'] not in seen and e['kind']=='high'
                      and e['code']=='P02' and e['unit']=='kWh' and e['level']==2),None)
            if not row:return
            key=mid()
            msg=dict(row=row,epoch=s['epoch'],state='sending',reserved=int(self.now()))
            s['messages'][key]=msg
            s.update(credits=0,attempts=s['attempts']+1,last='sending')
            self.save(s)
            return dict(message=key,who=WechatIdentity(MINI,s['openid'],s['union']),bind=s['bind'])

    def prepare(self,key,who,owner):
        with self.lock():
            s=self.current()
            msg=s['messages'][key]
            require(self.fresh(s) and recipient(who,owner)==s.get('bind') and msg['state']=='sending'
                    and msg['row'] in s['events'] and not msg.get('closed'))
            n=notice(msg)
            return dict(touser=who.open_id,template_id=s['template'],lang='zh_CN',miniprogram_state='trial',
                        page='pages/alarm/index?message='+key,
                        data={'thing1':{'value':n['title']},'thing2':{'value':n['label']},
                              'thing3':{'value':n['grade']},'time4':{'value':n['at']},
                              'thing5':{'value':'仿真联验，请点开确认本条告警'}})

    def finish(self,key,accepted):
        with self.lock():
            s=self.current()
            msg=s['messages'].get(key)
            if msg and msg['state']=='sending':
                msg['state']=s['last']='sent' if accepted else 'uncertain'
                self.save(s)


def mini_launch_hub():
    # Do not spend old subscription credits or touch previous device bindings.
    # As in the original trial, this stays unprovisioned until explicit enrolment.
    return Hub(HOME/'mini-launch')


def resident_router(origin,client,accounts,hub=None,*,mini_owner=None,mini_alarm_allowed=None,existing_collector=None):
    from fastapi import APIRouter, HTTPException, Request
    from starlette.concurrency import run_in_threadpool as run
    require(origin==ORIGIN and client and accounts)
    hub=hub or (mini_launch_hub() if mini_owner is not None else Hub())
    router=APIRouter()

    async def owner_of(who):
        # A new registration cannot inherit an old phone binding or its remaining authorizations.
        return await (mini_owner(who) if mini_owner is not None else accounts.mini_phone_owner(who))

    async def deliver():
        item=await run(hub.reserve)
        if item is None:return False
        accepted=False
        try:
            owner=await owner_of(item['who'])
            if mini_owner is not None:require(mini_alarm_allowed and await mini_alarm_allowed(item['who']))
            payload=await run(hub.prepare,item['message'],item['who'],owner)
            result=await run(client.send_mini_alarm,'/cgi-bin/message/subscribe/send',payload)
            accepted=isinstance(result,dict) and type(result.get('errcode')) is int and result['errcode']==0
        finally:
            await run(hub.finish,item['message'],accepted)
        return accepted

    async def read(request,limit):
        require(request.headers.get('content-type','').split(';')[0].strip()=='application/json'
                and 0<int(request.headers.get('content-length','0'))<=limit)
        body=await request.json()
        require(isinstance(body,dict))
        return body

    @router.post('/api/v2/energy/alarms/collector',include_in_schema=False)
    async def collector(request:Request):
        try:
            m=re.fullmatch(r'Bearer ([0-9a-f]{64})',request.headers.get('authorization',''))
            require(m)
            body=await read(request,131072)
            # Existing isolated simulator continues to sync on its original device
            # credential only. It cannot register a new member, read the new launch
            # inbox, or send through either public channel.
            if existing_collector is not None:
                require(mini_owner is not None and existing_collector.path!=hub.path)
                return await run(existing_collector.update,m[1],body)
            reply=await run(hub.update,m[1],body)
            if reply['credits'] and body['events']:
                await deliver()
            return reply
        except Exception:
            raise HTTPException(403,detail='ALARM_UNAVAILABLE') from None

    @router.post('/api/v2/energy/alarms/mini',include_in_schema=False)
    async def mini(request:Request):
        try:
            body=await read(request,1024)
            require(isinstance(body.get('code'),str) and 1<=len(body['code'])<=256)
            op=body['op']
            if op=='pair':
                require(set(body)=={'code','op','pin'} and re.fullmatch('[0-9]{8}',body['pin']))
                key=body['pin']
            else:
                require(op in ('subscribe','read','confirm') and set(body)=={'code','op','message'}
                        and re.fullmatch('[1-9][0-9]{14,15}',body['message']))
                key=body['message']
            await run(hub.preflight,op,key)
            accounts.throttle('energy-alarm-trial')
            identity=await run(client.mini_program_identity,body['code'])
            owner=await owner_of(identity)
            if op=='subscribe' and mini_owner is not None:require(mini_alarm_allowed and await mini_alarm_allowed(identity))
            answer=await run(hub.phone,identity,owner,op,key)
            if op=='subscribe' and answer['notice']['state']=='subscribed':
                # This version of the experience client says "accepted" only on an accepted first card.
                await deliver()
                with hub.lock():
                    s=hub.current()
                    require(s.get('bind')==recipient(identity,owner) and s.get('last')=='sent')
            return answer
        except Exception as e:
            if getattr(e,'code','')=='MINI_PHONE_LINK_REQUIRED':
                raise HTTPException(403,detail='BINDING_REQUIRED') from None
            raise HTTPException(403,detail='ALARM_UNAVAILABLE') from None
    return router
