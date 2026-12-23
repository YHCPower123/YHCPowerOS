"""The mini program's message choices over HTTP. Synthetic identities, no WeChat call."""
import pytest
from test_mini_product_entry import setup, PREFIX
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity

P=PREFIX+'/mini'


@pytest.fixture
def scene():
    f,login,c=setup()
    f.owner='demo'
    f.channels=dict(account='mini',project='mini',article='mini',alarm='mini')
    f.service,f.allowed,f.follow='verified-service',[],(True,'sim-union')
    f.official_account_follow=lambda who:f.follow
    f.official_account_identity=lambda code:WechatIdentity('wx0000000000000002','verified-service',None)
    f.official_account_authorization=lambda callback,state:'https://open.weixin.qq.com/?'+callback+'#'+state
    async def bound(who):return f.owner
    async def db(op,args):
        assert args['openId']=='sim-open'
        if op=='mini-destination':return dict(channels=f.channels,serviceId=f.service)
        if op=='mini-follow':f.service=args['serviceId'];return {}
        if op=='message-channel':f.channels[args['topic']]=args['via']
        elif op=='message-consent':f.allowed+=args['templates']
        elif op=='message-unbind':
            f.service=None
            f.channels={k:'mini' if v=='service' else v for k,v in f.channels.items()}
        elif op!='message-read':raise AssertionError(op)
        return dict(channels=f.channels,serviceBound=f.service is not None,topics={},rows=[dict(kind='account',title='充值已到账',at=1)])
    login.mini_owner=bound
    f.call=db
    f.client=c
    f.choice=lambda action,**kw:c.post(P+'/choice',json=dict(code='synthetic',action=action,**kw))
    f.read=lambda:c.post(P+'/messages',json={'code':'synthetic'}).json()
    return f


def test_channel_choice_and_wechat_permission_are_separate(scene):
    f=scene
    assert f.read()['rows'][0]['title']=='充值已到账'
    assert f.choice('channel',topic='account',via='off').json()['channels']['account']=='off'
    assert f.allowed==[]
    assert f.choice('consent',templates=['template-1','template-2']).json()=={'state':'allowed'}
    assert f.allowed==['template-1','template-2']
    for bad in (dict(templates=[]),dict(templates=['x'*200]),dict(templates=['template']*4),dict(),dict(templates=['template-1'],topic='account')):
        assert f.choice('consent',**bad).status_code==422
    assert f.choice('channel',topic='reply',via='mini').status_code==422
    assert f.choice('channel',topic='account',via='mini',openId='other').status_code==422


def test_service_account_needs_the_same_person_to_still_follow(scene):
    f=scene
    assert f.choice('channel',topic='account',via='service').json()['channels']['account']=='service'
    f.follow=(True,'someone-else')
    assert f.choice('channel',topic='project',via='service').json()['detail']=='MINI_SAME_WECHAT_UNAVAILABLE'
    f.follow=(False,None)
    assert f.choice('channel',topic='project',via='service').json()['detail']=='MINI_FOLLOW_REQUIRED'
    assert f.read()['channels']['account']=='mini' and not f.read()['serviceBound']


def test_following_is_confirmed_by_the_two_live_identities(scene):
    f=scene
    f.service=None
    url=f.choice('bind').json()['url']
    assert P+'/notice-callback' in url
    state=url.rsplit('#')[-1]
    assert '已核验本人关注' in f.client.get(P+'/notice-callback',params=dict(state=state,code='c')).text and f.service=='verified-service'
    f.service=None
    assert '未完成' in f.client.get(P+'/notice-callback',params=dict(state=state,code='c')).text and f.service is None
    assert f.choice('unbind').json()=={'state':'unbound'}
