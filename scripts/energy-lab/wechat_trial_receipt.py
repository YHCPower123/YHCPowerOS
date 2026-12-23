"""Apply an authenticated single-recipient staging receipt to the simulation only.

No HTTP listener, local file inbox, simulated provider receipt or delegated login.
Caller owns an authenticated operator transport. Only minimal event data leaves it.
"""
import json
import time


def _guard(condition):
    if not condition:
        raise PermissionError('Trial unavailable')


def pending(db, event_id):
    row=db.execute("""SELECT m.id,m.epoch,m.started,m.detail
        FROM wx_visible m CROSS JOIN control c
        WHERE m.event=? AND m.level=2 AND m.member='shift' AND m.kind='high'
        AND m.ended IS NULL AND m.confirmed IS NULL
        AND m.label='仿真示例进线 累计购电 P02'
        AND c.desired=1 AND c.status='live' AND abs(c.heartbeat-unixepoch())<30
        AND NOT EXISTS(SELECT 1 FROM alarm_actions a WHERE a.event=m.event)""",
        (event_id,)).fetchone()
    _guard(row)
    ref,epoch,started,raw=row
    detail=json.loads(raw)
    _guard(detail['plan']==13 and detail['deviceName']=='仿真示例进线'
           and detail['pointName']=='累计购电' and detail['code']=='P02'
           and detail['unit']=='kWh' and detail['limit']==1 and detail['value']>1
           and 0<=time.time()-started<1450)
    return dict(ref=ref,epoch=epoch,event=dict(event=event_id,started=started,
        point='P02',plan=13,type='high',level=2))


def consume(db,message,record,receipt):
    event=record['event']['event']
    _guard(type(message) is int and 10**14<=message<2**53 and
           receipt==dict(message=message,event=record['event'],state='ack'))
    request='wx-stage-ack-'+str(message)
    with db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute("SELECT 1 FROM alarm_actions WHERE request=? AND type='ack' AND event=?",
                      (request,event)).fetchone():
            return False
        _guard(pending(db,event)==record)
        db.execute("""INSERT INTO alarm_actions(event,request,type,actor,body)
                       VALUES(?,?,'ack','微信联验接收人','微信小程序确认（仿真点位）')""",
                   (event,request))
        return True
