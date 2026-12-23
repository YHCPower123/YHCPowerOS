"""Local collector rules, driven by committed samples (no real peers)."""
import json
from pathlib import Path
import sqlite3
import unittest

import alarms

class AlarmTest(unittest.TestCase):
    def setUp(self):
        self.db = db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        for sql in ('collector', 'mapped', 'alarms'):
            db.executescript(Path(__file__).with_name(sql+'.sql').read_text(encoding='utf8'))
        self.points = [dict(id='p', name='Power', code='A', unit='kW', mode='rate', sampleSeconds=1),
                       dict(id='t', name='Total', code='B', unit='kWh', mode='counter', sampleSeconds=5)]
        self.config = [dict(id='d', name='Feeder', seconds=1, points=self.points)]
        db.execute('INSERT INTO feed_plans(config) VALUES(?)', (json.dumps(self.config),))
        db.execute("UPDATE control SET desired=1,status='live',heartbeat=100")
        self.rule = dict(device='d',point='p',mode='rate',unit='kW',low=-5,high=20,n=2,miss=3,enabled=True)
        self.edit()
        self.tick(100)

    def edit(self):
        self.db.execute('UPDATE alarm_settings SET revision=revision+1,body=?,effective=coalesce((SELECT max(seq) FROM feed_packets),0)',
                        (json.dumps(dict(offline=2,interrupt=15,points=[self.rule])),))
        self.db.commit()

    def tick(self, at, live=True):
        if live:
            self.db.execute('UPDATE control SET heartbeat=?',(at,))
        self.db.commit()
        alarms.tick(self.db, at)

    def feed(self, at, value, code="ok|0", total=None):
        self.db.execute('INSERT INTO feed_packets(plan,device,at,code,body) VALUES(1,"d",?,?,?)',
                        (at,code,json.dumps([value,total])))
        self.tick(at)

    def rows(self):
        return self.db.execute('SELECT kind,started,ended,reason FROM alarm_events ORDER BY id').fetchall()

    def test_transition_and_zero(self):
        for i,v in enumerate([21,20,21,22,23],101):
            self.feed(i,v)
        self.tick(105)
        self.assertEqual(self.rows(),[('high',104,None,'')])
        self.feed(106,0)
        self.feed(107,-6)
        self.feed(108,-7)
        self.assertEqual(self.rows(),[('high',104,106,'normal'),('low',108,None,'')])

    def test_offline_partial_and_unscheduled(self):
        for at in (101,102,103):
            self.feed(at,None,"offline|0")
        self.assertEqual(self.rows(),[('offline',102,None,'')])
        for at in (104,105,106):
            self.feed(at,None,"partial|0")
        self.feed(107,0)
        self.assertEqual(self.rows(),[('offline',102,104,'normal'),('invalid',106,107,'normal')])

    def test_silence_and_worker_gap(self):
        self.feed(101,1)
        self.tick(108)
        self.feed(109,2)
        self.assertEqual(self.rows()[0][0::2],('missing',109))
        self.tick(131)
        self.assertIn(('interrupt',124,131,'normal'),self.rows())

    def test_counter_rollback(self):
        self.feed(101,3,'ok',50)
        self.feed(106,3,'ok',4)
        self.feed(111,3,'ok',6)
        self.assertEqual(self.rows(),[('rollback',106,111,'normal')])

    def test_reconfigure_no_replay(self):
        self.feed(101,22)
        self.feed(102,22)
        self.rule.update(enabled=False)
        self.edit()
        self.tick(103)
        self.feed(104,23)
        self.feed(105,24)
        self.assertEqual(self.rows(),[('high',102,103,'changed')])
        row=json.loads(self.db.execute('select detail from alarm_events').fetchone()[0])
        self.assertEqual((row['value'],row['unit'],row['limit']),(22,'kW',20))

    def test_no_false_recovery(self):
        self.feed(101,23)
        self.feed(102,23)
        self.feed(103,None,'partial|0')
        self.tick(120,False)
        self.assertEqual([r[0] for r in self.rows() if r[2] is None],['high','interrupt'])
        self.tick(121)
        self.assertEqual(self.rows()[1][2],121)
