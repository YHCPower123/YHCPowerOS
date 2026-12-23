"""A reader must neither block a live queue nor invalidate its own snapshot."""
import contextlib
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

LAB = Path(__file__).resolve().parent


def child(root):
    # Only the external gateway is replaced. Exercise --start, lease, the actual
    # polling loop, commits, exit handling and on-disk recovery in a private lab.
    sys.path.insert(0, str(LAB))
    import collector

    async def poll():
        return struct.pack(">HHII18i", 0x5948, 1, 88, int(time.time()), *([1000] * 18))

    collector.HERE = root / 'runtime'
    collector.poll = poll
    sys.argv = ['collector.py', '--start', 'a' * 32]
    return collector.main()


class CollectorUnderLoad(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        folder = self.root / ('a' * 32)
        folder.mkdir()
        self.path = folder / 'queue.sqlite3'
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            db.executescript((LAB / 'collector.sql').read_text(encoding='utf8'))
            db.execute("INSERT INTO versions(id,config) VALUES (1,'{}')")
            db.execute('UPDATE control SET desired=1,version=1,seconds=1')
            db.commit()

    def launch(self):
        self.proc = subprocess.Popen([sys.executable, '-I', '-B', str(Path(__file__).resolve()),
                                      '--isolated-lab', str(self.root)], stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.stop)

    def stop(self):
        if self.proc.poll() is None:
            with contextlib.closing(sqlite3.connect(self.path)) as db:
                db.execute('UPDATE control SET desired=0')
                db.commit()
        try:
            _, err = self.proc.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.communicate()
            self.fail('temporary collector did not stop')
        self.assertEqual(self.proc.returncode, 0, err)

    def reader(self):
        return sqlite3.connect(self.path.as_uri() + '?mode=ro', uri=True, timeout=1)

    def wait_live(self):
        with contextlib.closing(self.reader()) as db:
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if db.execute('SELECT total FROM control').fetchone()[0] >= 1:
                    return
                time.sleep(.05)
        self.fail('no first sample')

    def test_writer_conflict_does_not_abandon_lease_or_backfill(self):
        self.launch()
        self.wait_live()
        with contextlib.closing(sqlite3.connect(self.path)) as writer:
            writer.execute('BEGIN IMMEDIATE')
            first = writer.execute('SELECT last,total FROM control').fetchone()
            time.sleep(6)
            self.assertEqual(writer.execute('SELECT last,total FROM control').fetchone(), first)
            writer.rollback()
            deadline = time.monotonic() + 7
            while time.monotonic() < deadline:
                row = writer.execute('SELECT t,gap FROM readings WHERE t>? ORDER BY t LIMIT 1',
                                     (first[0],)).fetchone()
                if row or self.proc.poll() is not None:
                    break
                time.sleep(.05)
            self.assertIsNotNone(row, 'collector did not recover when lock released')
            self.assertGreaterEqual(row[0]-first[0], 5)
            self.assertEqual(row[1], 1)

    def test_start_while_an_old_database_reader_finishes(self):
        with contextlib.closing(self.reader()) as read:
            read.execute('BEGIN')
            self.assertEqual(read.execute('SELECT total FROM control').fetchone(), (0,))
            self.launch()
            time.sleep(5.5)
        self.wait_live()
        with contextlib.closing(self.reader()) as fresh:
            self.assertEqual(fresh.execute('PRAGMA quick_check').fetchone(), ('ok',))

    def test_report_snapshot_survives_two_writer_timeouts(self):
        self.launch()
        self.wait_live()
        with contextlib.closing(self.reader()) as reader:
            reader.execute('BEGIN')
            first = reader.execute('SELECT total FROM control').fetchone()
            time.sleep(12.5)
            self.assertEqual(reader.execute('SELECT total FROM control').fetchone(), first)
            self.assertIsNone(self.proc.poll(), 'collector died during the read')
            with contextlib.closing(self.reader()) as fresh:
                fresh.execute('BEGIN')
                rows = fresh.execute('SELECT t,gap FROM readings ORDER BY seq').fetchall()
                self.assertGreaterEqual(len(rows), first[0]+11)
                self.assertTrue(all(t == prev+1 and not gap for (prev, _), (t,gap)
                                    in zip(rows, rows[1:])), rows)
                self.assertEqual(fresh.execute('SELECT last,total,status FROM control').fetchone(),
                                 (rows[-1][0],len(rows),'live'))


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--isolated-lab':
        sys.exit(child(Path(sys.argv[2])))
    unittest.main()
