"""One deterministic simulated calendar, not an official annual leave notice."""
from datetime import date, timedelta
from functools import lru_cache
import json
from importlib.resources import files
from .models import ProductionCalendar, LoadPolicyError


@lru_cache(maxsize=1)
def anchors():
    return json.loads(files(__package__).joinpath('assets/cn_lunar_anchors.json').read_text(encoding='utf-8'))['anchors']


def simulated_calendar(country: str, year: int) -> dict:
    if country != 'CN':
        return {'countryCode':country,'status':'MISSING','calendar':None}
    key=str(year)
    if key not in anchors():
        return {'countryCode':country,'status':'MISSING','calendar':None}
    lunar=anchors()[key]
    rules=[('NEW_YEAR','元旦',date(year,1,1),3,0),
        ('SPRING_FESTIVAL','春节',date.fromisoformat(lunar['spring'])-timedelta(days=1),7,2),
        ('QINGMING','清明节',date(year,4,5),3,0),
        ('LABOUR_DAY','劳动节',date(year,5,1),5,1),
        ('DRAGON_BOAT','端午节',date.fromisoformat(lunar['dragon']),3,0),
        ('MID_AUTUMN','中秋节',date.fromisoformat(lunar['autumn']),3,0),
        ('NATIONAL_DAY','国庆节',date(year,10,1),7,2)]
    groups=[]
    for code,name,anchor,length,makeup in sorted(rules,key=lambda r:r[2]):
        start=anchor-timedelta(days=1) if length==3 and anchor.weekday() in (1,5,6) and anchor.month!=1 else anchor
        days={start+timedelta(days=i) for i in range(length)}
        if not makeup and sum(d.weekday()<5 for d in days)>1:
            makeup=1
        # Overlapping holidays are one choice, never duplicate dates or energy.
        if groups and days & groups[-1]['days']:
            prior=groups[-1];prior['days']|=days;prior['code']+='_'+code;prior['name']+='／'+name;prior['makeup']+=makeup
        else:
            groups.append(dict(code=code,name=name,anchor=anchor,days=days,makeup=makeup))
    holidays={d for g in groups for d in g['days']}
    workdays=set()
    for group in groups:
        candidates=[group['anchor']+timedelta(days=i) for i in range(-35,36)]
        candidates=[d for d in candidates if d.year==year and d.weekday()>=5 and d not in holidays and d not in workdays]
        candidates.sort(key=lambda d:(abs((d-group['anchor']).days),d))
        workdays.update(candidates[:group['makeup']])
    holiday_groups=[]
    for group in groups:
        dates=sorted(d.isoformat() for d in group['days'])
        holiday_groups.append(dict(id=f"CN-{year}-{group['code']}",name=group['name'],year=year,startDate=dates[0],endDate=dates[-1],dates=dates))
    calendar={'countryCode':country,'calendarVersion':'SIMULATED_CN_FIXED_V1','years':[dict(year=year,sourceKind='SIMULATED',documentNumber='',publishedDate=None,sourceUrl=None,evidenceUrl=None,coverageStatus='COMPLETE',holidays=sorted(d.isoformat() for d in holidays),adjustedWorkdays=sorted(d.isoformat() for d in workdays),holidayGroups=holiday_groups)]}
    ProductionCalendar.model_validate(calendar)
    return {'countryCode':country,'status':'AVAILABLE','calendar':calendar}
