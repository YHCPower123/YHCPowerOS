from pathlib import Path
import tempfile
import unittest
from prepare_fleet_load import split


class UnitTests(unittest.TestCase):
    def test_isolation(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d)/'source.csv'
            dst = Path(d)/'out'
            src.write_text('id,t,m1,m2\nprivate,2024-02-29 23:45,100,7\nprivate,2024-03-01 00:00,102,8\nprivate,2024-03-01 00:15,102,8.5\n', encoding='utf8')
            args = dict(time=2, meters=[3,4], kind='counter', stamp='reading')
            r = split(src, dst, **args)
            self.assertEqual([float(m['kWh']) for m in r['meters']], [2, 1.5])
            self.assertEqual(r['start'], '2024-02-29T23:45:00')
            self.assertEqual(r['endExclusive'], '2024-03-01T00:15:00')
            self.assertIn('2024-03-01 00:00,2.0', (dst/'meter-02.csv').read_text('utf-8-sig'))
            self.assertTrue(all(b'private' not in f.read_bytes() for f in dst.iterdir()))
            with self.assertRaises(ValueError):
                split(src, dst, **args)

    def test_gaps(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d)/'source.csv'
            dst = Path(d)/'out'
            for t, v in [('00:00',3),('00:30',4),('00:15',1),('00:15',''),('00:15','NaN')]:
                src.write_text(f't,m\n2024-07-01 00:00,2\n2024-07-01 {t},{v}\n2024-07-01 00:30,5\n',encoding='utf8')
                with self.assertRaises(ValueError):
                    split(src,dst,time=1,meters=[2],kind='counter',stamp='reading')
                self.assertFalse(dst.exists())

    def test_end_label(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d)/'source.csv'
            dst = Path(d)/'out'
            src.write_text('t,m\n2025-01-01 00:00,1\n2025-01-01 00:15,0\n',encoding='utf8')
            r = split(src,dst,time=1,meters=[2],kind='kwh',stamp='end')
            self.assertEqual(r['start'],'2024-12-31T23:45:00')
            self.assertEqual(r['intervals'],2)
            self.assertEqual(float(r['meters'][0]['kWh']),1)
