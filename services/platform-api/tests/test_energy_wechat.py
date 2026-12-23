"""No WeChat calls. Use verified synthetic identities and the real simulator mailbox."""
import sqlite3
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
from yhcpower_platform.identity_oem.wechat_identity import WechatIdentity
from yhcpower_platform.identity_oem.energy_wechat import MiniAlarmService

lab=Path(__file__).resolve().parents[3]/'scripts'/'energy-lab'
sys.path.insert(0,str(lab))
import wechat_lab as mobile

class TestMiniAlarm(unittest.TestCase):
    def setUp(self):
        db=self.db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for part in ('collector','mapped','alarms','alarm_ops','alarm_notify','alarm_wechat'):
            db.executescript((lab/(part+'.sql')).read_text(encoding='utf8'))
        db.executescript("""UPDATE control SET desired=1,status='live';
        INSERT INTO feed_plans(config) VALUES('[]');
        UPDATE wx_scope SET enabled=1,epoch=1,plan=1,points=42;
        INSERT INTO wx_routes VALUES(1,'ops'),(1,'lead');
        INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
        VALUES('new','high','A','p',unixepoch(),'{"value":201,"limit":195,"unit":"kW"}','仿真进线');""")
        mobile.dispatch(db)
        self.ref=str(db.execute("SELECT id FROM wx_outbox WHERE member='ops'").fetchone()[0])
        self.exchange=Mock(side_effect=lambda user:WechatIdentity("lab-app","lab-"+user,None))
        self.optin=Mock()
        def apply(identity,mid,op):
            actor=identity.open_id.removeprefix('lab-')
            def read():
                return next((x for x in mobile.inbox(db,actor,1)['items'] if x['id']==mid),None)
            if not read():
                raise PermissionError()
            if op=='confirm':
                mobile.confirm(db,actor,1,mid)
            if op=='subscribe':
                self.optin(actor)
            return read()
        self.service=MiniAlarmService('lab-app','lab-incident-v1',self.exchange,apply)
    def call(self,op,user='ops',**extra):
        return self.service.receive(dict(code=user,message=self.ref,op=op,**extra))
    def test_confirm_bound_and_replay(self):
        self.assertEqual(self.call('read')['notice']['state'],'new')
        self.call('subscribe')
        self.optin.assert_called_once_with('ops')
        self.assertEqual(self.call('confirm')['notice']['state'],'ack')
        self.assertEqual(self.call('confirm')['notice']['actor'],'运维员')
        self.assertEqual(self.db.execute("select count(*) from alarm_actions").fetchone()[0],1)
    def test_wrong_app_user_stale_and_rejected(self):
        with self.assertRaises(PermissionError): self.call('confirm','lead')
        with self.assertRaises(PermissionError): self.call('confirm',actor='lead')
        self.exchange.side_effect=lambda _:WechatIdentity("other","lab-ops",None)
        with self.assertRaises(PermissionError): self.call('read')
        self.exchange.side_effect=lambda _:WechatIdentity("lab-app","lab-ops",None)
        with self.db:self.db.execute("update wx_grant set packs=0")
        with self.assertRaises(PermissionError): self.call('confirm')
        self.assertEqual(self.db.execute("select count(*) from alarm_actions").fetchone()[0],0)
    def test_approved_template_send_no_retry_on_unknown(self):
        ident=WechatIdentity("lab-app","lab-ops",None)
        def active(who,mid):
            return dict(self.call('read')['notice'],app='lab-app',recipient='lab-ops',id=int(self.ref))
        sender=Mock(return_value={'errcode':0})
        self.service.deliver_claimed(ident,int(self.ref),active,sender)
        path,card=sender.call_args.args
        self.assertEqual(path,'/cgi-bin/message/subscribe/send')
        with self.assertRaises(PermissionError):
            self.service.deliver_claimed(WechatIdentity('lab-app','lab-lead',None),int(self.ref),active,sender)
        with self.assertRaises(PermissionError):
            self.service.deliver_claimed(ident,int(self.ref)+1,active,sender)
        sender.assert_called_once()
        import json
        self.assertEqual(card,json.loads(self.db.execute('select card from wx_outbox where id=?',(int(self.ref),)).fetchone()[0]))
        self.assertEqual(card['touser'],'lab-ops')
        self.assertEqual(card['page'],'pages/alarm/index?message='+self.ref)
        self.assertEqual(card['data']['thing1']['value'],'仿真进线')
        sender=Mock(return_value={})
        with self.assertRaises(RuntimeError): self.service.deliver_claimed(ident,int(self.ref),active,sender)
        sender.assert_called_once()
        with self.assertRaises(PermissionError):
            self.service.deliver_claimed(ident,int(self.ref),lambda *_:None,sender)
        sender.assert_called_once()
if __name__=='__main__': unittest.main()
