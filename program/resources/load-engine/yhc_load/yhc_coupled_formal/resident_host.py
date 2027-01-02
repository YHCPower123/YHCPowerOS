"""Fixed owned resident roles; no database, catalog, experiment path or HTTP."""
from __future__ import annotations
import json,sys,os,time,copy,subprocess,hashlib
from pathlib import Path
from threading import Condition,Event,Thread,Lock
from collections import deque
from contextlib import contextmanager
from . import resident_kernel as bridge
from .resident_validation import validate_delta,legacy_request,NUMERIC_POLICY

LIMIT=16*1024*1024

def unique_object(pairs):
    value={}
    for key,item in pairs:
        if key in value:raise ValueError('COUPLED_RESIDENT_DUPLICATE_FIELD')
        value[key]=item
    return value

def strict_json(line):
    if len(line.encode('utf8'))>LIMIT:raise ValueError('COUPLED_RESIDENT_FRAME_LIMIT')
    def invalid(*_):raise ValueError('COUPLED_RESIDENT_JSON_INVALID')
    return json.loads(line,object_pairs_hook=unique_object,parse_constant=invalid)

class V7MetricPeer:
    """One owned, persistent equity calculator. No account or ledger copy."""
    def __init__(self):
        from threading import Condition,Lock,Thread
        import uuid
        self.encode=bridge.encode
        self.owner=str(uuid.uuid4());self.condition=Condition();self.write_lock=Lock();self.pending={};self.counter=0;self.latest=0;self.completed=0;self.closed=False;self.ready=False;self.failure=None;self.last=None
        self.process=subprocess.Popen([sys.executable,'-B','-I','-S','-X','utf8','-c',"import sys;sys.path.append(sys.argv[1]);from yhc_coupled_formal.resident_host import metric_worker;metric_worker()",str(Path(__file__).resolve().parent.parent)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',bufsize=1,creationflags=subprocess.CREATE_NO_WINDOW)
        self.pid=self.process.pid;self.stderr=[]
        def errors():
            for line in self.process.stderr:self.stderr[:]=[(''.join(self.stderr)+line)[-16000:]]
        def read():
            try:
                for line in self.process.stdout:
                    value=strict_json(line)
                    with self.condition:
                        if value.get('ready')is True:
                            if self.ready or value.get('pid')!=self.pid:raise ValueError('V7_PEER_HANDSHAKE_INVALID')
                            self.ready=True
                        elif value.get('jobId') in self.pending:
                            slot=self.pending[value['jobId']]
                            if slot['reply']is not None:raise ValueError('V7_PEER_DUPLICATE_REPLY')
                            slot['reply']=value
                        self.condition.notify_all()
            except BaseException as error:
                with self.condition:self.failure=str(error);self.condition.notify_all()
            finally:
                with self.condition:
                    if not self.closed:self.failure=self.failure or 'V7_PEER_EXITED'
                    self.condition.notify_all()
        self.error_thread=Thread(target=errors,daemon=True);self.reader_thread=Thread(target=read,daemon=True);self.error_thread.start();self.reader_thread.start()
        with self.condition:
            if not self.condition.wait_for(lambda:self.ready or self.failure,timeout=60) or not self.ready:
                self.close();raise ValueError(self.failure or 'V7_PEER_START_TIMEOUT')
    def _write(self,value):
        with self.write_lock:
            if self.process.poll()is not None:raise ValueError('V7_PEER_EXITED')
            self.process.stdin.write(json.dumps(self.encode(value),separators=(',',':'),ensure_ascii=False)+'\n');self.process.stdin.flush()
    def invalidate(self,generation):
        with self.condition:
            if generation<self.latest:return
            self.latest=generation;self.condition.notify_all()
        if not self.closed:self._write(dict(operation='invalidate',generation=generation))
    def submit(self,cash,discount,identity,generation):
        with self.condition:
            if generation<self.latest:raise ValueError('FORMAL_CANCELLED')
            if self.closed or self.failure:raise ValueError(self.failure or 'V7_PEER_CLOSED')
            self.latest=generation;self.counter+=1;job=self.counter
            header=dict(identity,owner=self.owner,generation=generation,jobId=job,cashflowKind='equity')
            self.pending[job]=dict(header=header,reply=None)
        self._write(dict(operation='compute',generation=generation,jobId=job,header=header,cash=cash,discount=discount));return job
    def wait(self,job,cancelled):
        stop=time.monotonic()+60
        try:
            with self.condition:
                slot=self.pending[job]
                while slot['reply']is None:
                    if cancelled() or slot['header']['generation']!=self.latest:raise ValueError('FORMAL_CANCELLED')
                    if self.failure:raise ValueError(self.failure)
                    remaining=stop-time.monotonic()
                    if remaining<=0:raise ValueError('V7_PEER_EXECUTION_LIMIT_60_SECONDS')
                    self.condition.wait(min(remaining,0.01))
                value=slot['reply']
                if cancelled() or slot['header']['generation']!=self.latest or value.get('cancelled'):raise ValueError('FORMAL_CANCELLED')
                if value.get('header')!=slot['header']:raise ValueError('V7_PEER_RESULT_IDENTITY_INVALID')
                if value.get('error'):raise ValueError(value['error'])
                if set(value.get('result',{}))!={'irr','payback','npv','dynamicPayback'}:raise ValueError('V7_PEER_RESULT_INVALID')
                self.completed+=1;self.last=dict(value.get('timing',{}),jobId=job,generation=self.latest,pid=self.pid);return value['result']
        finally:
            with self.condition:self.pending.pop(job,None)
    def close(self):
        if self.closed:return
        self.closed=True
        try:
            if self.process.poll()is None:
                try:self._write(dict(operation='close',generation=self.latest+1))
                except (BrokenPipeError,ValueError):pass
                self.process.stdin.close();self.process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            self.process.kill();self.process.wait(timeout=5);raise ValueError('V7_PEER_DID_NOT_STOP')
        finally:
            with self.condition:self.condition.notify_all()
            self.reader_thread.join(timeout=1);self.error_thread.join(timeout=1)
            if not self.process.stdin.closed:self.process.stdin.close()
            self.process.stdout.close();self.process.stderr.close()
    def __enter__(self):return self
    def __exit__(self,*unused):self.close()

def metric_worker():
    """Reader can cancel ORIGINAL root evaluation while its worker computes."""
    from threading import Condition,Thread,Event,Lock
    from yhc_finance import metrics as fm
    condition=Condition();emit_lock=Lock();state=dict(latest=0,active=None,job=None,stop=False)
    def emit(v):
        with emit_lock:print(json.dumps(v,separators=(',',':'),ensure_ascii=False,allow_nan=False),flush=True)
    def worker():
        while True:
            with condition:
                condition.wait_for(lambda:state['job']is not None or state['stop'])
                if state['stop']:return
                job=state['job'];state['job']=None;flag=Event();state['active']=flag;old=job['generation']!=state['latest']
            reply=dict(jobId=job['jobId'],header=job['header']);originals={k:getattr(fm,k) for k in ('_evaluate','_remainder','_polynomial_sign')}
            def check():
                if flag.is_set():raise ValueError('FORMAL_CANCELLED')
            def wrap(fn):
                def call(*a,**kw):check();return fn(*a,**kw)
                return call
            try:
                if old:raise ValueError('FORMAL_CANCELLED')
                for k,fn in originals.items():setattr(fm,k,wrap(fn))
                began=time.perf_counter_ns();answer=fm.cashflow_metrics(job['cash'],job['discount']);ended=time.perf_counter_ns();check()
                reply.update(result=answer,timing=dict(startedNs=began,finishedNs=ended))
            except BaseException as error:reply['error']=str(error)
            finally:
                for k,fn in originals.items():setattr(fm,k,fn)
            with condition:
                if flag.is_set() or job['generation']!=state['latest']:reply=dict(jobId=job['jobId'],header=job['header'],cancelled=True)
                state['active']=None
            emit(reply)
    thread=Thread(target=worker,daemon=True);thread.start();emit(dict(ready=True,pid=os.getpid()))
    try:
        for line in sys.stdin:
            value=bridge.decode(strict_json(line));op=value.get('operation');generation=value.get('generation')
            if type(generation)is not int or generation<1:raise ValueError('V7_PEER_FRAME_INVALID')
            expected={'operation','generation','jobId','header','cash','discount'}if op=='compute'else{'operation','generation'}
            if set(value)!=expected or op not in ('compute','invalidate','close'):raise ValueError('V7_PEER_FRAME_INVALID')
            if op=='compute':
                h=value['header']
                if set(h)!={'owner','generation','jobId','cashflowKind','requestId','scopeCode','runIdentity','ledgerId','evaluationIdentity'} or h['generation']!=generation or h['jobId']!=value['jobId'] or h['cashflowKind']!='equity':raise ValueError('V7_PEER_HEADER_INVALID')
            with condition:
                if generation<state['latest']:
                    if op=='compute':emit(dict(jobId=value['jobId'],header=value['header'],cancelled=True))
                    continue
                if generation>state['latest']:
                    state['latest']=generation
                    if state['active']is not None:state['active'].set()
                    abandoned=state['job'];state['job']=None
                    if abandoned:emit(dict(jobId=abandoned['jobId'],header=abandoned['header'],cancelled=True))
                if op=='compute':
                    if state['job']is not None:raise ValueError('V7_PEER_QUEUE_OCCUPIED')
                    state['job']=value
                if op=='close':state['stop']=True
                condition.notify_all()
            if op=='close':break
    finally:
        with condition:
            state['stop']=True;state['job']=None
            if state['active']is not None:state['active'].set()
            condition.notify_all()
        thread.join(timeout=60)
        if thread.is_alive():raise ValueError('V7_PEER_DID_NOT_STOP')

def financial_metrics(raw,scope='COMBINED',cancelled=lambda:False,metric_peer=None,generation=1,include_market=False,prepared_sink=None):
    """Original account/ledger/metric functions; only table export is deferred.

    The caller publishes only its current generation. No guessed IRR, changed
    root count, numerical rounding, or second ledger implementation is used.
    """
    from yhc_finance import core
    def check():
        if cancelled():raise ValueError('FORMAL_CANCELLED')
    check();prepared=core._prepare_finance(raw);p=prepared['input'];discount=core.n(p['evaluation']['discountRate'])
    records={code:mapping for code,mapping,_ in prepared['records']}
    if scope not in records:raise ValueError('V6_FINANCIAL_SCOPE_INVALID')
    mapping=records[scope]
    evaluation_identity=core.digest(dict(methodVersion='MODEL_FINANCIAL_STATEMENTS_V1',runIdentity=p['runIdentity'],ledgerId=p['ledger']['ledgerId'],evaluation=p['evaluation']))
    check()
    if metric_peer is None:metrics=core.refresh_metrics(mapping,discount)
    else:
        cash=lambda prefix:[c['value']if c['status']=='COMPLETE'else None for c in mapping[prefix+'_cf.net_cashflow']]
        project,equity=cash('project'),cash('equity');job=metric_peer.submit(equity,discount,dict(requestId=p['requestId'],scopeCode=scope,runIdentity=p['runIdentity'],ledgerId=p['ledger']['ledgerId'],evaluationIdentity=evaluation_identity),generation)
        original=core.cashflow_metrics;calls=0;project_times=[]
        def route(values,rate):
            nonlocal calls
            check();calls+=1
            if rate!=discount or values!=(project if calls==1 else equity) or calls>2:raise ValueError('V7_METRIC_DISPATCH_INVALID')
            if calls==1:
                project_times.append(time.perf_counter_ns());result=original(values,rate);project_times.append(time.perf_counter_ns());return result
            return metric_peer.wait(job,cancelled)
        try:
            core.cashflow_metrics=route;metrics=core.refresh_metrics(mapping,discount)
            if calls!=2:raise ValueError('V7_METRIC_DISPATCH_INCOMPLETE')
            metric_peer.last.update(projectStartedNs=project_times[0],projectFinishedNs=project_times[1])
        finally:
            core.cashflow_metrics=original
            with metric_peer.condition:metric_peer.pending.pop(job,None)
    check()
    from yhc_finance.metrics import exact_text
    initial=mapping['project_cf.total_outflow'][0]
    initial=dict(status=initial['status'],value=None if initial['value'] is None else exact_text(initial['value']))
    result=dict(requestId=p['requestId'],context=p['context'],runIdentity=p['runIdentity'],ledgerId=p['ledger']['ledgerId'],
        evaluationIdentity=evaluation_identity,
        evaluation=p['evaluation'],scopeCode=scope,metrics=metrics,initialInvestment=initial)
    if include_market:
        check();result['marketMetrics']=next(v['metrics'] for v in core.cash_views(p) if v['scopeCode']==scope)
    prepared['metrics'][scope]=metrics
    if prepared_sink is not None:prepared_sink(prepared)
    return result

class OptimizationMemory:
    """Bounded Run ownership only. Never a project/result archive."""
    def __init__(self):self.identities={}
    def remember(self,facts):
        run=facts['runId']
        if run not in self.identities and len(self.identities)>=49:raise ValueError('OPTIMIZATION_POINT_LIMIT')
        self.identities[run]=(facts['inputSha256'],facts['context'])
    def check_finance(self,raw):
        identity=raw.get('runIdentity',{})
        if self.identities.get(identity.get('runId'))!=(identity.get('inputSha256'),raw.get('context')):raise ValueError('OPTIMIZATION_RUN_IDENTITY_INVALID')

def optimization_facts(result):
    from fractions import Fraction
    def wire(v):
        if isinstance(v,Fraction):return dict(numerator=str(v.numerator),denominator=str(v.denominator))
        if isinstance(v,(list,tuple)):return [wire(x)for x in v]
        if isinstance(v,dict):return {k:wire(x)for k,x in v.items()}
        return v
    return wire(dict(requestId=result['requestId'],runId=result['runId'],inputSha256=result['inputSha256'],context=result['context'],models=[dict(modelCode=m['modelCode'])for m in result['models']],projection=dict(operatingYears=result['projection']['operatingYears'],years=result['projection']['years'])))

def optimization_compiled_eligible(raw):
    models={m['modelCode']:m for m in raw['models']};codes=set(models)
    if codes not in ({'PV','STORAGE'},{'WIND','STORAGE'},{'PV'},{'WIND'},{'STORAGE'}) or raw['context']['countryCode']!='CN' or raw['context']['projectType']!='COMMERCIAL_INDUSTRIAL':return False
    if raw['contractVersion']not in ('1.2.0','1.3.0','1.4.0','1.5.0') or not raw.get('statisticalBasis'):return False
    renewable=next((m for m in raw['models']if m['modelCode']in ('PV','WIND')),None)
    if renewable is not None:
        if renewable['consumptionMode']not in ('ONSITE','ONSITE_CURTAIL'):return False
        if renewable['modelCode']=='PV'and renewable['input']['contractVersion']not in ('1.3.0','1.4.0','1.5.0'):return False
    if 'STORAGE'not in models:return True
    storage=models['STORAGE']['input']
    if storage.get('operationMode')!='LOAD' or not raw.get('valuation'):return False
    years=raw.get('overrides',{}).get('operatingYears',raw['profile']['configuration']['parameters']['operatingYears'])
    reservations=storage.get('resourceReservations',[])
    def at(year):return sorted((r['kind'],r['energyKwh'],r['powerKw'])for r in reservations if r['fromYear']<=year<r['toYearExclusive'])
    return all(at(year)==at(1)for year in range(2,years+1))

def optimization_kernel_resource(resources):
    manifest=strict_json((resources/'load-runtime/coupled-kernel.json').read_text('utf8'))
    expected={'schemaVersion','module','abiVersion','policy','file','sha256','sizeBytes','sourceIdentity'}
    if set(manifest)!=expected or manifest['schemaVersion']!=1 or manifest['module']!='yhc_coupled_formal' or manifest['abiVersion']!=4 or manifest['policy']!=NUMERIC_POLICY or manifest['file']!='coupled_kernel.dll':raise ValueError('COUPLED_RESIDENT_RESOURCE_INVALID')
    dll=resources/'load-runtime'/manifest['file']
    if dll.is_symlink() or dll.stat().st_size!=manifest['sizeBytes'] or hashlib.sha256(dll.read_bytes()).hexdigest()!=manifest['sha256']:raise ValueError('COUPLED_RESIDENT_RESOURCE_INVALID')
    return dll,manifest['sha256']

def optimization_asset_key(raw):
    # Complete source dependency key. Only point identities and the supported
    # renewable capacity delta may vary inside an owned first-year workspace.
    value=dict(raw);value.pop('requestId',None);rows=[]
    for row in raw['models']:
        row=dict(row);body=dict(row['input']);body.pop('requestId',None)
        if row['modelCode']in ('PV','WIND'):body.pop(bridge.capacity_key(row),None)
        row['input']=body;rows.append(row)
    value['models']=sorted(rows,key=lambda m:m['modelCode'])
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode('utf8')).hexdigest()

class OptimizationPhysicalPool:
    """At most seven private first-year workspaces, released with this session."""
    def __init__(self,resources,limit=7):
        if type(limit)is not int or not 1<=limit<=7:raise ValueError('OPTIMIZATION_WORKSPACE_LIMIT')
        self.resources=resources;self.limit=limit;self.owners={};self.resource=None;self.generation=0
    def calculate(self,raw):
        if not optimization_compiled_eligible(raw):
            from .core import calculate_coupled
            return optimization_facts(calculate_coupled(raw))
        key=optimization_asset_key(raw);owner=self.owners.pop(key,None)
        if owner is None:
            if self.resource is None:self.resource=optimization_kernel_resource(self.resources)
            if len(self.owners)>=self.limit:self.owners.pop(next(iter(self.owners))).close()
            dll,sha=self.resource
            adoption=hashlib.sha256(json.dumps(raw,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
            owner=bridge.PhysicalOwner(raw,adoption,dll,sha)
        self.generation+=1
        try:
            row=bridge.renewable_row(raw)
            value=owner.compute(row['input'][bridge.capacity_key(row)],self.generation,raw['requestId'])
            frame=value['compact'];identity=value['publicIdentity']
            facts=optimization_facts(dict(requestId=identity['requestId'],runId=identity['requestId'],inputSha256=identity['inputSha256'],context=raw['context'],models=raw['models'],projection=dict(operatingYears=len(frame['years']),years=frame['years'])))
        except BaseException:
            owner.close();raise
        self.owners[key]=owner
        return facts
    def close(self):
        owners=list(self.owners.values());self.owners.clear()
        for owner in owners:owner.close()

def optimization_physical(raw,resources):
    pool=OptimizationPhysicalPool(resources)
    try:return pool.calculate(raw)
    finally:pool.close()

def serve_optimization(resource_root):
    resources=Path(resource_root);memory=OptimizationMemory();latest=0;calls=0;pool=OptimizationPhysicalPool(resources)
    # Serial fixed commands. Cancellation terminates this independently owned
    # process/job tree from native code, including any compiled child.
    try:
        for line in sys.stdin:
            command=strict_json(line);ident=command.get('id');generation=command.get('generation');operation=command.get('operation');started=time.perf_counter()
            def emit(value):print(json.dumps(value,separators=(',',':'),ensure_ascii=False,allow_nan=False),flush=True)
            try:
                if set(command)!={'id','generation','operation','payload'} or type(generation)is not int or generation<=latest or calls>=512:raise ValueError('OPTIMIZATION_REQUEST_INVALID')
                latest=generation;calls+=1;payload=command['payload']
                emit(dict(id=ident,generation=generation,phase='started',operation=operation))
                if operation=='physical' and set(payload)=={'raw'}:
                    result=pool.calculate(payload['raw']);memory.remember(result)
                elif operation=='finance' and set(payload)=={'raw'}:
                    memory.check_finance(payload['raw']);result=financial_metrics(payload['raw'],include_market=True)
                else:raise ValueError('OPTIMIZATION_REQUEST_INVALID')
                emit(dict(id=ident,generation=generation,result=result,seconds=time.perf_counter()-started))
            except Exception as error:
                # Existing calculation errors are public codes. No traceback or
                # process/environment values cross the analysis transport.
                import re
                candidate=getattr(error,'code',None) or (str(error)if isinstance(error,ValueError)else'')
                code=candidate if isinstance(candidate,str)and re.fullmatch('[A-Z][A-Z0-9_]{1,100}',candidate)else'OPTIMIZATION_CALCULATION_FAILED'
                emit(dict(id=ident,generation=generation,error=code))

    finally:pool.close()


def serve(role,resource_root):
    if role=='optimization':return serve_optimization(resource_root)
    if role not in ('physical','finance'):raise ValueError('COUPLED_RESIDENT_ROLE_INVALID')
    import gc,yhc_finance.core
    # Requests and exact numbers are large trees without reference cycles.
    # Default thresholds rescan them hundreds of times in one calculation.
    gc.freeze();gc.set_threshold(200000,20,20)
    # One source epoch at a time. A reset ends the epoch exactly like closing
    # the process does, but keeps loaded modules and pure per-value results.
    # The next epoch takes over only what is equal by content.
    lines=iter(sys.stdin);reuse=bridge.EpochReuse() if role=='physical' else None
    while True:
        reset=_serve_epoch(role,resource_root,lines,reuse)
        if reset is None:
            if reuse is not None:reuse.close()
            return
        gc.collect()
        print(json.dumps(dict(id=reset['id'],generation=reset['generation'],result=dict(reset=True),seconds=0.),separators=(',',':')),flush=True)


@contextmanager
def financial_cancel(flag):
    from yhc_finance import metrics as fm
    originals={k:getattr(fm,k) for k in ('_evaluate','_remainder','_polynomial_sign')}
    def wrap(fn):
        def call(*a,**kw):
            if flag.is_set():raise ValueError('FORMAL_CANCELLED')
            return fn(*a,**kw)
        return call
    try:
        for k,fn in originals.items():setattr(fm,k,wrap(fn))
        yield
    finally:
        for k,fn in originals.items():setattr(fm,k,fn)

def execute_operation(role,op,payload,generation,state,flag,kernel,reuse=None):
    """One resident operation. The process host and the browser host share it.

    `kernel` returns the verified compiled library, or (None,None) where it
    cannot be loaded; the same rules then run in Python alone.
    """
    from yhc_finance import core as finance
    if op=='prepare':
        if state['owner']is not None:raise ValueError('COUPLED_RESIDENT_ALREADY_PREPARED')
        if role=='physical':
            if set(payload) not in ({'raw','adoptionSha256'},{'raw','adoptionSha256','savedFirstPv'}):raise ValueError('COUPLED_RESIDENT_PREPARE_INVALID')
            dll,sha=kernel()
            from .resident_validation import _OwnedResidentInput
            if len(payload['raw'].get('models',[]))>1:
                if 'savedFirstPv' in payload:raise ValueError('COUPLED_SAVED_FIRST_SCOPE_INVALID')
                state['owner']=bridge.GenericPhysicalOwner(payload.pop('raw'),payload['adoptionSha256'],dll_path=dll,dll_sha=sha,_reuse=reuse,_transferred=True)
                state['owner'].prewarm(flag.is_set)
            else:
                if dll is None:raise ValueError('COUPLED_RESIDENT_KERNEL_REQUIRED')
                owned=_OwnedResidentInput._take_payload(payload)
                state['owner']=bridge.PhysicalOwner._from_owned(owned,payload['adoptionSha256'],dll,sha,saved_first_pv=payload.get('savedFirstPv'))
            result=dict(ready=True,identity=state['owner'].identity)
        else:
            if payload:raise ValueError('COUPLED_RESIDENT_PREPARE_INVALID')
            if state['peer']is not None:state['peer'].invalidate(generation)
            state['owner']=True;result=dict(ready=True)
    elif state['owner']is None:raise ValueError('COUPLED_RESIDENT_NOT_PREPARED')
    elif op=='delta' and role=='physical':
        if set(payload)!={'delta','requestId'}:raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
        if isinstance(state['owner'],bridge.GenericPhysicalOwner):state['reusable'].update(state['baselines'])
        else:
            for child in tuple(state['baselines'].values()):child.close()
        state['baselines'].clear()
        if isinstance(state['owner'],bridge.GenericPhysicalOwner):
            delta=payload['delta']
            if type(delta)is not dict or set(delta)!={'modelCapacities','operatingYears'}:raise ValueError('COUPLED_RESIDENT_DELTA_INVALID')
            result=state['owner'].compute_models(delta['modelCapacities'],generation,payload['requestId'],flag.is_set,delta['operatingYears'])
        else:
            delta=validate_delta(payload['delta'],bridge.renewable_row(state['owner'].raw)['modelCode']);result=state['owner'].compute(delta['installedCapacityKw'],generation,payload['requestId'],flag.is_set,delta.get('operatingYears'),delta.get('annualParameters'))
    elif op=='baseline' and role=='physical':
        if set(payload)!={'modelCode','parentGeneration','generation','requestId'} or payload['parentGeneration']!=generation:raise ValueError('COUPLED_RESIDENT_BASELINE_INVALID')
        code=payload['modelCode'];old=state['baselines'].pop(code,None)
        if old is not None:old.close()
        if isinstance(state['owner'],bridge.GenericPhysicalOwner):
            owner=state['owner'];years=owner.operating_years();child=state['reusable'].pop(code,None)
            # Capacity edits leave a baseline's fixed inputs as
            # they were: keep its loaded assets, run the new point.
            if child is not None and child.operating_years()!=years:child.close();child=None
            if child is None:child=owner.baseline(code)
            current=owner.current_capacities()
            try:result=child.compute_models({c:current[c]for c in child.capacities()},payload['generation'],payload['requestId'],flag.is_set)
            except BaseException:child.close();raise
            result.update(resultScope='BASELINE_'+code,parentGeneration=generation)
        else:
            child=bridge.BaselineOwner(state['owner'],code,generation,payload['generation'],payload['requestId'],flag.is_set);result=child.result
        state['baselines'][code]=child
    elif op=='finance' and role=='finance':
        if set(payload)not in ({'raw'},{'raw','resultScope'}):raise ValueError('COUPLED_RESIDENT_FINANCE_INVALID')
        scope=payload.get('resultScope','COMBINED')
        if scope not in ('COMBINED','BASELINE_PV','BASELINE_WIND','BASELINE_STORAGE','BASELINE_DIESEL','BASELINE_CHARGING'):raise ValueError('COUPLED_RESIDENT_FINANCE_INVALID')
        prepared=[]
        with financial_cancel(flag):result=financial_metrics(payload['raw'],'COMBINED',flag.is_set,state['peer'],generation,prepared_sink=prepared.append)
        state['last_finance'][scope]=(generation,prepared[0])
    elif op=='readFull':
        if payload and set(payload)!={'resultScope','generation'}:raise ValueError('COUPLED_RESIDENT_READ_INVALID')
        scope=payload.get('resultScope','COMBINED');target=payload.get('generation',generation)
        if scope not in ('COMBINED','BASELINE_PV','BASELINE_WIND','BASELINE_STORAGE','BASELINE_DIESEL','BASELINE_CHARGING') or type(target)is not int or target<1:raise ValueError('COUPLED_RESIDENT_READ_INVALID')
        if role=='physical':
            owner=state['owner']if scope=='COMBINED'else state['baselines'].get(scope.removeprefix('BASELINE_'))
            if owner is None or owner.current is None or owner.current['identity']['generation']!=target:raise ValueError('COUPLED_RESIDENT_GENERATION_MISSING')
            result=owner.full()
            if isinstance(owner,bridge.GenericPhysicalOwner):result=dict(identity=owner.current['identity'],result=result)
        else:
            last=state['last_finance'].get(scope)
            if last is None or last[0]!=target:raise ValueError('COUPLED_RESIDENT_FINANCE_GENERATION_MISSING')
            with financial_cancel(flag):result=finance._export_prepared_finance(last[1])
    elif op=='cancel':result=dict(cancelled=True)
    elif op=='dispose':result=dict(closed=True)
    else:raise ValueError('COUPLED_RESIDENT_OPERATION_INVALID')
    return result

def _serve_epoch(role,resource_root,lines,reuse=None):
    resources=Path(resource_root);condition=Condition();emit_lock=Lock();queue=deque()
    state=dict(latest=0,active=None,owner=None,peer=None,stopping=False,last_finance={},baselines={},reusable={},claimed=None)
    def emit(value):
        with emit_lock:print(json.dumps(value,default=bridge.encode,separators=(',',':'),ensure_ascii=False,allow_nan=False),flush=True)
    def worker():
        while True:
            with condition:
                condition.wait_for(lambda:queue or state['stopping'])
                if state['stopping'] and not queue:return
                command=queue.popleft();generation=command['generation'];flag=Event();state['active']=flag;obsolete=generation!=state['latest']
            if obsolete:emit(dict(id=command['id'],generation=generation,cancelled=True));continue
            try:
                op=command['operation'];payload=command['payload'];started=time.perf_counter()
                emit(dict(id=command['id'],generation=generation,phase='started',operation=op))
                if op=='prepare' and role=='finance' and state['peer']is None:state['peer']=V7MetricPeer()
                result=execute_operation(role,op,payload,generation,state,flag,lambda:optimization_kernel_resource(resources),reuse)
                with condition:obsolete=flag.is_set() or generation!=state['latest']
                emit(dict(id=command['id'],generation=generation,cancelled=True)if obsolete else dict(id=command['id'],generation=generation,result=result,seconds=time.perf_counter()-started))
            except BaseException as error:
                with condition:obsolete=flag.is_set() or generation!=state['latest']
                emit(dict(id=command['id'],generation=generation,cancelled=True)if obsolete else dict(id=command['id'],generation=generation,error=str(error)))
            finally:
                with condition:state['active']=None
            if command['operation']=='dispose':
                with condition:state['stopping']=True;condition.notify_all()
                return
    thread=Thread(target=worker,daemon=True);thread.start();closing=False;reset=None
    try:
        for line in lines:
            command={}
            try:
                command=strict_json(line)
                if type(command)is not dict or set(command)!={'id','generation','operation','payload'} or type(command['id'])is not int or command['id']<1 or type(command['generation'])is not int or command['generation']<1 or type(command['payload'])is not dict:raise ValueError('COUPLED_RESIDENT_FRAME_INVALID')
                op=command['operation'];generation=command['generation']
                if op=='reset':
                    if command['payload']:raise ValueError('COUPLED_RESIDENT_RESET_INVALID')
                    if role=='physical' and state['owner']is not None:
                        with condition:
                            if state['active']is not None:state['active'].set()
                        for item in (state['owner'],*state['baselines'].values()):
                            try:item.interrupt()
                            except ValueError:pass
                    reset=command;break
                if op not in ('prepare','delta','baseline','finance','readFull','cancel','dispose'):raise ValueError('COUPLED_RESIDENT_OPERATION_INVALID')
                with condition:
                    if generation<state['latest']:
                        emit(dict(id=command['id'],generation=generation,cancelled=True));continue
                    changes=generation>state['latest']
                    if changes:
                        state['latest']=generation;state['claimed']=None
                        if op in ('cancel','dispose'):state['last_finance'].clear()
                        if state['active']is not None:state['active'].set()
                    if op in ('prepare','delta','finance'):
                        if state['claimed']is not None:raise ValueError('COUPLED_RESIDENT_GENERATION_ALREADY_CLAIMED')
                        state['claimed']=op
                    owner=state['owner']
                if changes and role=='physical' and owner is not None:
                    try:
                        owner.interrupt()
                        for child in tuple(state['baselines'].values()):child.interrupt()
                    except ValueError as error:
                        if str(error)not in ('FORMAL_CANCELLED','V5_STALE_GENERATION'):raise
                if changes and state['peer']is not None:state['peer'].invalidate(generation)
                with condition:
                    abandoned=[]
                    if changes:abandoned=list(queue);queue.clear()
                    if len(queue)>=2:raise ValueError('COUPLED_RESIDENT_PENDING_LIMIT')
                    queue.append(command);condition.notify_all()
                for old in abandoned:emit(dict(id=old['id'],generation=old['generation'],cancelled=True))
                if op=='dispose':closing=True;break
            except BaseException as error:emit(dict(id=command.get('id')if type(command)is dict else None,error=str(error)))
    finally:
        with condition:
            state['stopping']=True
            if not closing:
                abandoned=list(queue);queue.clear()
                if state['active']is not None:state['active'].set()
            condition.notify_all()
        if not closing:
            for old in abandoned:emit(dict(id=old['id'],generation=old['generation'],cancelled=True))
        thread.join(timeout=60)
        if thread.is_alive():raise RuntimeError('COUPLED_RESIDENT_DID_NOT_STOP')
        if role=='physical':
            for child in (*state['baselines'].values(),*state['reusable'].values()):child.close()
            if state['owner']is not None:state['owner'].close()
        if state['peer']is not None:state['peer'].close()
    return reset
