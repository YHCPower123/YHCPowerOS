"""User-session collector for the fixed loopback simulation only. No application login or site data."""
import asyncio
import contextlib
import json
import zlib
import msvcrt
import os
from pathlib import Path
import re
import shutil
import sqlite3
import struct
import sys
import time

HERE = Path(__file__).resolve().parent

@contextlib.contextmanager
def lease(folder):
    with (folder / 'single-writer.lock').open('a+b') as handle:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)

def allowed(db, login):
    desired, resume = db.execute('SELECT desired,resume FROM control WHERE id=1').fetchone()
    return bool(desired and (not login or resume))

INTERVALS = (1,5,15,30,60,300,900,1800,3600)


def seal_pending(db, version, stamp, width):
    # No UI reader? Seal the prior clock bucket into lossless, bounded replay pages.
    # Keep the final seq as the ack key. If an older page was in flight, an ack
    # for an intermediate seq cannot retire the new page. Timestamp replay is idempotent.
    if width == 1:
        return
    last = db.execute('SELECT seq,t,version FROM readings ORDER BY seq DESC LIMIT 1').fetchone()
    if not last or last[2] != version:
        return
    end, before, _ = last
    if stamp//width == before//width and not db.execute(
            'SELECT 1 FROM readings WHERE seq BETWEEN ? AND ? LIMIT 1 OFFSET 179',(end-179,end)).fetchone():
        return
    start = db.execute('SELECT coalesce(max(seq),0) FROM pending_blocks').fetchone()[0]
    if end-start<2:
        return
    rows = db.execute('''SELECT r.seq,r.t,r.raw,r.gap,p.plan,p.body FROM readings r
        LEFT JOIN park_frames p ON r.seq=p.seq WHERE r.seq>? AND r.version=? AND r.t>=?
        ORDER BY r.seq LIMIT 180''',(start,version,(before//width)*width)).fetchall()
    if len(rows)<2 or rows[-1][0]!=end or rows[0][0]+len(rows)-1!=end or any(r[3] for r in rows[1:]):
        return
    data=[]
    for seq,at,raw,gap,plan,body in rows:
        entry=dict(seq=seq,gap=bool(gap),words=struct.unpack('>42H',raw))
        if int.from_bytes(raw[8:12],'big')!=at:
            raise ValueError('queue time')
        if plan is not None:
            value=json.loads(body)
            entry['park']=dict(plan=plan,**(value if isinstance(value,dict) else {'values':value}))
        data.append(entry)
    encoded=json.dumps(data,separators=(',',':'),allow_nan=False).encode()
    if len(encoded)>16*1024*1024:
        return
    blob=zlib.compress(encoded,3)
    if zlib.decompress(blob)!=encoded:
        raise ValueError('queue compression')
    db.execute('INSERT INTO pending_blocks(seq,frames,payload) VALUES(?,?,?)',(end,len(rows),blob))
    db.execute('DELETE FROM readings WHERE seq>=? AND seq<?',(rows[0][0],end))


def record(db, raw, version, gap, pressure=False, force=False, park=None, archive=1):
    if len(raw) != 84 or raw[:4] != b'YH\x00\x01':
        raise ValueError('lab frame')
    stamp = int.from_bytes(raw[8:12], 'big')
    with db:
        db.execute('BEGIN IMMEDIATE')
        desired, current, last, rotated = db.execute(
            'SELECT desired,version,last,rotated FROM control').fetchone()
        if not desired or current != version or stamp <= last:
            return False
        if park is not None:
            if db.execute("SELECT coalesce(max(id),0) FROM feed_plans").fetchone()[0] != park[0]:
                return False
            if len(park)>3:
                import mapped
                mapped.trim_bins(db,force or (pressure and rotated < stamp//3600))
                if not park[3]["full"]:
                    mapped.commit_park(db,None,stamp,park,gap)
                    db.execute("UPDATE control SET heartbeat=?,status='live' WHERE id=1",(int(time.time()),))
                    return True
            if park[1] is not None:
                # Keep the timestamp and session, but no legacy channel fallback.
                raw = raw[:12] + struct.pack(">18i", *([-2147483648]*18))
        if archive not in INTERVALS:
            raise ValueError('archive interval')
        if archive>1 and not pressure:
            seal_pending(db,version,stamp,archive)
        if pressure and (force or rotated < stamp // 3600):
            extra=db.execute('SELECT coalesce(sum(frames-1),0) FROM pending_blocks').fetchone()[0]
            oldest = db.execute('SELECT min(t) FROM readings').fetchone()[0]
            dropped = 0
            if oldest is not None and oldest // 3600 < stamp // 3600:
                end = (oldest // 3600 + 1) * 3600
                dropped = db.execute('DELETE FROM readings WHERE t < ?', (end,)).rowcount
            elif force:
                count = db.execute('SELECT count(*) FROM readings').fetchone()[0]
                if count < 3:
                    raise sqlite3.OperationalError('insufficient space')
                dropped = db.execute('DELETE FROM readings WHERE seq IN (SELECT seq FROM readings ORDER BY seq LIMIT ?)',
                                     (min(60, (count+9)//10, count-2),)).rowcount
            if dropped:
                dropped += extra-db.execute('SELECT coalesce(sum(frames-1),0) FROM pending_blocks').fetchone()[0]
                db.execute('UPDATE readings SET gap=1 WHERE seq=(SELECT min(seq) FROM readings)')
                if not db.execute('SELECT 1 FROM readings LIMIT 1').fetchone():
                    gap = True
                db.execute('UPDATE control SET removed=removed+?,rotated=?',(dropped,stamp//3600))
        row = db.execute('INSERT INTO readings(t,version,raw,gap) VALUES(?,?,?,?)',
                   (stamp,version,raw,int(gap)))
        if park is not None:
            import mapped
            mapped.commit_park(db,row.lastrowid,stamp,park,gap)
        db.execute("UPDATE control SET last=?,total=total+1,heartbeat=?,status='live' WHERE id=1",
                   (stamp,int(time.time())))
    return True

async def poll():
    reader, writer = await asyncio.open_connection('127.0.0.1',15502)
    try:
        writer.write(bytes([0x59,1,0,0,0,6,61,4,0,0,0,42]))
        await writer.drain()
        packet = await reader.readexactly(93)
        if packet[:13] != bytes([0x59,1,0,0,0,87,61,4,84,0x59,0x48,0,1]):
            raise ValueError('lab header')
        raw = packet[9:]
        stamp = int.from_bytes(raw[8:12],'big')
        if not -1 <= int(time.time())-stamp <= 5:
            raise ValueError('stale')
        for i,x in enumerate(struct.unpack('>18i',raw[12:])):
            if x != -(2**31) and ((i!=6 and x<0) or (i==7 and x>100000)):
                raise ValueError('channel')
        return raw
    finally:
        writer.close()

def signal(db,state,owned):
    with db:
        db.execute('UPDATE control SET status=?,pid=?,heartbeat=?,gateway=?',
                   (state,os.getpid(),int(time.time()),int(owned)))

def lock_conflict(err):
    code = getattr(err, 'sqlite_errorcode', 0)
    return (code & 255) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)


def checkpoint(db, guard):
    # Old Windows Python SQLite builds need checkpoint/reset serialization.
    # Reserve the writer on a separate connection for PASSIVE only. A report
    # can keep an older snapshot; never wait for it or force-truncate its WAL.
    try:
        with guard:
            guard.execute('BEGIN IMMEDIATE')
            db.execute('PRAGMA wal_checkpoint(PASSIVE)').fetchone()
    except sqlite3.OperationalError as err:
        if not lock_conflict(err):
            raise


async def collect(db, folder, guard):
    sys.path.insert(0,str(HERE))
    from gateway import run_gateway
    import mapped
    async with contextlib.AsyncExitStack() as stack:
        configured = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='park_frames'").fetchone()
        if configured:
            await stack.enter_async_context(mapped.run(db, poll))
        owned = False
        signal(db,'connecting',owned)
        gap = True
        prior = None
        next_check = 0
        next_checkpoint = time.monotonic() + 10
        archive_version = None
        anchor = None
        source = None
        last_tick = None
        broken = True
        while allowed(db,False):
            version, period = db.execute('SELECT version,seconds FROM control').fetchone()
            if archive_version!=version:
                config=json.loads(db.execute('SELECT config FROM versions WHERE id=?',(version,)).fetchone()[0])
                archive=config.get('archiveSeconds',1)
                archive_version=version
            if period not in (1,2,5,10) or version<=0 or archive not in INTERVALS:
                raise ValueError('config')
            began = time.monotonic()
            if began >= next_checkpoint:
                checkpoint(db, guard)
                next_checkpoint = began + 10
            delay = period
            target = None
            park = None
            try:
                try:
                    raw = await asyncio.wait_for(poll(),2.5)
                except ConnectionRefusedError:
                    if owned:
                        raise
                    # Bind only the original simulation on a free loopback port.
                    await stack.enter_async_context(run_gateway())
                    owned = True
                    # A refused TCP connection on Windows can consume a whole
                    # polling period. Start the new cadence at actual readiness.
                    began = time.monotonic()
                    signal(db,'connecting',True)
                    raw = await asyncio.wait_for(poll(),2.5)
                at = int.from_bytes(raw[8:12],"big")
                session = raw[4:8]
                park = await mapped.park_snapshot(db,raw,period,anchor) if configured else None
                if park and len(park)>3:
                    signature = (park[0],session,version)
                    if signature != source or anchor is None or at<anchor:
                        if anchor is not None:
                            park = await mapped.park_snapshot(db,raw,period)
                        source, anchor, last_tick, broken, gap = signature, at, None, True, True
                    timing=park[3]
                    delay=timing["tick"]
                    target=at+delay-(at-anchor)%delay+.075
                    if last_tick is not None and at-last_tick!=delay:
                        gap=True
                    # A partial interval never turns into a continuous joint reading.
                    timing["sample_gap"] = gap
                    broken = broken or gap
                    if timing["full"]:
                        gap = broken
                    last_tick=at
                else:
                    # Align a legacy queue to the source second as well. Waiting
                    # one period from each wake-up accumulates console/IO jitter.
                    if source is not None or (last_tick is not None and at-last_tick != period):
                        gap = True
                    source = anchor = None
                    last_tick = at
                    target = at + period + .075
                pressure = False
                if began >= next_check:
                    next_check = began+60
                    try:
                        pressure = shutil.disk_usage(folder).free < 512*1024*1024
                    except OSError:
                        pass
                try:
                    wrote = record(db,raw,version,gap or prior!=version,pressure,park=park,archive=archive)
                except sqlite3.OperationalError as err:
                    if getattr(err,'sqlite_errorcode',None)!=sqlite3.SQLITE_FULL:
                        raise
                    wrote = record(db,raw,version,gap or prior!=version,True,True,park=park,archive=archive)
                if wrote:
                    if park and len(park)>3:
                        if park[3]["full"]:
                            broken = False
                        elif any(code!="ok" for _,_,code in park[1]):
                            broken = True
                    gap = False
                    prior = version
                else:
                    anchor = None
                    gap = True
                    signal(db,'stale',owned)
            except sqlite3.OperationalError as err:
                if not lock_conflict(err):
                    raise
                # A competing *writer* exhausted the short busy wait. Preserve
                # the lease and next poll deadline; never count uncommitted time.
                gap = broken = True
            except (ValueError, OSError, asyncio.IncompleteReadError):
                signal(db,'offline',owned)
                gap = True
            # A stop request wins over an in-flight sample and a pending timer.
            deadline = began+delay if target is None else time.monotonic()+max(.02,min(delay+.15,target-time.time()))
            while time.monotonic()<deadline:
                await asyncio.sleep(min(.4,max(.01,deadline-time.monotonic())))
                if not allowed(db,False):
                    return
                if configured and park and db.execute('SELECT coalesce(max(id),0) FROM feed_plans').fetchone()[0]!=park[0]:
                    anchor=None
                    # Do not count the previous observation under a new mapping.
                    await asyncio.sleep(max(0,min(1,at+1.06-time.time())))
                    break
                if db.execute('SELECT version FROM control').fetchone()[0]!=version:
                    break

def start_notifier(db, folder):
    # This is a local user-session companion. Never block acquisition on an alert.
    import subprocess
    script = HERE / 'alarm_notify.py'
    try:
        if not script.is_file() or script.is_symlink() or script.is_junction():
            return
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alarm_delivery'").fetchone():
            return
        rules = json.loads(db.execute("SELECT body FROM alarm_notices WHERE id=1").fetchone()[0])
        local = any(r['popup'] or r['sound'] for r in rules)
        if local or (db.execute("SELECT 1 FROM sqlite_master WHERE name='wx_active'").fetchone()
                     and db.execute("SELECT 1 FROM wx_active LIMIT 1").fetchone()):
            subprocess.Popen([sys.executable, '-I', '-B', str(script), folder.name],
                             cwd=HERE, close_fds=True, creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, sqlite3.Error, TypeError, ValueError, KeyError):
        pass


def main():
    if len(sys.argv)!=3 or sys.argv[1] not in ('--start','--login') or not re.fullmatch('[a-f0-9]{32}',sys.argv[2]):
        return 2
    folder = HERE.parent / sys.argv[2]
    file = folder/'queue.sqlite3'
    if not file.is_file() or folder.is_junction() or folder.is_symlink() or file.is_symlink():
        return 2
    for suffix in ('-wal', '-shm'):
        sidecar = folder / (file.name + suffix)
        if sidecar.is_symlink() or sidecar.is_junction():
            return 2
    with lease(folder) as acquired:
        if not acquired:
            return 0
        login = sys.argv[1] == '--login'
        while True:
            try:
                with contextlib.closing(sqlite3.connect(file, timeout=.25)) as db:
                    if not allowed(db, login):
                        return 0
                    try:
                        # This queue is local to a single simulator profile. Never
                        # silently continue in a mode where readers stall COMMIT.
                        if db.execute('PRAGMA journal_mode=WAL').fetchone() != ('wal',):
                            raise RuntimeError('queue WAL unavailable')
                        db.execute('PRAGMA synchronous=FULL')
                        db.execute('PRAGMA foreign_keys=ON')
                        db.execute('PRAGMA wal_autocheckpoint=0')
                        db.execute('PRAGMA journal_size_limit=4194304')
                        start_notifier(db, folder)
                        with contextlib.closing(sqlite3.connect(file, timeout=0)) as guard:
                            worker=None
                            try:
                                if (folder/'alarm-device.dpapi').is_file():
                                    import importlib.util
                                    spec=importlib.util.spec_from_file_location('wechat_resident',HERE/'wechat_resident.py')
                                    if spec and spec.loader:
                                        module=importlib.util.module_from_spec(spec)
                                        spec.loader.exec_module(module)
                                        worker=module.start(folder)
                            except Exception:
                                # Cloud faults must not prevent local collection.
                                pass
                            try:
                                asyncio.run(collect(db, folder, guard))
                            finally:
                                if worker:worker.set()
                    except Exception as err:
                        if isinstance(err, sqlite3.OperationalError) and lock_conflict(err):
                            raise
                        with db:
                            db.execute("UPDATE control SET pid=0,status='failed',heartbeat=?,gateway=0",
                                       (int(time.time()),))
                        return 1
                    with db:
                        db.execute("UPDATE control SET pid=0,status='stopped',heartbeat=?,gateway=0",
                                   (int(time.time()),))
                    return 0
            except sqlite3.OperationalError as err:
                if not lock_conflict(err):
                    raise
                # In particular an old DELETE-mode reader may still be closing
                # on first start. Recheck desired/resume before every retry.
                time.sleep(.2)

if __name__=='__main__':
    sys.exit(main())
