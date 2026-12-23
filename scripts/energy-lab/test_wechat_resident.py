import unittest,sqlite3,time,tempfile
from pathlib import Path
import wechat_resident as w
import wechat_lab
import alarm_notify

class RealReceipt(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.db=db=sqlite3.connect(Path(tmp.name)/'sim.sqlite3')
        self.addCleanup(db.close)
        for schema in ('collector','mapped','alarms','alarm_ops','alarm_notify','alarm_wechat'):
            db.executescript(Path(__file__).with_name(schema+'.sql').read_text('utf8'))
        w.install(db)
        db.executescript("""UPDATE control SET desired=1,status='live',heartbeat=unixepoch();
        INSERT INTO feed_plans(id,config) VALUES(13,'[]');
        INSERT INTO alarm_grades VALUES('point','lab','p2',2);
        UPDATE wx_scope SET enabled=1,plan=13,epoch=1,points=42;
        INSERT INTO wx_routes VALUES(2,'phone');
        UPDATE alarm_notices SET body='[{},{"sound":false,"popup":true,"seconds":30},{}]';
        INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
        VALUES ('evt','high','lab','p2',unixepoch(),'{"code":"P02","unit":"kWh","plan":13,"deviceName":"private","pointName":"private","limit":1,"value":154.2}','private');""")
    def test_one_ack_and_uncertain(self):
        db=self.db
        self.assertEqual(wechat_lab.dispatch(db),0)
        b=w.snapshot(db)
        self.assertNotIn('private',str(b))
        self.assertEqual(b['levels'],[2])
        def proof(s):return dict(seq=s['seq'],epoch=s['epoch'],status='sent',bound=True,credits=0,acks=s['events'])
        self.assertEqual(w.apply(db,b,{**proof(b),'acks':[]}),0)
        self.assertEqual(len(alarm_notify.pending(db,int(time.time())+100)),1)
        b=w.snapshot(db)
        self.assertEqual(w.apply(db,b,proof(b)),1)
        self.assertEqual(w.apply(db,b,proof(b)),0)
        self.assertEqual(alarm_notify.pending(db,int(time.time())+100),[])
        self.assertEqual(db.execute("select ended from alarm_events").fetchone(),(None,))
    def test_wrong_point_and_disabled(self):
        b=w.snapshot(self.db)
        ack=dict(seq=b['seq'],epoch=b['epoch'],status='sent',bound=True,credits=0,acks=[dict(b['events'][0],id=3)])
        self.assertRaises(ValueError,w.apply,self.db,b,ack)
        self.db.execute('update wx_scope set epoch=2,enabled=0');self.db.commit()
        self.assertEqual(w.apply(self.db,b,dict(ack,acks=b['events'])),0)
        s=w.snapshot(self.db)
        self.assertEqual(s['events'],[])
        self.assertEqual(s['state'],'revoke')
        self.assertEqual(self.db.execute('select count(*) from alarm_actions').fetchone(),(0,))

    def test_network_wait_does_not_lock_sampling_and_old_reply_is_ignored(self):
        from unittest.mock import patch
        from threading import Thread,Event
        db=self.db
        db.execute('pragma journal_mode=WAL')
        file=db.execute('pragma database_list').fetchone()[2]
        post_started=Event()
        unlock=Event()
        stop=Event()
        done=Event()
        def send(token,body):
            post_started.set()
            unlock.wait(5)
            return dict(seq=body['seq'],epoch=body['epoch'],status='sent',bound=True,credits=0,acks=body['events'])
        def worker():
            from contextlib import closing
            with closing(sqlite3.connect(file,timeout=.5)) as side:
                side.execute('pragma trusted_schema=OFF')
                side.set_trace_callback(lambda sql: done.set() if sql.upper().startswith('COMMIT') and unlock.is_set() else None)
                w.cycle(side,Path(file).parent,stop)
        with patch.object(w,'device',return_value='stub'),patch.object(w,'post',side_effect=send):
            thread=Thread(target=worker,daemon=True)
            thread.start()
            try:
                self.assertTrue(post_started.wait(3))
                db.execute('PRAGMA busy_timeout=150')
                with db:
                    db.execute('BEGIN IMMEDIATE')
                    db.execute('update control set total=total+1')
                    db.execute('update wx_scope set epoch=epoch+1,enabled=0')
                unlock.set()
                self.assertTrue(done.wait(3))
                self.assertEqual(db.execute('select count(*) from alarm_actions').fetchone()[0],0)
                self.assertEqual(db.execute('select dirty from wx_resident').fetchone()[0],1)
            finally:
                unlock.set();stop.set();thread.join(3)
            self.assertFalse(thread.is_alive())
        revoke=w.snapshot(db)
        self.assertEqual(revoke['state'],'revoke')
        self.assertEqual(w.apply(db,revoke,dict(seq=revoke['seq'],epoch=revoke['epoch'],status='revoked',bound=False,credits=0,acks=[])),0)
        self.assertEqual(db.execute('select dirty,bound from wx_resident').fetchone(),(0,0))
    def test_reconnect_does_not_multiply_outbox(self):
        db=self.db
        first=w.snapshot(db)
        w.install(db)
        after=w.snapshot(db)
        proof=lambda b:dict(seq=b['seq'],epoch=b['epoch'],status='sent',bound=True,credits=0,acks=b['events'])
        self.assertEqual(first['events'],after['events'])
        self.assertEqual(w.apply(db,first,proof(first)),0)
        self.assertEqual(w.apply(db,after,proof(after)),1)
        self.assertEqual(w.snapshot(db)['events'],[])
        self.assertEqual(db.execute("select count(*) from wx_outbox where member='phone'").fetchone()[0],1)

    def answer(self, b, ack=False):
        return dict(seq=b['seq'],epoch=b['epoch'],status='sent',bound=True,credits=0,
                    acks=b['events'] if ack else [])

    def prior_delivery(self):
        now=int(time.time())
        b=w.snapshot(self.db)
        w.apply(self.db,b,self.answer(b))
        with self.db:
            self.db.execute("update alarm_notices set body=json_set(body,'$[1].sound',1)")
        row,=alarm_notify.pending(self.db,now)
        self.assertTrue(row['popup'] and row['sound'])
        alarm_notify.delivered(self.db,row,now,True,True)
        return now

    def test_phone_repeat_ack_in_flight_1239(self):
        # Last toast :22. Phone accepted :37. Next due :52. Commit :55.
        t=self.prior_delivery()
        b=w.snapshot(self.db)
        self.assertEqual(alarm_notify.pending(self.db,t+30),[])
        self.assertEqual(w.apply(self.db,b,self.answer(b,True)),1)
        self.assertEqual(alarm_notify.pending(self.db,t+60,visible=True),[])
        self.assertEqual(self.db.execute('select popups,sounds from alarm_delivery').fetchone(),(1,1))

    def test_phone_repeat_needs_post_due_fresh_reply(self):
        t=self.prior_delivery()
        def audit(sec,elapsed=0):
            b=w.snapshot(self.db)
            w.apply(self.db,b,self.answer(b),started=(t+sec,time.monotonic()-elapsed))
        audit(29)
        self.assertFalse(alarm_notify.pending(self.db,t+30))
        audit(30,9)
        self.assertFalse(alarm_notify.pending(self.db,t+39))
        audit(39)
        row,=alarm_notify.pending(self.db,t+39)
        self.assertTrue(row['popup'] and row['sound'])
        self.assertFalse(alarm_notify.pending(self.db,t+42))
        w.install(self.db)
        self.assertFalse(alarm_notify.pending(self.db,t+39))
        audit(40)
        w.snapshot(self.db)
        self.assertFalse(alarm_notify.pending(self.db,t+40))

    def test_only_a_bound_routed_repeat_waits(self):
        t=self.prior_delivery()
        with self.db:
            self.db.execute("update wx_resident set phase='offline'")
        self.assertFalse(alarm_notify.pending(self.db,t+30))
        with self.db:
            self.db.execute('update wx_scope set enabled=0,epoch=epoch+1')
        row,=alarm_notify.pending(self.db,t+30)
        self.assertTrue(row['popup'] and row['sound'])
        self.assertTrue(alarm_notify.confirm(self.db,row['id'],'local'))
        self.assertFalse(alarm_notify.pending(self.db,t+60))

    def test_hot_poll_does_not_sleep_eight_seconds_after_error(self):
        from unittest.mock import patch
        self.prior_delivery()
        waits=[]
        class Stop:
            def is_set(self):return len(waits)>=3
            def wait(self,n):waits.append(n)
        def deliver(key,b):
            if len(waits)==1:raise TimeoutError()
            return self.answer(b,len(waits)==2)
        with patch.object(w,'device',return_value='stub'),patch.object(w,'post',side_effect=deliver):
            w.cycle(self.db,Path('.'),Stop())
        self.assertTrue(0<waits[0]<=1 and 0<waits[1]<=1,waits)
        self.assertEqual(self.db.execute("select count(*) from alarm_actions").fetchone()[0],1)

    def test_ack_during_layout_never_opens_a_window(self):
        from unittest.mock import Mock
        db=self.db
        t=self.prior_delivery()
        with db:db.execute("update alarm_delivery set popup_at=popup_at-31")
        b=w.snapshot(db)
        w.apply(db,b,self.answer(b),started=(t,time.monotonic()))
        row,=alarm_notify.pending(db,t)
        toast=Mock(editing=False,db=db)
        def confirm():
            ack=w.snapshot(db)
            w.apply(db,ack,self.answer(ack,True))
        toast.position.side_effect=confirm
        self.assertIsNone(alarm_notify.Toast.show(toast,row,1))
        toast.hide.assert_called_once()
        toast.win.deiconify.assert_not_called()
        self.assertFalse(alarm_notify.pending(db,t+31))

    def test_timeout_is_bounded_and_payload_is_not_replayed(self):
        from unittest.mock import Mock,patch
        import json
        t=self.prior_delivery()
        waits=[]
        class Stop:
            def is_set(self):return len(waits)>=3
            def wait(self,n):waits.append(n)
        first,second=Mock(),Mock()
        first.getresponse.side_effect=TimeoutError()
        def response():
            b=json.loads(second.request.call_args.args[2])
            r=Mock(status=200)
            r.read.return_value=json.dumps(self.answer(b,len(waits)==2)).encode()
            return r
        second.getresponse.side_effect=response
        with patch.object(w,'device',return_value='stub'),patch.object(w.http.client,'HTTPSConnection',side_effect=[first,second]) as factory:
            w.cycle(self.db,Path('.'),Stop())
        self.assertEqual(factory.call_count,2)
        self.assertEqual(first.request.call_count,1)
        self.assertEqual(second.request.call_count,2)
        first.close.assert_called_once()
        second.close.assert_called_once()
        seqs=[json.loads(c.args[2])['seq'] for c in first.request.call_args_list+second.request.call_args_list]
        self.assertEqual(seqs,[2,3,4])
        self.assertEqual(self.db.execute("select phase,acks from wx_sync_timing order by seq").fetchall(),
                         [('timeout',0),('ok',0),('ok',1)])
        self.assertFalse(alarm_notify.pending(self.db,t+30))

    def test_repeated_checks_do_not_suppress_other_channels(self):
        db=self.db
        t=self.prior_delivery()
        with db:
            db.execute("update alarm_delivery set sound_at=NULL")
            db.execute("insert into alarm_events(token,kind,device,point,started,detail,label) values('local','high','lab','local',unixepoch(),'{}','local')")
            db.execute("update alarm_notices set body=json_set(body,'$[0].seconds',30,'$[0].popup',1,'$[0].sound',0)")
        out={r['id']:r for r in alarm_notify.pending(db,t+30)}
        self.assertFalse(out[1]['popup'])
        self.assertTrue(out[1]['sound'])
        self.assertTrue(out[2]['popup'])
        alarm_notify.delivered(db,out[2],t+30,True,False)
        out={r['id']:r for r in alarm_notify.pending(db,t+60)}
        self.assertTrue(out[2]['popup'])
