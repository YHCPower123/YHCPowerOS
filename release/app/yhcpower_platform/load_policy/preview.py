"""Application input assembly; imports the original 5.0.0 kernel artifact. No persistence."""
from copy import deepcopy
from datetime import date
from decimal import Decimal, InvalidOperation
import hashlib
import re
from uuid import uuid4
from pydantic import ValidationError
from .models import PreviewRequest, LoadPolicyError
from .calendar_presets import simulated_calendar

def sampled_ratio(seed, label, interval):
    # SHA256_TRIANGLE_V1 boundary encoding, integer rounding matches Native.
    lo=int(Decimal(interval['low'])*1000000); hi=int(Decimal(interval['high'])*1000000)
    samples=[int.from_bytes(hashlib.sha256(f'{seed}:{label}:{tag}'.encode()).digest()[:8],'big') for tag in ('u1','u2')]
    denominator=1<<65
    value=lo+((hi-lo)*sum(samples)+denominator//2)//denominator
    return f'{value//1000000}.{value%1000000:06}'

def assemble(country, raw, seed):
    try:
        request=PreviewRequest.model_validate(raw,context={'countryCode':country})
        if not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?',request.energy) or Decimal(request.energy)<=0:raise ValueError()
        draft=request.draft.model_dump(mode='json');defaults=draft['defaultParameters']
        settings=defaults['productionSettings'];weights=defaults['monthlyProfile']['baseRatiosPercent']
        source=defaults.get('productionCalendar')
        if source and source['countryCode']!=country:raise ValueError()
        start=date(request.year,1,1);end=date(request.year+1,1,1)
        if request.historyWindowStart is not None or request.historyWindowEndExclusive is not None:
            if not request.historyWindowStart or not request.historyWindowEndExclusive:raise ValueError()
            start=date.fromisoformat(request.historyWindowStart);end=date.fromisoformat(request.historyWindowEndExclusive)
            if start.day!=1 or end.day!=1 or (end.year-start.year)*12+end.month-start.month!=12:raise ValueError()
        start_text=start.isoformat();end_text=end.isoformat()
        calendars=[]
        for year in range(start.year,end.year+1):
            if date(year,1,1)>=end:continue
            calendar=next((row for row in source['years'] if row['year']==year),None) if source else None
            if calendar is None:
                preset=simulated_calendar(country,year)
                if preset['status']!='AVAILABLE':raise LoadPolicyError('LOAD_CALENDAR_YEAR_REQUIRED',422)
                calendar=preset['calendar']['years'][0]
            calendars.append(calendar)
        schedule=deepcopy(defaults['productionSchedule'])
        schedule.update(restLoadRatio=settings['restLoadRatio'],weekendLoadRatio=settings['weekendRatio'],
          statutoryHolidayLoadRatio=settings['statutoryHolidayRatio'],statutoryHolidayEnabled=settings['statutoryHolidayEnabled'],
          weekendMode='不休' if settings['weeklyRestType']=='无休' else settings['weeklyRestType'])
        if 'holidaySelections' in settings:schedule['holidaySelections']=deepcopy(settings['holidaySelections'])
        label=settings['shiftType']
        schedule['shiftType']=label if label in ('白班','白班+晚班','白班+晚班+夜班','白班+夜班','晚班+夜班','24小时连续生产') else '白班'
        shifts=[]
        for label in ('morning','afternoon','evening','night'):
            shift=deepcopy(next(row for row in settings['shifts'] if row['id']==label));shift['startHour']%=24
            shifts.append(shift)
        if any('baseLoadRatioPercent' not in row for row in shifts):
            raise LoadPolicyError('LOAD_CONFIGURATION_PERCENTAGES_REQUIRED',422)
        from yhc_load.monthly import configuration_percentages
        effective=configuration_percentages({'operation':'COMPOSE_CONFIGURATION_PERCENTAGES',
          'monthlyBaseRatiosPercent':weights,'monthlyOffsetsPercent':['0']*12,
          'shiftBaseRatiosPercent':[row['baseLoadRatioPercent'] for row in shifts],'shiftOffsetsPercent':['0']*4})
        for row,ratio in zip(shifts,effective['shifts']['effectiveRatios']):
            row.pop('baseLoadRatioPercent',None);row.pop('newProjectRandomAmplitudePercent',None);row['loadRatio']=ratio
        schedule['shifts']=shifts
        schedule['handovers']=[{'id':row['id'],'enabled':(shifts[(i+1)%4]['startHour']-row['endHour'])%24>0,
          'startHour':row['endHour']%24,'endHour':row['endHour']%24+1,'loadRatio':settings['restLoadRatio']} for i,row in enumerate(shifts)]
        parameters={'year':request.year,'inputMode':request.inputMode,'variationSeed':seed,'productionSchedule':schedule,
          'monthlyRatiosPercent':effective['monthly']['effectiveRatiosPercent'],
          'calendar':{'holidays':[day for row in calendars for day in row['holidays'] if start_text<=day<end_text],
            'adjustedWorkdays':[day for row in calendars for day in row['adjustedWorkdays'] if start_text<=day<end_text],
            'holidayGroupsByDate':{day:[group['id']] for row in calendars for group in row['holidayGroups'] for day in group['dates'] if start_text<=day<end_text}}}
        if request.historyWindowStart is not None:
            parameters.update(historyWindowStart=start_text,historyWindowEndExclusive=end_text)
        if request.inputMode=='ANNUAL_ENERGY':parameters['annualEnergyKwh']=request.energy
        else:
            if not request.billingMonth or not re.fullmatch(r'[0-9]{4}-(0[1-9]|1[0-2])',request.billingMonth) or not start_text[:7]<=request.billingMonth<end_text[:7]:raise ValueError()
            parameters.update(monthlyEnergyKwh=request.energy,billingMonth=request.billingMonth)
        return parameters
    except LoadPolicyError:raise
    except ImportError:raise LoadPolicyError('LOAD_PREVIEW_RUNTIME_UNAVAILABLE',503) from None
    except (ValidationError,ValueError,KeyError,StopIteration,InvalidOperation):
        raise LoadPolicyError('LOAD_PREVIEW_INPUT_INVALID',422) from None

def preview(country, raw):
    parameters=assemble(country,raw,str(uuid4()))
    try:
        from yhc_load.core import simulate
        result=simulate(parameters,classify_tou=False)
        if result['algorithmVersion']!='5.0.0' or len(result['hours'])!=8760:
            raise LoadPolicyError('LOAD_PREVIEW_RUNTIME_INVALID',503)
        return result
    except ImportError:raise LoadPolicyError('LOAD_PREVIEW_RUNTIME_UNAVAILABLE',503) from None
    except LoadPolicyError:raise
    except Exception:raise LoadPolicyError('LOAD_PREVIEW_FAILED',422) from None

