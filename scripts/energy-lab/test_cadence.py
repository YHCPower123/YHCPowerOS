import unittest
import sqlite3
import time
import json
from pathlib import Path
from test_park import stations
import mapped
import collector
from test_mapped import sample


class Cadence(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('pragma foreign_keys=on')
        for name in ['collector.sql','mapped.sql']:
            db.executescript(Path(__file__).with_name(name).read_text())
        self.devs = stations(2)
        for d in self.devs:
            for j,p in enumerate(d['points']):
                p.update(sampleSeconds=2,archiveSeconds=15,mode='counter' if j else 'rate')
        a,b=self.devs[0]['points']
        a.update(sampleSeconds=1,archiveSeconds=5)
        b.update(sampleSeconds=5,archiveSeconds=30)
        with db:
            db.execute("INSERT INTO versions(config) VALUES('{}')")
            db.execute('UPDATE control SET desired=1,version=1')
            db.execute('INSERT INTO feed_plans(config) VALUES(?)',(json.dumps(self.devs),))

    def test_clocks(self):
        self.assertEqual(mapped.periods(self.devs,2),(1,10))
        for elapsed,expected in [(0,[2,2]),(1,[1,0]),(2,[1,2]),(5,[2,0]),(10,[2,2])]:
            self.assertEqual([len(mapped.due(d,elapsed)['points']) for d in self.devs],expected)

    def test_physical_bins(self):
        db=self.db
        d=self.devs[0]
        with db:
            for t in range(31):
                pick=mapped.due(d,t)
                mapped.store_due(db,1,pick,300+t,[120,100+t][:len(pick['points'])],'ok')
        rows=db.execute("SELECT point, count(*),sum(n),sum(covered),sum(area) FROM point_bins GROUP BY point").fetchall()
        self.assertEqual(rows,[('0.0',7,31,30,3600),('0.1',2,7,30,30)])
        self.assertFalse(mapped.store_due(db,1,d,330,[120,130],'ok'))
        with db:
            mapped.store_due(db,1,d,335,[None,1],'partial')
            mapped.store_due(db,1,d,345,[200,30],'ok')
        self.assertEqual(db.execute('SELECT sum(area),sum(gaps) FROM point_bins WHERE point="0.1"').fetchone(),(30,2))

    async def test_only_real_joint_observations(self):
        raw=sample()
        stamp=int.from_bytes(raw[8:12],'big')
        for offset in (0,1):
            snap=await mapped.park_snapshot(self.db,raw,2,stamp-offset)
            self.assertEqual([len(d['points']) for d,_,_ in snap[1]],[2,2] if not offset else [1])
            if offset:
                self.assertTrue(collector.record(self.db,raw,1,False,park=snap))
                self.assertEqual(self.db.execute("SELECT count(*) FROM readings").fetchone(),(0,))
                self.assertEqual(self.db.execute("SELECT point FROM point_bins").fetchall(),[('0.0',)])
