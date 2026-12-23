import sqlite3
import unittest
import tempfile
from pathlib import Path
import json
from contextlib import closing
import wechat_lab as wx

class Subscription(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file=Path(tmp.name)/'queue.sqlite3'
        self.db=db=sqlite3.connect(self.file)
        self.addCleanup(db.close)
        for name in ('collector','mapped','alarms','alarm_ops','alarm_notify','alarm_wechat'):
            db.executescript(Path(__file__).with_name(name+'.sql').read_text(encoding='utf8'))
        db.executescript("""pragma trusted_schema=off; pragma foreign_keys=on; pragma journal_mode=wal;
            UPDATE control SET desired=1,status='live';
            INSERT INTO feed_plans(config) VALUES('[]');
            INSERT INTO alarm_grades VALUES('point','a','p',3);""")
        self.add('before')
        db.executescript("""UPDATE wx_scope SET enabled=1,plan=1,epoch=1,points=42;
            INSERT INTO wx_routes VALUES(3,'shift'),(3,'ops'),(1,'lead');""")

    def add(self,token,point='p'):
        with self.db:
            return self.db.execute("""INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
              VALUES(?,'high','a',?,unixepoch(),'{"limit":195,"value":201,"unit":"kW","code":"P01","plan":1}','仿真进线')""",(token,point)).lastrowid

    def test_independent_recipients_ack_one_wins_and_survives_replay(self):
        first=self.add('important')
        other=self.add('normal','q')
        self.assertEqual(wx.dispatch(self.db),3)
        self.assertEqual(wx.dispatch(self.db),0)
        with closing(sqlite3.connect(self.file)) as phone:
            a=wx.inbox(phone,'shift',1)['items']
            self.assertEqual([m['event'] for m in a],[first])
            self.assertEqual(a[0]['level'],3)
            self.assertEqual([m['event'] for m in wx.inbox(phone,'lead',1)['items']],[other])
            with self.assertRaises(PermissionError): wx.confirm(phone,'lead',1,a[0]['id'])
            self.assertEqual(wx.confirm(phone,'shift',1,a[0]['id']),'ack')
            self.assertEqual(wx.confirm(phone,'shift',1,a[0]['id']),'ack')
            self.assertEqual(wx.confirm(phone,'ops',1,wx.inbox(phone,'ops',1)['items'][0]['id']),'ack')
        self.assertEqual(self.db.execute('select count(*) from alarm_actions').fetchone()[0],1)
        self.assertIsNone(self.db.execute('select ended from alarm_events where id=?',(first,)).fetchone()[0])
        self.assertEqual(wx.inbox(self.db,'shift',1)['items'][0]['state'],'ack')
        self.assertEqual(wx.inbox(self.db,'lead',1)['items'][0]['state'],'new')
        import alarm_notify
        self.db.execute("update alarm_notices set body=?", (json.dumps([dict(sound=True,popup=True,seconds=5)]*3),))
        self.assertNotIn(first,[m['id'] for m in alarm_notify.pending(self.db,200)])
        self.assertIn(other,[m['id'] for m in alarm_notify.pending(self.db,200)])

    def test_revoked_scope_and_device_plan_cannot_read_or_ack(self):
        self.add('x')
        wx.dispatch(self.db)
        ref=wx.inbox(self.db,'shift',1)['items'][0]['id']
        for sql in ["UPDATE wx_scope SET enabled=0","UPDATE wx_scope SET epoch=2",
                    "UPDATE wx_grant SET valid_until=1","UPDATE wx_grant SET tier='other'",
                    "UPDATE wx_grant SET packs=0","UPDATE wx_members SET subscribed=0",
                    "DELETE FROM wx_routes","INSERT INTO feed_plans(config) VALUES('[1]')"]:
            with self.subTest(sql=sql):
                with closing(sqlite3.connect(':memory:')) as scoped:
                    self.db.backup(scoped)
                    with scoped: scoped.execute(sql)
                    with self.assertRaises(PermissionError): wx.inbox(scoped,'shift',1)
                    with self.assertRaises(PermissionError): wx.confirm(scoped,'shift',1,ref)

    def test_race_between_phones_and_restart(self):
        from concurrent.futures import ThreadPoolExecutor
        first=self.add('same')
        wx.dispatch(self.db)
        def handle(member):
            with closing(sqlite3.connect(self.file,timeout=2)) as db:
                msg=wx.inbox(db,member,1)['items'][0]
                return wx.confirm(db,member,1,msg['id'])
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(list(pool.map(handle,['ops','shift'])),['ack','ack'])
        self.assertEqual(self.db.execute("select count(*) from alarm_actions where event=?",(first,)).fetchone()[0],1)
        with closing(sqlite3.connect(self.file)) as db:
            self.assertEqual(wx.dispatch(db),0)
            self.assertEqual(wx.inbox(db,'shift',1)['items'][0]['state'],'ack')

    def test_subscription_envelope_scope_and_no_desktop_dependency(self):
        self.assertEqual(self.db.execute('select count(*) from wx_outbox').fetchone()[0],0)
        first=self.add('a')
        self.assertEqual(wx.dispatch(self.db),2)
        mid,raw=self.db.execute("select id,card from wx_outbox where member='shift' and event=?",(first,)).fetchone()
        card=json.loads(raw)
        self.assertEqual(card['touser'],'lab-shift')
        self.assertEqual(card['data']['phrase2']['value'],'紧急')
        self.assertTrue(card['page'].endswith('message='+str(mid)))
        with self.db:self.db.execute('update wx_scope set enabled=0')
        self.add('b')
        self.assertEqual(self.db.execute('select count(*) from wx_outbox').fetchone()[0],2)
        with self.db:self.db.execute('update wx_scope set enabled=1,epoch=2')
        self.assertEqual(wx.inbox(self.db,'shift',2)['items'],[])
        with self.assertRaises(PermissionError):wx.confirm(self.db,'shift',2,mid)

    def test_recovered_during_offline_desktop_ack_and_dropped_consent(self):
        old=self.add('x')
        self.db.execute("update alarm_events set ended=unixepoch() where id=?",(old,))
        self.add('again')
        self.db.execute("update wx_members set subscribed=0 where id='ops'")
        self.db.commit()
        self.assertEqual(wx.dispatch(self.db),1)
        row=wx.inbox(self.db,'shift',1)['items'][0]
        with self.db:self.db.execute("update alarm_events set ended=unixepoch()")
        self.assertEqual(wx.confirm(self.db,'shift',1,row['id']),'ended')
        self.assertEqual(self.db.execute("select count(*) from alarm_actions").fetchone()[0],0)
        fresh=self.add('third')
        wx.dispatch(self.db)
        with self.db:self.db.execute("insert into alarm_actions(event,request,type,actor,body)values(?,'desktop','ack','desk','')",(fresh,))
        self.assertEqual(wx.inbox(self.db,'shift',1)['items'][0]['actor'],'desk')

if __name__=='__main__':unittest.main()
