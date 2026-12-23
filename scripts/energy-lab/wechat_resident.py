"""Collector outbound worker. Opt-in staging simulator only. No listening port or remote commands."""
from contextlib import closing
import ctypes
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time

HOST='staging.example.com'
ROUTE='/api/v2/energy/alarms/collector'
KEY='alarm-device.dpapi'
STATUS={'idle','disabled','waiting','paired','subscribed','sending','sent','uncertain',
        'limit','expired','revoked','offline','refused','needs_binding','overflow'}


def protect(data,scope,seal):
    from ctypes import wintypes as win
    class Blob(ctypes.Structure):
        _fields_=[('size',win.DWORD),('data',ctypes.c_void_p)]
    buf=ctypes.create_string_buffer(data)
    ent=ctypes.create_string_buffer(('yhcpower:alarm:'+scope).encode())
    src=Blob(len(data),ctypes.addressof(buf))
    salt=Blob(len(ent.raw),ctypes.addressof(ent))
    dest=Blob()
    fn=ctypes.windll.crypt32.CryptProtectData if seal else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src),None,ctypes.byref(salt),None,None,1,ctypes.byref(dest)):
        raise OSError('Current user key unavailable')
    try:return ctypes.string_at(dest.data,dest.size)
    finally:
        ctypes.memset(dest.data,0,dest.size)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dest.data))


def device(folder,enroll=False):
    key=folder/KEY
    if not re.fullmatch('[a-f0-9]{32}',folder.name) or folder.resolve()!=folder or key.is_symlink():
        raise ValueError('scope')
    if enroll and not key.exists():
        blob=protect(secrets.token_hex(32).encode(),folder.name,True)
        with key.open('xb') as f:
            f.write(blob);f.flush();os.fsync(f.fileno())
    if not key.is_file() or key.stat().st_size>4096 or key.stat().st_nlink!=1:
        raise OSError('device')
    token=protect(key.read_bytes(),folder.name,False)
    if not re.fullmatch(b'[a-f0-9]{64}',token):raise ValueError('device')
    return hashlib.sha256(token).hexdigest() if enroll else token.decode()


# A reviewed "still open" result is a short-lived permission to repeat, never
# a durable acknowledgement. Keep bounded timing evidence without incident data.
def audit(db,seq,started,phase,count):
    db.execute("""INSERT OR REPLACE INTO wx_sync_timing(seq,started_ms,elapsed_ms,phase,acks)
                  VALUES(?,?,?,?,?)""",(seq,int(started[0]*1000),
                  max(0,round((time.monotonic()-started[1])*1000)),phase,count))
    db.execute('DELETE FROM wx_sync_timing WHERE seq<=?',(seq-128,))


def install(db):
    with db:
        db.execute("""CREATE TABLE IF NOT EXISTS wx_resident(
        id INTEGER PRIMARY KEY CHECK(id=1),seq INTEGER NOT NULL DEFAULT 0,phase TEXT NOT NULL DEFAULT 'idle',
        contacted INTEGER NOT NULL DEFAULT 0,bound INTEGER NOT NULL DEFAULT 0,credits INTEGER NOT NULL DEFAULT 0,
        request INTEGER NOT NULL DEFAULT 0,last_ack INTEGER NOT NULL DEFAULT 0,dirty INTEGER NOT NULL DEFAULT 0)""")
        db.execute('INSERT OR IGNORE INTO wx_resident(id) VALUES (1)')
        db.execute("""CREATE TABLE IF NOT EXISTS wx_sync_timing(
            seq INTEGER PRIMARY KEY,started_ms INTEGER,elapsed_ms INTEGER,phase TEXT,acks INTEGER)""")
        db.execute("""CREATE TABLE IF NOT EXISTS wx_repeat_review(
            event INTEGER PRIMARY KEY,epoch INTEGER,seq INTEGER,started INTEGER,
            ready REAL,expires REAL)""")
        db.execute('DELETE FROM wx_repeat_review')
        db.execute("INSERT OR IGNORE INTO wx_members VALUES ('phone','我的微信 · 测试云',1)")


def item(row):
    i,ts,l,kind,raw=row
    d=json.loads(raw)
    code=str(d.get('code') or 'SYS')
    unit=str(d.get('unit') or '')
    # Never transmit device/plant names or arbitrary configured addresses.
    return dict(id=i,at=ts,level=l,kind=kind,
        code=code if re.fullmatch('[A-Za-z][A-Za-z0-9_-]{0,12}',code) else 'POINT',
        unit=unit if unit in ('kW','kWh','kWh冷','kWh热','Nm³/h','m³','t','℃','%','V','A','Hz','kvar','MPa','bar') else '',
        value=d.get('value'),limit=d.get('limit'))


def envelope(db):
    epoch,plan,points,seq,request,dirty=db.execute(
        'select epoch,plan,points,seq,request,dirty from wx_scope cross join wx_resident').fetchone()
    levels=[r[0] for r in db.execute("select level from wx_active where member='phone' order by level")]
    events=[]
    if levels:
        rows=db.execute("""SELECT event,started,level,kind,detail FROM wx_visible
          WHERE member='phone' AND ended IS NULL AND confirmed IS NULL
          AND NOT EXISTS(SELECT 1 FROM alarm_actions a WHERE a.event=wx_visible.event)
          ORDER BY level DESC,event LIMIT 513""")
        events=list(map(item,rows))
        if len(events)>512:raise OverflowError()
    return dict(epoch=epoch,plan=plan,points=points,levels=levels,events=events,seq=seq,
                state='active' if levels else 'revoke',link='')


def snapshot(db):
    with db:
        db.execute('BEGIN IMMEDIATE')
        body=envelope(db)
        body['seq']+=1
        db.execute("update wx_resident set seq=?,dirty=1",(body['seq'],))
        return body


def apply(db,body,reply,*,started=None):
    if (not isinstance(reply,dict) or reply.get('epoch')!=body['epoch'] or reply.get('seq')!=body['seq']
            or reply.get('status') not in STATUS or type(reply.get('bound')) is not bool
            or type(reply.get('credits')) is not int or reply['credits'] not in (0,1)
            or type(reply.get('acks')) is not list or any(a not in body['events'] for a in reply['acks'])):
        raise ValueError('Invalid confirmation response')
    written=0
    with db:
        db.execute('BEGIN IMMEDIATE')
        current=envelope(db)
        if any(current[k]!=body[k] for k in ('seq','epoch','plan','points','levels','state')):return 0
        if not db.execute("select desired from control").fetchone()[0]:return 0
        for a in reply['acks']:
            if a not in current['events']:continue
            cur=db.execute("""INSERT INTO alarm_actions(event,request,type,actor,body)
                    VALUES(?,?,'ack','本人微信','小程序确认 · 测试云常驻同步')
                    ON CONFLICT DO NOTHING""",(a['id'],f"wx-cloud:{body['epoch']}:{a['id']}"))
            written+=cur.rowcount
        # Commit confirmations and permissions for the very same response together.
        db.execute('DELETE FROM wx_repeat_review')
        if started is not None:
            audit(db,body['seq'],started,'ok',written)
            ready=time.monotonic()
            expires=min(started[1]+2.5,ready+.85)
            if reply['bound'] and ready<expires and body['events']:
                seen={e['id']:e for e in current['events']}
                confirmed={e['id'] for e in reply['acks']}
                db.executemany("""INSERT INTO wx_repeat_review
                    (event,epoch,seq,started,ready,expires) VALUES(?,?,?,?,?,?)""",
                    [(e['id'],body['epoch'],body['seq'],int(started[0]),ready,expires)
                     for e in body['events'] if e==seen.get(e['id']) and e['id'] not in confirmed])
        db.execute("""update wx_resident set phase=?,bound=?,credits=?,contacted=unixepoch(),
                      dirty=?,request=case when ? then 0 else request end,
                      last_ack=case when ? then unixepoch() else last_ack end""",
                   (reply['status'],reply['bound'],reply['credits'],body['state']=='active',
                    reply['bound'] or not body['levels'],written))
    return written


_outbound=threading.local()


def disconnect():
    conn=getattr(_outbound,'conn',None)
    if conn is not None:
        _outbound.conn=None
        conn.close()


def post(token,body):
    data=json.dumps(body,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()
    if len(data)>131072:raise OverflowError()
    # One TLS connection per worker. Never resend a possibly delivered request.
    # After a broken connection the loop takes a new snapshot and sequence.
    c=getattr(_outbound,'conn',None)
    if c is None:
        c=_outbound.conn=http.client.HTTPSConnection(HOST,timeout=3)
    try:
        c.request('POST',ROUTE,data,{'Content-Type':'application/json','Authorization':'Bearer '+token})
        r=c.getresponse()
        if r.status in (401,403):raise PermissionError('not enrolled')
        if r.status!=200:raise OSError('sync')
        raw=r.read(131073)
        if len(raw)>131072:raise ValueError('reply')
        return json.loads(raw)
    except Exception:
        disconnect()
        raise


def display(code,stop):
    import tkinter as tk
    win=tk.Tk()
    win.title('源和储 · 常驻微信首次绑定')
    win.attributes('-topmost',True)
    win.configure(bg='#12353b')
    for text,size,color in [('在源和储体验版核对本机',15,'white'),(code,32,'#81f5ce'),
                       ('仅在本人手机输入，有效期 10 分钟，请勿转发。',11,'white')]:
        tk.Label(win,text=text,bg='#12353b',fg=color,font=('Microsoft YaHei',size,'bold'),padx=25,pady=11).pack()
    def tick():
        if stop.is_set():win.destroy()
        else:win.after(500,tick)
    win.after(500,tick)
    win.mainloop()


def cycle(db,folder,stop):
    code=None
    hide=None
    shown=False
    failures=0
    while not stop.is_set():
        started=body=None
        active=False
        try:
            requested,dirty,bound=db.execute("SELECT request,dirty,bound FROM wx_resident").fetchone()
            enabled=db.execute("SELECT EXISTS(SELECT 1 FROM wx_active WHERE member='phone')").fetchone()[0]
            if hide and (not enabled or bound or stop.is_set() or time.time()>until or requested!=nonce):
                hide.set();code=hide=None
            if not dirty and not enabled:
                stop.wait(3);continue
            body=snapshot(db)
            if requested and enabled and not bound and not code:
                nonce=requested
                with db:db.execute('update wx_resident set request=0 where request=?',(requested,))
                nonce=0
                code='%08d'%secrets.randbelow(100000000)
                until=time.time()+600
                hide=threading.Event()
                shown=False
            if code:body['link']=hashlib.sha256(code.encode()).hexdigest()
            active=bool(bound and body['events'])
            token=device(folder)
            started=time.time(),time.monotonic()
            reply=post(token,body)
            if stop.is_set():break
            apply(db,body,reply,started=started)
            if hide and not shown and reply['status']=='waiting' and not reply['bound']:
                threading.Thread(target=display,args=(code,hide),daemon=True).start()
                shown=True
            if hide and reply['bound']:hide.set();code=hide=None
            failures=0
            # Start-to-start cadence when a phone can confirm an open incident.
            wait=max(.20,1-(time.monotonic()-started[1])) if reply['bound'] and body['events'] else 4
        except Exception as err:
            phase='refused' if isinstance(err,PermissionError) else 'overflow' if isinstance(err,OverflowError) else 'offline'
            try:
                with db:
                    db.execute('UPDATE wx_resident SET phase=? WHERE phase<>?',(phase,phase))
                    if started is not None:
                        reason='timeout' if isinstance(err,TimeoutError) else 'db' if isinstance(err,sqlite3.Error) else phase
                        audit(db,body['seq'],started,reason,0)
            except sqlite3.Error:pass
            failures=min(8,failures+1)
            if active and phase=='offline':
                wait=min(.5*2**(failures-1),8)
            else:
                wait=min(4*2**(failures-1),60)
        stop.wait(wait)
    disconnect()
    if hide:hide.set()


def start(folder):
    stop=threading.Event()
    if not (folder/KEY).is_file():return stop
    def run():
        while not stop.is_set():
            try:
                with closing(sqlite3.connect((folder/'queue.sqlite3').as_uri()+'?mode=rw',uri=True,timeout=.5)) as db:
                    db.execute('PRAGMA trusted_schema=OFF')
                    db.execute('PRAGMA foreign_keys=ON')
                    install(db)
                    cycle(db,folder,stop)
            except Exception:
                stop.wait(5)
    threading.Thread(name='alarm-outbound',target=run,daemon=True).start()
    return stop
