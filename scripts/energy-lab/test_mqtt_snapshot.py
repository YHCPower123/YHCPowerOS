"""Private loopback only. Exercise exact MQTT topics, scheduling and gap semantics."""
import asyncio
import json
import sqlite3
import time
import unittest
from unittest.mock import patch

import mapped
import mqtt_lab as peer
from test_park import stations
from test_mapped import sample


class ParkSubscriptions(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('create table feed_plans(id integer primary key,config text)')
        self.raw = sample(1200000)

    async def snapshot(self, devices):
        self.db.execute('insert into feed_plans(config) values(?)', (json.dumps(devices),))
        plan, packets, *_ = await mapped.park_snapshot(self.db, self.raw, 2)
        self.assertEqual([d['id'] for d, _, _ in packets], [d['id'] for d in devices])
        return {d['kind']: (vs, code) for d, vs, code in packets}

    async def test_loop_contention_does_not_multiply_per_topic(self):
        devices = stations(12)
        original = asyncio.open_connection
        sessions = []
        async def slow_accept(host, port, *a, **kw):
            self.assertEqual(host, '127.0.0.1')
            conn = await original(host, port, *a, **kw)
            sessions.append(port)
            # Simulate scheduler cost once per accepted transport, local test only.
            time.sleep(.115)
            return conn
        with patch.object(asyncio, 'open_connection', slow_accept):
            got = await self.snapshot(devices)
        self.assertEqual([kind for kind, (_, code) in got.items() if code != 'ok'], [])
        self.assertEqual(len(sessions), 2)
        for d in devices:
            if d['protocol'] == 'MQTT':
                kind = d['kind']
                packet = peer.lab_publish(self.raw, kind)
                data = json.loads(packet[4+len(peer.topic(kind)):])
                self.assertEqual(got[kind][0], mapped.decode(d, data))

    async def test_gateway_and_timeout_partition_no_hidden_device(self):
        devices = stations(9)
        devices[2]['gatewayId'] = 'second'
        devices[4]['timeout'] = 650
        devices[6]['sn'] = 'not-configured'
        devices[8]['seconds'] = 5
        with patch.object(asyncio, 'open_connection', wraps=asyncio.open_connection) as opened:
            got = await self.snapshot(devices)
        self.assertEqual(opened.await_count, 3)
        self.assertEqual(got[6], ([None, None], 'mapping'))
        self.assertEqual(got[8], ([None, None], 'mapping'))
        self.assertTrue(all(got[i][1]=='ok' for i in (0,1,2,3,4,5,7)))

    async def test_wrong_identity_or_old_frame_cannot_fill_another_topic(self):
        publish = peer.lab_publish
        def changed(raw, kind):
            if kind == 0:
                return publish(raw, kind).replace(b'LAB-01', b'LAB-03')
            if kind == 2:
                older = (int.from_bytes(raw[8:12],'big')-1).to_bytes(4,'big')
                return publish(raw[:8]+older+raw[12:], kind)
            if kind == 4:
                return publish(raw, 0)
            return publish(raw,kind)
        with patch.object(peer,'lab_publish', changed):
            got = await self.snapshot(stations(9))
        for kind in (0,2,4):
            self.assertEqual(got[kind], ([None,None], 'offline'))
        for kind in (1,3,5,6,7,8):
            self.assertEqual(got[kind][1],'ok')

    async def test_real_timeout_keeps_missing_and_other_channels(self):
        devices = stations(6)
        devices[0]['timeout'] = 350
        base = asyncio.open_connection
        async def latency(*a, **kw):
            await asyncio.sleep(.46)
            return await base(*a, **kw)
        with patch.object(asyncio, 'open_connection', latency):
            got = await self.snapshot(devices)
        self.assertEqual(got[0], ([None,None], 'offline'))
        for kind in (1,2,3,4,5):
            self.assertEqual(got[kind][1],'ok')
        self.raw = sample(1200000)
        self.assertEqual((await self.snapshot(devices))[0][1],'ok')

    async def test_multi_filters_bounded_to_lab_and_order_independent(self):
        self.assertEqual(len(peer.subscribe([0, 2, 4, 6, 8, 11])), 124)
        for group in ([], [0,0], list(range(7))):
            with self.assertRaises(ValueError):
                peer.subscribe(group)
        request = peer.subscribe([0,2,4])
        for wire in (request.replace(b'/lab/',b'/any/'), request.replace(peer.topic(4),peer.topic(2))):
            r = asyncio.StreamReader()
            r.feed_data(wire)
            r.feed_eof()
            with self.assertRaises(ValueError):
                await peer.filters(r, True)
        original = peer.lab_publish
        def reordered(raw, kind):
            return original(raw, {0:2, 2:0}.get(kind,kind))
        with patch.object(peer, 'lab_publish', reordered):
            got = await self.snapshot(stations(5))
        self.assertEqual(got[0], ([1200,0],'ok'))
        self.assertEqual(got[2], ([3.4,3.4],'ok'))

    async def test_truncated_batch_keeps_verified_members(self):
        original = peer.lab_publish
        def interrupted(raw, kind):
            if kind == 4:
                raise ConnectionError('synthetic disconnect')
            return original(raw,kind)
        with patch.object(peer, 'lab_publish', interrupted):
            got = await self.snapshot(stations(5))
        self.assertEqual(got[0], ([1200,0],'ok'))
        self.assertEqual(got[2], ([3.4,3.4],'ok'))
        self.assertEqual(got[4], ([None,None],'offline'))
