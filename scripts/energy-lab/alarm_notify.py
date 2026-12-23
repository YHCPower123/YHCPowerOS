"""Per-profile Windows notification companion. Only reads this simulator's committed incidents.
No socket, no remote users and no dependence on a live WebView. Independent of acquisition.
"""
import contextlib
import ctypes
import json
import msvcrt
from pathlib import Path
import re
import sqlite3
import sys
import time

LEVEL = ('未分级', '一般', '重要', '紧急')
KIND = dict(high='高于上限', low='低于下限', offline='设备离线', missing='点位断采',
            invalid='读数无效', rollback='累计读数回退', interrupt='采集中断')


@contextlib.contextmanager
def lease(folder):
    with (folder / 'notification.lock').open('a+b') as stream:
        stream.seek(0)
        try:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)


def config(db):
    desired, body = db.execute("SELECT desired,body FROM control CROSS JOIN alarm_notices").fetchone()
    return json.loads(body) if desired else []


def watchdog(db, now):
    # The sampler cannot announce its own failure. Recheck the same durable live
    # checkpoint under the writer lock; never invent observations during a gap.
    def check():
        desired, status, beat, period, raw, revision, live, plan, opened = db.execute("""
          SELECT desired,status,heartbeat,seconds,s.body,s.revision,
          (SELECT json_extract(body,'$.live') FROM alarm_state),
          coalesce((SELECT max(id) FROM feed_plans),0),
          (SELECT id FROM alarm_events WHERE token='interrupt' AND ended IS NULL)
          FROM control CROSS JOIN alarm_settings s""").fetchone()
        limit = max(period*2+3, json.loads(raw)['interrupt'])
        last = max(live or 0, beat if status=='live' or not live else 0)
        overdue = desired and last > 0 and now-last >= limit
        if overdue and not opened:
            return 'open',last+limit,dict(plan=plan,revision=revision,limit=limit,n=1,
                                        unit='',deviceName='',pointName='',code='',value=None)
        if opened and desired and status=='live' and 0 <= now-beat < limit:
            return 'close', opened, None
    if not check():
        return
    with db:
        db.execute('BEGIN IMMEDIATE')
        op = check()
        if not op:
            return
        if op[0]=='open':
            db.execute("""INSERT INTO alarm_events(token,kind,device,point,started,detail,label)
                       VALUES('interrupt','interrupt','','',?,?,'后台采集')""",(op[1],json.dumps(op[2])))
        else:
            db.execute("UPDATE alarm_events SET ended=max(started,?),reason='normal' WHERE id=?",(now,op[1]))


def pending(db, now, visible=False):
    # Read the applied channels, frozen level and acknowledgement in one snapshot.
    # Standalone local profiles have no resident worker. During an upgrade a
    # bound profile may be visible before the worker installs its review table.
    tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE name IN ('wx_resident','wx_repeat_review','wx_visible')")}
    join=''
    review='0,NULL,NULL,NULL'
    if {'wx_resident','wx_visible'} <= tables:
        join="""LEFT JOIN wx_visible v ON v.event=e.id AND v.member='phone'
                LEFT JOIN wx_resident w ON w.id=1 AND w.bound=1 AND v.event IS NOT NULL"""
        review='w.id,NULL,NULL,NULL'
        if 'wx_repeat_review' in tables:
            join+=""" LEFT JOIN wx_repeat_review h ON h.event=e.id AND h.epoch=v.epoch
                      AND h.seq=w.seq AND w.phase NOT IN ('offline','overflow','refused')"""
            review='w.id,h.started,h.ready,h.expires'
    rows = db.execute(f"""SELECT e.id,g.level,e.label,e.kind,e.detail,e.started,
        d.popup_at,d.sound_at,n.body,{review}
        FROM alarm_events e JOIN alarm_event_grades g ON g.event=e.id
        LEFT JOIN alarm_delivery d ON d.event=e.id
        CROSS JOIN alarm_notices n CROSS JOIN control c {join}
        WHERE c.desired=1 AND e.ended IS NULL AND NOT EXISTS
        (SELECT 1 FROM alarm_actions a WHERE a.event=e.id)
        ORDER BY g.level DESC,e.started,e.id""").fetchall()
    events = []
    mono=time.monotonic()
    for num,level,label,kind,raw,at,pop,snd,body,bound,checked,ready,expires in rows:
        p = json.loads(body)[level-1]
        step = p['seconds']
        def due(last):
            if last is None:return True
            if step<=0 or now<last+step:return False
            # A repeat must be based on a check started AFTER that channel came
            # due. A stalled/offline worker cannot turn silence into permission.
            return not bound or (checked is not None and last+step<=checked<=now
                                  and now-checked<=2 and ready<=mono<expires)
        popup = p['popup'] and due(pop)
        sound = p['sound'] and due(snd)
        if popup or sound or (visible and p['popup']):
            events.append(dict(id=num, level=level, label=label, kind=kind, detail=json.loads(raw),
                               at=at, popup=popup, sound=sound, allowed=p['popup'], repeat=pop is not None, last_popup=pop))
    return events


def delivered(db, row, now, popup, sound):
    if not (popup or sound):
        return
    with db:
        db.execute("""INSERT INTO alarm_delivery(event,popup_at,sound_at,popups,sounds) VALUES(?,?,?,?,?)
            ON CONFLICT(event) DO UPDATE SET popup_at=coalesce(excluded.popup_at,popup_at),
            sound_at=coalesce(excluded.sound_at,sound_at),
            popups=popups+excluded.popups,sounds=sounds+excluded.sounds""",
                   (row['id'], now if popup else None, now if sound else None, int(popup), int(sound)))


def confirm(db, num, actor):
    # Equivalent to a first acknowledgement from the desktop. Never close the incident.
    actor = actor.strip()
    if not actor or len(actor)>40 or not actor.isprintable():
        return False
    with db:
        written = db.execute("""INSERT INTO alarm_actions(event,request,type,actor,body)
            SELECT e.id,'popup-confirm-'||e.id,'ack',?,'桌面弹窗确认'
            FROM alarm_events e JOIN alarm_event_grades g ON g.event=e.id
            CROSS JOIN control CROSS JOIN alarm_notices n
            WHERE e.id=? AND desired=1 AND e.ended IS NULL
            AND json_extract(n.body,'$['||(g.level-1)||'].popup')=1
            AND NOT EXISTS(SELECT 1 FROM alarm_actions a WHERE a.event=e.id)""",(actor,num))
        return written.rowcount == 1


def pulse(db, now, fault):
    with db:
        db.execute("UPDATE alarm_notices SET pulse=?,fault=? WHERE id=1",(now,fault))


def chime():
    import winsound
    winsound.PlaySound('SystemExclamation', winsound.SND_ALIAS | winsound.SND_ASYNC)


class Toast:
    """One non-modal window per simulator. Do not redirect focus from the user's work."""
    def __init__(self, db):
        import tkinter as tk
        self.tk = tk
        self.db = db
        self.shown = None
        self.editing = False
        self.until = 0
        self.since = 0
        win = self.win = tk.Tk()
        win.withdraw()
        win.title('源和储 · 设备告警')
        win.configure(background='#0b1f33')
        win.resizable(False,False)
        win.protocol('WM_DELETE_WINDOW', self.hide)
        self.banner = tk.Label(win,font=('Microsoft YaHei UI',11,'bold'),padx=16,pady=7,anchor='w')
        self.banner.pack(fill='x')
        def label(size, color):
            widget=tk.Label(win,font=('Microsoft YaHei UI',size),fg=color,bg='#0b1f33',
                            wraplength=366,justify='left',anchor='w')
            widget.pack(fill='x',padx=16,pady=(6,0))
            return widget
        self.title = label(12,'#f0f6ff')
        self.reading = label(10,'#bcdaef')
        self.hint = label(9,'#9cb8d2')
        self.actor = tk.Entry(win,font=('Microsoft YaHei UI',11),relief='flat')
        self.buttons = tk.Frame(win,bg='#0b1f33')
        self.buttons.pack(fill='x',padx=16,pady=12)
        def button(text,cmd,fg,bg):
            btn=tk.Button(self.buttons,text=text,command=cmd,bg=bg,fg=fg,relief='flat',
                          font=('Microsoft YaHei UI',10),padx=14,pady=3,cursor='hand2')
            btn.pack(side='right',padx=(8,0))
            return btn
        self.ack = button('确认告警',self.accept,'#0a2134','#74e8cf')
        button('收起',self.hide,'#edf8ff','#254561')
        win.bind('<Escape>',lambda e:self.hide())
        self.actor.bind('<Return>',lambda e:self.accept())

    def position(self):
        from ctypes import wintypes as w
        user = ctypes.windll.user32
        area = w.RECT()
        if not user.SystemParametersInfoW(48,0,ctypes.byref(area),0):
            raise OSError('work area')
        self.win.update_idletasks()
        width = min(max(408,self.win.winfo_reqwidth()), area.right-area.left-24)
        height = self.win.winfo_reqheight()
        self.win.geometry(f'{width}x{height}+{max(0,area.right-width-30)}+{max(0,area.bottom-height-62)}')

    def activate(self, enabled):
        from ctypes import wintypes as w
        user = ctypes.windll.user32
        user.GetParent.restype=w.HWND
        handle=w.HWND(user.GetParent(w.HWND(self.win.winfo_id())))
        ex=user.GetWindowLongW(handle,-20)
        # WS_EX_NOACTIVATE during display, allow focus only on an explicit click.
        user.SetWindowLongW(handle,-20,ex & ~0x08000000 if enabled else ex | 0x08000000)
        if enabled:
            user.SetForegroundWindow(handle)

    def show(self, row, total):
        if self.editing:
            return False
        self.shown = row['id']
        grade = row['level']
        stamp = time.strftime('%H:%M:%S', time.localtime(row['at']))
        kind = KIND.get(row['kind'],'点位异常')
        text = '重复提醒' if row['repeat'] else '新告警'
        self.banner.configure(text=f"{LEVEL[grade]}  ·  {kind}      #{self.shown}    {text}",
                              bg=['','#175792','#754306','#9b293f'][grade],fg='white')
        self.title.configure(text=row['label'][:90])
        d = row['detail']
        reading = f"{stamp} 触发"
        if row['kind'] in ('high','low'):
            op = '>' if row['kind']=='high' else '<'
            reading += f"    {d['value']} {d['unit']}  {op}  {d['limit']} {d['unit']}"
        self.reading.configure(text=reading)
        self.hint.configure(text=f'{total} 条待处理 · 收起后仍会提醒')
        self.ack.configure(text='确认告警')
        self.position()
        # Revalidate after layout, immediately before exposing the window.
        if not any(r['id']==row['id'] and r['popup'] for r in pending(self.db,int(time.time()))):
            self.hide()
            return None
        self.activate(False)
        self.win.attributes('-topmost',True)
        self.win.deiconify()
        self.win.update_idletasks()
        self.since = time.monotonic()
        self.until = self.since+9
        return self.win.winfo_viewable() == 1

    def accept(self):
        if not self.editing:
            self.editing=True
            self.hint.configure(text='请输入操作人或值班代号。仅确认本条，不解除告警。')
            self.actor.pack(before=self.buttons,fill='x',padx=16,pady=(6,0),ipady=3)
            self.ack.configure(text='提交确认')
            self.activate(True)
            self.position()
            self.actor.focus_set()
            self.until = time.monotonic()+90
            return
        try:
            if confirm(self.db,self.shown,self.actor.get()):
                self.hide()
            else:
                self.hint.configure(text='请填写 1–40 字操作人，已恢复或已确认的告警不可重复确认。')
        except sqlite3.Error:
            self.hint.configure(text='暂未确认保存结果，请在告警管理中核对。')

    def hide(self):
        self.win.withdraw()
        self.shown=None
        self.editing=False
        self.actor.delete(0,'end')
        self.actor.pack_forget()
        self.win.geometry('')

    def refresh(self):
        self.win.update()
        if self.shown and time.monotonic() >= self.until:
            self.hide()


def wechat_dispatcher():
    # -I ignores the working directory. Load only the adjacent simulator component.
    import importlib.util
    path=Path(__file__).absolute().with_name('wechat_lab.py')
    if not path.is_file() or path.is_symlink() or path.is_junction():
        return None
    spec=importlib.util.spec_from_file_location('wechat_lab',path)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.dispatch


def run(db):
    try:
        dispatch=wechat_dispatcher()
    except (ImportError, OSError, SyntaxError):
        dispatch=None
    next_wx=0
    wx_error=False
    toast = None
    next_check = next_pulse = 0
    last_fault = ''
    retry = {}
    while True:
        mono = time.monotonic()
        now = int(time.time())
        if toast:
            toast.refresh()
        if mono < next_check:
            time.sleep(.05)
            continue
        next_check = mono + .36
        try:
            rules = config(db)
            remote = bool(rules and db.execute("SELECT 1 FROM sqlite_master WHERE name='wx_active'").fetchone()
                          and db.execute("SELECT 1 FROM wx_active LIMIT 1").fetchone())
            if not remote and not any(r['popup'] or r['sound'] for r in rules):
                pulse(db,0,'')
                return
            watchdog(db,now)
            if remote and mono>=next_wx:
                try:
                    if not dispatch:
                        raise RuntimeError('missing simulation adapter')
                    dispatch(db)
                    wx_error=False
                except (sqlite3.Error, RuntimeError, ValueError, KeyError, TypeError):
                    wx_error=True
                next_wx=mono+(3 if wx_error else 1)
            rows = pending(db,now,visible=True)
            if toast and toast.shown and not any(r['id']==toast.shown and r['allowed'] for r in rows):
                toast.hide()
            # Coalesce simultaneous sounds. Present each popup independently,
            # giving new events priority over repeats and never crediting a hidden row.
            sound = [r for r in rows if r['sound']]
            pop = [r for r in rows if r['popup']]
            fault = 'wechat' if remote and wx_error else ''
            if sound and mono >= retry.get('sound',0):
                try:
                    sound=[r for r in pending(db,int(time.time())) if r['sound']]
                    if sound:chime()
                    retry.pop('sound',None)
                except (OSError,RuntimeError,ImportError):
                    retry['sound'] = mono+15
            shown = None
            if pop and mono >= retry.get('popup',0):
                try:
                    if toast is None:
                        toast = Toast(db)
                    # Creation, chime, process suspension or an earlier popup may
                    # have raced an acknowledgement. Never trust the queued row.
                    pop = [r for r in pending(db,int(time.time())) if r['popup']]
                    if pop and not toast.editing and (not toast.shown or mono-toast.since>=3):
                        target = min(pop,key=lambda r: (r['repeat'],r['last_popup'] or 0,-r['level'],r['at']))
                        result=toast.show(target,len(pop))
                        if result is False:
                            raise RuntimeError('popup not shown')
                        if result:shown = target['id']
                        retry.pop('popup',None)
                except Exception:
                    retry['popup'] = mono+15
            sounded = {r['id'] for r in sound} if 'sound' not in retry else set()
            for num in sounded | ({shown} if shown is not None else set()):
                delivered(db,dict(id=num),int(time.time()),shown==num,num in sounded)
            if pop and 'popup' in retry:
                fault = 'popup'
            elif sound and 'sound' in retry:
                fault = 'sound'
            if mono>=next_pulse or last_fault!=fault:
                pulse(db,now,fault)
                next_pulse=mono+4
                last_fault=fault
        except sqlite3.Error:
            # Lock or disk failure: re-read the current state before retry.
            next_check=mono+1


def main():
    if len(sys.argv)!=2 or not re.fullmatch('[a-f0-9]{32}',sys.argv[1]):
        return 2
    here = Path(__file__).absolute().parent
    folder = here.parent/sys.argv[1]
    file = folder/'queue.sqlite3'
    for path in [here,here.parent,folder,file,folder/'notification.lock',
                 folder/'queue.sqlite3-shm',folder/'queue.sqlite3-wal']:
        if path.is_symlink() or path.is_junction():
            return 2
    if not file.is_file():
        return 2
    with lease(folder) as acquired:
        if not acquired:
            return 0
        with contextlib.closing(sqlite3.connect(file.as_uri()+'?mode=rw',uri=True,timeout=.2)) as db:
            if db.execute('PRAGMA journal_mode').fetchone()!=('wal',):
                return 2
            db.executescript('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA wal_autocheckpoint=0;')
            run(db)
    return 0


if __name__=='__main__':
    sys.exit(main())
