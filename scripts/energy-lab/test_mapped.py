"""Real loopback protocol, synthetic source, private disposable SQLite."""
import asyncio
import json
from pathlib import Path
import sqlite3
import struct
import tempfile
import time
import unittest

import mapped
import mqtt_lab

ROOT = Path(__file__).parent
REG = dict(id="mod", kind=0, seconds=1, timeout=900, protocol="Modbus TCP",
           points=[dict(id="k", fc=4, address=6, format="int32", order="ABCD", scale=.001, offset=2)])
PUB = dict(id="mq", kind=0, seconds=1, timeout=900, protocol="MQTT", gatewayId="g",
           sn="LAB-01", topic="yhc/lab/telemetry",
           points=[dict(id="p", key="power", scale=2, offset=1), dict(id="t", key="total", scale=1, offset=0)])

def sample(n=120000):
    return struct.pack(">HHII18i", 0x5948, 1, 123, int(time.time()), n, 0, *([3400]*16))

async def source():
    return sample()

class Stream(unittest.IsolatedAsyncioTestCase):
    def test_mapping(self):
        self.assertEqual(mapped.decode(REG, sample()), [122])
        self.assertEqual(mapped.decode(REG, sample(0)), [2])
        self.assertEqual(mapped.decode(REG, sample(-(2**31))), [None])
        self.assertEqual(mapped.decode(dict(REG, kind=1), sample()), [None])
        for change in (dict(fc=3), dict(address=7), dict(format="float32"), dict(order="BADC")):
            d = dict(REG, points=[dict(REG["points"][0], **change)])
            self.assertEqual(mapped.decode(d, sample()), [None])
        self.assertEqual(mapped.decode(PUB,dict(power=0)),[1,None])
        for change in (dict(sn="wrong"),dict(topic="wrong"),dict(kind=1),dict(gatewayId="")):
            self.assertFalse(mapped.supported(dict(PUB, **change)))

    def test_same_second_edit(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((ROOT/"collector.sql").read_text()+(ROOT/"mapped.sql").read_text())
        with db:
            db.execute("UPDATE control SET desired=1")
            db.execute("INSERT INTO feed_plans(config) VALUES(?)",(json.dumps([PUB]),))
        self.assertTrue(mapped.save(db,1,"mq",1201,[120.0],"ok"))
        with db:
            db.execute("INSERT INTO feed_plans(config) VALUES(?)",(json.dumps([dict(PUB,seconds=3)]),))
        self.assertFalse(mapped.save(db,2,"mq",1201,[240.0],"ok"))
        self.assertTrue(mapped.save(db,2,"mq",1202,[240.0],"ok"))
        self.assertEqual(db.execute("SELECT at,body FROM feed_packets ORDER BY at").fetchall(),
                         [(1201,"[120.0]"),(1202,"[240.0]")])

    async def test_mqtt(self):
        async with await asyncio.start_server(lambda r,w:mqtt_lab.handle(r,w,source),"127.0.0.1",0) as peer:
            at, data = await mapped.subscription(0, peer.sockets[0].getsockname()[1])
            self.assertEqual(mapped.decode(PUB, data), [241,0])
            self.assertLess(abs(at-time.time()), 2)

    async def test_worker(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td)/"test.db"
            db = sqlite3.connect(path)
            self.addCleanup(db.close)
            db.executescript((ROOT/"collector.sql").read_text()+(ROOT/"mapped.sql").read_text())
            db.execute("UPDATE control SET desired=1")
            def configure(devs):
                with db:
                    db.execute("INSERT INTO feed_plans(config) VALUES(?)", (json.dumps(devs),))
            configure([REG, PUB])
            task = asyncio.create_task(mapped.collect(db,source,0))
            try:
                await asyncio.sleep(0.75)
                rows=db.execute("SELECT device,body FROM feed_packets ORDER BY device").fetchall()
                self.assertEqual([(k,json.loads(v)) for k,v in rows],[("mod",[122]),("mq",[241,0])])
                configure([dict(REG,points=[dict(REG["points"][0],scale=.002)])])
                self.assertFalse(mapped.save(db, 1, "mq", int(time.time())+5, [9], "ok"))
                for _ in range(30):
                    if db.execute("SELECT 1 FROM feed_packets WHERE plan=2").fetchone():
                        break
                    await asyncio.sleep(.1)
                self.assertEqual(db.execute("SELECT body FROM feed_packets WHERE plan=2").fetchall(),[("[242.0]",)])
                with db:
                    db.execute("UPDATE control SET desired=0")
                self.assertFalse(mapped.save(db,2,"mod",int(time.time())+8,[99],"ok"))
                await asyncio.wait_for(task,2)
            finally:
                task.cancel()
                await asyncio.gather(task,return_exceptions=True)
                db.close()
            db=sqlite3.connect(path)
            try:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM feed_packets").fetchone()[0],3)
            finally:
                db.close()
