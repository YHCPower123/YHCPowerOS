import unittest,sqlite3,json,zlib,struct
from pathlib import Path
import collector

class WindowTest(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('PRAGMA foreign_keys=ON')
        for name in ['collector.sql','mapped.sql']:
            self.db.executescript((Path(__file__).parent/name).read_text(encoding='utf8'))
        self.db.execute("insert into versions(config) values('{}')")
        self.db.execute("update control set desired=1,version=1")
        self.db.commit()
    def push(self,t,width=60):
        return collector.record(self.db,struct.pack('>HHII18i',0x5948,1,55,t,*([t]*18)),1,t==3600,archive=width)
    def test_semantics(self):
        import mapped
        d=dict(kind=0,protocol="MQTT",points=[
            dict(key="power",reading="rate",unit="kW",scale=0.1,offset=0),
            dict(key="total",reading="counter",unit="kWh",scale=1,offset=0)])
        self.assertEqual(mapped.decode(d,dict(power=1200,total=100)),[120,100])
        d["points"][0]["reading"]="counter"
        self.assertEqual(mapped.decode(d,dict(power=1200,total=100)),[None,100])
        d["kind"]=3
        d["points"]=[dict(key="soc",reading="gauge",unit="%",scale=1,offset=0)]
        self.assertEqual(mapped.decode(d,dict(soc=60)),[60])
        d["kind"]=16
        d["points"]=[dict(key="e101",reading="rate",unit="kW",scale=1,offset=0)]
        self.assertEqual(mapped.decode(d,dict(e101=50)),[None])
    def test_pack_preserves_source(self):
        for t in range(3600,3662,2):self.assertTrue(self.push(t))
        self.assertEqual(self.db.execute('select count(*) from readings').fetchone(),(2,))
        n,p=self.db.execute('select frames,payload from pending_blocks').fetchone()
        self.assertEqual(n,30)
        rows=json.loads(zlib.decompress(p))
        self.assertEqual([i['words'][5] for i in rows],list(range(3600,3660,2)))
        self.assertTrue(rows[0]['gap'])
        self.assertFalse(self.push(3660))
        self.db.execute('delete from readings where t<3660')
        self.assertEqual(self.db.execute('select count(*) from pending_blocks').fetchone(),(0,))
    def test_failure_atomic(self):
        for t in [3610,3620,3658]:self.push(t)
        self.db.execute("create trigger reject before insert on pending_blocks begin select raise(abort,'fixture');end")
        with self.assertRaises(sqlite3.IntegrityError):self.push(3660)
        self.assertEqual(self.db.execute('select count(*) from readings').fetchone(),(3,))
        self.assertEqual(self.db.execute('select last from control').fetchone(),(3658,))
    def test_native_no_oversized_pages_or_filled_seconds(self):
        for t in range(3600,4018,2):self.push(t,3600)
        self.assertEqual(self.db.execute("select max(frames) from pending_blocks").fetchone(),(180,))
        for t in (4022,4027,4032):self.push(t,1)
        self.assertEqual(self.db.execute('select count(*) from readings where t>=4022').fetchone(),(3,))
