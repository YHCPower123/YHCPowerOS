"""Snapshot the enabled user's point map, collect only from fixed virtual peers.
One task in the existing leased process. Never resolve a user-supplied host.
"""
import asyncio
import contextlib
import json
import math
import secrets
import sqlite3
import struct
import time

import mqtt_lab as peer


def supported(d):
    kind = d["kind"]
    if type(kind) is not int or not (0 <= kind < 12 or kind in peer.PROCESS_KINDS):
        return False
    if d["protocol"] == "Modbus TCP":
        return kind < 9  # fixed lab station 61 is independent of the saved field address
    return (d["protocol"] == "MQTT" and isinstance(d.get("gatewayId"), str) and bool(d.get("gatewayId"))
            and d.get("topic") == peer.topic(kind).decode() and d.get("sn") == f"LAB-{kind+1:02}")


def interpretation_matches(d, p):
    # Legacy plans have the same immutable lab register semantics. For new
    # explicit rules, a mismatch is a missing channel, never a change in units.
    if "reading" not in p:
        return True
    k = d["kind"]
    if k in peer.PROCESS_KINDS:
        key = p.get("key")
        if key not in peer.fields(k):
            return False
        required = "counter" if k in peer.LINES or key == "e101" else "rate"
        if k in peer.BRANCHES:
            units = {"e101":"kWh", "e102":"kW", "e201":"kW",
                     "g103":"Nm³/h", "a101":"Nm³/min", "s202":"kg/h"}
            if p.get("unit") != units.get(key):
                return False
    else:
        i = channel(d, p)
        if i is None:
            return False
        required = ("gauge" if i in (7,20,23,25,26) else
                    "counter" if i < 18 and i%2 else "rate")
    return p["reading"] == required and (required != "counter" or p["scale"] > 0)


def decode(d, raw):
    def value(p):
        if not interpretation_matches(d, p):
            return None
        if d["protocol"] == "MQTT":
            key = p.get("key")
            n = raw.get(key) if key in peer.fields(d["kind"]) else None
        else:
            addr = p["address"]
            start = 6 + 4 * d["kind"]
            if (p["fc"], p["format"], p["order"]) != (4, "int32", "ABCD") or addr not in (start, start+2):
                return None
            n = struct.unpack_from(">i", raw, 2*addr)[0]
            if n == -2147483648:
                return None
        if type(n) not in (int, float):
            return None
        v = n * p["scale"] + p["offset"]
        return v if math.isfinite(v) else None

    return [value(p) for p in d["points"]]


async def receive_topics(kinds, port, received):
    """One exact subscription per group. Never match publications by position."""
    expected = {peer.text(peer.topic(k)): k for k in kinds}
    reader, writer = await asyncio.open_connection("127.0.0.1", port, limit=512)
    try:
        client = b"YHC" + secrets.token_hex(8).encode()
        writer.write(peer.packet(0x10, peer.text(b"MQTT")+bytes([4,2,0,15])+peer.text(client)))
        await writer.drain()
        if await reader.readexactly(4) != b"\x20\x02\0\0":
            raise ValueError("connect")
        writer.write(peer.subscribe(kinds))
        await writer.drain()
        ack = peer.suback(len(kinds))
        if await reader.readexactly(len(ack)) != ack:
            raise ValueError("subscribe")
        for _ in kinds:
            tag, length = await reader.readexactly(2)
            if tag != 0x30 or not 19 < length < 128:
                raise ValueError("header")
            data = await reader.readexactly(length)
            kind = expected.pop(data[:19], None)
            if kind is None:
                continue
            try:
                doc = json.loads(data[19:])
            except ValueError:
                continue
            if (isinstance(doc, dict) and doc.get("SN") == f"LAB-{kind+1:02}"
                    and type(doc.get("ts")) is int and -1 <= int(time.time())-doc["ts"] <= 5):
                received[kind] = doc
        writer.write(b"\xe0\0")
        await writer.drain()
    finally:
        writer.close()


async def subscription(kind, port):
    received = {}
    await receive_topics([kind], port, received)
    if kind not in received:
        raise ValueError("unverified publication")
    doc = received[kind]
    return doc["ts"], doc


def read_limit(d):
    return min([d["timeout"]/1000]+[p["sampleSeconds"] for p in d["points"] if "sampleSeconds" in p])


async def read_snapshot_group(devices, port, stamp):
    # Members share one virtual gateway, one source instant and one deadline.
    # A late or absent publication cannot discard already validated peers.
    received = {}
    try:
        async with asyncio.timeout(read_limit(devices[0])):
            await receive_topics([d["kind"] for d in devices], port, received)
    except (OSError, ValueError, asyncio.IncompleteReadError):
        pass
    packets = []
    for d in devices:
        doc = received.get(d["kind"])
        if doc is None or doc["ts"] != stamp:
            packets.append((d, [None]*len(d["points"]), "offline"))
        else:
            values = decode(d, doc)
            packets.append((d, values, "ok" if None not in values else "partial"))
    return packets


def save(db, plan, device, at, values, code, pressure=False):
    with db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT desired,(SELECT max(id) FROM feed_plans) FROM control").fetchone() != (1,plan):
            return False
        if isinstance(device,dict):
            trim_bins(db,pressure)
            return store_due(db,plan,device,at,values,code,pressure,gap=device.get("first",False))
        return insert_packet(db,plan,device,at,values,code,pressure)


def insert_packet(db, plan, device, at, values, code, pressure=False):
    # The same physical sample can be returned twice across a settings change.
    # Repricing it under a new multiplier would corrupt the point history.
    last = db.execute("SELECT max(at) FROM feed_packets WHERE device=?",(device,)).fetchone()[0]
    if last is not None and at <= last:
        return False
    # Bound the local trend cache separately from the billing/history series.
    # Remove in the same transaction so a failed replacement leaves old data intact.
    if pressure or db.execute("SELECT 1 WHERE (SELECT max(seq) FROM feed_packets)-(SELECT min(seq) FROM feed_packets)>=131071").fetchone():
        n = db.execute("DELETE FROM feed_packets WHERE seq IN (SELECT seq FROM feed_packets ORDER BY seq LIMIT 512)").rowcount
        db.execute("UPDATE feed_health SET trimmed=trimmed+?",(n,))
        db.execute("DELETE FROM feed_plans WHERE id<>? AND NOT EXISTS (SELECT 1 FROM feed_packets WHERE plan=feed_plans.id) AND NOT EXISTS (SELECT 1 FROM park_frames WHERE plan=feed_plans.id) AND NOT EXISTS (SELECT 1 FROM point_bins WHERE plan=feed_plans.id)",(plan,))
    db.execute("INSERT INTO feed_packets(plan,device,at,body,code) VALUES(?,?,?,?,?)",
               (plan,device,at,json.dumps(values,allow_nan=False,separators=(',',':')),code))
    db.execute("UPDATE feed_health SET error='' WHERE error<>''")
    return True


# Park boundaries are typed by the virtual gateway contract, never by a free-text
# label or by where a tag happens to appear in the editor.
UNITS = (("kW", "kWh"),)*3 + (("kW", "%"),) + (("kW", "kWh"),)*2 + (
    ("m³/h", "m³"), ("kW冷", "kWh冷"), ("kW热", "kWh热"),
    ("Nm³/h", "Nm³/h", "kPa"), ("Nm³/min", "kW", "MPa"), ("kg/h", "℃", "MPa"))


def channel(d, p):
    k = d["kind"]
    if k >= 9 and d["protocol"] != "MQTT":
        return None
    for j, unit in enumerate(UNITS[k]):
        if (p.get("key") == peer.fields(k)[j] if d["protocol"] == "MQTT"
                else p.get("address") == 6 + k*4 + 2*j):
            if p.get("unit") == unit:
                return (k*2 if k < 9 else 18 + (k-9)*3) + j
    return None


def periods(devices, period):
    # The shared transport ticks at the GCD. Only due channels decode a value.
    # A fiscal/production frame requires one real simultaneous observation.
    rates = {p.get("sampleSeconds", period) for d in devices
             if d.get("parkSource") or d.get("productionSource") for p in d["points"]}
    if not rates:
        return period, period
    return math.gcd(period, *rates), math.lcm(*rates)


def due(d, elapsed):
    points = d["points"]
    indices = [i for i, p in enumerate(points) if elapsed % p.get("sampleSeconds", d["seconds"]) == 0]
    return dict(d, points=[points[i] for i in indices], indices=indices, size=len(points))


def store_due(db, plan, d, at, values, code, pressure=False, session=0, gap=False):
    """The raw trend is a bounded diagnostic ring. One durable row per tag
    and time slot; sums belong to the ending observation, never interpolate."""
    points = d["points"]
    if not points or "sampleSeconds" not in points[0]:
        return insert_packet(db, plan, d["id"], at, values, code, pressure)
    device = d["id"]
    body = [None]*d.get("size", len(points))
    indices = d.get("indices", range(len(points)))
    for i, v in zip(indices, values, strict=True):
        body[i] = v
    mark = code if len(points)==len(body) else code+"|"+",".join(map(str,indices))
    if not insert_packet(db, plan, device, at, body, mark, pressure):
        return False
    db.execute("""DELETE FROM feed_packets WHERE plan=? AND device=? AND at<=(
        SELECT at FROM feed_packets WHERE plan=? AND device=? ORDER BY at DESC LIMIT 1 OFFSET 36)""",
        (plan,device,plan,device))
    for p, v in zip(points,values,strict=True):
        step, width = p["sampleSeconds"], p["archiveSeconds"]
        prev = db.execute("""SELECT at, value, session FROM point_bins
               WHERE plan=? AND point=? ORDER BY slot DESC LIMIT 1""",(plan,p["id"])).fetchone()
        if prev and at <= prev[0]:
            raise ValueError("observation order")
        dt = at-prev[0] if prev else 0
        meter = p["mode"]=="counter"
        ok = (prev and not gap and prev[2]==session and dt==step and v is not None
              and prev[1] is not None and (not meter or v>=prev[1]))
        area = (v-prev[1] if meter else (v+prev[1])*dt/2) if ok else 0
        db.execute("""INSERT INTO point_bins
         (plan,device,point,slot,step,width,at,value,lo,hi,n,covered,area,gaps,session,code)
         VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)
         ON CONFLICT(plan,point,slot) DO UPDATE SET
          at=excluded.at, value=excluded.value, session=excluded.session, code=excluded.code,
          lo=coalesce(min(lo,excluded.lo),lo,excluded.lo),hi=coalesce(max(hi,excluded.hi),hi,excluded.hi),
          n=n+1,covered=covered+excluded.covered,area=area+excluded.area,gaps=gaps+excluded.gaps""",
         (plan,device,p["id"],at-at%width,step,width,at,v,v,v,dt if ok else 0,area,
          int(bool(prev) and not ok),session,code if v is not None or code!='ok' else 'partial'))
    return True


def trim_bins(db, pressure=False):
    # Oldest complete windows only; rollback of the transaction also restores
    # all evictions. Never remove the current period to manufacture headroom.
    if pressure or db.execute("SELECT (SELECT max(id) FROM point_bins)-(SELECT min(id) FROM point_bins)>=2000000").fetchone()[0]:
        removed = db.execute("""DELETE FROM point_bins WHERE id IN (
           SELECT id FROM point_bins WHERE slot+width<=unixepoch()
           ORDER BY slot,id LIMIT 512)""").rowcount
        if removed:
            db.execute("UPDATE feed_health SET trimmed=trimmed+?",(removed,))


async def park_snapshot(db, raw, period, origin=None):
    """Poll a single virtual gateway instant for all primary meters.

    Modbus clients share the validated input block. MQTT sensors publish that
    same observation through real local 3.1.1 subscriptions. Only decoded,
    enabled tags are admitted. The underlying input block never fills gaps.
    """
    current = db.execute("SELECT id,config FROM feed_plans ORDER BY id DESC LIMIT 1").fetchone()
    if not current:
        return (0, None)
    plan, config = current
    devices = json.loads(config)
    if not any("parkSource" in d for d in devices):
        return (plan, None)
    chosen = [d for d in devices if d.get("parkSource") is True and 0 <= d["kind"] < 12]
    chosen.extend(d for d in devices if d.get("productionSource") is True and d["kind"] in peer.PROCESS_KINDS)
    unique = [d for d in chosen if sum(x["kind"] == d["kind"] for x in chosen) == 1]
    stamp = int.from_bytes(raw[8:12],"big")
    elapsed = stamp-origin if origin is not None else 0
    tick, joint = periods(unique, period)
    timed = any("sampleSeconds" in p for d in unique for p in d["points"])
    if timed:
        unique = [x for d in unique if (x:=due(d,elapsed))["points"]]

    async def instant():
        return raw

    groups = {}
    packets = {}
    for d in unique:
        kind = d["kind"]
        if (d["seconds"] != period and not timed) or not supported(d):
            packets[kind] = d, [None]*len(d["points"]), "mapping"
        elif d["protocol"] == "MQTT":
            groups.setdefault((d["gatewayId"], read_limit(d)), []).append(d)
        else:
            _, values, code = await read_device(d, instant, None)
            packets[kind] = d, values, code

    if groups:
        try:
            local = await asyncio.start_server(
                lambda r,w: peer.handle(r,w,instant,grouped=True),
                "127.0.0.1", 0, limit=512, backlog=24)
        except OSError:
            for group in groups.values():
                for d in group:
                    packets[d["kind"]] = d, [None]*len(d["points"]), "offline"
        else:
            async with local:
                port = local.sockets[0].getsockname()[1]
                size = peer.MAX_FILTERS
                results = await asyncio.gather(*(
                    read_snapshot_group(group[i:i+size], port, stamp)
                    for group in groups.values() for i in range(0, len(group), size)))
                for batch in results:
                    for packet in batch:
                        packets[packet[0]["kind"]] = packet
    packets = [packets[d["kind"]] for d in unique]
    expanded = any(d.get("parkSchema") == 2 for d in devices) or any(d["kind"] >= 9 for d in chosen)
    snapshot = (plan, packets, (27 if expanded else 18))
    if timed:
        return (*snapshot, dict(joint=joint,tick=tick,full=elapsed%joint==0,
                                session=int.from_bytes(raw[4:8],"big")))
    return snapshot


def commit_park(db, seq, stamp, park, gap=False):
    plan, packets, size = park[:3]
    timing = park[3] if len(park)>3 else None
    if packets is None:
        return
    vector = [None]*size
    # The keyed sample list can also carry instantaneous process meters.
    counters = []
    for d, values, code in packets:
        if not values:
            continue
        if not store_due(db,plan,d,stamp,values,code,session=timing["session"] if timing else 0,
                         gap=timing.get("sample_gap",gap) if timing else gap):
            raise ValueError("previous observation")
        for p, value in zip(d["points"], values, strict=True):
            if d["kind"] in peer.PROCESS_KINDS:
                if p.get("key") in peer.fields(d["kind"]):
                    counters.append(dict(id=p["id"], device=d["id"], kind=d["kind"], field=p["key"],
                                         unit=p["unit"], value=value if value is not None and
                                         0 <= value <= 9007199254740991 else None))
                continue
            i = channel(d,p)
            if i is None or value is None or not -2147484 < value < 2147484:
                continue
            if (value < 0 and i != 6) or (i == 7 and value > 100):
                continue
            vector[i] = value
    # Same queue transaction and timestamp as energy. Old 18/27-slot frames
    # keep their original shape. Never look up a latest packet during replay.
    if seq is None:
        return
    payload = dict(values=vector, counters=counters) if counters else vector
    if timing:
        payload = dict(values=vector,step=timing["joint"])
        if counters:
            payload["counters"]=counters
    db.execute("INSERT INTO park_frames(seq,plan,body) VALUES(?,?,?)",
               (seq,plan,json.dumps(payload,separators=(',',':'),allow_nan=False)))


async def read_device(d, read, port):
    blank = [None]*len(d["points"])
    if not supported(d):
        return int(time.time()), blank, "mapping"
    try:
        limit = read_limit(d)
        async with asyncio.timeout(limit):
            if d["protocol"] == "MQTT":
                if not port:
                    raise ConnectionError("peer not owned")
                at, raw = await subscription(d["kind"],port)
            else:
                raw = await read()
                at = int.from_bytes(raw[8:12],"big")
            values = decode(d,raw)
            return at, values, "ok" if None not in values else "partial"
    except (OSError, ValueError, TypeError, KeyError, asyncio.IncompleteReadError):
        return int(time.time()), blank, "offline"


async def collect(db, read, port=peer.PORT):
    cadence = {}
    origins = {}
    prior = None
    devices = []
    server = None
    retry = 0
    slots = asyncio.Semaphore(4)
    pending = {}

    async def accept(reader, writer):
        if slots.locked():
            writer.close()
            return
        async with slots:
            await peer.handle(reader,writer,read)

    async def once(d, plan):
        at, values, code = await read_device(d, read, server.sockets[0].getsockname()[1] if server else None)
        try:
            return save(db,plan,d,at,values,code)
        except sqlite3.OperationalError as err:
            if getattr(err,"sqlite_errorcode",None)!=sqlite3.SQLITE_FULL:
                raise
            return save(db,plan,d,at,values,code,True)

    try:
        while db.execute("SELECT desired FROM control").fetchone()[0]:
            try:
                now = time.monotonic()
                version = db.execute("SELECT max(id) FROM feed_plans").fetchone()[0]
                if version != prior:
                    devices = json.loads(db.execute("SELECT config FROM feed_plans WHERE id=?",(version,)).fetchone()[0])
                    origins.clear()
                    cadence = {d["id"]:now for d in devices}
                    prior = version
                if now >= retry and (server is None or (port and server.sockets[0].getsockname()[1] != port)):
                    retry = now+10
                    # A previous one-shot test peer can still own the preview port.
                    # Never consume an unowned listener. Keep subscriptions private.
                    try:
                        owned = await asyncio.start_server(accept,"127.0.0.1",port,limit=512,backlog=4)
                    except OSError:
                        if server is None:
                            server = await asyncio.start_server(accept,"127.0.0.1",0,limit=512,backlog=4)
                    else:
                        if server:
                            server.close()
                        server = owned
                if not version:
                    await asyncio.sleep(.4)
                    continue
                for key, task in list(pending.items()):
                    if task.done():
                        del pending[key]
                        if not task.result() and key in cadence:
                            # A just-saved plan may have hit the previous second's sample.
                            cadence[key] = min(cadence[key], now+1)
                            origins.pop(key,None)
                # Fixed concurrency; a slow or unavailable peer cannot block the base gateway.
                ready = [d for d in devices if not d.get("parkSource") and not d.get("productionSource") and d["points"] and d["id"] not in pending and cadence[d["id"]] <= now]
                for d in sorted(ready,key=lambda d:cadence[d["id"]])[:4-len(pending)]:
                    key = d["id"]
                    first = key not in origins
                    age = now-origins.setdefault(key,now)
                    elapsed = int(age)
                    steps = {p.get("sampleSeconds",d["seconds"]) for p in d["points"]}
                    wait = min(s-elapsed%s for s in steps)
                    # Never let a fractional wall-clock boundary shorten the
                    # first interval. Reschedule against a monotonic origin.
                    cadence[key] = origins[key] + elapsed + wait
                    group = due(d,elapsed)
                    if group["points"]:
                        pending[key] = asyncio.create_task(once(dict(group,first=first),version))
            except (ValueError, KeyError, TypeError, sqlite3.Error, OSError):
                with contextlib.suppress(sqlite3.Error), db:
                    db.execute("UPDATE feed_health SET error='write'")
                await asyncio.sleep(1)
            idle = min((t for k,t in cadence.items() if t>now and k not in pending),default=now+.2)
            await asyncio.sleep(max(.01,min(.2,idle-time.monotonic())))
    finally:
        for task in pending.values():
            task.cancel()
        await asyncio.gather(*pending.values(),return_exceptions=True)
        if server:
            server.close()
            await server.wait_closed()


@contextlib.asynccontextmanager
async def run(db, read):
    import alarms
    task = asyncio.create_task(collect(db, read))
    observer = asyncio.create_task(alarms.watch(db))
    try:
        yield
    finally:
        task.cancel()
        observer.cancel()
        await asyncio.gather(task, observer, return_exceptions=True)
