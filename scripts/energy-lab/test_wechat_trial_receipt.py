import sqlite3, time, unittest
from pathlib import Path
from wechat_trial_receipt import pending, consume
from alarm_notify import pending as desktop_pending, delivered
from wechat_lab import dispatch

class SimulatedTrial(unittest.TestCase):
    def setUp(self):
        db=self.db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for schema in ('collector','mapped','alarms','alarm_ops','alarm_notify','alarm_wechat'):
            db.executescript(Path(__file__).with_name(schema+'.sql').read_text(encoding='utf8'))
        db.executescript("""UPDATE control SET desired=1,status='live',heartbeat=unixepoch();
        INSERT INTO feed_plans(id,config) VALUES(13,'[]');
        INSERT INTO alarm_grades VALUES('point','lab','p2',2);
        UPDATE wx_scope SET enabled=1,plan=13,epoch=1,points=42;
        INSERT INTO wx_routes VALUES(2,'shift');
        UPDATE alarm_notices SET body='[{},{"sound":false,"popup":true,"seconds":300},{}]';
        INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
        VALUES ('evt','high','lab','p2',unixepoch(),'{"code":"P02","unit":"kWh","plan":13,"deviceName":"仿真示例进线","pointName":"累计购电","limit":1,"value":154.2}','仿真示例进线 累计购电 P02');""")
        dispatch(db)
        self.msg=123456789012345
        self.record=pending(db,1)
        self.ack={'message':self.msg,'event':self.record['event'],'state':'ack'}

    def test_only_valid_ack_stops_repeat(self):
        db=self.db
        stamp=int(time.time())
        row=desktop_pending(db,stamp)[0]
        delivered(db,row,stamp,True,False)
        for ack in [dict(self.ack,state='sent'),dict(self.ack,message=111),dict(self.ack,event=dict(self.ack['event'],plan=12))]:
            self.assertRaises(PermissionError,consume,db,self.msg,self.record,ack)
        self.assertEqual([r['id'] for r in desktop_pending(db,stamp+301)],[1])
        self.assertTrue(consume(db,self.msg,self.record,self.ack))
        self.assertEqual(desktop_pending(db,stamp+301,True),[])
        self.assertFalse(consume(db,self.msg,self.record,self.ack))
        self.assertEqual(db.execute("select count(*) from alarm_actions").fetchone(),(1,))
        self.assertEqual(db.execute("select ended from alarm_events").fetchone(),(None,))
    def test_revoked_and_expired_alert(self):
        for sql in ['update wx_scope set enabled=0','update alarm_events set ended=unixepoch()',
                    'update control set desired=0','update wx_scope set epoch=5']:
            with self.subTest(sql=sql):
                self.db.execute(sql)
                self.db.commit()
                self.assertRaises(PermissionError,consume,self.db,self.msg,self.record,self.ack)
                self.assertEqual(self.db.execute("select count(*) from alarm_actions").fetchone(),(0,))
                self.db.execute("update alarm_events set ended=null")
                self.db.execute("update wx_scope set enabled=1,epoch=1")
                self.db.execute("update control set desired=1")
                self.db.commit()
if __name__=='__main__':unittest.main()
