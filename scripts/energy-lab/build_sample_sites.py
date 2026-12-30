"""Builds sites.gz, the curves of the example stations, from readings kept outside Git.

    python build_sample_sites.py settings.json sites.gz

settings.json is private: it names the reading files and the scale that takes each
station away from its real size. Names, addresses and serial numbers are never read
into the result. Every station keeps whole weeks up to its last complete day."""
import datetime as dt
import gzip, hashlib, json, sys
from pathlib import Path

QUARTERS=96
def whole_weeks(days,last):
    """The dates of the longest run of weeks that ends at `last`. A missing day breaks it."""
    end=day=dt.date.fromisoformat(last);n=0
    while str(day) in days:day-=dt.timedelta(days=1);n+=1
    n-=n%7
    if not n:raise SystemExit('no complete week')
    return [str(end-dt.timedelta(days=i)) for i in reversed(range(n))]

def recorded(day):
    # The report knows energy from before the power curve was kept. Such days hold zeros.
    known=[x for x in day['kw'] if x is not None]
    return len(known)>=QUARTERS-2 and (any(abs(x)>5 for x in known) or (day.get('charge') or 0)+(day.get('discharge') or 0)<50)

def complete(day):
    # On some days part of the cabinets is missing from the power curve while the meter
    # counted all of them: charging and discharging then fall short by the same share.
    power=[x or 0 for x in day['kw']]
    into=-sum(x for x in power if x<0)/4;out=sum(x for x in power if x>0)/4
    if min(into,out)<50:return power
    short=((day.get('charge') or 0)/into,(day.get('discharge') or 0)/out)
    if min(short)<1.12 or max(short)>2.5 or max(short)/min(short)>1.15:return power
    share=(day['charge']+day['discharge'])/(into+out)
    return [x*share for x in power]

def charge(power,kwh):
    """State of charge worked out from the power. The lost energy is put on charging."""
    into=-sum(p for p in power if p<0);out=sum(p for p in power if p>0)
    rate=min(1,out/into) if into else 1
    # A cabinet stops at its limits, so a small drift corrects itself at the next full charge.
    stored=.3*kwh;levels=[]
    for p in power:
        stored=min(kwh,max(.05*kwh,stored+(-p*rate if p<0 else -p)/4));levels.append(round(1000*stored/kwh))
    return levels

def main(settings,target):
    base=Path(settings).resolve().parent;conf=json.loads(Path(settings).read_text('utf8'))
    sites=[]
    for s in conf['sites']:
        days=json.loads((base/s['file']).read_text('utf8'));scale=s.get('scale',1)
        site=dict(id=s['id'],park=conf['park'],name=s['name'],kind=s['kind'])
        if s.get('factory'):site['factory']=s['factory']
        if s['kind']=='pv':days={d:rows[s['row']][-25:-1] for d,rows in days.items()}
        elif s['kind']=='storage':days={d:complete(v) for d,v in days.items() if recorded(v)}
        else:days={d:v['kw'] for d,v in days.items()}
        dates=whole_weeks(days,conf['last'])
        values=[]
        for d in dates:
            before=0.
            for x in days[d]:
                before=float(x) if x not in (None,'') else before
                limit=s.get('kw') or float('inf')  # of the converters
                values.append(round(max(-limit,min(limit,before*scale))*10))
        site.update(first=dates[0],days=len(dates))
        if s['kind']=='pv':
            if len(values)!=len(dates)*24:raise SystemExit('24 hours expected')
            site['hours']=values
        else:
            if len(values)!=len(dates)*QUARTERS:raise SystemExit('96 quarters expected')
            site['power']=values
            if s['kind']=='storage':site['soc']=charge([v/10 for v in values],s['kwh'])
        sites.append(site)
        print(s['name'],dates[0],len(dates),'days')
    # What the pages show as the equipment of each station, the combined factory included.
    specs=json.loads((base/conf['specs']).read_text('utf8'))
    raw=json.dumps(dict(v=1,sites=sites,specs=specs),ensure_ascii=False,separators=(',',':')).encode()
    data=gzip.compress(raw,9,mtime=0)
    Path(target).write_bytes(data)
    print(len(data),'bytes',hashlib.sha256(data).hexdigest())

if __name__=='__main__':main(*sys.argv[1:])
