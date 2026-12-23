"""Synthetic local notifications. No speakers, interactive windows or real devices."""
import json
from pathlib import Path
import sqlite3
import unittest

import alarm_notify as notify


class Delivery(unittest.TestCase):
    def setUp(self):
        self.db = db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for sql in ('collector','mapped','alarms','alarm_ops','alarm_notify'):
            db.executescript(Path(__file__).with_name(sql+'.sql').read_text(encoding='utf8'))
        db.execute("UPDATE control SET desired=1,heartbeat=100,status='live'")
        self.rules = [dict(sound=False,popup=True,seconds=0),dict(sound=True,popup=False,seconds=30),
                      dict(sound=True,popup=True,seconds=5)]
        self.configure()
        self.add('high','p')
        self.add('offline','')
        self.add('interrupt','')

    def configure(self):
        with self.db:
            self.db.execute('UPDATE alarm_notices SET body=?',(json.dumps(self.rules),))

    def add(self,kind,point,at=100):
        with self.db:
            return self.db.execute("INSERT INTO alarm_events(token,kind,device,point,started,detail,label) VALUES(?,?,'d',?,?,'{}','sim')",
                                   (kind+point,kind,point,at)).lastrowid

    def due(self,t):
        return [(x['id'],x['popup'],x['sound']) for x in notify.pending(self.db,t)]

    def test_priority_intervals_restart_and_ack(self):
        self.assertEqual(self.due(100),[(3,True,True),(2,False,True),(1,True,False)])
        for row in notify.pending(self.db,100):
            notify.delivered(self.db,row,100,row['popup'],row['sound'])
        self.assertEqual(self.due(104),[])
        self.assertEqual(self.due(105),[(3,True,True)])
        self.assertTrue(notify.confirm(self.db,3,'Agent'))
        self.assertFalse(notify.confirm(self.db,3,'Agent'))
        self.assertEqual(self.due(130),[(2,False,True)])
        self.assertEqual(self.db.execute('select count(*) from alarm_actions').fetchone()[0],1)
        self.assertEqual(self.db.execute('select count(*) from alarm_events where ended is null').fetchone()[0],3)

    def test_external_ack_recovery_stop_and_new_event(self):
        with self.db:
            self.db.execute("insert into alarm_actions(event,request,type,actor,body) values(1,'test','ack','A','')")
            self.db.execute("update alarm_events set ended=120,reason='normal' where id=2")
        self.assertFalse(notify.confirm(self.db,2,'Agent'))
        self.assertFalse(notify.confirm(self.db,3,'  '))
        self.add('offline','',121)
        self.assertEqual(self.due(121),[(3,True,True),(4,False,True)])
        with self.db:
            self.db.execute('update control set desired=0')
        self.assertEqual(self.due(122),[])

    def test_changed_policy_disabled_and_independent_retries(self):
        x=notify.pending(self.db,100)[0]
        notify.delivered(self.db,x,100,True,False)
        self.assertEqual(self.due(101)[0],(3,False,True))
        self.rules[2]['sound']=False
        self.rules[2]['seconds']=60
        self.rules[0]['popup']=False
        self.configure()
        self.assertEqual(self.due(105),[(2,False,True)])
        self.assertEqual(self.due(163),[(3,True,False),(2,False,True)])

    def test_stalled_collector_opens_once_without_fake_backfill(self):
        with self.db:
            self.db.execute("update alarm_events set ended=101,reason='normal'")
        notify.watchdog(self.db,129)
        self.assertEqual(self.due(129),[])
        notify.watchdog(self.db,130)
        notify.watchdog(self.db,133)
        self.assertEqual(self.due(133),[(4,True,True)])
        self.assertEqual(self.db.execute('select started from alarm_events where id=4').fetchone()[0],130)
        with self.db:
            self.db.execute("update control set heartbeat=134")
        notify.watchdog(self.db,134)
        self.assertEqual(self.due(134),[])
