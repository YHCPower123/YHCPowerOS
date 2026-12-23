"""Private WeChat subscription-message simulator. No provider, account or external network access.
Identity is bound by the native launcher. The mobile client never selects an actor.
"""
from contextlib import closing
import json
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time

LEVEL = ('', '一般', '重要', '紧急')
EVENT = dict(high='高于上限',low='低于下限',offline='设备离线',missing='点位断采',
             invalid='读数无效',rollback='累计读数回退',interrupt='采集中断')


def subscription(member, message, level, kind, label, started):
    """Template placeholders for this lab only. Never an approved public template."""
    return dict(touser='lab-'+member,template_id='lab-incident-v1',
                page='pages/alarm/index?message='+str(message),lang='zh_CN',
                data=dict(thing1=dict(value=label[:20]),phrase2=dict(value=LEVEL[level]),
                          thing3=dict(value=EVENT.get(kind,'状态异常')),
                          time4=dict(value=time.strftime('%Y-%m-%d %H:%M:%S',time.localtime(started)))))


def dispatch(db):
    # Simulate acceptance by the bound subscriber's mailbox exactly once.
    # Do not contact a provider or hold a write lock while waiting on a network.
    pending="""SELECT id,member,level,kind,label,started FROM wx_visible
        WHERE member<>'phone' AND sent IS NULL AND ended IS NULL AND confirmed IS NULL
        AND EXISTS(SELECT 1 FROM control WHERE desired=1) ORDER BY id LIMIT 48"""
    if not db.execute(pending).fetchone():
        return 0
    with db:
        db.execute('BEGIN IMMEDIATE')
        batch=db.execute(pending).fetchall()
        for mid,member,level,kind,label,at in batch:
            card=subscription(member,mid,level,kind,label,at)
            db.execute("UPDATE wx_outbox SET sent=unixepoch(),card=? WHERE id=? AND sent IS NULL",
                       (json.dumps(card,ensure_ascii=False),mid))
        return len(batch)


def identity(db, member, epoch):
    if member=='phone':raise PermissionError()
    row=db.execute("SELECT name FROM wx_active WHERE member=? AND epoch=? LIMIT 1",(member,epoch)).fetchone()
    if not row:
        raise PermissionError()
    return row[0]


def inbox(db, member, epoch):
    with db:
        db.execute("BEGIN")
        name=identity(db,member,epoch)
        rows=db.execute("""SELECT id,event,level,started,sent,card,detail,ended,confirmed,actor,label,kind
            FROM wx_visible WHERE member=? AND epoch=? AND sent IS NOT NULL
            ORDER BY (ended IS NULL AND confirmed IS NULL) DESC,id DESC LIMIT 30""",(member,epoch)).fetchall()
        result=[]
        for mid,event,level,start,sent,card,detail,end,ack,actor,label,kind in rows:
            d=json.loads(detail)
            msg=json.loads(card)['data']
            value=''
            if kind in ('high','low') and d.get('value') is not None:
                op='>' if kind=='high' else '<'
                value=f"{d['value']} {d['unit']}  {op}  {d['limit']} {d['unit']}"
            result.append(dict(id=mid,event=event,level=level,started=start,sent=sent,
                               title=msg['thing3']['value'],grade=msg['phrase2']['value'],
                               label=label,reading=value,at=msg['time4']['value'],actor=actor,
                               confirmed=ack,ended=end,state='ended' if end else 'ack' if ack else 'new'))
        return dict(name=name,items=result)


def confirm(db, member, epoch, mid):
    # The message id is not an authorization. Under the same lock recheck the
    # subscription, its enabled site/epoch, intended audience and incident.
    if type(mid) is not int or not 0<mid<2**53:
        raise PermissionError()
    with db:
        db.execute('BEGIN IMMEDIATE')
        name=identity(db,member,epoch)
        row=db.execute("""SELECT event,ended,confirmed FROM wx_visible
            WHERE member=? AND epoch=? AND id=? AND sent IS NOT NULL""",(member,epoch,mid)).fetchone()
        if not row:
            raise PermissionError()
        event,end,ack=row
        if end:
            return 'ended'
        if ack:
            return 'ack'
        db.execute("""INSERT INTO alarm_actions(event,request,type,actor,body)
                      VALUES(?,?,'ack',?,'微信手机端确认')""",
                   (event,'wx-lab-confirm-'+str(event),name))
        return 'ack'


def serve(file, member, epoch):
    # Short-lived receiver preview. A fixed server-side identity, no CORS, no LAN,
    # no telemetry upload. Never log URLs, local session material or request data.
    from http.server import BaseHTTPRequestHandler,HTTPServer
    import os
    html=Path(__file__).with_name('wechat_mobile.html')
    if html.is_symlink() or html.is_junction():
        return 2
    page=html.read_bytes()
    nonce=secrets.token_urlsafe(32)
    last=time.monotonic()
    until=last+900
    class Phone(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def send(self,status,payload):
            self.send_response(status)
            self.send_header('Cache-Control','no-store')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            mime='text/html' if isinstance(payload,bytes) else 'application/json'
            body=payload if isinstance(payload,bytes) else json.dumps(payload).encode()
            self.send_header('Content-Type',mime+'; charset=utf-8')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        def do_GET(self):
            if self.path!='/' or self.headers.get('Host')!=host:
                return self.send(404,{})
            self.send(200,page)
        def do_POST(self):
            nonlocal last
            if (self.headers.get('Host')!=host or self.headers.get('Origin')!=origin or
                self.headers.get('Content-Type')!='application/json' or
                not secrets.compare_digest(self.headers.get('X-Lab','').encode(),nonce.encode())
                or self.path not in ('/inbox','/confirm') or time.monotonic()>=until):
                return self.send(403,{})
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 2<=n<=96 or self.headers.get('Transfer-Encoding'):
                    raise ValueError()
                arg=json.loads(self.rfile.read(n))
                if type(arg) is not dict or set(arg)!=({'id'} if self.path=='/confirm' else set()):
                    raise ValueError()
                result=(inbox(db,member,epoch) if self.path=='/inbox' else
                        dict(state=confirm(db,member,epoch,arg['id'])))
                last=time.monotonic()
                self.send(200,result)
            except PermissionError:
                self.send(403,{})
            except (ValueError,TypeError):
                self.send(400,{})
            except sqlite3.Error:
                self.send(503,{})
    class Local(HTTPServer):
        allow_reuse_address=False
        def server_bind(self):
            # Avoid HTTPServer's reverse DNS lookup.
            import socketserver
            socketserver.TCPServer.server_bind(self)
        def get_request(self):
            conn,addr=super().get_request()
            conn.settimeout(2)
            return conn,addr
        def handle_error(self,*args):
            pass
    with closing(sqlite3.connect(file.as_uri()+'?mode=rw',uri=True,timeout=.3)) as db:
        db.executescript("pragma trusted_schema=off;pragma foreign_keys=on;pragma wal_autocheckpoint=0;")
        identity(db,member,epoch)
        with Local(('127.0.0.1',0),Phone) as server:
            host='127.0.0.1:'+str(server.server_address[1])
            origin='http://'+host
            server.timeout=.8
            os.startfile(origin+'/#'+nonce)
            while time.monotonic()<min(until,last+90):
                server.handle_request()
                try:
                    identity(db,member,epoch)
                except PermissionError:
                    break
    return 0


def main():
    if (len(sys.argv)!=4 or not re.fullmatch('[a-f0-9]{32}',sys.argv[1])
        or sys.argv[2] not in ('shift','ops','lead') or not re.fullmatch('[1-9][0-9]{0,15}',sys.argv[3])):
        return 2
    here=Path(__file__).absolute().parent
    folder=here.parent/sys.argv[1]
    file=folder/'queue.sqlite3'
    for path in [here,here.parent,folder,file,folder/'queue.sqlite3-shm',folder/'queue.sqlite3-wal']:
        if path.is_symlink() or path.is_junction():
            return 2
    if not file.is_file():
        return 2
    return serve(file,sys.argv[2],int(sys.argv[3]))

if __name__=='__main__':
    sys.exit(main())
