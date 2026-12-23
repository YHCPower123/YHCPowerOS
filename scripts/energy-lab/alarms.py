"""Alarm transitions over the local simulator's committed, decoded observations."""
import asyncio
import json
import math
import sqlite3
import time


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def tick(db, now):
    # One short transaction on the worker's existing writer. Never hold it across
    # a socket or an await. A failed commit rolls back the cursor and events.
    with db:
        db.execute("BEGIN IMMEDIATE")
        desired, status, beat, period = db.execute(
            "SELECT desired,status,heartbeat,seconds FROM control").fetchone()
        if not desired:
            return
        current = db.execute("SELECT id,config FROM feed_plans ORDER BY id DESC LIMIT 1").fetchone()
        plan, devices = (current[0], json.loads(current[1])) if current else (0, [])
        revision, effective, raw = db.execute("SELECT revision,effective,body FROM alarm_settings").fetchone()
        settings = json.loads(raw)
        overrides = {r['point']:r for r in settings['points']}
        prior = db.execute("SELECT stamp,cursor,body FROM alarm_state").fetchone()
        state = json.loads(prior[2]) if prior else {}
        cursor = prior[1] if prior else db.execute("SELECT coalesce(max(seq),0) FROM feed_packets").fetchone()[0]
        opened = {row[0] for row in db.execute("SELECT token FROM alarm_events WHERE ended IS NULL")}

        def close(token, at, reason='normal'):
            if token in opened:
                db.execute("UPDATE alarm_events SET ended=max(started,?),reason=? WHERE token=? AND ended IS NULL",
                           (at, reason, token))
                opened.remove(token)

        def start(token, kind, at, limit, device=None, point=None, value=None, count=1):
            if token in opened:
                return
            d, p = device or {}, point or {}
            label = ' '.join([d.get('name',''),p.get('name',''),p.get('code','')]).strip() or '后台采集'
            detail = dict(deviceName=d.get('name',''),pointName=p.get('name',''),unit=p.get('unit',''),
                          code=p.get('code',''),value=value,limit=limit,plan=plan,revision=revision,n=count)
            db.execute("""INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
                          VALUES(?,?,?,?,?,?,?)""",
                       (token,kind,d.get('id',''),p.get('id',''),at,dump(detail),label))
            opened.add(token)

        if state.get('plan') != plan:
            for key in list(opened):
                if key != 'interrupt':
                    close(key, now, 'changed')
            state = dict(plan=plan,points={},devices={},live=state.get('live',now))

        interruption = max(settings['interrupt'], period*2+3)
        last = state['live']
        healthy = status == 'live' and 0 <= now-beat < interruption
        if now-last >= interruption:
            start('interrupt','interrupt',last+interruption,interruption)
        if healthy:
            state['live'] = max(beat,last)
            close('interrupt',now)

        by_device = {d['id']:d for d in devices}
        rules = {}
        for d in devices:
            key = d['id']
            if state.get('offline') != settings['offline']:
                close('d:'+key,now,'changed')
                state['devices'][key] = 0
            for p in d['points']:
                pid = p['id']
                r = overrides.get(pid,{})
                if (r.get('device'),r.get('unit'),r.get('mode')) != (key,p.get('unit'),p.get('mode')):
                    r = {}
                rules[pid] = r
                if state['points'].get(pid,{}).get('rule') != r:
                    for kind in ('invalid','missing','high','low','rollback'):
                        close(kind+':'+pid,now,'changed')
                    state['points'][pid] = dict(rule=r,seen=now,since=effective)
        state['offline'] = settings['offline']
        rows = db.execute("""SELECT seq,device,at,code,body FROM feed_packets
                             WHERE seq>? AND plan=? ORDER BY seq LIMIT 256""",(cursor,plan)).fetchall()
        for cursor, key, at, mark, raw_values in rows:
            d = by_device.get(key)
            if not d:
                continue
            quality, suffix, indices = mark.partition('|')
            offline = quality == 'offline'
            dev = 'd:'+key
            if offline:
                state['devices'][key] += 1
                if state['devices'][key] >= settings['offline']:
                    start(dev,'offline',at,settings['offline'],d)
            else:
                state['devices'][key] = 0
                if quality in ('ok','partial'):
                    close(dev,at)
            values = json.loads(raw_values)
            # Partial cadence packets deliberately carry null in non-due slots.
            for i in (map(int,indices.split(',')) if suffix else range(len(d['points']))):
                p = d['points'][i]
                pid = p['id']
                s, r = state['points'][pid], rules[pid]
                if not r.get('enabled',True) or cursor <= s['since']:
                    continue
                gap = (at-s['seen']) > r.get('miss',3)*p.get('sampleSeconds',d['seconds']) + 2
                s['seen'] = at
                if gap or offline:
                    s['runs'] = {}
                    s.pop('previous',None)
                if offline:
                    continue
                close('missing:'+pid,at)
                v = values[i]
                valid = type(v) in (int,float) and math.isfinite(v)
                s['bad'] = 0 if valid else s.get('bad',0)+1
                if not valid:
                    s['runs'] = {}
                    if s['bad'] >= r.get('miss',3):
                        start('invalid:'+pid,'invalid',at,r.get('miss',3),d,p)
                    continue
                close('invalid:'+pid,at)
                if p.get('mode') == 'counter':
                    if v < s.get('previous',v):
                        start('rollback:'+pid,'rollback',at,s['previous'],d,p,v)
                    else:
                        close('rollback:'+pid,at)
                    s['previous'] = v
                for kind in ('high','low'):
                    limit = r.get(kind)
                    token = kind+':'+pid
                    if limit is not None and (v > limit if kind=='high' else v < limit):
                        counts = s.setdefault('runs',{})
                        counts[kind] = counts.get(kind,0)+1
                        if counts[kind] >= r['n']:
                            start(token,kind,at,limit,d,p,v,r['n'])
                    else:
                        s.get('runs',{}).pop(kind,None)
                        close(token,at)

        if healthy and len(rows) < 256:
            for d in devices:
                if state['devices'][d['id']]:
                    continue
                for p in d['points']:
                    pid = p['id']
                    s, r = state['points'][pid], rules[pid]
                    wait = p.get('sampleSeconds',d['seconds'])*r.get('miss',3)+2
                    if r.get('enabled',True) and now-s['seen'] >= wait:
                        start('missing:'+pid,'missing',s['seen']+wait,wait,d,p)
        db.execute("INSERT OR REPLACE INTO alarm_state(id,stamp,cursor,body) VALUES(1,?,?,?)",
                   (now,cursor,dump(state)))


async def watch(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alarm_state'").fetchone():
        return
    while True:
        try:
            tick(db,int(time.time()))
        except (sqlite3.Error, KeyError, TypeError, IndexError, ValueError, OverflowError):
            # Never block measurement recovery. The UI checks the persisted
            # observer timestamp separately from the collector heartbeat.
            pass
        await asyncio.sleep(1)
