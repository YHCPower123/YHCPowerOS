"""Closed TOOL envelope; model bodies retain their existing contracts."""
from collections import OrderedDict
from functools import lru_cache
from itertools import chain,count
from copy import deepcopy as _generic_copy
from datetime import datetime, timedelta
from fractions import Fraction as F
from hashlib import sha256
import json
import re
from uuid import UUID

METHOD='COUPLED_FORMAL_FIRST_YEAR_V1'
STATISTICAL_METHOD='COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1'
ANNUAL_STATISTICAL_METHOD='FIRST_YEAR_BAND_STATISTICS_V1'
MODELS=('WIND','PV','STORAGE','DIESEL','CHARGING')
SAFE=9007199254740991
PARAMETERS='operatingYears discountRate sourceAllocation financeMethodVersion cashTurnoverDays receivableTurnoverDays inventoryTurnoverDays payableTurnoverDays workingCapitalDaysPerYear'

def fail(code='INPUT_INVALID'):raise ValueError('COUPLED_'+code)

def resident_capacity(model,value):
    # Keep each professional model's original capacity contract at this seam.
    if model=='WIND':
        if __package__=='yhc_coupled_formal':from yhc_wind_formal.contract import number
        else:from ..yhc_wind_formal.contract import number
        return number(value,positive=True)
    if model in ('PV','STORAGE'):return decimal(value,positive=True,places=4)
    fail('RESIDENT_SCOPE_INVALID')

_ATOMS=frozenset((str,int,float,bool,type(None)))

def deepcopy(value):
    """Detached copy of plain JSON values.

    copy.deepcopy keeps a memo entry per node, which dominates detaching an
    8,760-hour request. JSON trees have no cycles; any other type still uses it.
    """
    kind=type(value)
    if kind in _ATOMS:return value
    if kind is list:
        # Hourly vectors hold scalars only: one C-level copy is enough.
        return value[:] if _ATOMS.issuperset(map(type,value)) else [deepcopy(item) for item in value]
    if kind is dict:return {key:deepcopy(item) for key,item in value.items()}
    return _generic_copy(value)

def obj(v,names):
    if type(v) is not dict or set(v)!=set(names.split()):fail()
    return v

def identity(v):
    try:return type(v) is str and str(UUID(v))==v
    except (ValueError,AttributeError):return False

@lru_cache(maxsize=65536)
def _decimal(v,signed,positive,places):
    if re.fullmatch(r'-?(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,'+str(places)+r'})?',v) is None:fail('NUMBER_INVALID')
    n=F(v)
    if not signed and n<0 or positive and n<=0:fail('NUMBER_INVALID')
    return n

def decimal(v,*,signed=False,positive=False,places=24):
    # The same hourly spellings recur in every model of one request.
    if type(v) is not str:fail('NUMBER_INVALID')
    return _decimal(v,signed,positive,places)

def canonical(v):
    try:return json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
    except (ValueError,TypeError,RecursionError):fail()

def digest(v):return sha256(canonical(v).encode()).hexdigest()


def valuation_price(value):
    """Adopted minute-weighted prices may be rational; never round to dispatch precision."""
    if value is None:return None
    if type(value) is str:return decimal(value,signed=True)
    obj(value,'numerator denominator');a=value['numerator'];b=value['denominator']
    if type(a) is not str or type(b) is not str or len(a)>2000 or len(b)>2000 or re.fullmatch(r'(?:0|-?[1-9][0-9]*)',a) is None or re.fullmatch(r'[1-9][0-9]*',b) is None:fail('VALUATION_INVALID')
    return F(int(a),int(b))

class _IdentityPreimage:
    """Original canonical bytes split at the one owned PV capacity literal."""
    __slots__=('_prefix','_suffix','_capacity','_capacity_model','_prefix_hash','sha256','_slots')
    def __init__(self,prefix,suffix=b'',capacity=None,capacity_model='PV'):
        self._prefix=prefix;self._suffix=suffix;self._capacity=capacity;self._slots=None
        self._capacity_model=capacity_model
        self._prefix_hash=sha256(prefix)
        h=self._prefix_hash.copy()
        if capacity is not None:h.update(canonical(capacity).encode('utf-8'))
        h.update(suffix);self.sha256=h.hexdigest()

    def original_bytes(self):
        return self._prefix+(canonical(self._capacity).encode('utf-8') if self._capacity is not None else b'')+self._suffix

    def capacity_digest(self,capacity):
        if self._capacity is None:fail('IDENTITY_SHAPE_INVALID')
        resident_capacity(self._capacity_model,capacity)
        h=self._prefix_hash.copy();h.update(canonical(capacity).encode('utf-8'));h.update(self._suffix)
        return h.hexdigest()

    def _set_capacity_slots(self,parts,spans):
        if not spans:return
        ordered=sorted(spans.items(),key=lambda item:item[1][0]);prefix=b''.join(parts[:ordered[0][1][0]])
        pieces=tuple((code,b''.join(parts[end:(ordered[i+1][1][0]if i+1<len(ordered)else len(parts))]))for i,(code,(start,end,value))in enumerate(ordered))
        self._slots=(sha256(prefix),pieces)
        original={code:row[2]for code,row in ordered}
        if self._slots_digest(original)!=self.sha256:fail('IDENTITY_SHAPE_INVALID')

    def _slots_digest(self,capacities):
        h=self._slots[0].copy()
        for code,suffix in self._slots[1]:
            # Use the authoritative scalar tag emitter, including number types,
            # literal strings and float bits. No second identity algorithm.
            sink=[];_owned_identity_preimage(capacities[code],sink)
            h.update(sink[0].original_bytes());h.update(suffix)
        return h.hexdigest()

    def capacities_digest(self,capacities):
        expected=set()if self._slots is None else{code for code,_ in self._slots[1]}
        if type(capacities)is not dict or capacities.keys()!=expected:fail('RESIDENT_DELTA_INVALID')
        for code,value in capacities.items():resident_capacity(code,value)
        return self.sha256 if self._slots is None else self._slots_digest(capacities)


class _HourlySpellings:
    """Exact spellings of long lists; the same year of hours recurs in every model and edit.

    Keys hold the complete content with its types, so equal keys mean equal
    canonical bytes. Bounded, content-only: no project, run or result is kept.
    """
    LIMIT=48
    def __init__(self):self._rows=OrderedDict();self._tokens=count()
    @staticmethod
    def key(v):
        kinds=set(map(type,v))
        if kinds<={str,type(None)}:return ('scalar',tuple(v))
        if kinds=={list}:
            # 1, 1.0 and True compare equal: only pure integer rows are kept.
            if set(map(type,chain.from_iterable(v)))=={int}:return ('rows',tuple(map(tuple,v)))
            return None
        plain=kinds<={int,float,bool,type(None)}
        if not plain and kinds=={dict}:plain=set(map(type,chain.from_iterable(v)))=={str} and set(map(type,chain.from_iterable(map(dict.values,v))))<=_ATOMS
        if plain:
            # The canonical text tells 1, 1.0 and true apart; a number it refuses is reported by the tagger.
            try:return ('text',canonical(v))
            except ValueError:pass
        return None
    def entry(self,v):
        """[token, tagged text or None] of one long list, or None when it is not kept."""
        if len(v)<1000:return None
        key=self.key(v)
        if key is None:return None
        found=self._rows.get(key)
        if found is None:
            found=self._rows[key]=[next(self._tokens),None]
            if len(self._rows)>self.LIMIT:self._rows.popitem(last=False)
        else:self._rows.move_to_end(key)
        return found

_HOURLY=_HourlySpellings()

def fingerprint(value,without=()):
    """Hashable, type-exact content key of plain JSON; long lists count by their kept spelling."""
    kind=type(value)
    if kind is dict:return ('object',tuple((k,fingerprint(value[k])) for k in sorted(value) if k not in without))
    if kind is list:
        row=_HOURLY.entry(value)
        if row is not None:return ('hourly',row[0])
        if len(value)>=1000:return ('text',canonical(value))
        return ('array',tuple(map(fingerprint,value)))
    if kind is float:return ('float',value.hex())
    if kind in _ATOMS:return (kind.__name__,value)
    fail()


def _owned_identity_preimage(value,sink):
    """Original tagged canonical bytes, emitted without owning a second tree."""
    import math,struct
    parts=[];write=lambda text:parts.append(text.encode('utf8'));quote=json.encoder.encode_basestring
    models=value.get('models') if type(value)is dict else None
    pv_index=next((i for code in ('PV','WIND') for i,row in enumerate(models) if type(row)is dict and row.get('modelCode')==code),None) if type(models)is list else None
    if pv_index is None and type(models)is list and len(models)==1 and models[0].get('modelCode')=='STORAGE':pv_index=0
    capacity=None;span=None;integer_rows={};capacity_spans={}
    def tagged(v):
        """The tags of a subtree that holds no capacity literal, as one string."""
        t=type(v)
        if t is str:return '["text",'+quote(v)+']'
        if v is None:return '["null"]'
        if t is bool:return '["bool",true]' if v else '["bool",false]'
        if t is int:
            if abs(v)>SAFE:fail('NUMBER_INVALID')
            return '["integer",'+quote(str(v))+']'
        if t is float:
            if not math.isfinite(v):fail('NUMBER_INVALID')
            return '["float64",'+quote(struct.pack('>d',v).hex())+']'
        if t is list:
            row=_HOURLY.entry(v)
            if row is not None:
                return hourly(row,v).decode('utf8')
            return tagged_list(v)
        if t is dict:
            if not {str}.issuperset(map(type,v)):fail()
            return '["object",['+','.join(['['+quote(k)+','+tagged(v[k])+']' for k in sorted(v)])+']]'
        fail()
    def hourly(row,v):
        if row[1] is None:row[1]=tagged_list(v).encode('utf8')
        return row[1]
    def tagged_list(v):
        types=set(map(type,v))
        if types=={str}:return '["array",['+','.join(['["text",'+text+']' for text in map(quote,v)])+']]'
        # Month/hour five-band minute rows repeat many times. Reuse exact
        # tagged bytes inside this one preimage only; bool/float never use
        # integer keys, and every new row retains the original safe bound.
        if types=={int} and len(v)<=16:
            key=tuple(v);encoded=integer_rows.get(key)
            if encoded is None:
                encoded='["array",['+','.join(map(tagged,v))+']]'
                if len(integer_rows)<512:integer_rows[key]=encoded
            return encoded
        return '["array",['+','.join(map(tagged,v))+']]'
    def emit(v,state=None,model_code=None,legacy=False):
        nonlocal capacity,span
        if state is None and type(v)is list:
            row=_HOURLY.entry(v)
            if row is not None:parts.append(hourly(row,v));return
        if state is None and type(v)is not dict:write(tagged(v));return
        tag_start=len(parts)if state==4 else None
        t=type(v)
        if v is None:write('["null"]')
        elif t is bool:write('["bool",true]' if v else '["bool",false]')
        elif t is int:
            if abs(v)>SAFE:fail('NUMBER_INVALID')
            write('["integer",');write(quote(str(v)));write(']')
        elif t is float:
            if not math.isfinite(v):fail('NUMBER_INVALID')
            write('["float64",');write(quote(struct.pack('>d',v).hex()));write(']')
        elif t is str:
            write('["text",');start=len(parts);write(quote(v))
            if state==4 and legacy:capacity=v;span=(start,len(parts))
            write(']')
        elif t is list:
            write('["array",[')
            for i,item in enumerate(v):
                if i:write(',')
                code=item.get('modelCode')if state==1 and type(item)is dict else model_code
                emit(item,2 if state==1 and code in ('WIND','PV','STORAGE')else None,code,i==pv_index if state==1 else legacy)
            write(']]')
        elif t is dict:
            if any(type(k)is not str for k in v):fail()
            write('["object",[')
            for i,k in enumerate(sorted(v)):
                if i:write(',')
                write('[');write(quote(k));write(',')
                child=1 if state==0 and k=='models' else 3 if state==2 and k=='input' else 4 if state==3 and k==({'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}[model_code]) else None
                emit(v[k],child,model_code,legacy);write(']')
            write(']]')
        else:fail()
        if state==4 and t in(str,int,float):capacity_spans[model_code]=(tag_start,len(parts),v)
    emit(value,0)
    if span is not None:proof=_IdentityPreimage(b''.join(parts[:span[0]]),b''.join(parts[span[1]:]),capacity,models[pv_index]['modelCode'])
    else:proof=_IdentityPreimage(b''.join(parts))
    proof._set_capacity_slots(parts,capacity_spans);sink.append(proof);return proof.sha256


def coupled_identity_digest(value,*,_preimage_sink=None):
    """Original portable tagged identity; owned preparation emits its bytes once."""
    if _preimage_sink is not None:return _owned_identity_preimage(value,_preimage_sink)
    import math,struct
    def typed(v):
        t=type(v)
        if v is None:return ['null']
        if t is bool:return ['bool',v]
        if t is int:
            if abs(v)>SAFE:fail('NUMBER_INVALID')
            return ['integer',str(v)]
        if t is float:
            if not math.isfinite(v):fail('NUMBER_INVALID')
            return ['float64',struct.pack('>d',v).hex()]
        if t is str:return ['text',v]
        if t is list:return ['array',[typed(x) for x in v]]
        if t is dict:
            if any(type(k) is not str for k in v):fail()
            return ['object',[[k,typed(v[k])] for k in sorted(v)]]
        fail()
    return digest(typed(value))

def context(v):
    obj(v,'scope countryCode projectType sessionId')
    if v['scope']!='TOOL' or not identity(v['sessionId']) or type(v['countryCode']) is not str or re.fullmatch('[A-Z]{2}',v['countryCode']) is None or v['projectType'] not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'):fail('CONTEXT_INVALID')
    return v

def parameters(v):
    obj(v,PARAMETERS)
    if type(v['operatingYears']) is not int or not 1<=v['operatingYears']<=SAFE:fail('PERIOD_INVALID')
    if decimal(v['discountRate'],places=12)>1 or v['sourceAllocation'] not in ('WIND_FIRST','PV_FIRST','BALANCED') or v['financeMethodVersion']!='MODEL_FINANCIAL_STATEMENTS_V1':fail('PROFILE_INVALID')
    for k in PARAMETERS.split()[4:]:
        if v[k] is not None:decimal(v[k],positive=k=='workingCapitalDaysPerYear',places=12)
    return dict(v)

def publication(v,c):
    names='objectId releaseId version countryCode category presetKey status configuration contentSha256 updatedBy'
    obj(v,names+(' publishedBy' if type(v) is dict and 'publishedBy' in v else ''))
    if any(not identity(v[k]) for k in ('objectId','releaseId','updatedBy')) or 'publishedBy' in v and not identity(v['publishedBy']) or type(v['version']) is not int or not 1<=v['version']<=SAFE or v['status']!='PUBLISHED':fail('PROFILE_INVALID')
    b=obj(v['configuration'],'category countryCode presetKey name projectTypes contractVersion methodVersion sourceRefs parameters')
    if (v['countryCode']!=c['countryCode'] or b['countryCode']!=c['countryCode'] or b['category']!='COUPLED_SIMULATION_PROFILE' or v['category']!=b['category']
        or type(b['presetKey']) is not str or not b['presetKey'].strip() or len(b['presetKey'])>160 or v['presetKey']!=b['presetKey']
        or type(b['name']) is not str or not b['name'].strip() or len(b['name'])>1000
        or b['contractVersion']!='1.0.0' or b['methodVersion']!=METHOD or digest(b)!=v['contentSha256']):fail('PROFILE_INVALID')
    types=b['projectTypes']
    if type(types) is not list or not 1<=len(types)<=3 or any(type(t) is not str or t not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE') for t in types) or len(set(types))!=len(types) or c['projectType'] not in types:fail('PROFILE_INVALID')
    if type(b['sourceRefs']) is not list or not b['sourceRefs']:fail('PROFILE_INVALID')
    for s in b['sourceRefs']:
        obj(s,'sourceId sourceTypeCode locator version sha256')
        if not identity(s['sourceId']) or type(s['sourceTypeCode']) is not str or re.fullmatch('[A-Z][A-Z0-9_]{1,63}',s['sourceTypeCode']) is None or type(s['locator']) is not str or not s['locator'].strip() or s['version'] is not None and (type(s['version']) is not str or not s['version'].strip()) or s['sha256'] is not None and (type(s['sha256']) is not str or re.fullmatch('[a-f0-9]{64}',s['sha256']) is None):fail('PROFILE_INVALID')
    return parameters(b['parameters'])

def axis(period):
    obj(period,'start endExclusive')
    try:
        begin=datetime.strptime(period['start'],'%Y-%m-%d');end=datetime.strptime(period['endExclusive'],'%Y-%m-%d')
        if begin.day!=1 or end!=begin.replace(year=begin.year+1) or begin.date().isoformat()!=period['start'] or end.date().isoformat()!=period['endExclusive']:fail('PERIOD_INVALID')
    except (ValueError,TypeError,OverflowError):fail('PERIOD_INVALID')
    out=[];t=begin
    while t<end:
        if (t.month,t.day)!=(2,29):out.append(t.isoformat())
        t+=timedelta(hours=1)
    if len(out)!=8760:fail('PERIOD_INVALID')
    return out

def model_input(model,raw,c,period,timestamps,*,_prepared_sink=None,_accepted=None):
    fields={
      'WIND':'contractVersion requestId context period timestamps capacityKw wind equipment lifecycle loadKwh classification confidenceClassification sources',
      'CHARGING':'contractVersion requestId context period timestamps equipment demand strategy baseLoadKwh importLimitKw auxiliary prices sources overrides',
      'DIESEL':'contractVersion requestId context period timestamps equipment strategy fuelSupplyMode loadKwh outages noOutage criticalLoadRatio peakShavingLimitKw parameters sources overrides',
      'PV':'contractVersion requestId context defaults cableProfiles overrides period timestamps loadKwh radiation installedCapacityKw equipment',
      'STORAGE':'contractVersion requestId context input capacityKwh cable lifecycle classification confidenceClassification',
    }[model]
    if type(raw) is not dict:fail('MODEL_INVALID')
    if model=='PV' and raw.get('contractVersion') in ('1.1.0','1.2.0','1.3.0','1.4.0','1.5.0'):fields+=' projection'
    if model=='STORAGE' and raw.get('contractVersion') in ('1.1.0','1.2.0'):fields+=' operationMode resourceReservations'
    if model=='STORAGE' and raw.get('contractVersion')=='1.2.0':fields+=' chargingStrategy'
    obj(raw,fields)
    if raw['context']!=c or not identity(raw['requestId']):fail('CONTEXT_INVALID')
    body=raw['input'] if model=='STORAGE' else raw
    if type(body) is not dict or body.get('period')!=period or body.get('timestamps')!=timestamps:fail('PERIOD_INVALID')
    if model=='PV':
        if __package__ == 'yhc_coupled_formal':
            from yhc_pv_formal.contract import prepare as check
        else:
            from ..yhc_pv_formal.contract import prepare as check
    elif model=='WIND':
        if __package__ == 'yhc_coupled_formal':
            from yhc_wind_formal.contract import prepare as check
        else:
            from ..yhc_wind_formal.contract import prepare as check
    elif model=='CHARGING':
        if __package__ == 'yhc_coupled_formal':
            from yhc_charging_formal.contract import prepare as check
        else:
            from ..yhc_charging_formal.contract import prepare as check
    elif model=='DIESEL':
        if __package__ == 'yhc_coupled_formal':
            from yhc_diesel_formal.contract import prepare as check
        else:
            from ..yhc_diesel_formal.contract import prepare as check
    else:
        # Adapter parses existing product/physics/opportunity before execution;
        # never run an independent storage dispatch just to validate a wrapper.
        if __package__ == 'yhc_coupled_formal':
            from yhc_storage_formal.core import obj as storage_obj
        else:
            from ..yhc_storage_formal.core import obj as storage_obj
        storage_obj(body,'schemaVersion operation loadAlgorithmVersion period timestamps loadKwh gridChargeHeadroomKwh product physics minimumSpread dischargeLoadReserveKw regionalPriceInput')
        return
    # The shared context, period and hours above are compared for every request.
    # Only the professional check of an equal, already accepted body is not repeated.
    if _accepted is not None and _accepted(model,raw):return
    checked=check(raw)
    if _prepared_sink is not None and model=='PV':_prepared_sink['PV']=(raw,checked)

def prepare(raw,*,_identity_sink=None,_owner=None,_accepted=None):
    if _owner is not None:
        from .resident_validation import _OwnedResidentInput
        if type(_owner)is not _OwnedResidentInput or _owner.raw is not raw:fail('INPUT_OWNER_INVALID')
        _owner._prepared_pv=None
    statistical=type(raw)is dict and raw.get('contractVersion') in ('1.2.0','1.3.0','1.4.0','1.5.0')
    v=obj(raw,'contractVersion requestId context profile overrides location period timestamps baseLoadKwh gridImportLimitKw gridExportLimitKw chargingIncludedInBaseLoad valuation models'+(' climateOverride' if type(raw) is dict and 'climateOverride' in raw else '')+(' numericPolicy statisticalBasis' if statistical else '')+(' monthlyGridImportLimitKw' if type(raw)is dict and raw.get('contractVersion') in ('1.3.0','1.4.0','1.5.0') else ''))
    if v['contractVersion'] not in ('1.0.0','1.2.0','1.3.0','1.4.0','1.5.0') or not identity(v['requestId']):fail()
    c=context(v['context']);p=publication(v['profile'],c)
    if statistical:
        from .resident_validation import validate_policy
        if __package__=='yhc_coupled_formal':
            from yhc_storage_formal.core import classification_counts
        else:
            from ..yhc_storage_formal.core import classification_counts
        validate_policy(v['numericPolicy'])
        basis=obj(v['statisticalBasis'],'methodVersion classification'+(' billingClassification' if 'billingClassification' in v['statisticalBasis'] else '')+(' storageFirstReplacementYear' if 'storageFirstReplacementYear' in v['statisticalBasis'] else ''))
        if basis['methodVersion']!=ANNUAL_STATISTICAL_METHOD:fail('STATISTICAL_METHOD_INVALID')
        primary_counts=classification_counts(basis['classification'],c['countryCode'])
        if 'billingClassification' in basis:
            if v['contractVersion']!='1.5.0' or not any(m.get('modelCode')=='CHARGING' for m in v['models']) or basis['classification'] is None or basis['classification']['mode']!='SPOT' or any(sum(row) not in (0,60) or max(row) not in (0,60) for row in primary_counts):fail('BILLING_CLASSIFICATION_INVALID')
            secondary=basis['billingClassification']
            classification_counts(secondary,c['countryCode'])
            if secondary is not None and secondary['mode']!='TOU':fail('BILLING_CLASSIFICATION_INVALID')
    if type(v['overrides']) is not dict or set(v['overrides'])-{'operatingYears','discountRate','sourceAllocation'}:fail('OVERRIDE_INVALID')
    p.update(v['overrides']);parameters(p)
    if statistical and 'storageFirstReplacementYear' in basis:
        chosen=basis['storageFirstReplacementYear']
        if type(chosen)is not int or not 2<=chosen<=p['operatingYears'] or not any(m.get('modelCode')=='STORAGE' for m in v['models']):fail('STATISTICAL_REPLACEMENT_YEAR_INVALID')
    location=obj(v['location'],'provinceObjectId cityObjectId countyObjectId')
    if any(n is not None and not identity(n) for n in location.values()) or location['countyObjectId'] is not None and location['cityObjectId'] is None or location['cityObjectId'] is not None and location['provinceObjectId'] is None:fail('LOCATION_INVALID')
    timestamps=axis(v['period'])
    if p['operatingYears']>9999-int(v['period']['endExclusive'][:4]):fail('PERIOD_INVALID')
    if type(v['timestamps']) is not list or v['timestamps']!=timestamps:fail('PERIOD_INVALID')
    if type(v['baseLoadKwh']) is not list or len(v['baseLoadKwh'])!=8760:fail('LOAD_INVALID')
    load=[F(0) if n is None else decimal(n) for n in v['baseLoadKwh']]
    limits={k:decimal(v[k]) for k in ('gridImportLimitKw','gridExportLimitKw')}
    monthly=None
    if v['contractVersion'] in ('1.3.0','1.4.0','1.5.0'):
        monthly=v['monthlyGridImportLimitKw']
        if type(monthly)is not dict or set(monthly)!={t[:7] for t in timestamps}:fail('MONTHLY_IMPORT_INVALID')
        monthly={month:decimal(value) for month,value in monthly.items()}
    if type(v['chargingIncludedInBaseLoad']) is not bool:fail('LOAD_INVALID')
    climate=v.get('climateOverride')
    if 'climateOverride' in v:
        obj(climate,'origin series')
        if climate['origin']!='USER_INPUT' or type(climate['series']) is not dict or not 1<=len(climate['series'])<=3 or set(climate['series'])-{'ghi_w_m2','wind_speed_m_s','temperature_c'}:fail('CLIMATE_INVALID')
        for values in climate['series'].values():
            if type(values) is not list or len(values)!=8760:fail('CLIMATE_INVALID')
            for value in values:
                if value is not None:decimal(value,signed=True)
    valuation=v['valuation']
    if valuation is not None:
        obj(valuation,'sourceIdentity priceCnyPerKwh'+(' renewableStoragePricesCnyPerKwh' if v['contractVersion']=='1.5.0' and 'renewableStoragePricesCnyPerKwh' in valuation else ''))
        if 'renewableStoragePricesCnyPerKwh' in valuation:
            costs=valuation['renewableStoragePricesCnyPerKwh']
            if type(costs)is not dict or not costs or set(costs)-{'PV','WIND'}:fail('VALUATION_INVALID')
            for cost in costs.values():decimal(cost,signed=True)
        if type(valuation['sourceIdentity']) is not str or not valuation['sourceIdentity'].strip() or len(valuation['sourceIdentity'])>2000 or type(valuation['priceCnyPerKwh']) is not list or len(valuation['priceCnyPerKwh'])!=8760:fail('VALUATION_INVALID')
        for price in valuation['priceCnyPerKwh']:
            valuation_price(price)
    if type(v['models']) is not list or not 1<=len(v['models'])<=5:fail('MODEL_INVALID')
    codes=[];professional={}
    for m in v['models']:
        if type(m) is not dict:fail('MODEL_INVALID')
        code=m.get('modelCode')
        obj(m,'modelCode input consumptionMode' if code in ('WIND','PV') else 'modelCode input')
        if type(code) is not str or code not in MODELS or code in codes:fail('MODEL_INVALID')
        if code in ('WIND','PV') and m['consumptionMode'] not in (('ONSITE','FULL_EXPORT','ONSITE_CURTAIL') if v['contractVersion'] in ('1.4.0','1.5.0') else ('ONSITE','FULL_EXPORT')):fail('MODEL_INVALID')
        codes.append(code)
        model_input(code,m['input'],c,v['period'],timestamps,**({'_prepared_sink':professional,'_accepted':_accepted} if _owner is not None else {}))
    costs=valuation.get('renewableStoragePricesCnyPerKwh',{}) if valuation else {}
    if set(costs)-set(codes):fail('VALUATION_INVALID')
    models=sorted(v['models'] if _owner is not None else deepcopy(v['models']),key=lambda m:MODELS.index(m['modelCode']))
    normalized=normalized_coupled_input(v,models)
    prepared=dict(context=dict(c),parameters=p,axis=timestamps,load=load,models=models,limits=limits,climateOverride=deepcopy(climate) if climate is not None else None,
        missingIndexes=[i for i,n in enumerate(v['baseLoadKwh']) if n is None],inputSha256=coupled_identity_digest(normalized,_preimage_sink=_identity_sink),
        **(dict(statisticalBasis=deepcopy(v['statisticalBasis'])) if statistical else {}),
        **(dict(monthlyGridImportLimitKw=monthly) if monthly is not None else {}))
    if costs:prepared['renewableStoragePrices']={k:decimal(q,signed=True) for k,q in costs.items()}
    if _owner is not None:_owner._prepared_pv=professional.get('PV')
    return prepared


def baseline_preparation(raw,parent,identity_sink):
    """One model of an already validated request; shared facts are not re-read."""
    costs=raw['valuation'].get('renewableStoragePricesCnyPerKwh',{}) if raw['valuation'] else {}
    prepared=dict(parent,models=raw['models'],statisticalBasis=raw['statisticalBasis'],
        inputSha256=coupled_identity_digest(normalized_coupled_input(raw,raw['models']),_preimage_sink=identity_sink))
    prepared.pop('renewableStoragePrices',None)
    if costs:prepared['renewableStoragePrices']={k:decimal(q,signed=True) for k,q in costs.items()}
    return prepared


def normalized_coupled_input(v,models):
    """The original tagged identity preimage, shared with owned delta preparation."""
    normalized=dict(v,overrides=dict(v['overrides']),models=[dict(row,input=dict(row['input'])) for row in models]);normalized.pop('requestId')
    # Discount edits create a new financial evaluation, not new physical work.
    normalized['overrides'].pop('discountRate',None)
    normalized['overrides'].pop('operatingYears',None)
    for m in normalized['models']:
        m['input'].pop('requestId')
        projection=m['input'].get('projection') if m['modelCode']=='PV' else m['input'].get('lifecycle') if m['modelCode'] in ('WIND','STORAGE') else None
        if type(projection) is dict:
            key='projection' if m['modelCode']=='PV' else 'lifecycle'
            m['input'][key]=dict(projection);m['input'][key].pop('operatingYears',None)
    return normalized


def import_limits(prepared):
    """One adopted monthly map expanded once per preparation, no yearly dispatch."""
    monthly=prepared.get('monthlyGridImportLimitKw')
    if monthly is None:return [prepared['limits']['gridImportLimitKw']]*8760
    cached=prepared.get('_monthlyImports')
    if cached is None:
        cached=[monthly[t[:7]] for t in prepared['axis']]
        prepared['_monthlyImports']=cached
    return cached


def validate_result(raw,request,*,prepared=None,_native_receipt=None):
    """Closed new response, one run, exact source/meter and summary invariants.

    This validates the result, not another execution of weather/SOC physics.
    Display decimals never substitute for the rational settlement quantities.
    """
    from .core import HOUR_KEYS
    from .source_ledger import SourceLedger,_route
    if __package__=='yhc_coupled_formal':
        from yhc_storage_formal.core import text
    else:
        from ..yhc_storage_formal.core import text
    p=prepared or prepare(request);n=p['parameters']['operatingYears'];statistical=request.get('contractVersion') in ('1.2.0','1.3.0','1.4.0','1.5.0')
    def bad():fail('RESPONSE_INVALID')
    shapes={}
    def shape(value,names):
        expected=shapes.get(names)
        if expected is None:expected=frozenset(names.split());shapes[names]=expected
        if type(value) is not dict or value.keys()!=expected:bad()
    fractions={}
    def fraction(value,signed=False):
        shape(value,'numerator denominator')
        a,b=value['numerator'],value['denominator']
        if type(a)is not str or type(b)is not str:bad()
        key=(signed,a,b)
        number=fractions.get(key)
        # Immutable exact strings and sign policy identify the same spelling.
        # Every occurrence still checks its closed shape and string types.
        if number is not None:return number
        for key in ('numerator','denominator'):
            v=value[key]
            if type(v) is not str or len(v)>2000 or re.fullmatch(r'-?(?:0|[1-9][0-9]*)' if key=='numerator' and signed else r'(?:0|[1-9][0-9]*)',v) is None or v=='-0':bad()
        if value['denominator']=='0':bad()
        key=(signed,a,b);number=F(int(a),int(b))
        if len(fractions)<32768:fractions[key]=number
        return number
    displays=set()
    def display(value):
        if type(value) is not str:bad()
        if value in displays:return
        if re.fullmatch(r'(?:0|[1-9][0-9]{0,29})\.[0-9]{4}',value) is None:bad()
        if len(displays)<32768:displays.add(value)
    def indexes(values):
        if type(values) is not list or any(type(i) is not int or not 0<=i<8760 for i in values) or values!=sorted(set(values)):bad()
    def flows(values,weighted=False):
        if type(values) is not list or len(values)>36:bad()
        out={}
        for row in values:
            shape(row,'source sink energyKwhExact'+(' purchaseValueCnyExact' if weighted else ''))
            try:_route(row['source'],row['sink'])
            except ValueError:bad()
            key=(row['source'],row['sink'])
            if key in out:bad()
            if weighted:
                q=fraction(row['energyKwhExact'])
                if row['purchaseValueCnyExact'] is not None:fraction(row['purchaseValueCnyExact'],signed=True)
            else:
                values=row['energyKwhExact']
                if type(values) is not list or len(values)!=8760:bad()
                q=[fraction(v) for v in values]
            out[key]=q
        return out
    shape(raw,'contractVersion methodVersion requestId context runId inputSha256 period timestamps hourly sourceFlows models projection missingIndexes warnings'+(' numericPolicy numericRemainders' if statistical else ''))
    if statistical:
        from .resident_validation import validate_policy
        validate_policy(raw['numericPolicy'])
        if raw['numericRemainders']!=[]:bad()
    if raw['contractVersion']!=(request['contractVersion'] if statistical else '1.0.0') or raw['methodVersion']!=(STATISTICAL_METHOD if statistical else METHOD) or raw['requestId']!=request['requestId'] or raw['runId']!=request['requestId'] or raw['context']!=p['context'] or raw['period']!=request['period'] or raw['timestamps']!=p['axis'] or raw['inputSha256']!=p['inputSha256'] or raw['missingIndexes']!=p['missingIndexes']:bad()
    if _native_receipt is not None:
        from .resident_validation import _QualifiedNativeResponse
        if type(_native_receipt)is not _QualifiedNativeResponse:bad()
        _native_receipt.consume(raw,p)
        return raw
    else:
        shape(raw['hourly'],' '.join(HOUR_KEYS))
        for values in raw['hourly'].values():
            if type(values) is not list or len(values)!=8760:bad()
            for value in values:display(value)
        ledger=SourceLedger();ledger._flows=flows(raw['sourceFlows'])
        selections={};zero=F(0)
        def qty(source=None,sink=None,index=None):
            if index is None:return ledger.total(source=source,sink=sink)
            # These validated columns are immutable for this one response check.
            # Select routes once; keep checking every hour's exact quantities.
            key=(source,sink);columns=selections.get(key)
            if columns is None:
                columns=tuple(values for (a,b),values in ledger._flows.items()if(source is None or a==source)and(sink is None or b==sink));selections[key]=columns
            total=zero
            for column in columns:
                q=column[index]
                if q:total=total+q if total else q
            return total
        imports=import_limits(p)
        rounded_values={}
        def rounded(value):
            key=(value.numerator,value.denominator);result=rounded_values.get(key)
            if result is None:
                result=text(value,4)
                if len(rounded_values)<32768:rounded_values[key]=result
            return result
        for h in range(8760):
            imported=qty(source='GRID',index=h);exported=qty(sink='GRID',index=h)
            if imported>imports[h] or exported>p['limits']['gridExportLimitKw'] or imported and exported:bad()
            base=p['load'][h]-(qty(sink='CHARGING',index=h) if request['chargingIncludedInBaseLoad'] else F(0))
            served=qty(sink='BASE_LOAD',index=h)
            expected=dict(baseLoadKwh=base,servedBaseKwh=served,unservedBaseKwh=base-served,gridImportKwh=imported,gridExportKwh=exported,
                storageChargeKwh=qty(sink='STORAGE',index=h),storageDischargeKwh=qty(source='STORAGE',index=h)+qty(source='INITIAL_STORAGE',index=h),dieselGenerationKwh=qty(source='DIESEL',index=h),dumpedKwh=qty(sink='CURTAILMENT',index=h))
            if any(q<0 or raw['hourly'][key][h]!=rounded(q) for key,q in expected.items()):bad()
    if type(raw['models']) is not list or [m.get('modelCode') for m in raw['models'] if type(m) is dict]!=[m['modelCode'] for m in p['models']]:bad()
    for model in raw['models']:
        shape(model,'modelCode physical actual annualSummary');shape(model['physical'],'capacityKw capacityKwh missingIndexes')
        display(model['physical']['capacityKw']);indexes(model['physical']['missingIndexes'])
        if model['physical']['capacityKwh'] is not None:display(model['physical']['capacityKwh'])
        shape(model['actual'],'outputKwh inputKwh toSiteLoadKwh')
        for values in model['actual'].values():
            if type(values) is not list or len(values)!=8760:bad()
            for value in values:display(value)
        if type(model['annualSummary']) is not list or len(model['annualSummary'])!=n:bad()
        for year,summary in enumerate(model['annualSummary'],1):
            shape(summary,'year outputKwh inputKwh toSiteLoadKwh')
            if type(summary['year']) is not int or summary['year']!=year:bad()
            for key in ('outputKwh','inputKwh','toSiteLoadKwh'):display(summary[key])
    def bands(values):
        if type(values)is not list or not 1<=len(values)<=6:bad()
        seen=set()
        for band in values:
            shape(band,'band hoursExact totals generationKwh flows storageCyclesExact referencePriceCnyPerKwhExact')
            if band['band'] not in ('SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY','UNCLASSIFIED','RESIDENTIAL') or band['band'] in seen:bad()
            seen.add(band['band']);fraction(band['hoursExact']);fraction(band['storageCyclesExact'])
            if band['referencePriceCnyPerKwhExact'] is not None:fraction(band['referencePriceCnyPerKwhExact'],signed=True)
            shape(band['totals'],' '.join((*HOUR_KEYS,'dieselFuelLiters')));shape(band['generationKwh'],'WIND PV DIESEL')
            for value in (*band['totals'].values(),*band['generationKwh'].values()):fraction(value)
            flows(band['flows'],True)
    separate_billing=statistical and 'billingClassification' in request['statisticalBasis']
    shape(raw['projection'],'operatingYears years'+(' methodVersion firstYearStatistics' if statistical else ''))
    if statistical:
        projection=raw['projection'];basis=projection['firstYearStatistics']
        if projection['methodVersion']!=ANNUAL_STATISTICAL_METHOD:bad()
        shape(basis,'methodVersion classification sourceAllocation valuationSourceIdentity models modelCodes months storage'+(' billingClassification' if separate_billing else ''))
        if separate_billing:
            charging=request['statisticalBasis']['billingClassification'];expected=dict(mode=charging['mode'],sourceReferences=charging['sourceReferences']) if charging else dict(mode='UNCLASSIFIED',sourceReferences=[])
            if basis['billingClassification']!=expected:bad()
        expected_mode=(request['statisticalBasis']['classification'] or {}).get('mode','RESIDENTIAL' if p['context']['projectType']=='RESIDENTIAL' else 'UNCLASSIFIED')
        expected_refs=(request['statisticalBasis']['classification'] or {}).get('sourceReferences',[])
        if basis['methodVersion']!=ANNUAL_STATISTICAL_METHOD or basis['classification']!=dict(mode=expected_mode,sourceReferences=expected_refs) or basis['sourceAllocation']!=p['parameters']['sourceAllocation'] or basis['modelCodes']!=sorted(m['modelCode'] for m in p['models']):bad()
        if basis['valuationSourceIdentity']!=(request['valuation']['sourceIdentity'] if request['valuation'] else None):bad()
        if type(basis['models'])is not dict or set(basis['models'])!={m['modelCode'] for m in p['models'] if m['modelCode'] in ('WIND','PV')}:bad()
        for code,model in basis['models'].items():
            if model['consumptionMode']!=next(m['consumptionMode'] for m in p['models'] if m['modelCode']==code):bad()
            shape(model,'annualDegradation consumptionMode')
            if model['annualDegradation']is not None and fraction(model['annualDegradation'])>=1:bad()
            if model['consumptionMode'] not in (('ONSITE','FULL_EXPORT','ONSITE_CURTAIL') if request['contractVersion'] in ('1.4.0','1.5.0') else ('ONSITE','FULL_EXPORT')):bad()
        if type(basis['months'])is not list or len(basis['months'])!=12:bad()
        for month,saved in zip(projection['years'][0]['months'],basis['months']):
            shape(saved,'month bands'+(' billingDeliveredKwhByBand' if separate_billing else ''))
            if separate_billing and saved['billingDeliveredKwhByBand']!=month['billingDeliveredKwhByBand']:bad()
            if saved['month']!=month['month'] or saved['bands']!=month['bands']:bad()
        if basis['storage']is not None:
            shape(basis['storage'],'initialSoh firstCycles firstChargeKwh firstDischargeKwh initialInventoryDischargeKwh repeatChargeBySourceKwh repeatDischargeKwh cyclesPerPercent cycleLife sohThreshold replacementMode'+(' firstReplacementYear' if 'firstReplacementYear' in basis['storage'] else ''))
            if basis['storage'].get('firstReplacementYear')!=request['statisticalBasis'].get('storageFirstReplacementYear'):bad()
            for key,value in basis['storage'].items():
                if key=='firstReplacementYear':
                    if type(value)is not int or not 2<=value<=n:bad()
                elif key=='replacementMode':
                    if value not in ('SOH_THRESHOLD','CUMULATIVE_EFC'):bad()
                elif key=='repeatChargeBySourceKwh':
                    shape(value,'WIND PV GRID')
                    for q in value.values():fraction(q)
                else:fraction(value)
    if raw['projection']['operatingYears']!=n or type(raw['projection']['years']) is not list or len(raw['projection']['years'])!=n:bad()
    names=list(dict.fromkeys(t[:7] for t in p['axis']));storage_keys='startSohExact endSohExact energyFactorExact cyclesExact cumulativeCyclesExact initialInventoryDischargeKwhExact'
    for year,row in enumerate(raw['projection']['years'],1):
        shape(row,'year months storage'+(' basis' if statistical else ''))
        if statistical and row['basis']!=('FIRST_YEAR_ACTUAL' if year==1 else 'FIRST_YEAR_BAND_STATISTICS'):bad()
        if type(row['year']) is not int or row['year']!=year or type(row['months']) is not list or len(row['months'])!=12:bad()
        if row['storage'] is not None:
            if not any(m['modelCode']=='STORAGE' for m in p['models']):bad()
            s=row['storage'];shape(s,storage_keys+' replacedAtStart replacementNextYear'+('' if statistical else ' sourceLimited'))
            vals={key:fraction(s[key]) for key in storage_keys.split()}
            if not 0<=vals['endSohExact']<=vals['startSohExact']<=1 or any(type(s[key]) is not bool for key in (('replacedAtStart','replacementNextYear') if statistical else ('replacedAtStart','replacementNextYear','sourceLimited'))):bad()
        elif any(m['modelCode']=='STORAGE' for m in p['models']):bad()
        for template,month in zip(names,row['months']):
            shape(month,'month totals generationKwh flows'+(' bands' if statistical else '')+(' billingDeliveredKwhByBand' if separate_billing else ''))
            if separate_billing:
                for partition in (month['bands'],):
                    bands(partition)
                    for key in (*HOUR_KEYS,'dieselFuelLiters'):
                        if sum((fraction(b['totals'][key]) for b in partition),F(0))!=fraction(month['totals'][key]):bad()
                    for source in ('WIND','PV','DIESEL'):
                        if sum((fraction(b['generationKwh'][source]) for b in partition),F(0))!=fraction(month['generationKwh'][source]):bad()
                    expected={(f['source'],f['sink']):(fraction(f['energyKwhExact']),None if f['purchaseValueCnyExact'] is None else fraction(f['purchaseValueCnyExact'],signed=True)) for f in month['flows']}
                    actual={}
                    for b in partition:
                        for f in b['flows']:
                            pair=(f['source'],f['sink']);q,v=actual.get(pair,(F(0),F(0)));value=None if f['purchaseValueCnyExact'] is None else fraction(f['purchaseValueCnyExact'],signed=True)
                            actual[pair]=(q+fraction(f['energyKwhExact']),None if v is None or value is None else v+value)
                    if actual!=expected:bad()
            if separate_billing:
                billing=month['billingDeliveredKwhByBand']
                if type(billing)is not dict or not 1<=len(billing)<=6 or set(billing)-{'SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY','UNCLASSIFIED'} or sum((fraction(q) for q in billing.values()),F(0))!=fraction(month['totals']['chargingDeliveredKwh']):bad()
            if statistical:bands(month['bands'])
            if month['month']!=f'{int(template[:4])+year-1:04d}'+template[4:]:bad()
            shape(month['totals'],' '.join((*HOUR_KEYS,'dieselFuelLiters')));t={k:fraction(v) for k,v in month['totals'].items()}
            shape(month['generationKwh'],'WIND PV DIESEL');gen={k:fraction(v) for k,v in month['generationKwh'].items()}
            f=flows(month['flows'],True)
            # Future rows are statistical data: format/identity only. Never
            # impose the deleted annual physical feasibility/route qualification.
            if statistical and year>1:continue
            def total(source=None,sink=None):return sum((q for (s,t),q in f.items() if (source is None or s==source) and (sink is None or t==sink)),F(0))
            if any(total(source=s)!=q for s,q in gen.items()):bad()
            expected=dict(servedBaseKwh=total(sink='BASE_LOAD'),gridImportKwh=total(source='GRID'),gridExportKwh=total(sink='GRID'),storageChargeKwh=total(sink='STORAGE'),
                storageDischargeKwh=total(source='STORAGE')+total(source='INITIAL_STORAGE'),dumpedKwh=total(sink='CURTAILMENT'),dieselGenerationKwh=gen['DIESEL'])
            if any(t[key]!=q for key,q in expected.items()) or t['servedBaseKwh']+t['unservedBaseKwh']!=t['baseLoadKwh'] or t['chargingDeliveredKwh']+t['chargingUnmetKwh']!=t['chargingRequestedKwh']:bad()
    warnings=('BASE_LOAD_DATA_INCOMPLETE','WEATHER_DATA_INCOMPLETE','UNSERVED_BASE_LOAD','UNSERVED_CHARGING_DEMAND','STORAGE_ANNUAL_SOURCE_LIMITED','VALUATION_PRICE_INCOMPLETE')
    if statistical and 'STORAGE_ANNUAL_SOURCE_LIMITED' in raw['warnings']:bad()
    if type(raw['warnings']) is not list or any(type(w) is not str or w not in warnings for w in raw['warnings']) or len(set(raw['warnings']))!=len(raw['warnings']):bad()
    return raw
