"""Pinned V10 typed resident bridge. No experiment driver or platform defaults."""
from __future__ import annotations
from .contract import import_limits
import ctypes
import hashlib
import json
import time
import math
import struct
from pathlib import Path
from fractions import Fraction as F
from collections import OrderedDict
from copy import deepcopy
from threading import RLock
from . import contract
from .resident_validation import NUMERIC_POLICY,legacy_request,execution_identity,validate_policy,validate_full_shape,METHOD

def renewable_row(raw):
    rows=[m for m in raw['models'] if m['modelCode'] in ('PV','WIND')]
    if not rows and len(raw['models'])==1 and raw['models'][0]['modelCode']=='STORAGE':return raw['models'][0]
    if len(rows)!=1:raise ValueError('COUPLED_RESIDENT_SCOPE_INVALID')
    return rows[0]

def capacity_key(row):return {'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}[row['modelCode']]

EXECUTION=dict(stateWorkers=2,statePrefetchYears=2,fixedLayout=False,nodeSlots=0,projectionAggregate=True,projectionDiagnostics=False,independentUnitSums=False,annualCheckDiagnostics=False)

def identity_tree(v):
    t=type(v)
    if v is None:return ['null']
    if t is bool:return ['bool',v]
    if t is int:
        if abs(v)>contract.SAFE:contract.fail('NUMBER_INVALID')
        return ['integer',str(v)]
    if t is float:
        if not math.isfinite(v):contract.fail('NUMBER_INVALID')
        return ['float64',struct.pack('>d',v).hex()]
    if t is str:return ['text',v]
    if t is list:return ['array',[identity_tree(x) for x in v]]
    if t is dict:
        if any(type(k)is not str for k in v):contract.fail()
        return ['object',[[k,identity_tree(v[k])] for k in sorted(v)]]
    contract.fail()

def storage_capacity_rebuild_scope(raw):
    if type(raw)is not dict or raw.get('contractVersion')!='1.5.0':return False
    context=raw.get('context');models=raw.get('models')
    if type(context)is not dict or context.get('countryCode')!='CN' or context.get('projectType')!='COMMERCIAL_INDUSTRIAL' or type(models)is not list or len(models)!=1 or type(models[0])is not dict:return False
    value=models[0].get('input')
    return models[0].get('modelCode')=='STORAGE' and type(value)is dict and value.get('contractVersion')=='1.2.0' and value.get('operationMode')=='LOAD'

class FixedInputPlan:
    """Owned preimage from the ORIGINAL tagged identity encoder, capacity only.

    No digest algorithm or validation truth is replaced. The original prepare
    builds and validates the complete source once. Each edit must still match
    all shared fields; a changed source requires a new plan.
    """
    _lock=RLock()

    @staticmethod
    def _shape(raw):
        root=dict(raw);root.pop('requestId',None);root['overrides']=dict(root['overrides'])
        for name in ('discountRate','operatingYears'):root['overrides'].pop(name,None)
        models=[];storage_rebuild=storage_capacity_rebuild_scope(raw)
        for row in root['models']:
            row=dict(row);value=dict(row['input']);value.pop('requestId',None)
            if row['modelCode'] in ('PV','WIND') or storage_rebuild:value.pop(capacity_key(row),None)
            name='projection' if row['modelCode']=='PV' else 'lifecycle' if row['modelCode'] in ('WIND','STORAGE') else None
            if name and type(value.get(name))is dict:
                value[name]=dict(value[name]);value[name].pop('operatingYears',None)
            row['input']=value;models.append(row)
        root['models']=sorted(models,key=lambda m:m['modelCode']);return root

    def __init__(self,raw,prepared=None,*,identity_preimage=None,_owner=None):
        prepared=contract.prepare(raw) if prepared is None else prepared
        normalized=dict(raw,overrides=dict(raw['overrides']),models=[dict(row,input=dict(row['input'])) for row in prepared['models']]);normalized.pop('requestId')
        for key in ('discountRate','operatingYears'):normalized['overrides'].pop(key,None)
        for row in normalized['models']:
            row['input'].pop('requestId')
            projection=row['input'].get('projection') if row['modelCode']=='PV' else row['input'].get('lifecycle')
            if type(projection)is dict:
                key='projection' if row['modelCode']=='PV' else 'lifecycle'
                row['input'][key]=dict(projection);row['input'][key].pop('operatingYears',None)
        if identity_preimage is None:
            sink=[];contract.coupled_identity_digest(normalized,_preimage_sink=sink);identity_preimage=sink[0]
        if type(identity_preimage)is not contract._IdentityPreimage or identity_preimage.sha256!=prepared['inputSha256']:raise ValueError('COUPLED_RESIDENT_IDENTITY_SHAPE_INVALID')
        from .resident_validation import _OwnedResidentInput
        if _owner is not None and (type(_owner)is not _OwnedResidentInput or _owner.raw is not raw):raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        self._proof=identity_preimage;self._owner=_owner;self._shape_owned=contract.canonical(self._shape(raw));self.seed_sha=prepared['inputSha256']

    def digest(self,raw):
        from yhc_coupled_formal import contract
        from yhc_pv_formal.contract import decimal
        if contract.canonical(self._shape(raw))!=self._shape_owned:raise ValueError('V6_SHARED_INPUT_REPREPARATION_REQUIRED')
        row=renewable_row(raw);capacity=row['input'][capacity_key(row)]
        contract.resident_capacity(row['modelCode'],capacity)
        return self._proof.capacity_digest(capacity)

    def _owned_digest(self,capacity,owner):
        if self._owner is None or owner is not self._owner:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        return self._proof.capacity_digest(capacity)


def encode(value,pool=None,encoded=None):
    if type(value) is F:
        number=(value.numerator,value.denominator) if encoded is not None else None
        previous=encoded.get(number) if encoded is not None else None
        if previous is not None:
            wire,key=previous
            if pool is not None:pool.setdefault(key,value)
            return wire
        key=(str(value.numerator),str(value.denominator));wire={"$q":list(key)}
        if pool is not None:pool.setdefault(key,value)
        if encoded is not None:encoded[number]=(wire,key)
        return wire
    if type(value) in (list, tuple):
        return [encode(item,pool,encoded) for item in value]
    if type(value) is dict:
        return {key: encode(item,pool,encoded) for key, item in value.items()}
    if value is None or type(value) in (str, bool, int):
        return value
    raise TypeError("Unsupported V2 internal tree type: " + str(type(value)))

def decode(value,pool=None):
    if type(value) is dict:
        if set(value) == {"$q"}:
            key=tuple(value["$q"])
            if pool is not None:
                if key not in pool:pool[key]=F(int(key[0]),int(key[1]))
                return pool[key]
            return F(int(key[0]),int(key[1]))
        return {key: decode(item,pool) for key, item in value.items()}
    if type(value) is list:
        return [decode(item,pool) for item in value]
    return value

def packed(value,pool=None,encoded=None):
    """Same bytes as the C JSON encoder with a fraction callback, written per list.

    Hourly rows hold one type only. Joining their spellings avoids one callback
    and one container per number; every other shape is checked as before.
    """
    encoded={} if encoded is None else encoded
    dumps=json.JSONEncoder(ensure_ascii=False,separators=(",",":"),allow_nan=False).encode
    scalars={str,bool,int,type(None)}
    def fraction(v):
        number=(v._numerator,v._denominator);previous=encoded.get(number)
        if previous is None:
            key=(str(number[0]),str(number[1]));previous=('{"$q":["'+key[0]+'","'+key[1]+'"]}',key);encoded[number]=previous
        if pool is not None:pool.setdefault(previous[1],v)
        return previous[0]
    def write(v):
        t=type(v)
        if t is F:return fraction(v)
        if t in (list,tuple):
            types=set(map(type,v))
            if types=={F}:return "["+",".join(map(fraction,v))+"]"
            if types<=scalars:return dumps(v)
            return "["+",".join(map(write,v))+"]"
        if t is dict:
            if any(type(key)is not str for key in v):raise TypeError("Unsupported V2 internal key type")
            return "{"+",".join(dumps(key)+":"+write(child) for key,child in v.items())+"}"
        if t in scalars:return dumps(v)
        raise TypeError("Unsupported V2 internal tree type: "+str(t))
    return write(value).encode("utf-8")

def rational_object_reader(pool):
    """Restore while JSON is parsed; never rebuild the complete tree a second time.

    Known exact spellings can reuse input values. Previously unseen numbers
    still use Fraction's checked constructor and normal reduction.
    """
    import re
    def restore(value):
        if '$q'not in value:return value
        pair=value['$q']
        if len(value)!=1 or type(pair)is not list or len(pair)!=2 or any(type(s)is not str or len(s)>1235 for s in pair):raise ValueError('V5_RATIONAL_ENCODING_INVALID')
        key=(pair[0],pair[1])
        if key in pool:return pool[key]
        if not re.fullmatch(r'-?[0-9]+',key[0]) or not re.fullmatch(r'[0-9]+',key[1]):raise ValueError('V5_RATIONAL_ENCODING_INVALID')
        result=F(int(key[0]),int(key[1]));pool[key]=result
        return result
    return restore

class Kernel:
    def call(self, operation, payload):
            start=time.perf_counter()
            if operation in ('module.generic.run','module.generic.full'):self._full_response_proof=None
            seed=getattr(self,'seed_input_rationals',False)
            if type(payload)is bytes:body=b'{"identity":'+packed(self.identity)+b',"operation":'+packed(operation)+b',"payload":'+payload+b'}'
            else:body=packed(dict(identity=self.identity,operation=operation,payload=payload),self.rationals if seed else None,getattr(self,'encoded_rationals',None) if seed else None)
            encoded=time.perf_counter()
            ptr=self.lib.exact_kernel_run(self.handle,body,len(body))
            native_returned=time.perf_counter()
            if not ptr:
                raise RuntimeError("V2_NULL_OUTPUT")
            try:
                body_bytes=ctypes.string_at(ptr)
                if operation=='module.generic.full':
                    from .resident_validation import _decode_native_full_reply
                    reply,self._full_response_proof=_decode_native_full_reply(body_bytes)
                else:reply=json.loads(body_bytes,object_hook=rational_object_reader(self.rationals) if getattr(self,'stream_restore',False) else None)
            finally:
                self.lib.exact_kernel_free(ptr)
            if not reply["ok"]:
                raise ValueError(reply["error"])
            result=reply['value'] if getattr(self,'stream_restore',False) else decode(reply["value"],self.rationals)
            row=dict(operation=operation,totalSeconds=time.perf_counter()-start,encodeSeconds=encoded-start,inputBytes=len(body),
                     nativeIncludingPrivateOutputSeconds=native_returned-encoded,jsonAndDecodeSeconds=time.perf_counter()-native_returned)
            self.timings.append(row)
            if self.trace:self.trace(row)
            return result

    def _take_full_response_proof(self,frame):
            proof=getattr(self,'_full_response_proof',None);self._full_response_proof=None
            if proof is None or proof._frame is not frame:raise ValueError('COUPLED_RESPONSE_INVALID')
            return proof

    def cancel(self):
            return self.lib.exact_kernel_cancel(self.handle)

    def close(self):
            self._full_response_proof=None
            if self.handle:
                if not self.lib.exact_kernel_close(self.handle):
                    raise RuntimeError("V2_HANDLE_CLOSE_FAILED")
                self.handle=0
                self.rationals.clear()
                if getattr(self,'encoded_rationals',None) is not None:self.encoded_rationals.clear()

class ResidentKernel(Kernel):
    """Separate V4 admission gate, never an ABI2/V3 result identity."""
    def __init__(self,identity,expected_sha,dll_path=None):
        if dll_path is None:raise ValueError('COUPLED_RESIDENT_RESOURCE_REQUIRED')
        dll_path=Path(dll_path)
        if hashlib.sha256(dll_path.read_bytes()).hexdigest()!=expected_sha:raise RuntimeError('V4_PRIVATE_DLL_IDENTITY_MISMATCH')
        self.lib=ctypes.CDLL(str(dll_path))
        for name in ('version','create','run','cancel','close'):
            setattr(self.lib,'exact_kernel_'+name,getattr(self.lib,'resident_kernel_'+name))
        self.lib.exact_kernel_version.restype=ctypes.c_uint32
        if self.lib.exact_kernel_version()!=4:raise RuntimeError('V4_ABI_VERSION_MISMATCH')
        self.lib.exact_kernel_create.argtypes=[ctypes.c_void_p,ctypes.c_size_t];self.lib.exact_kernel_create.restype=ctypes.c_uint64
        self.lib.exact_kernel_run.argtypes=[ctypes.c_uint64,ctypes.c_void_p,ctypes.c_size_t];self.lib.exact_kernel_run.restype=ctypes.c_void_p
        self.lib.exact_kernel_free.argtypes=[ctypes.c_void_p]
        for name in ('exact_kernel_cancel','exact_kernel_close'):
            getattr(self.lib,name).argtypes=[ctypes.c_uint64];getattr(self.lib,name).restype=ctypes.c_bool
        self.identity=identity;body=packed(identity);self.handle=self.lib.exact_kernel_create(body,len(body))
        if not self.handle:raise RuntimeError('V4_HANDLE_CREATION_FAILED')
        self.timings=[];self.rationals={};self.trace=None;self.failed_call=None
        self.seed_input_rationals=True;self.stream_restore=True
        self.encoded_rationals={};self._runs=1;self.input_key=None;self.assets_sha=None

    def next_generation(self):
        self._runs+=1;return self._runs

    def _fork(self,identity):
        child=ResidentKernel.__new__(ResidentKernel);child.lib=self.lib;child.identity=identity
        body=packed(identity);child.handle=child.lib.exact_kernel_create(body,len(body))
        if not child.handle:raise RuntimeError('V4_HANDLE_CREATION_FAILED')
        child.timings=[];child.rationals={};child.trace=None;child.failed_call=None;child.seed_input_rationals=True;child.stream_restore=True;child.encoded_rationals={};child._runs=1;child.input_key=None;child.assets_sha=None
        return child

    def call(self,operation,payload):
        operation={'prepare':'annual.prepare','admit':'annual.admit'}.get(operation,operation)
        try:return super().call(operation,payload)
        except (ValueError,RuntimeError) as exc:
            self.failed_call=dict(operation=operation,payload=None if type(payload)is bytes else encode(payload),error=str(exc));raise

def storage_payload(capability, configuration, primary, secondary=None):
    from yhc_storage.contract import DerivedCandidateAction
    from yhc_storage.numeric import initial_inventory,candidate_power
    from yhc_storage.dispatch import _daily_request
    from yhc_storage_formal.core import LIMITS
    idle=DerivedCandidateAction((),F(0));secondary=secondary if secondary is not None else (idle,)*8760
    if any(type(v) is not tuple or len(v)!=8760 or any(type(r) is not DerivedCandidateAction for r in v) for v in (primary,secondary)):
        raise ValueError('COUPLED_STORAGE_INVALID')
    capacity=configuration['capacity'];physics=configuration['physics'];graph=(configuration.get('preparedFacts') or configuration['graph']);product=configuration['product']
    initial=initial_inventory(capacity,physics,LIMITS,derived_capacity=True) if capacity else None
    powers=candidate_power(capacity,product,LIMITS,derived_capacity=True) if capacity else None
    sources={source.source_type:source for source in graph.sources}
    def actions(rows):
        result=[]
        for row in rows:
            if initial:_daily_request(row,sources,LIMITS)
            result.append(dict(charges=dict(row.source_ac_charge_kwh),discharge=row.battery_discharge_kwh))
        return result
    return dict(capacity=capacity,initialUsable=initial.usable_battery_kwh if initial else F(0),
        initialAbsolute=initial.absolute_battery_kwh if initial else F(0),usableCapacity=initial.usable_capacity_kwh if initial else F(0),
        chargePower=powers.charge_kw if powers else F(0),dischargePower=powers.discharge_kw if powers else F(0),
        etaC=physics.charge_efficiency.internal,etaD=physics.discharge_efficiency.internal,
        auxiliary=[q.internal for q in physics.auxiliary_battery_loss_kwh],headroom=[q.internal for q in graph.grid_charge_headroom_kwh],
        space=[q.internal for q in graph.load_delivered_space_kwh],available={s.source_type:[q.internal for q in s.available_ac_kwh] for s in graph.sources},
        primary=actions(primary),secondary=actions(secondary),allocation=graph.source_allocation,
        dispatchPolicy='PRICE_PRIORITY_V3' if capability.get('renewablePrices') else 'PRICE_PRIORITY_V2',minimumSpread=capability['minimumSpread'],
        **({'renewablePrices':capability['renewablePrices']} if capability.get('renewablePrices') else {}),
        dispatchPrices=[q.internal for q in graph.avoided_purchase_price_cny_per_kwh],chargingStrategy=(capability.get('chargingStrategy') or 'RENEWABLE_FIRST'))

def restore_storage(value,configuration):
    from yhc_coupled_formal.source_ledger import StorageSourceChain
    physics=configuration['physics']
    chain=StorageSourceChain(F(0),physics.charge_efficiency.internal,physics.discharge_efficiency.internal)
    chain.lots=value.pop('lots');chain.events=value.pop('events');chain.head=value.pop('head');chain.inventory=value.pop('inventory')
    chain.repeatable_charge=value['repeatableChargeBySource'];chain.repeatable_discharge=value['repeatableDischargeByHour']
    value['sourceChain']=chain
    return value

class TypedResidentWorkspace:
    """V5 isolated owner; shared parsed assets cross the bridge once.

    The host must supply original validated capabilities for each real edit.
    No saved results, latest-source lookup, or default values are supplied here.
    An unsupported resource schedule requires re-preparation, never reuse.
    """
    def __init__(self,kernel,prepared,models,valuation):
        from yhc_coupled_formal.contract import valuation_price
        if set(models)!={'PV','STORAGE'} or models['STORAGE']['operationMode']!='LOAD':raise ValueError('V5_PV_STORAGE_LOAD_ONLY')
        from copy import deepcopy
        self.kernel=kernel;self.generation=0;self.current=None;self.closed=False;self.assets=deepcopy(prepared)
        self.model_contract=self._model_contract(prepared)
        self.projection=dict(axis=prepared['axis'],prices=[valuation_price(q) for q in valuation['priceCnyPerKwh']],
            referencePrices=[q.internal for q in models['STORAGE']['facts'].avoided_purchase_price_cny_per_kwh],pvSelected=True,
            baseMissing=prepared['missingIndexes'],pvMissing=models['PV']['missingIndexes'])
        zero=[F(0)]*8760
        kernel.call('session.assets',dict(first=dict(modelCodes=['PV','STORAGE'],operationMode='LOAD',storage=None,
            bus=dict(base=prepared['load'],wind=zero,pv=zero,imports=import_limits(prepared),
                exports=[prepared['limits']['gridExportLimitKw']]*8760,onsite=[False,models['PV']['consumptionMode'] in ('ONSITE','ONSITE_CURTAIL')],exportAllowed=[True,models['PV']['consumptionMode']!='ONSITE_CURTAIL'],allocation=prepared['parameters']['sourceAllocation'])),projection=self.projection))

    def begin(self,identity,prepared,models):
        if self.closed:raise ValueError('V5_HANDLE_CLOSED')
        if identity['generation']<=self.generation:raise ValueError('V5_STALE_GENERATION')
        if identity['inputSha256']!=prepared['inputSha256']:raise ValueError('V5_INPUT_IDENTITY_INVALID')
        if any(prepared[k]!=self.assets[k] for k in ('axis','load','limits','parameters','context','climateOverride')) or self._model_contract(prepared)!=self.model_contract:raise ValueError('V5_SHARED_ASSET_REPREPARATION_REQUIRED')
        self.current=None;self.generation=identity['generation']
        # Old dynamic spellings/facts are not a cross-generation result cache.
        # Native immutable assets already own the parsed shared vectors.
        self.kernel.rationals.clear();self.kernel.encoded_rationals.clear()
        boundary=self.kernel.call('session.begin',dict(identity=identity,pv=models['PV']['availableKwh']))['boundary']
        self.current=(identity,prepared,models)
        return boundary

    @staticmethod
    def _model_contract(prepared):
        rows=[]
        for row in prepared['models']:
            row=dict(row,input=dict(row['input']));row['input'].pop('requestId',None)
            if row['modelCode'] in ('PV','WIND'):row['input'].pop(capacity_key(row),None)
            for key in ('projection','lifecycle'):
                if type(row['input'].get(key))is dict:
                    row['input'][key]=dict(row['input'][key]);row['input'][key].pop('operatingYears',None)
            rows.append(row)
        # This is the ORIGINAL validated raw JSON contract (weather metadata
        # may contain JSON decimals), not a numerical-kernel rational tree.
        return json.dumps([rows,{k:str(v) for k,v in prepared.get('renewableStoragePrices',{}).items()}],ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf8')

    def first(self,setup):
        if self.current is None:raise ValueError('V5_GENERATION_MISSING')
        generation=self.generation;value=self.kernel.call('session.first',dict(generation=generation,setup=setup))
        if generation!=self.generation:raise ValueError('V5_STALE_GENERATION')
        return value

    def annual(self,years,execution=None):
        from yhc_coupled_formal import lifecycle
        if self.current is None:raise ValueError('V5_GENERATION_MISSING')
        identity,prepared,models=self.current;cap=models['STORAGE'];life=cap['lifecycle']
        resources={lifecycle.storage_resource_at_year(cap,y) for y in range(1,years+1)}
        if len(resources)!=1 or next(iter(resources))!=cap['resources'][0]:raise ValueError('V5_RESOURCE_REPREPARATION_REQUIRED')
        self.policy=dict(operatingYears=years,initialSoh=cap['physics'].soh.internal,cyclesPerPercent=F(life['cyclesPerPercent']),
            cycleLife=F(life['cycleLife']),sohThreshold=F(life['sohThreshold']),replacementMode=life['replacementMode'],reserve=cap['reserve'],minimumSpread=cap['minimumSpread'])
        self.factors=[lifecycle.renewable_year_factor(models['PV'],y) for y in range(1,years+1)]
        payload=dict(generation=self.generation,policy=self.policy,pvFactors=self.factors)
        if execution is not None:
            if type(execution)is not dict or set(execution)not in ({'stateWorkers','statePrefetchYears'},{'stateWorkers','statePrefetchYears','fixedLayout','nodeSlots'},{'stateWorkers','statePrefetchYears','fixedLayout','nodeSlots','projectionAggregate','projectionDiagnostics'},{'stateWorkers','statePrefetchYears','fixedLayout','nodeSlots','projectionAggregate','projectionDiagnostics','independentUnitSums','annualCheckDiagnostics'}) or any(type(execution[k])is not int for k in ('stateWorkers','statePrefetchYears')) or (execution['stateWorkers'],execution['statePrefetchYears'])not in ((1,0),(2,2),(4,2)):raise ValueError('V7_STATE_EXECUTION_INVALID')
            if 'fixedLayout'in execution and (type(execution['fixedLayout'])is not bool or type(execution['nodeSlots'])is not int or execution['nodeSlots']not in (0,1,32768)):raise ValueError('V8_STATE_EXECUTION_INVALID')
            if 'projectionAggregate'in execution and (type(execution['projectionAggregate'])is not bool or type(execution['projectionDiagnostics'])is not bool):raise ValueError('V9_PROJECTION_EXECUTION_INVALID')
            if 'independentUnitSums'in execution and(type(execution['independentUnitSums'])is not bool or type(execution['annualCheckDiagnostics'])is not bool):raise ValueError('V10_CHECK_OPTIONS_INVALID')
            payload['execution']=dict(execution)
        generation=self.generation;value=self.kernel.call('session.annual',payload)
        if generation!=self.generation:raise ValueError('V5_STALE_GENERATION')
        return value

    def read(self,kind,take=False):
        if type(take)is not bool or take and kind!='financial':raise ValueError('V9_TAKE_SCOPE_INVALID')
        if self.closed:raise ValueError('V5_HANDLE_CLOSED')
        if kind not in ('first','annual','financial'):raise ValueError('V5_READ_KIND_INVALID')
        generation=self.generation;value=self.kernel.call('session.financial.take'if take else 'session.'+kind+'.read',dict(generation=generation))
        if generation!=self.generation:raise ValueError('V5_STALE_GENERATION')
        return value

    def restore_first(self,valuation):
        from yhc_coupled_formal.source_ledger import SourceLedger
        identity,prepared,models=self.current;value=self.read('first')
        models['STORAGE']['dispatch']=restore_storage(value['storage'],models['STORAGE']['configuration'])
        ledger=SourceLedger();ledger._flows={(r['source'],r['sink']):r['values'] for r in value['bus']['sourceFlows']}
        return dict(prepared=prepared,models=models,hourly=value['bus']['hourly'],sourceLedger=ledger,missingIndexes=prepared['missingIndexes'],valuation=valuation)

    def close(self):
        self.current=None;self.closed=True;self.assets=None;self.projection=None;self.model_contract=b'';self.kernel.close()

def _prepared_valuation_prices(values):
    # Successful lexical claims are shared only inside this one prepared frame.
    from .contract import valuation_price
    memo={};result=[]
    for value in values:
        key=('text',value) if type(value)is str else ('null',) if value is None else (
            ('rational',value['numerator'],value['denominator']) if type(value)is dict and set(value)=={'numerator','denominator'} and
            type(value['numerator'])is str and type(value['denominator'])is str else None)
        if key is not None and key in memo:parsed=memo[key]
        else:
            parsed=valuation_price(value)
            if key is not None:memo[key]=parsed
        result.append(parsed)
    return result


class FixedResidentWorkspace(TypedResidentWorkspace):
    """V6 private fixed chain, fed by one validated professional preparation.

    Capacity edits send a scalar, never a previous physical result. The native
    owner rebuilds PV supply, original D1 proposals, SOC/FIFO and qualification.
    Other professional/shared changes require explicit re-preparation.
    """
    def __init__(self,kernel,prepared,models,valuation,setup,*,statistics=None,root_contract_version=None,owned_assets=False,_owner=None,_fixed_parent=None):
        from copy import deepcopy
        from yhc_coupled_formal.contract import valuation_price
        from yhc_pv_formal.contract import decimal
        from yhc_coupled_formal import lifecycle
        if set(models) not in ({'PV','STORAGE'},{'WIND','STORAGE'},{'STORAGE'},{'PV'},{'WIND'}) or ('STORAGE' in models and models['STORAGE']['operationMode']!='LOAD') or (set(models)!={'STORAGE'} and models['PV' if 'PV' in models else 'WIND']['consumptionMode'] not in ('ONSITE','ONSITE_CURTAIL')):raise ValueError('V6_FIXED_PLAN_SCOPE_INVALID')
        row=renewable_row(prepared);code=row['modelCode'];self.renewable_code=code
        if code=='WIND' and (statistics is None or root_contract_version not in ('1.2.0','1.3.0','1.4.0','1.5.0')):raise ValueError('WIND_STATISTICAL_SCOPE_REQUIRED')
        if code=='PV' and row['input']['contractVersion'] not in ('1.3.0','1.4.0','1.5.0'):raise ValueError('V6_LINEAR_PV_VERSION_UNSUPPORTED')
        capacity=contract.resident_capacity(row['modelCode'],row['input'][capacity_key(row)])
        cap=models.get('STORAGE');years=prepared['parameters']['operatingYears']
        if cap:
            resources={lifecycle.storage_resource_at_year(cap,y) for y in range(1,years+1)}
            if len(resources)!=1 or next(iter(resources))!=cap['resources'][0]:raise ValueError('V5_RESOURCE_REPREPARATION_REQUIRED')
        from .resident_validation import _OwnedResidentInput
        if _owner is not None and type(_owner)is not _OwnedResidentInput:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        self._source_owner=_owner
        self.kernel=kernel;self.generation=0;self.current=None;self.closed=False;self.assets=prepared if owned_assets else deepcopy(prepared)
        self.model_contract=self._model_contract(prepared)
        # These are immutable metadata/policies, explicitly not stale standalone
        # reports or cached generation. Actual facts remain in the native owner.
        actual_storage=code=='STORAGE'
        pv={k:v for k,v in models[code].items() if k not in ('physical','availableKwh','sourceIdentity')}
        storage={k:v for k,v in cap.items() if k not in ('configuration','dispatch')} if cap else None
        self.metadata_models={'STORAGE':storage} if actual_storage else {code:pv,**({'STORAGE':storage} if cap else {})}
        self.projection=dict(axis=prepared['axis'],prices=_prepared_valuation_prices(valuation['priceCnyPerKwh']),
            referencePrices=[q.internal for q in cap['facts'].avoided_purchase_price_cny_per_kwh] if cap else _prepared_valuation_prices(valuation['priceCnyPerKwh']),pvSelected=not actual_storage,
            baseMissing=prepared['missingIndexes'],pvMissing=[] if actual_storage else models[code]['missingIndexes'])
        zero=[F(0)]*8760
        first=dict(confidence=confidence_context(prepared,models),modelCodes=['STORAGE'] if actual_storage else [code,'STORAGE'] if cap else [code],operationMode='LOAD',storage=setup['storage'] if cap else None,prices=setup['prices'] if cap else [],sourcePrices={} if actual_storage or not cap else setup['sourcePrices'],
            bus=dict(base=prepared['load'],wind=models[code]['availableKwh'] if code=='WIND' else zero,pv=models[code]['availableKwh'] if code=='PV' else zero,imports=import_limits(prepared),
                exports=[prepared['limits']['gridExportLimitKw']]*8760,onsite=[code=='WIND',code=='PV'],exportAllowed=[code!='WIND' or models[code]['consumptionMode']!='ONSITE_CURTAIL',code!='PV' or models[code]['consumptionMode']!='ONSITE_CURTAIL'],allocation=prepared['parameters']['sourceAllocation']))
        self.statistical=statistics is not None
        self._statistics_assets=None
        if self.statistical:
            life=cap['lifecycle'] if cap else None
            self._statistics_assets=dict(classification=statistics['classification'],valuationSourceIdentity=valuation['sourceIdentity'],
                **({'modelCodes':['STORAGE']} if actual_storage else {'modelCodes':[code]} if not cap else {}),annualDegradation=F(0) if actual_storage else models[code]['annualDegradation'],policy=dict(initialSoh=cap['physics'].soh.internal,
                cyclesPerPercent=F(life['cyclesPerPercent']),cycleLife=F(life['cycleLife']),sohThreshold=F(life['sohThreshold']),replacementMode=life['replacementMode']) if cap else None)
        shared=False
        if _fixed_parent is not None:
            if type(_fixed_parent)is not FixedResidentWorkspace or not actual_storage or not self.statistical or not owned_assets or _owner is None or _fixed_parent._source_owner is not _owner or _fixed_parent.closed:
                raise ValueError('V16_STORAGE_FIXED_OWNER_INVALID')
            # Compare immutable facts before selecting the shared path. Policy,
            # horizon or source changes use the original full preparation below.
            shared=(self.projection==_fixed_parent.projection and self._statistics_assets==_fixed_parent._statistics_assets
                and all(prepared.get(k)==_fixed_parent.assets.get(k) for k in ('axis','load','limits','missingIndexes','context','climateOverride'))
                and prepared['parameters']['sourceAllocation']==_fixed_parent.assets['parameters']['sourceAllocation'])
        if shared:
            kernel.call('session.storage.assets',dict(parentHandle=_fixed_parent.kernel.handle,parentGeneration=_fixed_parent.generation,
                capacityKw=capacity,storage=setup['storage'],reserve=cap['reserve']))
        else:
            kernel.call('session.plan.assets',dict(first=first,projection=self.projection,seedCapacityKw=capacity,reserve=cap['reserve'] if cap else F(0),pvContractVersion=row['input']['contractVersion']))
            if self.statistical:kernel.call('session.statistics.assets',self._statistics_assets)
        self._shared_fixed_assets=shared


    @staticmethod
    def _model_contract(prepared):
        if 'statisticalBasis' not in prepared:return TypedResidentWorkspace._model_contract(prepared)
        p=dict(prepared,models=[dict(row,input=dict(row['input'])) for row in prepared['models']])
        for row in p['models']:
            if row['modelCode']=='PV' and any(m['modelCode']=='STORAGE' for m in p['models']):
                row['input']['projection']=dict(row['input']['projection']);row['input']['projection'].pop('annualDegradationRatio',None)
            if row['modelCode']=='WIND' and any(m['modelCode']=='STORAGE' for m in p['models']):
                row['input']['lifecycle']=dict(row['input']['lifecycle']);row['input']['lifecycle'].pop('annualDegradationRatio',None)
            if row['modelCode']=='STORAGE':
                row['input']['lifecycle']=dict(row['input']['lifecycle'])
                for key in ('cycleLife','cyclesPerPercent','replacementMode','sohThreshold'):row['input']['lifecycle'].pop(key,None)
        p['statisticalBasis']=dict(p['statisticalBasis']);p['statisticalBasis'].pop('storageFirstReplacementYear',None)
        return TypedResidentWorkspace._model_contract(p)

    def _check_begin(self,identity,prepared):
        if self.closed:raise ValueError('V5_HANDLE_CLOSED')
        if identity['generation']<=self.generation:raise ValueError('V5_STALE_GENERATION')
        if identity['inputSha256']!=prepared['inputSha256']:raise ValueError('V5_INPUT_IDENTITY_INVALID')

    def begin(self,identity,prepared,models=None):
        self._check_begin(identity,prepared)
        if any(prepared[k]!=self.assets[k] for k in ('axis','load','limits','context','climateOverride')) or {k:v for k,v in prepared['parameters'].items()if k!='operatingYears'}!={k:v for k,v in self.assets['parameters'].items()if k!='operatingYears'} or self._model_contract(prepared)!=self.model_contract:raise ValueError('V5_SHARED_ASSET_REPREPARATION_REQUIRED')
        return self._start_owned_run(identity,prepared)

    def _begin_owned(self,identity,prepared,owner):
        self._check_begin(identity,prepared)
        if self._source_owner is None or owner is not self._source_owner:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        return self._start_owned_run(identity,prepared)

    def _start_owned_run(self,identity,prepared):
        from yhc_pv_formal.contract import decimal
        row=renewable_row(prepared)
        capacity=contract.resident_capacity(row['modelCode'],row['input'][capacity_key(row)])
        self.current=None;self.generation=identity['generation'];self.kernel.rationals.clear();self.kernel.encoded_rationals.clear()
        value=self.kernel.call('session.plan.begin',dict(identity=identity,capacityKw=capacity))
        self.current=(identity,prepared,self.metadata_models)
        return value

    def first(self,setup=None):
        if setup is not None:raise ValueError('V6_FIXED_PLAN_REPREPARATION_REQUIRED')
        return super().first(None)

    def annual(self,years,execution=None):
        if not self.statistical:return super().annual(years,execution)
        if self.closed:raise ValueError('V5_HANDLE_CLOSED')
        generation=self.generation
        parameters=statistical_annual_parameters(self.current[1])
        value=self.kernel.call('session.statistics.project',dict(generation=generation,operatingYears=years,parameters=parameters))
        if generation!=self.generation:raise ValueError('V5_STALE_GENERATION')
        return value

    def restore_first(self,valuation):
        raise ValueError('V6_COMPLETE_PROFESSIONAL_SOURCE_PREPARATION_REQUIRED')

    def close(self):
        self.metadata_models=None;self._source_owner=None
        super().close()

def fixed_storage_setup(capability,configuration,*,_sources=None):
    """Versioned preparation input, never an asserted hourly physical result."""
    from yhc_storage.numeric import initial_inventory,candidate_power
    from yhc_storage.opportunity import regional_price_windows
    from yhc_storage_formal.core import LIMITS
    capacity=configuration['capacity'];physics=configuration['physics']
    facts=configuration.get('preparedFacts') or configuration['graph']
    initial=initial_inventory(capacity,physics,LIMITS,derived_capacity=True) if capacity else None
    power=candidate_power(capacity,configuration['product'],LIMITS,derived_capacity=True) if capacity else None
    auxiliary=None
    if _sources is None:prices=[q.internal for q in facts.avoided_purchase_price_cny_per_kwh]
    else:
        if type(_sources)is not dict:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        if not _sources:_sources.update(facts=facts,physics=physics,product=capability['product'],spread=capability['minimumSpread'],prices=tuple(q.internal for q in facts.avoided_purchase_price_cny_per_kwh),auxiliary=tuple(q.internal for q in physics.auxiliary_battery_loss_kwh),windows=None)
        if _sources['facts']is not facts or _sources['physics']is not physics or _sources['product']is not capability['product']or _sources['spread']!=capability['minimumSpread']:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        prices=_sources['prices'];auxiliary=_sources['auxiliary']
    windows=[]
    if not capability['residential'] and capacity and min(configuration['resource'][1:]):
        if _sources is None:windows=[[w.charge_start,w.charge_end_exclusive,w.discharge_start,w.discharge_end_exclusive]for w in regional_price_windows(tuple(prices),capability['minimumSpread'],LIMITS)]
        else:
            if _sources['windows']is None:_sources['windows']=tuple((w.charge_start,w.charge_end_exclusive,w.discharge_start,w.discharge_end_exclusive)for w in regional_price_windows(tuple(prices),capability['minimumSpread'],LIMITS))
            windows=_sources['windows']
    bus_owned=configuration.get('storagePlanVersion')=='REGIONAL_BUS_D1_V2'
    value=dict(planVersion='REGIONAL_BUS_D1_V2' if bus_owned else 'REGIONAL_D1_V1',capacity=capacity,
        initialUsable=initial.usable_battery_kwh if initial else F(0),
        initialAbsolute=initial.absolute_battery_kwh if initial else F(0),
        usableCapacity=initial.usable_capacity_kwh if initial else F(0),
        chargePower=power.charge_kw if power else F(0),dischargePower=power.discharge_kw if power else F(0),
        etaC=physics.charge_efficiency.internal,etaD=physics.discharge_efficiency.internal,
        auxiliary=[q.internal for q in physics.auxiliary_battery_loss_kwh]if auxiliary is None else auxiliary,
        gridWindows=windows,allocation=configuration['allocation'] if bus_owned else facts.source_allocation)
    value.update(planVersion='REGIONAL_BUS_D1_V6' if bus_owned else 'REGIONAL_D1_V5',chargingStrategy=(capability.get('chargingStrategy') or 'RENEWABLE_FIRST'),dispatchPolicy='PRICE_PRIORITY_V2',minimumSpread=capability['minimumSpread'])
    if capability.get('renewablePrices'):
        value.update(planVersion='REGIONAL_BUS_D1_V8' if bus_owned else 'REGIONAL_D1_V7',dispatchPolicy='PRICE_PRIORITY_V3',renewablePrices=capability['renewablePrices'])
    if bus_owned:value['reserve']=capability['reserve']
    else:value.update(headroom=[q.internal for q in facts.grid_charge_headroom_kwh],space=[q.internal for q in facts.load_delivered_space_kwh],available={s.source_type:[q.internal for q in s.available_ac_kwh] for s in facts.sources})
    return dict(storage=value,prices=prices,sourcePrices={k:[q]*8760 for k,q in capability['renewablePrices'].items()} if capability.get('renewablePrices') else {'PV':prices} if bus_owned else {s.source_type:[q.internal for q in s.price_cny_per_kwh] for s in facts.sources if s.source_type!='GRID'})


def initial_storage_proposals(capability,configuration):
    """Existing price windows plus explicitly qualified renewable proposals.

    The future-price envelope rejects impossible proposals, not a successful
    physical witness. Admission still checks each actual chronological FIFO
    path. There is no action optimization, SOC reset or terminal balancing.
    """
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.dispatch import _daily_renewable_requests,path_value_eligible
    else:
        from ..yhc_storage.dispatch import _daily_renewable_requests,path_value_eligible
    if __package__ == 'yhc_coupled_formal':
        from yhc_storage.contract import DerivedCandidateAction
    else:
        from ..yhc_storage.contract import DerivedCandidateAction
    from .adapters import storage_grid_requests,LIMITS
    def result(primary,secondary=None):
        return dict(storage=storage_payload(capability,configuration,primary,secondary),prices=[q.internal for q in (configuration.get('preparedFacts') or configuration['graph']).avoided_purchase_price_cny_per_kwh],sourcePrices={s.source_type:[q.internal for q in s.price_cny_per_kwh] for s in (configuration.get('preparedFacts') or configuration['graph']).sources if s.source_type!='GRID'})
    graph=(configuration.get('preparedFacts') or configuration['graph']);physics=configuration['physics'];idle=DerivedCandidateAction((),F(0))
    grid=storage_grid_requests(capability,configuration)
    sources={s.source_type:s for s in graph.sources}
    if not any(s!='GRID' for s in sources):return result(grid)
    prices=tuple(v.internal for v in graph.avoided_purchase_price_cny_per_kwh)
    future=[None]*8760;best=None
    for h in range(8759,-1,-1):
        if (h+1)%24==0:best=None
        future[h]=best
        if graph.load_delivered_space_kwh[h].internal>0:best=prices[h] if best is None else max(best,prices[h])
    requests=[]
    for h,row in enumerate(_daily_renewable_requests(physics,graph,LIMITS)):
        charges=tuple((kind,value) for kind,value in row.source_ac_charge_kwh if future[h] is not None and path_value_eligible(kind,sources[kind].price_cny_per_kwh[h].internal,future[h],physics.charge_efficiency.internal,physics.discharge_efficiency.internal,None,LIMITS))
        # Same original surplus/deficit proposal. Rejected surplus does not
        # manufacture a load deficit or add a new discharge request.
        requests.append(DerivedCandidateAction(charges,row.battery_discharge_kwh) if charges or row.battery_discharge_kwh else idle)
    return result(tuple(requests),grid)

def statistical_annual_parameters(prepared):
    row=renewable_row(prepared);pv=row['input']
    life=next((m['input']['lifecycle'] for m in prepared['models'] if m['modelCode']=='STORAGE'),None)
    from yhc_pv_formal.contract import decimal
    chosen=None if row['modelCode']=='STORAGE' else pv['projection' if row['modelCode']=='PV' else 'lifecycle']['annualDegradationRatio']
    decay=F(0) if row['modelCode']=='STORAGE' else decimal(chosen if chosen is not None else pv['defaults']['configuration']['parameters']['annualDegradationRatio'],ratio=True)
    if life is None:return dict(annualDegradation=decay)
    return dict(**({'firstReplacementYear':prepared['statisticalBasis']['storageFirstReplacementYear']} if 'storageFirstReplacementYear' in prepared['statisticalBasis'] else {}),annualDegradation=decay,cyclesPerPercent=F(life['cyclesPerPercent']),cycleLife=F(life['cycleLife']),sohThreshold=F(life['sohThreshold']),replacementMode=life['replacementMode'])

def annual_parameters(raw):
    row=renewable_row(raw);pv=row['input']
    storage=next((m['input'] for m in raw['models'] if m['modelCode']=='STORAGE'),None)
    if storage is None:return None
    return dict(pvAnnualDegradationRatio=None if row['modelCode']=='STORAGE' else pv['projection' if row['modelCode']=='PV' else 'lifecycle']['annualDegradationRatio'],storageLifecycle={**{k:storage['lifecycle'][k] for k in ('cycleLife','cyclesPerPercent','replacementMode','sohThreshold')},**({'firstReplacementYear':raw['statisticalBasis']['storageFirstReplacementYear']} if 'storageFirstReplacementYear' in raw.get('statisticalBasis',{}) else {})})

def confidence_context(prepared,models):
    selected=next((m for m in prepared['models'] if m['modelCode'] in ('PV','WIND')),None);row=selected['input'] if selected else None
    if row is None:return None
    code=selected['modelCode'];projection=row.get('projection') or row.get('lifecycle') or {};classification=projection.get('confidenceClassification') if code=='PV' else row.get('confidenceClassification')
    if classification is None:return None
    counts=classification['minuteCounts'];axis=prepared['axis'];names=list(dict.fromkeys(t[:7] for t in axis));index={m:i for i,m in enumerate(names)}
    complete=[True]*12;missing=set(models[code].get('missingIndexes',()))
    for h,(t,c) in enumerate(zip(axis,counts)):
        if sum(c)!=60 or c[0] and h in missing:complete[index[t[:7]]]=False
    factor=projection.get('confidenceRatio')
    if factor is None:factor=row['defaults']['configuration']['parameters']['confidenceRatio']
    return dict(monthIndex=[index[t[:7]] for t in axis],highestMinutes=[c[0] for c in counts],complete=complete,capacityKw=F(row['installedCapacityKw' if code=='PV' else 'capacityKw']),coefficient=F(factor))


def confidence_metrics_from_full(result,raw):
    """Independent Fraction oracle from exact full source-flow facts."""
    pv=next((m for m in raw['models'] if m['modelCode'] in ('PV','WIND')),None)
    if pv is None:return None
    code=pv['modelCode'];value=pv['input'];projection=value.get('projection') or value.get('lifecycle') or {};classification=projection.get('confidenceClassification') if code=='PV' else value.get('confidenceClassification')
    if classification is None:return None
    coefficient=projection.get('confidenceRatio')
    if coefficient is None:coefficient=value['defaults']['configuration']['parameters']['confidenceRatio']
    capacity,coefficient=F(value['installedCapacityKw' if code=='PV' else 'capacityKw']),F(coefficient)
    if capacity<=0 or coefficient<=0:return None
    counts=classification['minuteCounts'];axis=result['timestamps']
    if len(counts)!=8760 or len(axis)!=8760:return None
    missing=set(next(m for m in result['models'] if m['modelCode']==code)['physical']['missingIndexes'])
    months={t[:7]:[F(0),F(0),F(0)] for t in axis}
    def quantity(value):return F(int(value['numerator']),int(value['denominator']))
    sources=[f for f in result['sourceFlows'] if f['source'] in (code,'STORAGE','INITIAL_STORAGE')]
    for h,(t,c) in enumerate(zip(axis,counts)):
        if len(c)!=5 or sum(c)!=60:return None
        w=F(c[0],60)
        if not w:continue
        if h in missing:return None
        row=months[t[:7]];row[0]+=w
        for f in sources:row[1 if f['source']==code else 2]+=quantity(f['energyKwhExact'][h])*w
    if len(months)!=12 or any(not v[0] for v in months.values()):return None
    independent=sum((g/h/capacity/coefficient for h,g,d in months.values()),F(0))/12
    actual=sum(((g+d)/h/capacity/coefficient for h,g,d in months.values()),F(0))/12
    return actual,independent

def generic_numeric_payloads(raw,prepared,models,bus_input,identity,*,_fixed_setup=None,include_assets=True,fixed_charging=False):
    """Existing professional capabilities -> one topology-neutral numeric port.

    Price/classification inputs remain independently adopted. No hourly result,
    prior SOC, default region or inferred source is accepted by this assembler.
    """
    from .adapters import storage_fixed_constraints
    storage=models.get('STORAGE');policy=None;setup=None;prices=[];source_prices={}
    if storage is not None:
        configuration=storage_fixed_constraints(storage,storage['resources'][0],prepared['parameters']['sourceAllocation'])
        value=fixed_storage_setup(storage,configuration,_sources=_fixed_setup);setup=value['storage'];setup['planVersion']='REGIONAL_COUPLED_BUS_D1_V1';prices=value['prices']
        if include_assets:
            for code in ('WIND','PV'):
                if code in models:source_prices[code]=[storage['renewablePrices'][code]]*8760 if code in storage.get('renewablePrices',{}) else prices
            life=storage['lifecycle'];policy=dict(initialSoh=storage['physics'].soh.internal,cyclesPerPercent=F(life['cyclesPerPercent']),cycleLife=F(life['cycleLife']),sohThreshold=F(life['sohThreshold']),replacementMode=life['replacementMode'])
            if 'storageFirstReplacementYear'in prepared['statisticalBasis']:policy['firstReplacementYear']=prepared['statisticalBasis']['storageFirstReplacementYear']
    assets=None
    if include_assets:
        header=dict(contractVersion=raw['contractVersion'],methodVersion=contract.STATISTICAL_METHOD,context=prepared['context'],period=raw['period'],timestamps=prepared['axis'],missingIndexes=prepared['missingIndexes'],numericPolicy=raw['numericPolicy'])
        statistics=dict(classification=prepared['statisticalBasis']['classification'],valuationSourceIdentity=raw['valuation']['sourceIdentity'],modelCodes=sorted(models),models={code:dict(annualDegradation=models[code]['annualDegradation'],consumptionMode=models[code]['consumptionMode'])for code in ('WIND','PV')if code in models},policy=policy)
        if 'billingClassification'in prepared['statisticalBasis']:statistics['billingClassification']=prepared['statisticalBasis']['billingClassification']
        source_bus=dict(bus_input['bus'],base=[base+charge for base,charge in zip(bus_input['bus']['base'],bus_input['charging'])])
        for code in ('wind','pv'):
            if isinstance(source_bus[code],_OwnedScaledGeneration):source_bus[code]=tuple(source_bus[code])
        assets=dict(bus=source_bus,statistics=statistics,projection=dict(axis=prepared['axis'],prices=_prepared_valuation_prices(raw['valuation']['priceCnyPerKwh'])),prices=prices,sourcePrices=source_prices,header=header,
                    hourlyValidation=dict(load=prepared['load'],imports=contract.import_limits(prepared),export=prepared['limits']['gridExportLimitKw'],chargingIncluded=raw['chargingIncludedInBaseLoad']))
    metadata=[]
    for row in prepared['models']:
        code=row['modelCode'];cap=models[code]
        capacity=F(row['input']['capacityKw'if code=='WIND'else'installedCapacityKw'])if code in ('WIND','PV')else cap['installedDischargeKw']if code=='STORAGE'else cap['step']['unit']*cap['step']['count']if code=='DIESEL'else cap['prepared']['effective']
        metadata.append(dict(modelCode=code,capacityKw=capacity,capacityKwh=cap['capacity']if code=='STORAGE'else None,missingIndexes=list(cap.get('missingIndexes',()))))
    capacities={row['modelCode']:row['capacityKw']for row in metadata if row['modelCode']in('WIND','PV')}
    demand={key:value for key,value in bus_input.items()if key not in('bus','storage')};demand['base']=bus_input['bus']['base']
    dynamic_charging='CHARGING'in models and not fixed_charging
    if assets is not None:assets.update(sourceCapacityKw=capacities,demand=None if dynamic_charging else demand)
    point=dict(sourceCapacityKw=capacities,demand=demand if dynamic_charging else None,generation=identity['generation'],identity=identity,operatingYears=prepared['parameters']['operatingYears'],models=metadata,storage=setup)
    return assets,point


class _OwnedScaledGeneration:
    """Exact module resource sequence; evaluate only when a consumer reads it.

    Charging still reads every required hour in the original coordinator. A
    native owner already holding the fixed source resource needs only capacity.
    """
    __slots__=('_unit','_size')
    def __init__(self,unit,size):self._unit=unit;self._size=size
    def __len__(self):return len(self._unit)
    def __iter__(self):
        from yhc_storage.numeric import checked
        from yhc_storage_formal.core import LIMITS
        return (checked(q*self._size,LIMITS)for q in self._unit)
    def __getitem__(self,index):
        from yhc_storage.numeric import checked
        from yhc_storage_formal.core import LIMITS
        if type(index)is slice:return tuple(self)[index]
        return checked(self._unit[index]*self._size,LIMITS)
    def __eq__(self,other):
        if isinstance(other,(list,tuple,_OwnedScaledGeneration)):return tuple(self)==tuple(other)
        return NotImplemented


def _generic_financial_facts(facts, codes):
    """Temporary financial projection only; the complete run is left untouched."""
    years = []
    for index, year in enumerate(facts['projection']['years']):
        if index == 0:
            years.append(year)
            continue
        months = []
        for month in year['months']:
            value = {key: item for key, item in month.items() if key != 'bands'}
            if 'CHARGING' in codes and month.get('billingDeliveredKwhByBand') is None and month.get('bands'):
                value['billingDeliveredKwhByBand'] = {band['band']: band['totals']['chargingDeliveredKwh'] for band in month['bands']}
            months.append(value)
        years.append(dict(year, months=months))
    return dict(facts, projection=dict(facts['projection'], years=years))


class EpochReuse:
    """Preparations of the previous source epoch, kept by this engine process only.

    An edit starts a new, completely validated epoch. Whatever does not depend
    on that edit is taken over by exact content: a model's prepared facts by the
    fingerprint of its whole input, a loaded native workspace by the bytes of
    its complete assets. Nothing is keyed by project or time, no hourly result
    is kept, and every run is still dispatched for its own request.
    """
    def __init__(self):
        self.models={};self.charging=None;self.kernels={};self.accepted=OrderedDict();self.hits=dict(accepted=0,models=0,inputs=0,assets=0)
    def accept(self,key):
        self.accepted[key]=None;self.accepted.move_to_end(key)
        while len(self.accepted)>32:self.accepted.popitem(last=False)
    def is_accepted(self,key):
        found=key in self.accepted
        if found:self.hits['accepted']+=1
        return found
    def keep_kernel(self,scope,kernel):
        previous=self.kernels.pop(scope,None);self.kernels[scope]=kernel
        if previous is not None and previous is not kernel:previous.close()
    def take_kernel(self,scope,*,inputs=None,assets=None):
        kernel=self.kernels.get(scope)
        if kernel is None or not (inputs is not None and kernel.input_key==inputs or assets is not None and kernel.assets_sha==assets):return None
        self.hits['inputs'if inputs is not None else'assets']+=1
        return self.kernels.pop(scope)
    def close(self):
        kernels=list(self.kernels.values());self.kernels.clear();self.models.clear();self.accepted.clear();self.charging=None
        for kernel in kernels:kernel.close()


class GenericPhysicalOwner:
    """One topology-independent owner of the original coupled coordinator.

    Only unexecuted professional capabilities are memoized, one exact input per
    model. Shared-bus bounds, charging plan, storage SOC/FIFO, diesel online
    state, statistical years and validation are rebuilt on every generation.
    """
    _CAPACITY={'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}
    _charging_key=None
    def __init__(self,raw,adoption_sha,*,_cache=None,dll_path=None,dll_sha=None,_parent=None,_reuse=None,_transferred=False):
        from .contract import prepare
        self._reuse=_reuse if _parent is None else _parent._reuse
        self._bodies={}if _parent is None else _parent._bodies
        from .resident_validation import _OwnedResidentInput
        if _parent is None:
            self._source_owner=_OwnedResidentInput._for_generic(raw,transferred=_transferred)
            self.raw=self._source_owner.raw;self.policy=self._source_owner.policy
            identity_source=[];checked=[]
            def accepted(code,value):
                key=(code,self._input_key(code,value));checked.append(key);return self._reuse.is_accepted(key)
            prepared=prepare(self.raw,_identity_sink=identity_source,_owner=self._source_owner,_accepted=accepted if self._reuse is not None else None)
            for key in checked:self._reuse.accept(key)
        else:
            # A baseline is one model of an epoch that already passed the
            # complete request validation; only its own identity is new.
            self._source_owner=_OwnedResidentInput._for_baseline(raw,_parent._source_owner)
            self.raw=raw;self.policy=_parent.policy
            identity_source=[];prepared=contract.baseline_preparation(raw,_parent.current['prepared'],identity_source)
        self._identity_plan=identity_source[0]
        self._prepared=prepared
        self._native_scope=prepared['context']['countryCode']=='CN' and prepared['context']['projectType']=='COMMERCIAL_INDUSTRIAL' and all(m['modelCode']!='PV'or m['input']['contractVersion']in('1.2.0','1.3.0','1.4.0','1.5.0')for m in prepared['models'])
        if not 1<=len(prepared['models'])<=5 or raw['contractVersion'] not in ('1.2.0','1.3.0','1.4.0','1.5.0'):raise ValueError('COUPLED_RESIDENT_SCOPE_INVALID')
        if not self._native_scope:self._reuse=None
        if not isinstance(adoption_sha,str) or len(adoption_sha)!=64 or any(c not in '0123456789abcdef' for c in adoption_sha):raise ValueError('COUPLED_RESIDENT_ADOPTION_INVALID')
        self.identity=dict(requestId=raw['requestId'],inputSha256=prepared['inputSha256'],adoptionSha256=adoption_sha,policy=self.policy['policy'],guardPlaces=12,mode='SP',generation=1)
        self.cache={} if _cache is None else _cache;self.cache_hits=0;self.current=None;self.closed=False
        self._capability_sources={};self._renewable_units={};self._source_identity_plans={};self._storage_seed=None;self._generic_setup_cache={}if _parent is None else _parent._generic_setup_cache;self._charging_plan_cache=None
        climate=None if self._reuse is None or _parent is not None else contract.fingerprint(prepared['climateOverride'])
        for model in self.raw['models']:
            code=model['modelCode']
            if _parent is not None:
                # The same model input and climate as the parent's epoch.
                self._capability_sources[code]=_parent._capability_sources[code];continue
            if self._reuse is not None:
                self._capability_sources[code]=self._input_key(code,model['input'],source_only=True)+(climate,)
                self._take_over(code);continue
            value=dict(model['input'])
            capacity={'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}.get(code)
            if capacity is not None:value.pop(capacity,None)
            life='projection'if code=='PV'else'lifecycle'
            if life in value:value[life]=dict(value[life]);value[life].pop('operatingYears',None)
            self._capability_sources[code]=contract.digest(dict(input=value,climate=prepared['climateOverride'],firstYearOnly=True))
        self.dll_path=dll_path;self.dll_sha=dll_sha;self._active_lock=RLock();self._active_kernel=None;self._kernel=None;self._generic_assets=False;self._generic_first_point=None;self._interrupted=False
        if self._reuse is not None and _parent is None:
            # Meter limits, load, outages and the charging model decide whether
            # its plan is independent of the other sources.
            self._charging_key=(contract.fingerprint(self.raw,without=('requestId','models','valuation','profile')),tuple(self._capability_sources.get(code)for code in('CHARGING','DIESEL')))
            if self._reuse.charging is not None and self._reuse.charging[0]==self._charging_key:self._charging_plan_cache=self._reuse.charging[1]

    def _input_key(self,code,value,*,source_only=False):
        """Content of one model input without its request id; source_only also leaves out what a run may change."""
        capacity=self._CAPACITY.get(code);life='projection'if code=='PV'else'lifecycle'
        body=self._bodies.get(code)
        if body is None:body=self._bodies[code]=contract.fingerprint(value,without=('requestId',capacity,life))
        term=value.get(life)
        if source_only:return (body,contract.fingerprint({k:v for k,v in term.items()if k!='operatingYears'}if type(term)is dict else term))
        return (body,contract.fingerprint(term),contract.fingerprint(value.get(capacity))if capacity else None)

    def _workspace_key(self):
        """Everything this owner's native assets can depend on."""
        return (contract.fingerprint(self.raw,without=('requestId','models')),tuple((m['modelCode'],m.get('consumptionMode'),self._input_key(m['modelCode'],m['input']))for m in self.raw['models']))

    def _take_over(self,code):
        kept=self._reuse.models.get(code)
        if kept is None or kept[0]!=self._capability_sources[code]:return
        self._reuse.hits['models']+=1
        if code in('PV','WIND'):self._renewable_units[code]=kept[1]
        elif code=='STORAGE':self._storage_seed,self._generic_setup_cache=kept[1]
        # CHARGING and DIESEL carry no capacity: capability() reads them directly.

    def _keep(self,code,value):
        if self._reuse is not None:self._reuse.models[code]=(self._capability_sources[code],value)

    def _scope(self):return tuple(m['modelCode']for m in self.raw['models'])

    def _open_kernel(self,identity,first=True):
        """This owner's native handle: an equal loaded workspace of the previous epoch, or a new one."""
        key=self._workspace_key()if self._reuse is not None and first else None
        kernel=self._reuse.take_kernel(self._scope(),inputs=key)if key is not None else None
        self._generic_assets=kernel is not None
        if kernel is None:kernel=ResidentKernel(identity,self.dll_sha,self.dll_path);kernel.input_key=key
        self._kernel=kernel;return kernel

    def _load_assets(self,assets):
        """Load the complete assets, unless the previous epoch's handle holds exactly these bytes."""
        kernel=self._kernel
        if self._reuse is None:kernel.call('module.generic.assets',assets);self._generic_assets=True;return kernel
        body=packed(assets,kernel.rationals,kernel.encoded_rationals);sha=hashlib.sha256(body).hexdigest()
        kept=self._reuse.take_kernel(self._scope(),assets=sha)
        if kept is not None:
            kept.input_key=kernel.input_key
            with self._active_lock:
                if self._interrupted:self._reuse.keep_kernel(self._scope(),kept);raise ValueError('FORMAL_CANCELLED')
                self._kernel=self._active_kernel=kept
            kernel.close();kernel=kept
        else:kernel.call('module.generic.assets',body);kernel.assets_sha=sha
        self._generic_assets=True;return kernel

    def baseline(self,code):
        """Independent owner of one selected model at this epoch's current point."""
        source=self.current['raw'];models=[m for m in source['models']if m['modelCode']==code]
        if len(models)!=1:raise ValueError('COUPLED_RESIDENT_BASELINE_INVALID')
        raw=dict(source,models=models,valuation=dict(source['valuation']),statisticalBasis=dict(source['statisticalBasis']))
        costs=raw['valuation'].pop('renewableStoragePricesCnyPerKwh',{})
        if code in costs:raw['valuation']['renewableStoragePricesCnyPerKwh']={code:costs[code]}
        if code!='STORAGE':raw['statisticalBasis'].pop('storageFirstReplacementYear',None)
        if code!='CHARGING':raw['statisticalBasis'].pop('billingClassification',None)
        return GenericPhysicalOwner(raw,self.identity['adoptionSha256'],_cache=self.cache,dll_path=self.dll_path,dll_sha=self.dll_sha,_parent=self)

    def current_capacities(self):
        keys={'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}
        return {m['modelCode']:m['input'][keys[m['modelCode']]] for m in self.current['raw']['models'] if m['modelCode'] in keys}

    def operating_years(self):
        return self.current['prepared']['parameters']['operatingYears']

    def capacities(self):
        keys={'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}
        return {m['modelCode']:m['input'][keys[m['modelCode']]] for m in self.raw['models'] if m['modelCode'] in keys}

    def capability(self,code,value,climate,first_only,create):
        # Exact source body, climate and calculation mode; no lossy capacity
        # scaling and no cross-project/global cache. Copies own all mutable state.
        capacity=self._CAPACITY.get(code);life='projection'if code=='PV'else'lifecycle'
        # The closed delta can change only these slots. All remaining source
        # bytes were fingerprinted once by this validated owner, including its
        # climate and model contracts. No mutable user object enters the cache.
        key=(self._capability_sources[code],value.get(capacity)if capacity else None,value.get(life,{}).get('operatingYears'),first_only)
        previous=self.cache.get(code)
        if previous is None or previous[0]!=key:
            # WIND generation is exact single-turbine output * capacity/rated.
            # PV 1.2+ generation is exact capacity * unchanged irradiance and
            # efficiency (no legacy product clipping). The owned closed delta
            # cannot change weather, equipment, losses, climate or decay.
            linear=first_only and (code=='WIND' or code=='PV' and value['contractVersion']in('1.2.0','1.3.0','1.4.0','1.5.0'))
            unit=self._renewable_units.get(code)if linear else None
            if code=='STORAGE' and self._storage_seed is not None:
                from .adapters import storage_capacity_resources
                from yhc_storage.numeric import business_energy_claim
                from yhc_storage_formal.core import LIMITS
                source=self._storage_seed;years=value['lifecycle']['operatingYears']
                if type(years)is not int or not 1<=years<=source['maxYears']or any(r[3]>years+1 for r in source['resourceReservations']):raise ValueError('COUPLED_STORAGE_INVALID')
                size=business_energy_claim(value['capacityKwh'],LIMITS).internal
                charge,discharge,resources=storage_capacity_resources(size,source['product'],source['resourceReservations'],years)
                result=dict(source,capacity=size,installedChargeKw=charge,installedDischargeKw=discharge,resources=resources,lifecycle=dict(value['lifecycle']))
            elif unit is None:
                if code=='PV' and first_only and any(m['modelCode']=='PV' and m['input']is value for m in self.raw['models']):
                    # The original validated source can transfer its PV facts
                    # once. Changed/climate inputs retain the adapter fallback.
                    from .adapters import renewable_capability
                    result=renewable_capability(code,value,climate,first_year_only=True,_owner=self._source_owner)
                else:
                    kept=self._reuse.models.get(code)if self._reuse is not None and code in('CHARGING','DIESEL')else None
                    result=dict(kept[1])if kept is not None and kept[0]==self._capability_sources[code]else create()
                    if code in('CHARGING','DIESEL'):self._keep(code,dict(result))
                if code=='STORAGE':self._storage_seed=dict(result);self._keep(code,(self._storage_seed,self._generic_setup_cache))
                if linear:
                    size=contract.resident_capacity(code,value[capacity])
                    self._renewable_units[code]=(tuple(q/size for q in result['availableKwh']),dict(result),size)
                    self._keep(code,self._renewable_units[code])
                    if self._source_identity(code,value,climate)!=result['sourceIdentity']:raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
            else:
                from yhc_storage.numeric import checked
                from yhc_storage_formal.core import LIMITS
                size=contract.resident_capacity(code,value[capacity]);quantities,seed,seed_size=unit
                result=dict(seed,availableKwh=seed['availableKwh']if size==seed_size else _OwnedScaledGeneration(quantities,size),sourceIdentity=self._source_identity(code,value,climate))
            self.cache[code]=(key,result)
        else:self.cache_hits+=1
        # Preparations are private, immutable professional facts. The original
        # coordinator attaches only top-level consumption/dispatch fields; a
        # fresh container prevents them reaching another run or baseline.
        return dict(self.cache[code][1])

    def _source_identity(self,code,value,climate):
        # The original canonical encoder and existing byte-preimage object;
        # no second hashing algorithm. Closed deltas alter only capacity/horizon.
        from uuid import uuid4
        key='installedCapacityKw'if code=='PV'else'capacityKw';life='projection'if code=='PV'else'lifecycle'
        years=value.get(life,{}).get('operatingYears');previous=self._source_identity_plans.get(code)
        if previous is None or previous[0]!=years:
            marker='__owned_module_capacity_'+uuid4().hex+'__';body=dict(value,**{key:marker})
            if climate:body=dict(publishedInput=body,sessionClimateOverride=climate)
            encoded=contract.canonical(body).encode('utf8');token=contract.canonical(marker).encode('utf8')
            if encoded.count(token)!=1:raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
            at=encoded.index(token);proof=contract._IdentityPreimage(encoded[:at],encoded[at+len(token):],value[key],code)
            self._source_identity_plans[code]=(years,proof)
        else:proof=previous[1]
        return proof.capacity_digest(value[key])

    def _fixed_charging_plan(self,charging,imports,load,included):
        # This owner admits only P/W/S capacity and horizon deltas. Grid limits,
        # original load, outages, equipment, prices and strategy stay immutable.
        # Prove every hour can supply the equipment maximum using grid alone;
        # otherwise keep the original source-dependent delivery planner.
        prepared=charging['prepared'];cached=self._charging_plan_cache
        if cached is not None and cached[0]is prepared:return None if cached[1]is None else dict(cached[1])
        upper=[prepared['effective']*day['availability'][hour]for day in charging['days']for hour in range(24)]
        if any(imports[h]-prepared['aux']-(F(0)if included else load[h])<upper[h]for h in range(8760)):
            self._charging_plan_cache=(prepared,None);return None
        from .adapters import charging_delivery_plan
        plan=charging_delivery_plan(charging,upper);self._charging_plan_cache=(prepared,plan);return dict(plan)

    def _fixed_charging_ready(self):
        return self._charging_plan_cache is not None and self._charging_plan_cache[1]is not None

    def prewarm(self,cancelled=lambda:False):
        """Prepare professional/fixed assets only; never dispatch or publish a run."""
        if self.closed:raise ValueError('COUPLED_RESIDENT_CLOSED')
        if cancelled():raise ValueError('FORMAL_CANCELLED')
        if self.dll_path is None or not self._native_scope or self._generic_assets:return
        from .core import prepare_generic_run
        from .resident_validation import _GenericPreparedGeneration
        if self._kernel is None:self._open_kernel(self.identity)
        kernel=self._kernel;completed=False
        with self._active_lock:self._active_kernel=kernel;self._interrupted=False
        try:
            def assets_only(p,models,bus):
                if cancelled():raise ValueError('FORMAL_CANCELLED')
                nonlocal kernel
                assets,point=generic_numeric_payloads(self.raw,p,models,bus,self.identity,_fixed_setup=self._generic_setup_cache,include_assets=not self._generic_assets,fixed_charging=self._fixed_charging_ready())
                if assets is not None:kernel=self._load_assets(assets)
                # No dispatch/result is cached: retain only these already
                # prepared inputs for the first identical point, once.
                self._generic_first_point=(self.capacities(),point)
            from yhc_storage.numeric import preparation_claim_scope
            with preparation_claim_scope():
                prepare_generic_run(self.raw,_GenericPreparedGeneration(self.raw,self._prepared),self.capability,assets_only,cancelled,fixed_charging_plan=self._fixed_charging_plan)
            if cancelled():raise ValueError('FORMAL_CANCELLED')
            completed=True
        finally:
            with self._active_lock:self._active_kernel=None
            if not completed:self._kernel=None;self._generic_assets=False;self._generic_first_point=None;kernel.close()

    def compute_models(self,capacities,generation,request_id,cancelled=lambda:False,operating_years=None):
        from .core import calculate_coupled
        if self.closed:raise ValueError('COUPLED_RESIDENT_CLOSED')
        if type(capacities)is not dict or capacities.keys()!=self.capacities().keys() or type(generation)is not int or generation<1 or not contract.identity(request_id):raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
        for code,value in capacities.items():contract.resident_capacity(code,value)
        if cancelled():raise ValueError('FORMAL_CANCELLED')
        raw=dict(self.raw,requestId=request_id,overrides=dict(self.raw['overrides']),models=[dict(m,input=dict(m['input']))for m in self.raw['models']])
        if operating_years is not None:
            if type(operating_years)is not int or not 1<=operating_years<=100:raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
            raw['overrides']['operatingYears']=operating_years
        for model in raw['models']:
            code=model['modelCode'];key={'PV':'installedCapacityKw','WIND':'capacityKw','STORAGE':'capacityKwh'}.get(code)
            if key is not None:model['input'][key]=capacities[code]
            life='projection' if code=='PV' else 'lifecycle'
            if operating_years is not None and life in model['input']:model['input'][life]=dict(model['input'][life],operatingYears=operating_years)
        self.current=None
        if self.dll_path is not None and self._native_scope and self._kernel is None:
            self._open_kernel(dict(self.identity,requestId=request_id,generation=generation),capacities==self.capacities()and operating_years in(None,self.raw['overrides'].get('operatingYears')))
        kernel=self._kernel
        if kernel is not None:kernel.rationals.clear();kernel.encoded_rationals.clear()
        with self._active_lock:self._active_kernel=kernel;self._interrupted=False
        # Only the capacity map and horizon can reach this point. All other
        # source fields come from this owner's original validated immutable
        # epoch. Each changed model still runs its professional adapter below.
        models=sorted(raw['models'],key=lambda m:contract.MODELS.index(m['modelCode']))
        prepared=dict(self._prepared,models=models,parameters=dict(self._prepared['parameters']))
        prepared['parameters']['operatingYears']=raw['overrides'].get('operatingYears',prepared['parameters']['operatingYears'])
        # Original validated tagged bytes, with only the closed capacity slots
        # replaced. Every immutable source byte remains part of the same hash.
        prepared['inputSha256']=self._identity_plan.capacities_digest(capacities)
        from .resident_validation import _GenericPreparedGeneration
        generation_input=_GenericPreparedGeneration(raw,prepared)
        identity=dict(self.identity,requestId=request_id,inputSha256=prepared['inputSha256'],generation=generation)
        completed=False;result=None;private=None;metric_missing={}
        try:
            if kernel is None:
                result=calculate_coupled(raw,_capabilities=self.capability,_cancelled=cancelled,_prepared_generation=generation_input)
                from .resident_host import optimization_facts
                facts=optimization_facts(result)
                metric_missing.update({m['modelCode']:list(m.get('physical',{}).get('missingIndexes',())) for m in result['models'] if m['modelCode'] in ('PV','WIND')})
            else:
                from .core import prepare_generic_run
                def execute(point):
                    nonlocal private
                    if cancelled():raise ValueError('FORMAL_CANCELLED')
                    # A handle keeps the adoption it was opened with and counts
                    # its own runs; it never sees another owner's generation.
                    private=dict(identity,adoptionSha256=kernel.identity['adoptionSha256'],generation=kernel.next_generation())
                    value=kernel.call('module.generic.run',dict(point,generation=private['generation'],identity=private))
                    if value.get('identity')!=private:raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
                    facts=value['facts']
                    if any(facts.get(key)!=expected for key,expected in (('requestId',request_id),('runId',request_id),('inputSha256',prepared['inputSha256']),('context',prepared['context']))):raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
                    metric_missing.update({m['modelCode']:list(m['missingIndexes']) for m in point['models'] if m['modelCode'] in ('PV','WIND')})
                    return facts
                def compiled(p,models,bus_input):
                    nonlocal kernel
                    assets,point=generic_numeric_payloads(raw,p,models,bus_input,identity,_fixed_setup=self._generic_setup_cache,include_assets=not self._generic_assets,fixed_charging=self._fixed_charging_ready())
                    if not self._generic_assets:
                        kernel=self._load_assets(assets)
                    return execute(point)
                first=self._generic_first_point;self._generic_first_point=None
                if first is not None and first[0]==capacities and first[1]['operatingYears']==prepared['parameters']['operatingYears']:
                    facts=execute(first[1])
                else:facts=prepare_generic_run(raw,generation_input,self.capability,compiled,cancelled,fixed_charging_plan=self._fixed_charging_plan)
            completed=True
        finally:
            with self._active_lock:self._active_kernel=None
            if kernel is not None and (not completed or cancelled()):
                self._kernel=None;self._generic_assets=False;self._generic_first_point=None;kernel.close()
        if cancelled():raise ValueError('FORMAL_CANCELLED')
        self.current=dict(identity=identity,private=private,result=result,raw=raw,prepared=prepared)
        return dict(identity=identity,publicIdentity=identity,numericPolicy=self.policy,modelCodes=[m['modelCode']for m in prepared['models']],facts=_generic_financial_facts(facts,[m['modelCode']for m in prepared['models']]),metricMissingIndexes=metric_missing,format='GENERIC_COUPLED_FACTS_V1')

    def full(self):
        if self.current is None:raise ValueError('COUPLED_RESIDENT_GENERATION_MISSING')
        if self.current['result'] is None:
            kernel=self._kernel
            with self._active_lock:self._active_kernel=kernel
            completed=False
            try:
                if self._interrupted:raise ValueError('FORMAL_CANCELLED')
                frame=kernel.call('module.generic.full',dict(generation=self.current['private']['generation']))
                if self._interrupted:raise ValueError('FORMAL_CANCELLED')
                if frame.get('identity')!=self.current['private']:raise ValueError('COUPLED_RESIDENT_IDENTITY_INVALID')
                # The pinned engine checks the original complete response
                # contract before transport. Bind its receipt to the exact
                # decoded DTO; public calls without evidence retain the original validator.
                receipt=kernel._take_full_response_proof(frame)
                result=contract.validate_result(frame['result'],self.current['raw'],prepared=self.current['prepared'],_native_receipt=receipt)
                with self._active_lock:
                    if self._interrupted:raise ValueError('FORMAL_CANCELLED')
                    self.current['result']=result;completed=True
            finally:
                with self._active_lock:self._active_kernel=None
                if not completed:
                    self.current=None;self._kernel=None;self._generic_assets=False;kernel.close()
        return self.current['result']

    def interrupt(self):
        with self._active_lock:
            if self._active_kernel is not None:self._interrupted=True;self._active_kernel.cancel()
    def close(self):
        if self._reuse is not None and self._charging_key is not None and self._charging_plan_cache is not None:self._reuse.charging=(self._charging_key,self._charging_plan_cache)
        self.current=None;self.closed=True;self._generic_first_point=None;self._charging_plan_cache=None
        loaded=self._generic_assets and not self._interrupted
        self._renewable_units={};self._source_identity_plans={};self._storage_seed=None;self._generic_setup_cache={}
        kernel=self._kernel;self._kernel=None;self._generic_assets=False
        if kernel is None:return
        # The next epoch may need exactly this workspace again.
        if self._reuse is not None and loaded:self._reuse.keep_kernel(self._scope(),kernel)
        else:kernel.close()


class PhysicalOwner:
    """One explicitly validated source epoch; typed incremental capacity edits."""
    def __init__(self,raw,adoption_sha,dll_path,dll_sha,*,saved_first_pv=None):
        from .resident_validation import _OwnedResidentInput
        self._initialize(_OwnedResidentInput(raw),adoption_sha,dll_path,dll_sha,saved_first_pv=saved_first_pv)

    @classmethod
    def _from_owned(cls,owner,adoption_sha,dll_path,dll_sha,*,saved_first_pv=None):
        from .resident_validation import _OwnedResidentInput
        if type(owner)is not _OwnedResidentInput:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        value=cls.__new__(cls);value._initialize(owner,adoption_sha,dll_path,dll_sha,saved_first_pv=saved_first_pv);return value

    def _initialize(self,owner,adoption_sha,dll_path,dll_sha,*,saved_first_pv=None):
        from .core import prepare_compiled_assets
        self._state_lock=RLock()
        self.policy=validate_policy(owner.policy);self._source_owner=owner;self.raw=owner.raw
        assets=prepare_compiled_assets(self.raw,saved_first_pv=saved_first_pv,_owner=self._source_owner)
        self.prepared=assets['prepared'];self.models=assets['models'];configuration=assets['configuration']
        if set(self.models) not in ({'PV','STORAGE'},{'WIND','STORAGE'},{'STORAGE'},{'PV'},{'WIND'}) or self.prepared['context']['countryCode']!='CN' or self.prepared['context']['projectType']!='COMMERCIAL_INDUSTRIAL':raise ValueError('COUPLED_RESIDENT_SCOPE_INVALID')
        if type(adoption_sha)is not str or len(adoption_sha)!=64 or any(c not in '0123456789abcdef' for c in adoption_sha):raise ValueError('COUPLED_RESIDENT_ADOPTION_INVALID')
        self.input_plan=FixedInputPlan(self.raw,self.prepared,identity_preimage=assets.get('identityPreimage'),_owner=self._source_owner)
        self.annual_parameters=annual_parameters(self.raw) if self.raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0') else None
        self.identity=dict(requestId=self.raw['requestId'],inputSha256=self.prepared['inputSha256'],adoptionSha256=adoption_sha,policy=self.policy['policy'],guardPlaces=self.policy['guardPlaces'],mode='SP',generation=1)
        self.kernel=ResidentKernel(self.identity,dll_sha,dll_path)
        try:self.workspace=FixedResidentWorkspace(self.kernel,self.prepared,self.models,self.raw['valuation'],fixed_storage_setup(self.models['STORAGE'],configuration) if 'STORAGE' in self.models else None,statistics=self.raw.get('statisticalBasis'),root_contract_version=self.raw['contractVersion'],owned_assets=True,_owner=self._source_owner)
        except BaseException:self.kernel.close();raise
        self.current=None

    def compute(self,capacity,generation,request_id,cancelled=lambda:False,operating_years=None,annual_parameters_value=None):
        from .resident_validation import validate_delta
        delta=dict(installedCapacityKw=capacity)
        if operating_years is not None:delta['operatingYears']=operating_years
        if annual_parameters_value is not None:delta['annualParameters']=annual_parameters_value
        validate_delta(delta,renewable_row(self.raw)['modelCode'])
        if not contract.identity(request_id):raise ValueError('COUPLED_RESIDENT_REQUEST_INVALID')
        # Storage capacity changes SOC and power constraints. Qualified V1.5
        # sources rebuild those assets in a fresh handle; legacy needs a new owner.
        storage_capacity_changed=len(self.raw['models'])==1 and self.raw['models'][0]['modelCode']=='STORAGE' and F(capacity)!=self.models['STORAGE']['capacity']
        if storage_capacity_changed and not storage_capacity_rebuild_scope(self.raw):raise ValueError('V6_SHARED_INPUT_REPREPARATION_REQUIRED')
        def check():
            if cancelled():self.interrupt();raise ValueError('FORMAL_CANCELLED')
        check();raw=dict(self.raw,requestId=request_id);raw['models']=[dict(m,input=dict(m['input'])) for m in self.raw['models']]
        row=renewable_row(raw);row['input'][capacity_key(row)]=capacity
        if operating_years is not None:
            raw['overrides']=dict(raw['overrides'],operatingYears=operating_years)
            for m in raw['models']:
                key='projection'if m['modelCode']=='PV'else'lifecycle'
                if key in m['input']:m['input'][key]=dict(m['input'][key],operatingYears=operating_years)
        if annual_parameters_value is not None:
            if raw['contractVersion'] not in ('1.2.0','1.3.0','1.4.0','1.5.0'):raise ValueError('COUPLED_RESIDENT_ANNUAL_INVALID')
            for m in raw['models']:
                if m['modelCode']=='PV':m['input']['projection']=dict(m['input']['projection'],annualDegradationRatio=annual_parameters_value['pvAnnualDegradationRatio'])
                if m['modelCode']=='WIND':m['input']['lifecycle']=dict(m['input']['lifecycle'],annualDegradationRatio=annual_parameters_value['pvAnnualDegradationRatio'])
                if m['modelCode']=='STORAGE':m['input']['lifecycle']=dict(m['input']['lifecycle'],**{k:v for k,v in annual_parameters_value['storageLifecycle'].items() if k!='firstReplacementYear'})
            raw['statisticalBasis']=dict(raw['statisticalBasis']);raw['statisticalBasis'].pop('storageFirstReplacementYear',None)
            if 'firstReplacementYear' in annual_parameters_value['storageLifecycle']:raw['statisticalBasis']['storageFirstReplacementYear']=annual_parameters_value['storageLifecycle']['firstReplacementYear']
        current_annual=annual_parameters(raw) if raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0') else None
        reuse_fixed=current_annual==self.annual_parameters
        if current_annual!=self.annual_parameters:
            # Contract parsing and a new original identity preimage only; no
            # climate/product preparation or professional first-year execution.
            self.input_plan=FixedInputPlan(raw,contract.prepare(raw));self.annual_parameters=current_annual
        parameters=dict(self.prepared['parameters'],operatingYears=operating_years or self.prepared['parameters']['operatingYears'])
        digest=self.input_plan._owned_digest(capacity,self._source_owner) if self.input_plan._owner is self._source_owner else self.input_plan.digest(raw)
        prepared=dict(self.prepared,parameters=parameters,models=sorted(raw['models'],key=lambda m:contract.MODELS.index(m['modelCode'])),inputSha256=digest)
        if 'statisticalBasis' in raw:prepared['statisticalBasis']=dict(raw['statisticalBasis'])
        identity=dict(self.identity,requestId=request_id,generation=generation,inputSha256=prepared['inputSha256'])
        if storage_capacity_changed:
            check();self._rebuild_storage_capacity(raw,prepared,identity,reuse_fixed=reuse_fixed);check()
        check();self.workspace._begin_owned(identity,prepared,self._source_owner);check();first=self.workspace.first();check();annual=self.workspace.annual(prepared['parameters']['operatingYears'],EXECUTION);check();compact=self.workspace.read('financial');check()
        public_identity=dict(identity) if raw['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0') else dict(identity,inputSha256=execution_identity(identity['inputSha256'],self.policy))
        self.current=dict(raw=raw,prepared=prepared,identity=identity,publicIdentity=public_identity,capacity=capacity)
        key_metrics=self.kernel.call('session.key.metrics',dict(generation=generation));check();self.current['keyMetrics']=key_metrics
        return dict(modelCodes=[m['modelCode']for m in raw['models']],identity=identity,publicIdentity=public_identity,compact=compact,first=first,annual=annual,numericPolicy=self.policy,keyMetrics=dict(identity=public_identity,**key_metrics))

    def _rebuild_storage_capacity(self,raw,prepared,identity,*,reuse_fixed=False):
        from .resident_validation import _OwnedResidentInput
        from .adapters import storage_capacity_resources,storage_fixed_constraints
        from yhc_storage.numeric import business_energy_claim
        from yhc_storage_formal.core import LIMITS
        if type(self._source_owner)is not _OwnedResidentInput or self._source_owner.raw is not self.raw or not storage_capacity_rebuild_scope(self.raw) or set(self.models)!={'STORAGE'}:raise ValueError('COUPLED_RESIDENT_OWNER_INVALID')
        source=self.models['STORAGE'];value=raw['models'][0]['input'];capacity=business_energy_claim(value['capacityKwh'],LIMITS).internal
        charge,discharge,resources=storage_capacity_resources(capacity,source['product'],source['resourceReservations'],prepared['parameters']['operatingYears'])
        capability=dict(source,capacity=capacity,installedChargeKw=charge,installedDischargeKw=discharge,resources=resources,lifecycle=dict(value['lifecycle']))
        models={'STORAGE':capability};configuration=storage_fixed_constraints(capability,resources[0],prepared['parameters']['sourceAllocation'])
        # A fresh native handle rebuilds ALL capacity-dependent assets and mutable
        # state. Only already-parsed source facts and the loaded DLL are retained.
        kernel=self.kernel._fork(identity)
        parent=self.workspace if reuse_fixed and prepared['parameters']['operatingYears']==self.workspace.assets['parameters']['operatingYears'] else None
        try:workspace=FixedResidentWorkspace(kernel,prepared,models,raw['valuation'],fixed_storage_setup(capability,configuration),statistics=raw['statisticalBasis'],root_contract_version=raw['contractVersion'],owned_assets=True,_owner=self._source_owner,_fixed_parent=parent)
        except BaseException:kernel.close();raise
        with self._state_lock:
            self.workspace.close();self.kernel=kernel;self.workspace=workspace;self.models=models;self.current=None

    def full(self):
        if self.current is None:raise ValueError('COUPLED_RESIDENT_GENERATION_MISSING')
        state=self.current;identity=state['identity'];p=state['prepared'];models=[]
        for row in p['models']:
            code=row['modelCode'];cap=self.models[code]
            models.append(dict(modelCode=code,capacityKw=F(state['capacity']) if code in ('PV','WIND') else cap['installedDischargeKw'],capacityKwh=None if code in ('PV','WIND') else cap['capacity'],missingIndexes=list(cap.get('missingIndexes',()))))
        header=dict(contractVersion=state['raw']['contractVersion'] if state['raw']['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0') else '1.1.0',methodVersion=contract.STATISTICAL_METHOD if state['raw']['contractVersion'] in ('1.2.0','1.3.0','1.4.0','1.5.0') else METHOD,requestId=identity['requestId'],runId=identity['requestId'],inputSha256=identity['inputSha256'],context=p['context'],period=state['raw']['period'],timestamps=p['axis'],missingIndexes=p['missingIndexes'],numericPolicy=self.policy)
        result=self.kernel.call('session.full.read',dict(generation=identity['generation'],metadata=dict(header=header,models=models)))['financialView']
        def public_tree(value):
            if type(value)is F:return dict(numerator=str(value.numerator),denominator=str(value.denominator))
            if type(value)is list:return [public_tree(v)for v in value]
            if type(value)is dict:return {k:public_tree(v)for k,v in value.items()}
            return value
        result['numericRemainders']=public_tree(self.kernel.call('session.financial.read',dict(generation=identity['generation']))['numericRemainders'])
        result['inputSha256']=state['publicIdentity']['inputSha256'];validate_full_shape(result)
        if 'keyMetrics'in state:verify_key_metrics(state['keyMetrics'],result,state['raw'])
        return dict(result=result,identity=state['publicIdentity'],numericPolicy=self.policy)

    def interrupt(self):
        with self._state_lock:
            if self.workspace.generation:self.kernel.call('session.interrupt',dict(generation=self.workspace.generation))
    def close(self):
        with self._state_lock:self.workspace.close()


def baseline_request(raw,model_code,request_id):
    """A closed subset of an already-qualified parent; never external input."""
    if raw.get('contractVersion') not in ('1.2.0','1.3.0','1.4.0','1.5.0') or model_code not in ('PV','WIND','STORAGE') or not contract.identity(request_id):raise ValueError('COUPLED_RESIDENT_BASELINE_INVALID')
    if {m['modelCode'] for m in raw['models']} not in ({'PV','STORAGE'},{'WIND','STORAGE'}) or model_code not in {m['modelCode']for m in raw['models']}:raise ValueError('COUPLED_RESIDENT_BASELINE_INVALID')
    result=dict(raw,requestId=request_id,models=[m for m in raw['models'] if m['modelCode']==model_code])
    if 'renewableStoragePricesCnyPerKwh' in (result.get('valuation') or {}):
        result['valuation']=dict(result['valuation']);prices={k:v for k,v in result['valuation'].pop('renewableStoragePricesCnyPerKwh').items() if k==model_code}
        if prices:result['valuation']['renewableStoragePricesCnyPerKwh']=prices
    if model_code!='STORAGE' and 'statisticalBasis' in result:
        result['statisticalBasis']=dict(result['statisticalBasis']);result['statisticalBasis'].pop('storageFirstReplacementYear',None)
    normalized=dict(result,overrides=dict(result['overrides']),models=[dict(m,input=dict(m['input'])) for m in result['models']]);normalized.pop('requestId')
    for key in ('discountRate','operatingYears'):normalized['overrides'].pop(key,None)
    for m in normalized['models']:
        m['input'].pop('requestId');key='projection'if model_code=='PV'else'lifecycle'
        if key in m['input']:m['input'][key]=dict(m['input'][key]);m['input'][key].pop('operatingYears',None)
    return result,contract.coupled_identity_digest(normalized)

class BaselineOwner:
    """Private child handle; original load, separate SOC, no parent result writes."""
    def __init__(self,parent,model_code,parent_generation,generation,request_id,cancelled=lambda:False):
        if type(parent)is not PhysicalOwner or parent.current is None or parent.current['identity']['generation']!=parent_generation or type(generation)is not int or generation<=parent_generation:raise ValueError('COUPLED_RESIDENT_BASELINE_INVALID')
        self.parent=parent;self.parent_generation=parent_generation;self.model_code=model_code;self.policy=parent.policy;self.models=parent.models
        raw,digest=baseline_request(parent.current['raw'],model_code,request_id);prepared=dict(parent.current['prepared'],models=raw['models'],statisticalBasis=raw['statisticalBasis'],inputSha256=digest)
        prepared['renewableStoragePrices']={k:v for k,v in prepared.get('renewableStoragePrices',{}).items() if k==model_code}
        identity=dict(parent.current['identity'],requestId=request_id,inputSha256=digest,generation=generation)
        self.current=dict(raw=raw,prepared=prepared,identity=identity,publicIdentity=identity,capacity=parent.current['capacity']);self.kernel=parent.kernel._fork(identity)
        def check():
            self.check()
            if cancelled():self.interrupt();raise ValueError('FORMAL_CANCELLED')
        try:
            check();self.kernel.call('session.baseline.assets',dict(parentHandle=parent.kernel.handle,parentGeneration=parent_generation,modelCode=model_code));check()
            self.kernel.call('session.plan.begin',dict(identity=identity,capacityKw=F(self.current['capacity'])));check()
            first=self.kernel.call('session.first',dict(generation=generation,setup=None));check()
            parameters=statistical_annual_parameters(prepared)
            if model_code!='STORAGE':parameters.pop('firstReplacementYear',None)
            annual=self.kernel.call('session.statistics.project',dict(generation=generation,operatingYears=prepared['parameters']['operatingYears'],parameters=parameters));check()
            compact=self.kernel.call('session.financial.read',dict(generation=generation));check()
            self.result=dict(modelCodes=[model_code],identity=identity,publicIdentity=identity,compact=compact,first=first,annual=annual,numericPolicy=self.policy,resultScope='BASELINE_'+model_code,parentGeneration=parent_generation)
        except BaseException:self.kernel.close();raise
    def check(self):
        if self.parent.current is None or self.parent.current['identity']['generation']!=self.parent_generation:raise ValueError('FORMAL_CANCELLED')
    def full(self):
        self.check();return PhysicalOwner.full(self)
    def interrupt(self):
        self.kernel.call('session.interrupt',dict(generation=self.current['identity']['generation']))
    def close(self):self.kernel.close()


def verify_key_metrics(summary,result,request=None):
    """Independent original full-result check at detail/save time, never a dispatch input."""
    def q(value):return F(int(value['numerator']),int(value['denominator']))
    year=result['projection']['years'][0];months=year['months'];physical=summary['physical']
    def total(key):return sum((q(m['totals'][key]) for m in months),F(0))
    models={m['modelCode'] for m in result['models']};code='PV' if 'PV' in models else 'WIND'
    pv=sum((q(m['generationKwh'][code]) for m in months),F(0))
    generation=sum((q(v) for m in months for v in m['generationKwh'].values()),F(0))
    local=sum((q(f['energyKwhExact']) for m in months for f in m['flows'] if f['source']==code and f['sink'] in ('BASE_LOAD','CHARGING','STORAGE')),F(0))
    models={m['modelCode'] for m in result['models']}
    expected=dict(firstGenerationKwh=generation,pvConsumptionRatio=local/pv if pv and code in models else None,dailyCycles=q(year['storage']['cyclesExact'])/365 if year['storage'] is not None else None,storageChargeKwh=total('storageChargeKwh') if 'STORAGE' in models else None,storageDischargeKwh=total('storageDischargeKwh') if 'STORAGE' in models else None)
    for key,number in expected.items():
        cell=physical[key]
        if number is None:
            if cell!=dict(value=None,status='NOT_APPLICABLE'):raise ValueError('KEY_METRICS_FULL_MISMATCH')
        elif cell['status']!='COMPLETE' or abs(F(cell['value'])-number)>F(1,20000):raise ValueError('KEY_METRICS_FULL_MISMATCH')
    confidence=confidence_metrics_from_full(result,request) if request is not None else None
    for cell,number in zip((physical['confidenceRatio'],summary['comparisons']['pvIndependentConfidenceRatio']),confidence or (None,None)):
        if number is None:
            if cell!=dict(value=None,status='NOT_CALCULATED'):raise ValueError('KEY_METRICS_FULL_MISMATCH')
        elif cell['status']!='COMPLETE' or abs(F(cell['value'])-number)>F(1,20000):raise ValueError('KEY_METRICS_FULL_MISMATCH')
