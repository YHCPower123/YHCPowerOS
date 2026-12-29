"""Run entirely offline. Real desktop/web routes, synthetic WeChat exchange and ledger-free repository."""
import asyncio
import time
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from yhcpower_platform.identity_oem.staging_wechat_login import StagingWechatLogin, ORIGIN, ADMIN_CHALLENGE_PREFIX
from yhcpower_platform.identity_oem.product_web_login import WebLogin, PREFIX
from yhcpower_platform.identity_oem.product_wechat_access import ProductWechatAccess, LOGIN
from yhcpower_platform.identity_oem.wechat_demo import DemoError
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity, WechatIdentityError

MINI='wx0000000000000001'


class Fake:
    scene = None
    def __init__(self):
        self.scans={}
        self.identity=WechatIdentity(MINI,'sim-open','sim-union')
        self.history=[]
        self.drawn=[]
    def mini_program_identity(self,code):
        assert code=='synthetic'
        return self.identity
    def mini_login_qr(self,scene):
        self.drawn.append(scene)
        return 'data:image/png;base64,iVBORw0KGgo='
    def throttle(self,key):pass
    async def authenticate_token(self,token):
        return {'userId':'old','displayName':'test','expiresAt':'later'}
    async def call(self,op,body):
        assert op.startswith('mini-'),op
        self.history.append(op)
        name=op.removeprefix('mini-')
        if name=='web':
            assert 'unionId' not in body and 'tokenHash' in body
            return {'userId':'new'} if 'mini-register-self' in self.history else {}
        if name=='web-check':return {}
        if name=='register-self':return {'state':'registered'}
        key=body['id']
        if name=='start':
            self.scene=key
            self.source=body.get('organization')
            self.scans[key]=dict(proof=body['proof'],state='waiting',web=body['web'])
            return dict(expiresAt=datetime.fromtimestamp(time.time()+300,timezone.utc).isoformat())
        d=self.scans.get(key)
        if not d:return {'state':'expired'}
        if name in ('poll','cancel'):
            if d['proof']!=body['proof']:raise DemoError(401,'WECHAT_LOGIN_SESSION')
            if name=='cancel' or d['state']=='confirmed':self.scans.pop(key)
            return dict(state='used' if name=='cancel' else d['state'])
        assert body['appId']==MINI and 'unionId' not in body
        if name=='identify':
            d.update(state='scanned',who=body['openId'])
            return {'state':'known'}
        if name!='confirm' or d.get('who')!=body['openId'] or d['state']!='scanned':
            raise DemoError(401,'WECHAT_LOGIN_SESSION')
        d.update(state='confirmed')
        return {'state':'confirmed'}
    async def mini_web_session(self,identity,token):
        raise AssertionError('legacy account lookup was used')


def setup():
    f=Fake()
    login=StagingWechatLogin(f,identity=f,mini_product=True)
    app=FastAPI()
    app.include_router(WebLogin(login,f,ORIGIN,mini_exchange=f.mini_program_identity).router())
    app.include_router(ProductWechatAccess(login,'staging',ORIGIN).router(f))
    return f,login,TestClient(app,base_url=ORIGIN,headers={'origin':ORIGIN})


@pytest.mark.parametrize('value',['0b0e9a52-6c1e-4d0a-9f43-2f5cf0d3a001',None,'x',7])
def test_sign_in_of_an_oem_client_names_its_package(value):
    f,login,c=setup()
    reply=c.post(LOGIN+'/start',json={} if value is None else {'organizationId':value})
    assert reply.status_code==200
    assert f.source==(value if isinstance(value,str) and len(value)==36 else None)


@pytest.mark.parametrize('root',[LOGIN,PREFIX])
def test_mini_scan_does_not_login_until_confirmation(root):
    f,login,c=setup()
    reply=c.post(root+'/start',json={}).json()
    assert reply['qrImage'].startswith('data:image/png')
    assert f.scans[f.scene]['web']==(root==PREFIX)
    assert f.scene and len(f.scene)==32
    poll={k:reply[k] for k in ('challengeId','proof')} if root==LOGIN else {}
    assert c.post(root+'/poll',json=poll).json()['state']=='waiting'
    url=PREFIX+'/mini/authorize'
    req=dict(scene=f.scene,code='synthetic',action='identify')
    assert c.post(url,json=req).json()==dict(state='known')
    assert c.post(root+'/poll',json=poll).json()['state']=='scanned'
    assert c.post(url,json=dict(req,openId='wrong')).status_code==422
    assert c.post(url,json=dict(req,action='confirm')).json()==dict(state='confirmed')
    result=c.post(root+'/poll',json=poll).json()
    assert result['state']=='confirmed'
    assert ('token' in result)==(root==LOGIN)
    assert c.post(root+'/poll',json=poll).json()['state']=='expired'
    assert 'mini-register' not in f.history
    with pytest.raises(DemoError):asyncio.run(login.scan(f.scene))
    assert not login._follow_checks


def test_unavailable_or_wrong_identity_is_not_redirected_to_official():
    f,login,c=setup()
    login._draw_ahead=lambda admin:None
    c.post(LOGIN+'/start',json={})
    f.identity=WechatIdentity('other','x',None)
    r=c.post(PREFIX+'/mini/authorize',json=dict(scene=f.scene,code='synthetic',action='identify'))
    assert r.status_code==403
    f.mini_login_qr=lambda _: (_ for _ in ()).throw(WechatIdentityError('unavailable'))
    assert c.post(LOGIN+'/start',json={}).status_code==503
    assert f.history[-1]=='mini-cancel'
    assert not asyncio.run(login.remembered_follow({}))['followQrImage']


def test_the_next_code_is_drawn_ahead_and_used_once():
    f,login,_=setup()
    async def scans():
        first=await login.start()
        await login._drawing[False]
        ahead=login._drawn[False][0]
        assert f.drawn==[first['challengeId'],ahead]
        assert ahead not in f.scans  # Nobody can sign in with it before a sign-in starts with it.
        second=await login.start(web=True)
        assert second['challengeId']==ahead==f.scene
        await login._drawing[False]
        f.mini_login_qr=lambda _: (_ for _ in ()).throw(WechatIdentityError('unavailable'))
        third=await login.start()
        await login._drawing[False]
        assert len({first['challengeId'],ahead,third['challengeId']})==3 and not login._drawn
    asyncio.run(scans())


def test_standalone_mini_registration_explicit_and_one_time():
    f,login,c=setup()
    url=c.post(PREFIX+'/mini/start',json={'code':'synthetic'}).json()['url']
    ticket={'ticket':url.split('#')[1]}
    req=PREFIX+'/mini/session'
    assert c.post(req,json=ticket).json()['state']=='register-required'
    assert f.history==['mini-web']
    assert c.post(req,json=dict(ticket,register=True,link=True)).status_code==422
    assert c.post(req,json=dict(ticket,register=True)).json()['state']=='confirmed'
    assert c.post(req,json=dict(ticket,register=True)).status_code==401
    assert f.history==['mini-web','mini-register-self','mini-web']


def test_inbox_bound_to_registered_user_and_live_membership(monkeypatch):
    from yhcpower_platform.identity_oem.energy_alarm_resident import Hub
    f,login,c=setup()
    async def bound(who):
        assert who.open_id=='sim-open' and who.union_id is None
        return 'current'
    async def inbox(op,auth):
        assert op=='message-read' and auth=={'openId':'sim-open','appId':MINI}
        return {'rows':[{'kind':'account','at':42}], 'channels':{'account':'mini'}, 'serviceBound':False, 'topics':{}}
    login.mini_owner=bound
    f.call=inbox
    monkeypatch.setattr(Hub,'inbox',lambda _,who,owner:[dict(kind='alarm',at=44)] if owner=='current' else [])
    path=PREFIX+'/mini/messages'
    r=c.post(path,json={'code':'synthetic'})
    assert r.status_code==200 and r.headers['cache-control']=='no-store'
    assert [i['kind'] for i in r.json()['rows']]==['alarm','account']
    assert c.post(path,json={'code':'synthetic','userId':'other'}).status_code==422


def test_trial_qr_uses_only_scene_not_login_proof(monkeypatch):
    from yhcpower_platform.identity_oem import wechat_identity as wx
    import json
    class Response:
        def __init__(self):
            from PIL import Image
            import io
            buf=io.BytesIO()
            Image.new("RGB",(360,360)).save(buf,"PNG")
            self.raw=buf.getvalue()
        def open(self,req,timeout):
            assert req.full_url.startswith('https://api.weixin.qq.com/wxa/getwxacodeunlimit?')
            assert json.loads(req.data)==dict(scene='a'*32,page='pages/workspace/index',width=360,
                                              check_path=False,env_version='trial')
            return self
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def read(self,n):return self.raw
    out=Response()
    monkeypatch.setattr(wx,'build_opener',lambda *_:out)
    monkeypatch.setattr(wx,'_request',lambda *args,**kwargs:{'access_token':'test'})
    client=wx.WechatIdentityClient(lambda provider:(MINI,'fixture'))
    assert client.mini_login_qr('a'*32).startswith('data:image/png;base64,')
    out.raw=b'{"errcode":12345}'
    with pytest.raises(WechatIdentityError):client.mini_login_qr('a'*32)
    with pytest.raises(WechatIdentityError):client.mini_login_qr('a'*33)


def test_mini_product_ignores_legacy_ticket_and_never_enters_admin():
    f,login,c=setup()
    assert c.get('/mini-login').text.find('const miniOnly = true;')>=0
    assert c.post(PREFIX+'/mini/authorize',json=dict(scene=ADMIN_CHALLENGE_PREFIX+'0'*24,
                                                     code='synthetic',action='identify')).status_code==403
    assert not f.history


def test_login_does_not_auto_register_a_returning_user_from_union():
    f,login,c=setup()
    async def registered(identity):
        assert identity.open_id=='sim-open' and identity.union_id is None
        return 't'*43
    login.mini_web_session=registered
    url=c.post(PREFIX+'/mini/start',json={'code':'synthetic'}).json()['url']
    assert c.post(PREFIX+'/mini/session',json={'ticket':url.split('#')[1]}).json()=={'state':'confirmed'}
    assert f.history==[]


def test_legacy_sessions_are_not_a_new_registration():
    f,login,c=setup()
    async def no_user(op,body):
        assert op in ('mini-session','mini-web-check')
        return {}
    f.call=no_user
    assert asyncio.run(login.desktop_session('a'*43,None)) is None
    c.cookies.set('__Host-yhcpower-web','b'*43)
    assert c.get(PREFIX+'/session').status_code==401


def test_fresh_launch_has_no_old_alarm_entitlement(tmp_path,monkeypatch):
    from yhcpower_platform.identity_oem import energy_alarm_resident as r
    import hashlib
    root=tmp_path/'old'
    original=r.Hub(root)
    original.enroll(hashlib.sha256(b'x').hexdigest(),'synthetic',time.time()+100,1,2)
    before=original.path.read_bytes()
    monkeypatch.setattr(r,'HOME',root)
    fresh=r.mini_launch_hub()
    assert not fresh.path.exists()
    assert fresh.inbox(WechatIdentity(MINI,'test',None),'new')==[]
    with pytest.raises(PermissionError):fresh.reserve()
    assert original.path.read_bytes()==before

def test_notice_route_binding_replay_and_switch_does_not_grant_login():
    f,login,c=setup()
    from uuid import UUID
    from urllib.parse import urlparse,parse_qs
    posted=[]
    async def owner(who):
        return UUID(int=1)
    async def db(op,args):
        assert 'unionId' not in args and 'code' not in args
        posted.append(op)
        if op=='mini-follow':return {'state':'bound'}
        if op=='mini-destination':return {'serviceId':'service-user'}
        if op=='message-channel':return {'channels':{args['topic']:args['via']}}
        raise AssertionError(op)
    login.mini_owner=owner
    login.repository.call=db
    f.official_account_authorization=lambda url,state:'https://open.weixin.qq.com/connect/oauth2/authorize?state='+state
    f.official_account_identity=lambda code:WechatIdentity('wx0000000000000002','service-user',None)
    f.official_account_follow=lambda who:(True,'sim-union')
    path=PREFIX+'/mini/choice'
    def bind():
        r=c.post(path,json=dict(code='synthetic',action='bind'))
        state=parse_qs(urlparse(r.json()['url']).query)['state'][0]
        return PREFIX+'/mini/notice-callback?state='+state+'&code=synthetic'
    link=bind()
    assert '已核验' in c.get(link).text and posted==['mini-follow']
    assert '已核验' not in c.get(link).text and posted==['mini-follow']
    assert not c.cookies
    req=dict(code='synthetic',action='channel',topic='account',via='service')
    assert c.post(path,json=req).json()['channels']['account']=='service'
    assert c.post(path,json={**req,'via':'both'}).status_code==422
    assert c.post(path,json={**req,'action':'lookup'}).status_code==422
    assert c.post(path,json={**req,'openId':'unexpected'}).status_code==422
    f.official_account_follow=lambda who:(True,'different')
    assert c.post(path,json=req).status_code==409
    assert '未绑定' in c.get(bind()).text
    assert posted.count('mini-follow')==1 and posted.count('message-channel')==1
    f.official_account_follow=lambda who:(False,None)
    assert '请关注' in c.get(bind()).text
    assert not c.cookies and not f.scans

def test_separate_existing_collector_cannot_trigger_new_messages():
    from yhcpower_platform.identity_oem.energy_alarm_resident import resident_router
    from types import SimpleNamespace
    seen=[]
    def update(*args):
        seen.append('old')
        return {'credits':1}
    old=SimpleNamespace(path='previous',update=update)
    new=SimpleNamespace(path='fresh')
    app=FastAPI()
    app.include_router(resident_router(ORIGIN,object(),object(),new,mini_owner=object(),existing_collector=old))
    c=TestClient(app,base_url=ORIGIN)
    path='/api/v2/energy/alarms/collector'
    assert c.post(path,json={'events':[]}).status_code==403 and not seen
    assert c.post(path,headers={'Authorization':'Bearer '+'a'*64},json={'events':[{}]}).status_code==200
    assert seen==['old']
