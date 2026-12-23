"""Loopback, read-only MQTT 3.1.1 lab peer. No site broker, wildcard or control.

Run from the simulation's Python runtime with -I -B. Only localhost may
connect. One snapshot per subscription, then the session is closed.
"""
import asyncio
import contextlib
import json
import math
import re
import struct
import sys
from pathlib import Path

TOPIC = b"yhc/lab/telemetry"
PORT = 15584


def text(data):
    return len(data).to_bytes(2, "big") + data


def packet(kind, body):
    if len(body) >= 128:
        raise ValueError("lab packet length")
    return bytes([kind, len(body)]) + body


def topic(kind):
    return TOPIC if kind == 0 else f"yhc/lab/sensor-{kind+1:02}".encode("ascii")


# Three local virtual transmitters, clocked by the same validated gateway sample.
# Values exist only at the publisher. Consumers must use the subscribed payload.
MEDIA = (("flow", "boiler", "pressure"), ("flow", "power", "pressure"),
         ("flow", "temp", "pressure"))


def transmitter(kind, t, raw):
    wave = lambda period: math.sin(t / period)
    boiler = 24 + 5*wave(13) + 2*wave(3)
    if kind == 9:
        values = boiler + 14 + 4*wave(8) + wave(2), boiler, 18 + wave(7)
    elif kind == 10:
        # A sub-load of the workshop. No valid workshop header, no synthetic load.
        shop, = struct.unpack_from(">i", raw, 20)
        power = shop * (.12 + .025*wave(6)) / 1000 if shop >= 0 else None
        values = (None if power is None else power / (6 + .3*wave(5))), power, .72 + .025*wave(8)
    elif kind == 11:
        values = boiler * (9.8 + .4*wave(11)), 186 + 4*wave(9), .85 + .03*wave(10)
    else:
        raise ValueError("unknown meter")
    return [None if x is None else round(x, 4) for x in values]


# Three independent local production lines. The payload is a monotonically
# increasing PLC pulse counter, including occasional idle cycles. Consumer
# code never derives quantities from time or the operator's legacy takt.
LINES = {13: (("q101", 2), ("q102", 3), ("q103", 4)),
         14: (("q201", 4), ("q202", 5)),
         15: (("q301", 3), ("q302", 4), ("q303", 5))}


def pulses(kind, t):
    result = []
    for j, (_, seconds) in enumerate(LINES[kind]):
        ticks = (t + 2*j + kind) // seconds
        result.append(ticks - ticks // (17 - j))
    return result


# Dedicated workshop transmitters. e101 counts Wh. The other tags are
# independently varying rate instruments, not percentages of the park totals.
BRANCHES = {16: ('e101', 'e102', 'e201'), 17: ('g103', 'a101', 's202')}
PROCESS_KINDS = (*LINES, *BRANCHES)


def branch_values(kind, t):
    if kind == 16:
        # One pulse per Wh with a varying duty cycle, monotone on the lab clock.
        return (t + t // 4 - t // 13, round(7.4 + 1.7*math.sin(t/9), 4),
                round(4.6 + .8*math.cos(t/7), 4))
    return (round(6.1 + 1.5*math.sin(t/11), 4), round(.39 + .07*math.cos(t/6), 4),
            round(114 + 16*math.cos(t/14), 4))


def fields(kind):
    if kind in BRANCHES:
        return BRANCHES[kind]
    if kind in LINES:
        return tuple(name for name, _ in LINES[kind])
    if 9 <= kind <= 11:
        return MEDIA[kind-9]
    return ("flow" if kind == 6 else "power", "soc" if kind == 3 else "total")


def lab_publish(raw, kind=0):
    if len(raw) != 84 or raw[:4] != b"YH\x00\x01":
        raise ValueError("lab identity")
    t = int.from_bytes(raw[8:12], "big")

    def convert(n):
        return None if n == -(2**31) else n / 1000

    if 0 <= kind < 9:
        values = [convert(x) for x in struct.unpack_from(">ii", raw, 12 + 8 * kind)]
    elif kind in BRANCHES:
        values = branch_values(kind, t)
    elif kind in LINES:
        values = pulses(kind, t)
    else:
        values = transmitter(kind, t, raw)
    doc = {"SN": f"LAB-{kind+1:02}", "ts": t, **dict(zip(fields(kind), values, strict=True))}
    body = json.dumps(doc, separators=(",", ":"), allow_nan=False).encode("ascii")
    return packet(0x30, text(topic(kind)) + body)


# Every approved virtual topic has a 17-byte name. Six QoS-0 filters
# fit in one short MQTT remaining-length byte (2 + 6 * 20 = 122).
MAX_FILTERS = 6
_FILTERS = {text(topic(k)) + b"\0": k for k in (*range(12), *PROCESS_KINDS)}


def subscribe(kinds):
    if not 1 <= len(kinds) <= MAX_FILTERS or len(set(kinds)) != len(kinds):
        raise ValueError("subscription size")
    return packet(0x82, b"\0\1" + b"".join(text(topic(k)) + b"\0" for k in kinds))


def suback(count):
    return packet(0x90, b"\0\1" + bytes(count))


async def filters(reader, grouped):
    if grouped:
        header = await reader.readexactly(2)
        n = header[1]
        if header[0] != 0x82 or not 22 <= n <= 2 + 20*MAX_FILTERS or (n-2) % 20:
            raise ValueError("subscription header")
        request = header + await reader.readexactly(n)
    else:
        # The standalone diagnostic endpoint stays single-topic only.
        request = await reader.readexactly(24)
    kinds = [_FILTERS.get(request[i:i+20]) for i in range(4,len(request),20)]
    if None in kinds or request != subscribe(kinds):
        raise ValueError("subscription filters")
    return kinds


async def handle(reader, writer, read, *, grouped=False):
    try:
        async with asyncio.timeout(6):
            msg = await reader.readexactly(33)
            if not re.fullmatch(b"YHC[0-9a-f]{16}", msg[-19:]):
                return
            if msg != packet(0x10, text(b"MQTT") + bytes([4, 2, 0, 15]) + text(msg[-19:])):
                return
            writer.write(bytes([32, 2, 0, 0]))
            await writer.drain()
            kinds = await filters(reader, grouped)
            writer.write(suback(len(kinds)))
            raw = await asyncio.wait_for(read(), 2.5)
            for kind in kinds:
                writer.write(lab_publish(raw, kind))
            await writer.drain()
            with contextlib.suppress(asyncio.IncompleteReadError, TimeoutError):
                await asyncio.wait_for(reader.readexactly(2), 0.5)
    except (TimeoutError, ValueError, OSError, asyncio.IncompleteReadError):
        return
    finally:
        writer.close()


async def main():
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from collector import poll

    active = asyncio.Semaphore(2)

    async def accept(reader, writer):
        if active.locked():
            writer.close()
            return
        async with active:
            await handle(reader, writer, poll)

    async with await asyncio.start_server(accept, "127.0.0.1", PORT, limit=512, backlog=4):
        print("Synthetic local MQTT diagnostics ready for 30 minutes.", flush=True)
        await asyncio.sleep(1800)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
