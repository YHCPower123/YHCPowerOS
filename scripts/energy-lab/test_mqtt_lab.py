"""Tests for the loopback MQTT lab with isolated byte streams."""
import asyncio
import importlib.util
from pathlib import Path
import struct
import unittest

spec = importlib.util.spec_from_file_location("lab", Path(__file__).with_name("mqtt_lab.py"))
lab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lab)


class Peer:
    def __init__(self):
        self.messages = [b"\x10\x1f\0\x04MQTT\x04\x02\x00\x0f\0\x13YHC0123456789abcdef",
                         b"\x82\x16\0\x01\0\x11yhc/lab/telemetry\0", b"\xe0\0"]
        self.out = []
        self.reads = 0
        self.closed = False

    async def readexactly(self, n):
        data = self.messages.pop(0)
        if len(data) != n:
            raise asyncio.IncompleteReadError(data, n)
        return data

    def write(self, data):
        self.out.append(data)

    async def drain(self):
        pass

    def close(self):
        self.closed = True

    async def read(self):
        self.reads += 1
        return b"YH\0\1"+bytes(4)+struct.pack(">Iii", 1700000000, 170892, -2**31)+bytes(64)


class TestLab(unittest.TestCase):
    def test_one_publish(self):
        peer = Peer()
        asyncio.run(lab.handle(peer, peer, peer.read))
        self.assertEqual(peer.out[:2], [b" \x02\0\0", b"\x90\x03\0\1\0"])
        self.assertTrue(peer.closed)
        self.assertEqual(peer.reads, 1)
        self.assertTrue(peer.out[2].startswith(b"0"))
        self.assertIn(b'"power":170.892,"total":null', peer.out[2])

    def test_only_the_exact_subscription_is_accepted(self):
        for n in (0, 1, 2):
            peer = Peer()
            if n == 0:
                peer.messages[0] = b""
            if n == 1:
                peer.messages[1] = b"\x82\x06\0\1\0\1#\0"
            if n == 2:
                peer.messages[1] = peer.messages[1].replace(b"/lab/", b"/any/")
            asyncio.run(lab.handle(peer, peer, peer.read))
            self.assertEqual(peer.reads, 0)
            self.assertTrue(peer.closed)


if __name__ == "__main__":
    unittest.main()
