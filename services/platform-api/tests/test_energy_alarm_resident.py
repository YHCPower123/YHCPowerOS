import unittest,time,tempfile,hashlib,threading
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity
from yhcpower_platform.identity_oem.energy_alarm_resident import Hub,MINI,ORIGIN

class HubTests(unittest.TestCase):
    def setUp(self):
        w=tempfile.TemporaryDirectory();self.addCleanup(w.cleanup)
        self.p=Path(w.name)/'private';self.now=int(time.time())
        self.device='a'*64
        self.hub=Hub(self.p,lambda:self.now)
        self.hub.enroll(hashlib.sha256(self.device.encode()).hexdigest(),'sample',self.now+86400,1,2)
        self.me=WechatIdentity(MINI,'test-user',None)
        self.body=dict(epoch=1,plan=1,points=42,levels=[2],events=[],seq=0,link='',
                       state='active')
        self.sent=[]
    def sync(self,**kw):
        self.body['seq']+=1
        return self.hub.update(self.device,{**self.body,**kw})
    def event(self,i=7):
        return {'id':i,'at':self.now,'level':2,'kind':'high','code':'P02','unit':'kWh','value':123.5,'limit':1}
    def bind(self):
        self.sync(link=hashlib.sha256(b'12345678').hexdigest())
        self.msg=self.hub.phone(self.me,'owner','pair','12345678')['message']
        self.hub.phone(self.me,'owner','subscribe',self.msg)
    def test_scope_authorization_and_closed(self):
        self.assertRaises(PermissionError,self.hub.update,'b'*64,self.body)
        self.assertRaises(PermissionError,self.sync,points=101)
        self.assertRaises(PermissionError,self.sync,events=[dict(self.event(),location='private')])
        self.bind()
        for who,owner in [(self.me,'x'),(WechatIdentity(MINI,'other',None),'owner')]:
            self.assertRaises(PermissionError,self.hub.phone,who,owner,'confirm',self.msg)
        self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','pair','12345678')
        self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','confirm',self.msg)
        self.sync(epoch=2,state='revoke',events=[],levels=[])
        self.assertRaises(PermissionError,self.sync)
        self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','read',self.msg)
    def test_restart_and_confirmation(self):
        self.bind()
        item=self.event()
        self.body['events']=[item]
        self.sync()
        self.hub=Hub(self.p,lambda:self.now)
        def claim(_):return self.hub.reserve()
        with ThreadPoolExecutor(6) as t:claimed=[x for x in t.map(claim,range(6)) if x]
        self.assertEqual(len(claimed),1)
        q=claimed[0]
        mid=q['message']
        self.hub.finish(mid,True)
        self.assertIn('P02',self.hub.phone(self.me,'owner','read',mid)['notice']['label'])
        for _ in range(2):self.assertEqual(self.hub.phone(self.me,'owner','confirm',mid)['notice']['state'],'ack')
        self.assertEqual(self.sync()['acks'],[item])
        self.hub=Hub(self.p,lambda:self.now)
        self.assertEqual(self.sync()['acks'],[item])
        self.assertIsNone(self.hub.reserve())
        self.hub.phone(self.me,'owner','subscribe',mid)
        self.hub.phone(self.me,'owner','subscribe',mid)
        self.sync(events=[self.event(8)])
        q=self.hub.reserve()
        self.assertIsNotNone(q)
        self.assertEqual(self.hub.reserve(),None)
        self.hub.finish(q['message'],False)
        self.sync(events=[self.event(8)])
        self.assertIsNone(self.hub.reserve())
        self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','confirm',q['message'])
    def test_expire_stale_epoch_and_replay(self):
        self.bind()
        self.sync(events=[self.event()])
        self.assertRaises(PermissionError,self.hub.update,self.device,dict(self.body))
        self.now+=60
        self.assertIsNone(self.hub.reserve())
        self.now+=86400
        self.assertRaises(PermissionError,self.sync)

    def test_router(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from yhcpower_platform.identity_oem.energy_alarm_resident import resident_router
        calls=[]
        class Stub:
            def mini_program_identity(_,code):return self.me
            def throttle(_,name):pass
            async def mini_phone_owner(_,identity):return 'owner'
            def send_mini_alarm(_,path,payload):
                calls.append(payload)
                return {'errcode':0}
        api=FastAPI()
        api.include_router(resident_router(ORIGIN,Stub(),Stub(),self.hub))
        root='/api/v2/energy/alarms/'
        with TestClient(api) as c:
            def device(**kw):
                self.body.update(kw)
                self.body['seq']+=1
                return c.post(root+'collector',json=self.body,headers={'Authorization':'Bearer '+self.device}).json()
            def mobile(op,**kw):
                return c.post(root+'mini',json=dict(op=op,code='test-code',**kw)).json()
            self.assertEqual(c.post(root+'collector',json=self.body).status_code,403)
            self.assertEqual(device(link=hashlib.sha256(b'12345678').hexdigest(),events=[self.event()])['status'],'waiting')
            msg=mobile('pair',pin='12345678')['message']
            self.assertFalse(calls)
            self.assertIn('notice',mobile('subscribe',message=msg))
            one=calls[0]['page'].split('=')[1]
            self.assertEqual(mobile('read',message=one)['notice']['state'],'new')
            self.assertEqual(mobile('confirm',message=one)['notice']['state'],'ack')
            self.assertEqual(device()['acks'],self.body['events'])
            device(events=[])
            self.assertEqual(len(calls),1)
            self.assertEqual(mobile('subscribe',message=one)['notice']['state'],'ack')
            device(events=[self.event(8)])
            device()
            self.assertEqual(len(calls),2)
            two=calls[1]['page'].split('=')[1]
            self.assertFalse(mobile('confirm',message=two)['template'])
            self.assertNotIn('notice',mobile('subscribe',message=two))
            device(events=[self.event(9)])
            self.assertEqual(len(calls),2)
    def test_code_lockout_revoke_and_owner_change(self):
        h=hashlib.sha256(b'12345678').hexdigest()
        self.sync(link=h)
        for i in range(5):
            self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','pair','12345679')
        self.sync(link=h)
        self.assertRaises(PermissionError,self.hub.phone,self.me,'owner','pair','12345678')
        self.sync(link=hashlib.sha256(b'22345678').hexdigest())
        msg=self.hub.phone(self.me,'owner','pair','22345678')['message']
        self.hub.phone(self.me,'owner','subscribe',msg)
        self.sync(events=[self.event()])
        q=self.hub.reserve()
        self.assertRaises(PermissionError,self.hub.prepare,q['message'],self.me,'other')
        self.sync(state='revoke',levels=[],events=[])
        self.assertIsNone(self.hub.reserve())
