"""In-memory actual bus flows; storage FIFO remains the original storage chain."""
from fractions import Fraction as F
if __package__ == 'yhc_coupled_formal':
    from yhc_storage.numeric import checked
else:
    from ..yhc_storage.numeric import checked
if __package__ == 'yhc_coupled_formal':
    from yhc_storage_formal.core import LIMITS
else:
    from ..yhc_storage_formal.core import LIMITS

SOURCES=('WIND','PV','DIESEL','STORAGE','GRID','INITIAL_STORAGE')
SINKS=('BASE_LOAD','CHARGING','STORAGE','GRID','CURTAILMENT')

def _value(value,limits):
    if type(value) is not F or value<0:raise ValueError('COUPLED_ENERGY_INVALID')
    checked(value,limits)
    return value

def _index(index):
    if type(index) is not int or not 0<=index<8760:raise ValueError('COUPLED_HOUR_INVALID')

def _route(source,sink):
    if source not in SOURCES or sink not in SINKS or source=='GRID' and sink in ('GRID','CURTAILMENT') or sink=='STORAGE' and source not in ('WIND','PV','GRID'):
        raise ValueError('COUPLED_SOURCE_ROLE_INVALID')

class SourceLedger:
    """Physical facts only; never a second current data source or money ledger."""
    def __init__(self,limits=LIMITS):
        self.limits=limits;self._flows={}

    @classmethod
    def _from_numeric_columns(cls,rows):
        """Restore the owned numerical port; retain original value/role checks."""
        ledger=cls()
        if type(rows)is not list:raise ValueError('COUPLED_SOURCE_INVALID')
        for row in rows:
            if type(row)is not dict or set(row)!={'source','sink','values'}:raise ValueError('COUPLED_SOURCE_INVALID')
            source,sink=row['source'],row['sink'];_route(source,sink);values=row['values'];key=(source,sink)
            if key in ledger._flows or type(values)is not list or len(values)!=8760:raise ValueError('COUPLED_SOURCE_INVALID')
            for value in values:_value(value,ledger.limits)
            ledger._flows[key]=values
        return ledger

    def add(self,index,source,sink,value):
        _index(index);_route(source,sink);_value(value,self.limits)
        if not value:return
        key=(source,sink);old=self._flows.get(key);new=(old[index] if old is not None else F(0))+value
        _value(new,self.limits)
        if old is None:self._flows[key]=[F(0)]*8760
        self._flows[key][index]=new

    def hour(self,index,*,source=None,sink=None):
        _index(index)
        if type(source)is str and type(sink)is str:
            values=self._flows.get((source,sink))
            return values[index] if values is not None else F(0)
        return sum((values[index] for (a,b),values in self._flows.items() if (source is None or a==source) and (sink is None or b==sink)),F(0))

    def total(self,*,source=None,sink=None):
        return sum((sum(values,F(0)) for (a,b),values in self._flows.items() if (source is None or a==source) and (sink is None or b==sink)),F(0))

    def assert_hour(self,index,available,import_limit,export_limit):
        _index(index);_value(import_limit,self.limits);_value(export_limit,self.limits)
        if type(available) is not dict or any(key not in SOURCES for key in available):raise ValueError('COUPLED_SOURCE_INVALID')
        for value in available.values():_value(value,self.limits)
        imports=self.hour(index,source='GRID');exports=self.hour(index,sink='GRID')
        if imports and exports:raise ValueError('COUPLED_METER_DIRECTION_INVALID')
        if imports>import_limit or exports>export_limit:raise ValueError('COUPLED_METER_LIMIT_INVALID')
        for source in SOURCES:
            if self.hour(index,source=source)!=available.get(source,F(0)):raise ValueError('COUPLED_ENERGY_BALANCE_INVALID')

    def export(self):
        rows=[]
        for source in SOURCES:
            for sink in SINKS:
                values=self._flows.get((source,sink))
                if values is not None:
                    rows.append(dict(source=source,sink=sink,energyKwhExact=[dict(numerator=str(v.numerator),denominator=str(v.denominator)) for v in values]))
        return rows


class StorageSourceChain:
    """Continuous chronological FIFO, proportional only within one charge hour.

    Initial inventory is explicit, has no invented purchase price, and never
    enters repeatable charging. Amounts here are physical facts, not revenue.
    """
    def __init__(self,initial,charge_efficiency,discharge_efficiency,limits=LIMITS):
        _value(initial,limits)
        if not all(type(e) is F and 0<e<=1 for e in (charge_efficiency,discharge_efficiency)):
            raise ValueError('COUPLED_STORAGE_INVALID')
        self.limits=limits;self.eta_c=charge_efficiency;self.eta_d=discharge_efficiency
        self.inventory=initial;self.lots=[];self.events=[];self.head=0
        self.repeatable_charge={s:[F(0)]*8760 for s in ('WIND','PV','GRID')}
        self.repeatable_discharge=[F(0)]*8760
        if initial:self.lots.append(dict(source='INITIAL_STORAGE',chargeHour=-1,storedKwh=initial,balance=initial,sourceAcKwh=F(0)))

    def charge(self,hour,sources):
        _index(hour)
        if type(sources) is not dict or any(s not in self.repeatable_charge for s in sources):raise ValueError('COUPLED_STORAGE_INVALID')
        for value in sources.values():_value(value,self.limits)
        stored=sum(sources.values(),F(0))*self.eta_c;_value(self.inventory+stored,self.limits)
        for s in ('WIND','PV','GRID'):
            value=sources.get(s,F(0))
            if value:self.lots.append(dict(source=s,chargeHour=hour,sourceAcKwh=value,storedKwh=value*self.eta_c,balance=value*self.eta_c))
        self.inventory+=stored

    def consume(self,hour,amount,kind):
        _index(hour);_value(amount,self.limits)
        if kind not in ('DISCHARGE','AUXILIARY_LOSS') or amount>self.inventory:raise ValueError('COUPLED_STORAGE_BALANCE_INVALID')
        remaining=amount
        while remaining:
            while not self.lots[self.head]['balance']:self.head+=1
            charge_hour=self.lots[self.head]['chargeHour'];batch=[];index=self.head
            while index<len(self.lots) and self.lots[index]['chargeHour']==charge_hour:
                if self.lots[index]['balance']:batch.append(self.lots[index])
                index+=1
            total=sum((r['balance'] for r in batch),F(0));taken=min(remaining,total)
            for lot in batch:
                q=taken*lot['balance']/total
                delivered=q*self.eta_d if kind=='DISCHARGE' else F(0)
                self.events.append(dict(hour=hour,chargeHour=charge_hour,source=lot['source'],kind=kind,batteryKwh=q,deliveredKwh=delivered))
                lot['balance']-=q
                if kind=='DISCHARGE' and charge_hour>=0:
                    self.repeatable_charge[lot['source']][charge_hour]+=q/self.eta_c
                    self.repeatable_discharge[hour]+=q
            remaining-=taken
        self.inventory-=amount
