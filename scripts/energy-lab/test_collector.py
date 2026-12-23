from pathlib import Path
import sqlite3, struct, tempfile, unittest
import collector

class TestCollector(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.db = sqlite3.connect(self.path/'queue.db')
        self.addCleanup(self.db.close)
        self.db.executescript((Path(__file__).with_name('collector.sql')).read_text(encoding='utf8'))
        self.db.execute("INSERT INTO versions(id,config) VALUES (1,'{}')")
        self.db.execute('UPDATE control SET desired=1,version=1,seconds=2')
        self.db.commit()

    def save(self,t,gap=False,pressure=False,version=1):
        return collector.record(self.db, struct.pack('>HHII18i',0x5948,1,55,t,*([1]*18)),version,gap,pressure)

    def test_duplicate_and_stale_settings(self):
        self.assertTrue(self.save(100,True))
        self.assertFalse(self.save(100))
        self.assertFalse(self.save(101,version=2))
        self.db.execute('UPDATE control SET desired=0')
        self.db.commit()
        self.assertFalse(self.save(102))
        self.assertEqual(self.db.execute('SELECT last,total FROM control').fetchone(),(100,1))

    def test_pressure_and_atomic_failure(self):
        for t in [10,3610,7210]: self.save(t)
        self.save(10810,pressure=True)
        self.assertEqual([r[0] for r in self.db.execute('SELECT t FROM readings ORDER BY t')],[3610,7210,10810])
        self.db.execute("CREATE TRIGGER fault BEFORE UPDATE OF last ON control BEGIN SELECT RAISE(ABORT,'simulated'); END")
        with self.assertRaises(sqlite3.IntegrityError): self.save(14410,pressure=True)
        self.assertEqual(self.db.execute('SELECT MIN(t),MAX(t),COUNT(*) FROM readings').fetchone(),(3610,10810,3))
        self.assertEqual(self.db.execute('SELECT last,removed FROM control').fetchone(),(10810,1))

    def test_relaunch_only_if_requested(self):
        self.assertFalse(collector.allowed(self.db,True))
        self.assertTrue(collector.allowed(self.db,False))
        self.db.execute('UPDATE control SET resume=1')
        self.assertTrue(collector.allowed(self.db,True))
        self.db.execute('UPDATE control SET desired=0')
        self.assertFalse(collector.allowed(self.db,True))
        self.assertFalse(collector.allowed(self.db,False))

    def test_single_writer(self):
        with collector.lease(self.path) as acquired:
            self.assertTrue(acquired)
            with collector.lease(self.path) as other: self.assertFalse(other)
        with collector.lease(self.path) as again: self.assertTrue(again)

if __name__=='__main__': unittest.main()
