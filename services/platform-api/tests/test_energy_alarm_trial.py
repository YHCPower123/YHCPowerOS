"""No credentials, network, or local customer state."""
import unittest, threading, tempfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity
from yhcpower_platform.identity_oem.energy_alarm_trial import Trial, MINI, approved_template

class TrialTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=1800000000
        self.root=Path(tmp.name)/'trial'
        self.trial=Trial(self.root,lambda:self.now)
        self.who=WechatIdentity(MINI,'test-one',None)
        self.sent=[]
        self.event={'event':333,'started':self.now-20,'plan':13,'point':'P02','type':'high','level':2}
        self.msg=987654321011111
        self.trial.begin(self.msg,'12345678',self.event,'example')
    def send(self,path,payload):
        self.assertEqual(path,'/cgi-bin/message/subscribe/send')
        self.sent.append(payload)
        return {'errcode':0}
    def runop(self,op,who=None,owner='bound',mid=None,send=None):
        return self.trial.act(who or self.who,owner,mid or self.msg,op,send or self.send)
    def pair(self):
        return self.trial.pair(self.who,'bound','12345678')
    def test_exact_template(self):
        template=dict(title='故障告警通知',type=2,priTmplId='example',
            content='告警名称:{{thing1.DATA}}\n告警设备:{{thing2.DATA}}\n告警级别:{{thing3.DATA}}\n发生时间:{{time4.DATA}}\n备注:{{thing5.DATA}}\n')
        self.assertEqual(approved_template([template]),'example')
        for bad in ([],[dict(template,content='')],[dict(template,type=3)],[template,template]):
            with self.assertRaises(ValueError):approved_template(bad)
    def test_approval_and_one_send(self):
        self.assertRaises(PermissionError,self.runop,'subscribe')
        self.assertRaises(PermissionError,self.trial.pair,self.who,'bound','00000000')
        self.assertRaises(PermissionError,self.trial.pair,self.who,None,'12345678')
        self.assertEqual(self.pair()['message'],str(self.msg))
        self.assertRaises(PermissionError,self.runop,'confirm')
        self.assertEqual(self.sent,[])
        def attempt(_):
            try:return self.runop('subscribe')['notice']['state']
            except PermissionError:return 'denied'
        with ThreadPoolExecutor(4) as ex:
            results=list(ex.map(attempt,range(6)))
        self.assertIn('new',results)
        self.assertEqual(len(self.sent),1)
        payload=self.sent[0]
        self.assertEqual(payload['miniprogram_state'],'trial')
        self.assertEqual(payload['page'],'pages/alarm/index?message='+str(self.msg))
        self.assertEqual(set(payload['data']),{'thing1','thing2','thing3','time4','thing5'})
        self.assertIn('仿真',payload['data']['thing1']['value'])
        self.assertEqual(self.runop('read')['notice']['state'],'new')
        for other in (dict(owner='other'),dict(who=WechatIdentity('other','test-one',None)),
                      dict(who=WechatIdentity(MINI,'other',None)),dict(mid=self.msg+1)):
            self.assertRaises(PermissionError,self.runop,'confirm',**other)
        self.assertEqual(self.trial.pulse(self.msg,self.event),'sent')
        self.assertEqual(self.runop('confirm')['notice']['state'],'ack')
        self.assertEqual(self.runop('confirm')['notice']['state'],'ack')
        self.assertEqual(self.trial.pulse(self.msg,self.event),'ack')
        self.trial.close(self.msg)
        self.assertRaises(PermissionError,self.runop,'read')
    def test_stale_expired_changed_unknown_delivery(self):
        self.pair()
        self.now+=41
        self.assertRaises(PermissionError,self.runop,'subscribe')
        self.assertRaises(PermissionError,self.trial.pulse,self.msg,dict(self.event,event=334))
        self.trial.pulse(self.msg,self.event)
        def timeout(path,body):self.sent.append(body);raise TimeoutError()
        self.assertRaises(TimeoutError,self.runop,'subscribe',send=timeout)
        self.assertRaises(PermissionError,self.runop,'subscribe')
        self.assertEqual(len(self.sent),1)
        self.assertEqual(self.trial.pulse(self.msg,self.event),'reserved')
        self.now+=1201
        self.assertRaises(PermissionError,self.trial.pulse,self.msg,self.event)
    def test_rejection_and_lockout(self):
        for _ in range(5):
            self.assertRaises(PermissionError,self.trial.pair,self.who,'bound','87654321')
        self.assertRaises(PermissionError,self.pair)
        self.assertEqual(self.sent,[])
    def test_real_route_auth_binding_and_receipt(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from yhcpower_platform.identity_oem.energy_alarm_trial import trial_router,ORIGIN
        from types import SimpleNamespace
        calls=[]
        async def owner(who):return 'bound' if who==self.who else None
        def exchange(code):
            calls.append(code)
            if code!='lab':raise PermissionError()
            return self.who
        client=SimpleNamespace(mini_program_identity=exchange,send_mini_alarm=self.send)
        accounts=SimpleNamespace(mini_phone_owner=owner,throttle=lambda key:None)
        self.assertRaises(PermissionError,trial_router,'https://yhcpower.com',client,accounts)
        app=FastAPI()
        app.include_router(trial_router(ORIGIN,client,accounts,self.trial))
        with TestClient(app) as c:
            def post(op,**params):
                return c.post('/api/v2/energy/alarms/mini',json=dict(op=op,code='lab',**params))
            self.assertEqual(post('send',user='x').status_code,403)
            self.assertEqual(calls,[])
            self.assertEqual(post('pair',pin='12345678').json()['stage'],'paired')
            self.assertEqual(post('pair',pin='12345678').status_code,403)
            m=dict(message=str(self.msg))
            self.assertEqual(post('subscribe',**m).status_code,200)
            self.assertEqual(post('read',**m).json()['notice']['state'],'new')
            self.assertEqual(post('confirm',**m).json()['notice']['state'],'ack')
            self.trial.close(self.msg)
            self.assertEqual(post('read',**m).status_code,403)
            self.assertEqual(len(self.sent),1)
if __name__=='__main__':unittest.main()
