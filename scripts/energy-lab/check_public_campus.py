"""Run at checkout root. Argument: path to the three approved demo assets outside Git."""
from pathlib import Path
import sys, sqlite3, time
base=Path('services/platform-api/src').resolve()
import tempfile, shutil
assets=Path(sys.argv[1]).resolve(strict=True)
sandbox=tempfile.TemporaryDirectory()
pkg=Path(sandbox.name)/'energy_fleet'
pkg.mkdir()
for name in ['public_campus.py','sample_sites.py','__init__.py','model.py','receiver.py','facility.py']:
    shutil.copyfile(base/'yhcpower_platform/energy_fleet'/name,pkg/name)
for name in ['reference.gz','public-4.dat.gz','sites.gz']:
    shutil.copyfile(assets/name,pkg/name)
sys.path[:0]=[sandbox.name,str(Path('scripts/energy-lab').resolve())]
from energy_fleet import public_campus as campus
import plant_stream as stream, factory_receiver as agent
now=int(time.time())
db=sqlite3.connect(':memory:')
db.executescript(Path('scripts/energy-lab/mapped.sql').read_text('utf8')+'\n'+Path('scripts/energy-lab/factory_receiver.sql').read_text('utf8'))
db.execute('update plant_control set enabled=1,generation=1')
db.commit()
win=stream.Windows(db,1)
t=now//900*900-900
s=campus.project(campus.FOUR,t,t+900)
assert len(s['samples'])==900
stream.verify(s,t+900)
means=[round(sum(x['rows'][i][0]for x in s['samples'])/900,6) for i in range(4)]
print('avg',means,'pin',s['frames'][0]['kw'])
assert all(abs(v-s['frames'][0]['kw'][i])<.001 for i,v in enumerate(means))
# The desktop computes the same document itself. No request leaves the PC.
sample=agent.Sample(Path(sandbox.name).resolve())
doc=sample.live('')
assert doc==campus.window(doc['now'])
page=sample.page(campus.FOUR,t,t+900)
assert page['sites'][0]==s
for q in ['plant-'+32*'a'+'=1',campus.ZS+'=0,'+campus.ZS+'=1','thing','-1']:
 try:campus.window(now,q)
 except ValueError:continue
 raise RuntimeError('bad id allowed')
for span in [(now-86401,now-86400),(now,now+1),(now-3601,now),(now-60,now-60)]:
 try:campus.window(now,history=campus.FOUR+'=%d-%d'%span)
 except ValueError:continue
 raise RuntimeError('bad time allowed')
for step in (0,1,4,6,90,121):
 n=now+step
 pos=','.join(f'{k}={now-1}' for k in (campus.FOUR,campus.ZS)) if step else ''
 doc=campus.window(n,pos)
 agent.public_projection(doc,campus.directory())
 view=win.accept(doc,n)
 assert view is not None
 assert len(doc['sites'])==14
print('count',db.execute('select count(*) from plant_catalog').fetchone(),db.execute('select count(*) from point_bins').fetchone())
bad=campus.window(now)
bad['sites'][0]['id']='plant-'+32*'0'
try:agent.public_projection(bad,campus.directory())
except ValueError:pass
else:raise RuntimeError('bad receiver')
print('public contract PASS')
# Dispatch follows business time. A transport tick may never advance the weather clock.
def check_zhongshan_clock():
    import datetime as dt
    def at(day,hour,minute=0):
        return int(dt.datetime.fromisoformat(f'{day}T{hour:02d}:{minute:02d}:00+08:00').timestamp())
    def read(begin,n):
        site=campus.project(campus.ZS,begin,begin+n)
        stream.verify(site,begin+n,begin)
        return site['samples']
    start=at('2026-12-21',12)
    noon=read(start,900)
    assert min(x['rows'][0][1] for x in noon)>0,'daylight reference at noon went dark'
    assert len({x['ref'] for x in noon})==180 and all(x['ref']==noon[0]['ref']+i//5 for i,x in enumerate(noon))
    assert len({x['rows'][0][1] for x in noon})==1
    assert all(x['rows'][0][1]==0 for x in read(at('2026-12-21',0),900))
    # Reference timestamps are BJT, hour-start. Compare all intervals on leap,
    # non-leap, winter and summer days to the time series, not to a noon constant.
    ref=campus.model.Reference()
    curve=campus.model.demo()
    for day in ('2026-12-21','2026-07-01','2027-03-01','2028-02-29','2026-12-31','2027-01-01'):
        for q in range(96):
            stamp=at(day,0)+q*900
            local=dt.datetime.fromisoformat(day).replace(year=2024)+q*campus.model.STEP
            i=(local-campus.model.YEAR)//campus.model.STEP
            row=read(stamp,1)[0]['rows'][0]
            grid,pv,battery,soc,ev,water,air,compressor,process,carbon=row
            assert abs(curve.kw[i]-(ev+compressor+process))<1e-7
            assert abs(grid+pv+battery-curve.kw[i])<1e-7
            assert 10-1e-7<=soc<=90+1e-7
            ghi=ref.at(local)[0]
            assert (pv>0)==(ghi>0),(local,pv,ghi)
            assert row==read(stamp+899,1)[0]['rows'][0]
    # Re-read the same seconds through the desktop's archive and live protocols.
    history=campus.window(start+900,history=f'{campus.ZS}={start}-{start+900}')
    live=campus.window(start+900,progress=f'{campus.ZS}={start-1}')
    assert history['sites'][0]['samples']==live['sites'][1]['samples']==noon
    print('BJT noon',noon[0]['rows'][0][1],'kW; midnight 0; 576 quarter-hours and replay PASS')
    # A pre-upgrade reading already received by clients cannot change on retry.
    cutoff=start+25
    old_start=campus.CALENDAR_START
    try:
        campus.CALENDAR_START=cutoff
        mixed=read(start,60)
        for x in mixed[:25]:
            index=(x['at']-campus.ANCHOR)//5
            assert x['ref']==6123+index and x['rows']==[campus.dispatch()[index%len(campus.dispatch())]]
        assert [x['rows'] for x in mixed[25:]]==[x['rows'] for x in noon[25:60]]
        assert mixed[25]['ref']==mixed[24]['ref']+1
        assert mixed==read(start,25)+read(start+25,35)
    finally:
        campus.CALENDAR_START=old_start
    print('historical cutover PASS')
check_zhongshan_clock()
