"""Per-meter windows. One server second covers [at, at+1). No minute is extrapolated."""
import copy
import json
import math
import mmap
import struct

RECEIVE=(1,2,3,5,15,30,60,120,180,300,900,1800)
WIDTHS=(1,5,15,30,60,300,900,1800,3600)
CHANNELS=(
 ('grid','电网购电','kW'),('pv','光伏出力','kW'),('battery','储能净放电','kW'),
 ('soc','荷电状态','%'),('ev','充电桩','kW'),('water','生产用水','m³/h'),
 ('air','压缩空气','Nm³/h'),('compressor','空压机功率','kW'),
 ('process','工艺用电','kW'),('carbon','工艺用电碳排放','kgCO₂/h'))
SIZE=1048576

def compact(v):
    return json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def check(x):
    if not x:raise ValueError('invalid plant sample')

class Preview:
    """Pagefile-backed per-session latest display. Not an input to the archive."""
    def __init__(self,scope):
        self.buf=mmap.mmap(-1,SIZE,tagname='Local\\YhcMeterV1-'+scope)
        self.counter=0
    def publish(self,data):
        body=compact(data).encode()
        check(len(body)<=SIZE-8)
        self.counter=(self.counter+2)&0x7ffffffe
        self.buf[:8]=struct.pack('<II',self.counter+1,len(body))
        self.buf[8:8+len(body)]=body
        self.buf[:4]=struct.pack('<I',self.counter)

def devices(site,widths):
    devices=[]
    for i,label in enumerate(site['meters']):
        dev=site['id']+f'-{i+1:02d}'
        points=[dict(id=dev+'.'+key,name=name,unit=unit,mode='gauge' if key=='soc' else 'rate',
                     sampleSeconds=1,archiveSeconds=widths[i],code=key,scale=1,offset=0)
                for key,name,unit in CHANNELS]
        devices.append(dict(id=dev,name=f"{site['factory']} · {label}",protocol='工厂用能',points=points))
    return devices

ZHONGSHAN='plant-27b528982bae4815b4c9c4fc05f50469'
# Example stations replayed from their own curves (energy_fleet/sample_sites.py).
REPLAYED='plant-c5b87ce1a9604e0f8d3a6b7214f0e0'

def verify(s,now,history=None):
    demo=s['id']==ZHONGSHAN or s['id'].startswith(REPLAYED)
    if s['id'].startswith(REPLAYED):check(not s['frames'] and s['period']==5)
    elif demo:check(s['meters']==['进线总表'] and not s['frames'] and s['period']==5 and s['factory']=='中山光储项目')

    samples=s['samples']
    batch='period' in s
    if batch:
        check(type(s['period']) is int and s['period'] in RECEIVE)
        check(type(s['through']) is int and (now-1825 if history is None else history)<=s['through']<now)
    else:check('through' not in s)
    check(type(samples) is list and len(samples)<=(3600 if history is not None else 1825 if batch else 4))
    check(history is not None or not samples or s['state']=='running')
    ref={f['seq']:f for f in s['frames']}
    prev=history-1 if history is not None else now-(1826 if batch else len(samples))
    for x in samples:
        check(set(x)=={'at','ref','rows'} and type(x['at']) is int and (prev<x['at']<=s['through'] if batch else x['at']==prev+1))
        prev=x['at']
        check(type(x['ref']) is int and 0<x['ref']<2**53)
        if not demo:
            check(x['ref'] in ref)
            f=ref[x['ref']]
            check(f['at']<=prev and prev//900==f['at']//900)
        check(type(x['rows']) is list and len(x['rows'])==len(s['meters']))
        for i,r in enumerate(x['rows']):
            check(type(r) is list and len(r)==len(CHANNELS))
            check(all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e7 and
                      (v>=0 or k==2) for k,v in enumerate(r)))
            check(0<=r[3]<=100 and (demo or abs(r[0]-f['kw'][i])<=f['kw'][i]*.30+.0001))
            check(abs(r[0]+r[1]+r[2]-r[4]-r[7]-r[8])<.002)

class Windows:
    def __init__(self,db,generation):
        self.db=db
        self.generation=generation
        self.active={}
        self.heartbeat=0
        self.signature=None


    def halts(self):
        """Per site, the times during which its user stopped it: [since, until)."""
        found={}
        for key,since,until in self.db.execute('select site,since,until from plant_halt order by since'):
            found.setdefault(key,[]).append((since,math.inf if until is None else until))
        return found

    def streams(self):
        return self.db.execute("""select s.site,s.plan,s.widths,c.labels,p.created
          from plant_stream s join plant_catalog c on s.site=c.site join feed_plans p on s.plan=p.id
          where c.state<>'removed' and s.plan=(select min(plan) from plant_stream t where t.site=s.site)""").fetchall()

    def resume(self):
        # Read the inclusive, durably committed high-water mark for every meter.
        # A crash before committing an open bucket re-fetches the unflushed tail.
        positions={}
        for key,plan,widths,labels,created in self.streams():
            ends=[self.db.execute('select at from point_bins where plan=? and point=? order by slot desc limit 1',
                  (plan,key+f'-{i+1:02d}.grid')).fetchone() for i in range(len(json.loads(labels)))]
            positions[key]=min(e[0] if e else created for e in ends)-1
        return positions

    def holes(self,now):
        halts=self.halts()
        for key,plan,widths,labels,created in self.streams():
            # Restrict repairs to closed slots of this immutable plan. No
            # accounting across an archive-period change or before enrolment.
            widths=json.loads(widths)
            for width in sorted(set(widths)):
                first=(max(created,now-86340)+width-1)//width*width
                missing=set()
                for i,w in enumerate(widths):
                    if w!=width:continue
                    point=key+f'-{i+1:02d}.grid'
                    prev=first
                    rows=self.db.execute("""select slot,n,covered,gaps from point_bins
                        where plan=? and point=? and slot>=? and slot+width<=? order by slot""",
                        (plan,point,first,now))
                    for slot,n,coverage,gaps in rows:
                        if slot>prev:missing.update(range(prev,slot,width))
                        if gaps or n<width or coverage<width:missing.add(slot)
                        prev=slot+width
                # A deliberate stop is not a hole.
                missing={t for t in missing if not any(a<t+width and t<b for a,b in halts.get(key,()))}
                # Group adjacent holes to avoid a round trip per dropped second.
                start=end=None
                for t in sorted(missing):
                    if start is not None and (end!=t or t+width-start>max(width,900)):
                        yield key,plan,width,start,end
                        start=None
                    if start is None:start=t
                    end=t+width
                if start is not None:yield key,plan,width,start,end

    def patch(self,task,doc,when):
        if __name__=='__main__':
            import sys
            agent=sys.modules[__name__]
        else:
            import factory_receiver as agent
        key,plan,width,start,end=task
        check(width in WIDTHS and start%width==end%width==0 and 0<end-start<=3600)
        check(len(doc['sites'])==1 and abs(doc['now']-when)<90 and doc['now']<doc['expires']<=doc['now']+86400)
        s=doc['sites'][0]
        check(s['id']==key and s['through']==end-1 and doc['now']>=end and start>=doc['now']-86400)
        agent.validate({k:v for k,v in s.items() if k not in ('samples','period','through')},end)
        verify(s,doc['now'],start)
        record=next((r for r in self.streams() if r[:2]==(key,plan)),None)
        if not record:return False
        widths=json.loads(record[2])
        check(start>=record[4] and json.loads(record[3])==s['meters'])
        catalog=self.db.execute('select plan,park,factory from plant_catalog where site=?',(key,)).fetchone()
        check(catalog[1:]==(s['park'],s['factory']))
        for frame in s['frames']:
            original=self.db.execute('select packet from plant_frames where plan=? and seq=?',(catalog[0],frame['seq'])).fetchone()
            check(not original or json.loads(original[0])==frame)
        st=dict(plan=plan,widths=widths,devices=devices(s,widths),windows=[None]*len(widths),
                saved=[start if w==width else end for w in widths],last=None)
        closed=[]
        for x in s['samples']:self.add(st,x,closed)
        changes=0
        with self.db:
            self.db.execute('begin immediate')
            if not agent.enabled(self.db,self.generation) or record not in self.streams():return False
            for _,i,w in closed:
                if w['n']!=width or w['end']!=w['slot']+width:continue
                for values in self.records([(st,i,w)]):
                    p,d,pt,t,span,at,val,lo,hi,n,c,area,gap=values
                    old=self.db.execute('select width,at,value,lo,hi,n,covered,gaps from point_bins where plan=? and point=? and slot=?',(p,pt,t)).fetchone()
                    if old:
                        if old[5:]==(width,width,0):continue
                        check(old[0]==width and old[1]<=at and lo<=old[3] and hi>=old[4] and old[5]==old[6]<width and
                              (old[1]!=at or old[2]==val))
                    # Replace only incomplete buckets by their validated full
                    # reconstruction. A replay never accumulates a second time.
                    changes+=self.db.execute("""insert into point_bins(plan,device,point,slot,step,width,at,value,lo,hi,n,covered,area,gaps,session,code)
                      values(?,?,?,?,1,?,?,?,?,?,?,?,?,?,1,'estimated')
                      on conflict(plan,point,slot) do update set at=excluded.at,value=excluded.value,lo=excluded.lo,
                      hi=excluded.hi,n=excluded.n,covered=excluded.covered,area=excluded.area,gaps=0
                      where point_bins.n<excluded.n and point_bins.width=excluded.width""",values).rowcount
        return changes>0

    def binding(self,site,when,closed):
        key=site['id']
        row=self.db.execute('select widths from plant_policy where site=?',(key,)).fetchone()
        widths=json.loads(row[0]) if row else [60]*len(site['meters'])
        check(len(widths)==len(site['meters']) and all(type(x) is int and x in WIDTHS for x in widths))
        current=self.active.get(key)
        if current and current['widths']==widths:return current
        if current:
            self.finish(current,closed)
        config=devices(site,widths)
        last=self.db.execute('select plan,widths from plant_stream where site=? order by plan limit 1',(key,)).fetchone()
        if last and widths==json.loads(last[1]):
            plan=last[0]
        else:
            plan=self.db.execute('select coalesce(min(id),0)-1 from feed_plans').fetchone()[0]
            self.db.execute('insert into feed_plans(id,config,created) values(?,?,?)',(plan,compact(config),when))
            self.db.execute('insert into plant_stream values(?,?,?)',(key,plan,compact(widths)))
        saved=[self.db.execute('select (select at from point_bins where plan=? and point=? order by slot desc limit 1)',(plan,d['points'][0]['id'])).fetchone()[0] or 0 for d in config]
        st=dict(plan=plan,widths=widths,devices=config,windows=[None]*len(config),saved=saved,last=None)
        self.active[key]=st
        return st

    @staticmethod
    def finish(st,closed):
        for i,w in enumerate(st['windows']):
            if w:
                closed.append((st,i,w))
                st['windows'][i]=None

    def add(self,st,x,closed):
        for i,values in enumerate(x['rows']):
            t=x['at'];width=st['widths'][i]
            if t<st['saved'][i]:continue
            slot=t-t%width
            w=st['windows'][i]
            if w and t<w['end']:continue
            if w and w['slot']!=slot:
                closed.append((st,i,w));w=None
            if w is None:
                w=dict(slot=slot,n=0,lo=values[:],hi=values[:],totals=[0.]*len(values))
                st['windows'][i]=w
            for j,v in enumerate(values):
                w['lo'][j]=min(w['lo'][j],v);w['hi'][j]=max(w['hi'][j],v)
                w['totals'][j]+=v
            w.update(end=t+1,last=values,n=w['n']+1)
            if t+1==slot+width:
                closed.append((st,i,w));st['windows'][i]=None
        if not st['last'] or x['at']>st['last']['at']:st['last']=x

    @staticmethod
    def records(closed):
        for st,i,w in closed:
            d=st['devices'][i];width=st['widths'][i]
            for j,p in enumerate(d['points']):
                yield (st['plan'],d['id'],p['id'],w['slot'],width,w['end'],w['last'][j],
                       w['lo'][j],w['hi'][j],w['n'],w['n'],w['totals'][j],int(w['n']<width))

    def save(self,closed):
        if not closed:return
        # One prepared statement for the batch; stream bounded input directly.
        # The caller owns one FULL-synchronous transaction and restores on error.
        self.db.executemany("""insert into point_bins(plan,device,point,slot,step,width,at,value,lo,hi,n,covered,area,gaps,session,code)
            values(?,?,?,?,1,?,?,?,?,?,?,?,?,?,1,'estimated')
            on conflict(plan,point,slot) do update set
            at=excluded.at,value=excluded.value,lo=min(lo,excluded.lo),hi=max(hi,excluded.hi),
            n=n+excluded.n,covered=covered+excluded.covered,area=area+excluded.area,
            gaps=(n+excluded.n<width) where excluded.at>at""",self.records(closed))
        for st,i,w in closed:st['saved'][i]=w['end']

    def remember(self,key,st):
        """Keep the last seconds for the pages, which go on showing them while a project is stopped."""
        if st['last']:
            x=st['last']
            # Seconds from before the stop can arrive in several parts.
            kept=self.db.execute('select packet from plant_last where site=?',(key,)).fetchone()
            kept=json.loads(kept[0]) if kept else None
            earlier=[*kept['tail'],dict(at=kept['at'],rows=kept['rows'])] if kept else []
            seconds={t['at']:t for t in [*earlier,*st.get('tail',[])] if x['at']-90<t['at']<x['at'] and len(t['rows'])==len(x['rows'])}
            packet=dict(at=x['at'],ref=x['ref'],rows=x['rows'],tail=[seconds[at] for at in sorted(seconds)])
            self.db.execute('insert into plant_last values(?,?,?) on conflict(site) do update set at=excluded.at,packet=excluded.packet where excluded.at>=at',
                (key,x['at'],compact(packet)))

    def finish_pending(self):
        closed=[]
        with self.db:
            self.db.execute('begin immediate')
            for key,st in self.active.items():
                self.remember(key,st);self.finish(st,closed)
            self.save(closed)

    def accept(self,doc,when):
        if __name__=='__main__':
            import sys
            agent=sys.modules[__name__]
        else:
            import factory_receiver as agent
        check(set(doc)=={'sites','expires','now'} and type(doc['now']) is int and type(doc['expires']) is int)
        check(abs(doc['now']-when)<90 and doc['now']<doc['expires']<=doc['now']+86400)
        sites=doc['sites']
        check(type(sites) is list and 1<=len(sites)<=64 and len({s['id'] for s in sites})==len(sites))
        refs=[]
        for s in sites:
            base={k:v for k,v in s.items() if k not in ('samples','period','through')}
            agent.validate(base,doc['now']);verify(s,doc['now']);refs.append(base)
        signature=[(s['id'],s['state'],s['park'],s['factory'],tuple(s['meters']),
                    compact(s['frames'][-1:])) for s in sites]
        tail_limit=min(90,max(1,4200//sum(len(a['meters']) for a in sites)))
        previous={k:{**v,'windows':copy.deepcopy(v['windows']),'saved':v['saved'][:]} for k,v in self.active.items()}
        closed=[];output=[];pulse=when-self.heartbeat>=20 or signature!=self.signature
        try:
            with self.db:
                self.db.execute('begin immediate')
                if not agent.enabled(self.db,self.generation):return None
                if signature!=self.signature:
                    self.db.execute("update plant_catalog set state='removed' where state<>'removed'")
                    for s in refs:agent.ingest(self.db,s,when,reference_only=True)
                halts=self.halts()
                for s in sites:
                    st=self.binding(s,when,closed)
                    stops=halts.get(s['id'],())
                    halted=any(b==math.inf for a,b in stops)
                    # Readings from before the stop still count when they arrive later.
                    incoming=[x for x in s['samples'] if not any(a<=x['at']<b for a,b in stops)]
                    for sample in incoming:self.add(st,sample,closed)
                    if incoming:
                        limit=tail_limit
                        tail=st.get('tail',[])
                        st['tail']=([item for item in tail if item['at']>st['last']['at']-90]+[item for item in incoming[-limit:] if item['at']>st['last']['at']-90 and (not tail or item['at']>tail[-1]['at'])])[-limit:]
                    if halted or not s['samples'] and s['state']!='running':
                        self.remember(s['id'],st)
                        self.finish(st,closed);st['last']=None;st['tail']=[]
                    output.append(dict(**(st['last'] or {}),id=s['id'],plan=st['plan'],widths=st['widths'],
                                       period=s.get('period',1),tail=st.get('tail',[])))
                for k in set(self.active)-{s['id'] for s in sites}:self.finish(self.active.pop(k),closed)
                self.save(closed)
                if pulse:
                    self.db.execute("update plant_control set pulse=?,healthy=?,expires=?,status='connected'",(when,when,doc['expires']))
            if pulse:self.heartbeat=when
            self.signature=signature
            return dict(generation=self.generation,sites=output,now=doc['now'],receivedAt=when)
        except BaseException:
            self.active=previous
            raise
