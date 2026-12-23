import {expect,it,vi} from 'vitest';
import {createProjectCouplingPort,createProjectFormalPort} from './projectCouplingBridge';
import cases from '../../../../../contracts/project-workspace/v1/golden-cases.json';
import {asDraftContentV4,emptyDraftContentV1} from '../application/workingDraft';
const id='10000000-0000-4000-8000-000000000001',token='20000000-0000-4000-8000-000000000002',hash='a'.repeat(64);
const content=()=>({...asDraftContentV4(emptyDraftContentV1()),couplingWorkspace:cases.cases[0]!.value as any});
it('reads current receipt metadata through a token-preserving branch and validates every returned field',async()=>{
 const receipt={projectVersionId:token,draftRevision:3,archiveSha256:hash,inputFingerprint:hash};
 const invoke=vi.fn(async()=>receipt as unknown),p=createProjectCouplingPort(invoke);
 expect(await p.readSavedReceipt!(id)).toEqual(receipt);
 expect(invoke).toHaveBeenCalledExactlyOnceWith('open_project_coupling',{projectId:id,view:'RECEIPT'});
 for(const bad of [{...receipt,projectVersionId:'bad'},{...receipt,inputFingerprint:'x'},{...receipt,draftRevision:0},{...receipt,readToken:token}]){
  invoke.mockResolvedValueOnce(bad);await expect(p.readSavedReceipt!(id)).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');
 }
 invoke.mockResolvedValueOnce(null);expect(await p.readSavedReceipt!(id)).toBeNull();
});
it('decodes a direct deflate partition exactly and rejects malformed or unsafe envelopes',async()=>{
 const {decodeProjectContentWire}=await import('./projectCouplingBridge'),{deflateRawSync}=await import('node:zlib'),{createHash}=await import('node:crypto');
 const sha=(s:string|Uint8Array)=>createHash('sha256').update(s).digest('hex');
 const frame=(p:any,kind='PROJECT_PARTITION_WIRE_V1')=>{const body=JSON.stringify(p);return{kind,body,sha256:sha(body)};};
 const packed=(text:string)=>({format:'PROJECT_PARTITION_DEFLATE_V1',logicalBytes:Buffer.byteLength(text),logicalSha256:sha(text),data:deflateRawSync(Buffer.from(text)).toString('base64')});
 const value={year:25,missing:null,zero:'0.00',types:[false,0,'0',null],rows:Array.from({length:8760},(_,i)=>({at:i,q:{numerator:String(i)+'12345678901234567890',denominator:'100000000000000000000'}}))},p=packed(JSON.stringify(value));
 const decoded=await decodeProjectContentWire(frame(p),'PROJECT_PARTITION_WIRE_V1') as typeof value;
 expect(decoded).toEqual(value);
 expect(Object.isFrozen(decoded)).toBe(true);
 expect(Object.isFrozen(decoded.rows)).toBe(true);
 expect(Object.isFrozen(decoded.rows[0]!.q)).toBe(true);
 for(const invalid of[{...p,logicalBytes:p.logicalBytes-1},{...p,logicalBytes:256*1024*1024+1},{...p,logicalSha256:'0'.repeat(64)},{...p,data:'***'},{...p,extra:true},packed('{"constructor":{}}'),packed('{"n":1e400}')])await expect(decodeProjectContentWire(frame(invalid),'PROJECT_PARTITION_WIRE_V1')).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');
 await expect(decodeProjectContentWire(frame(p,'PROJECT_CONTENT_WIRE_V1'))).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');
});
it('does not request full input or publish a head after the opening was disposed',async()=>{
 let finish!:(value:unknown)=>void;const onHead=vi.fn(),invoke=vi.fn(async(command:string,args?:Record<string,unknown>)=>{
  if(args?.transport==='HEAD')return new Promise(resolve=>{finish=resolve;});return {released:true};
 });
 const port=createProjectCouplingPort(invoke),pending=port.openSummary!(id,undefined,onHead);const rejected=expect(pending).rejects.toThrow('PROJECT_RUN_STALE');await port.disposeInput!();
 finish({kind:'PROJECT_OPEN_HEAD_V1',projectId:id,revision:1,savedAt:'2026-11-06',head:{projectName:'Retired A',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED'}});await rejected;
 expect(onHead).not.toHaveBeenCalled();expect(invoke.mock.calls.some(([,args])=>args?.transport==='SHARED')).toBe(false);
});
it('releases only the late opening capabilities instead of retaining them after leaving',async()=>{
 let finish!:(value:unknown)=>void;const openedToken='30000000-0000-4000-8000-000000000003';
 const invoke=vi.fn(async(command:string,args?:Record<string,unknown>):Promise<unknown>=>{
  if(command==='open_project_coupling'&&args?.view==='METRICS')return new Promise(resolve=>{finish=resolve;});return {released:true};
 });
 const port=createProjectCouplingPort(invoke),pending=port.openSummary!(id);const rejected=expect(pending).rejects.toThrow('PROJECT_RUN_STALE');await port.disposeInput!();
 finish({draft:{projectId:id,revision:1,savedAt:'2026-11-06',content:content()},saved:{readToken:token,projectVersionId:token,draftRevision:1,inputFingerprint:hash,archiveSha256:hash,matchesInput:false,result:null},openedInput:{token:openedToken,inputFingerprint:hash,sourceFingerprint:hash}});await rejected;
 expect(invoke).toHaveBeenCalledWith('open_project_coupling',{projectId:id,view:'RELEASE',readToken:token});
 expect(invoke).toHaveBeenCalledWith('execute_project_coupling_input',{payload:expect.objectContaining({action:'dispose',inputOwnerId:openedToken})});
 await port.disposeInput!();expect(invoke.mock.calls.filter(([name])=>name==='execute_project_coupling_input')).toHaveLength(1);
});
it('stops the full read when leaving after the head has painted',async()=>{
 const invoke=vi.fn(async(_command:string,args?:Record<string,unknown>):Promise<unknown>=>{
  if(args?.transport==='HEAD')return {kind:'PROJECT_OPEN_HEAD_V1',projectId:id,revision:1,savedAt:'2026-11-06',head:{projectName:'Retired head',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED'}};
  throw Error('SHARED_READ_AFTER_LEAVING');
 });
 const port=createProjectCouplingPort(invoke),onHead=vi.fn(()=>{void port.disposeInput!();});await expect(port.openSummary!(id,undefined,onHead)).rejects.toThrow('PROJECT_RUN_STALE');expect(onHead).toHaveBeenCalledOnce();expect(invoke).toHaveBeenCalledOnce();
});
it('shows the checked input before a slow saved result and stops when the project was left meanwhile',async()=>{
 const head=(extra:object)=>({kind:'PROJECT_OPEN_DISPLAY_V2',projectId:id,revision:7,savedAt:'2026-11-05',head:{projectName:'Older archive',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED'},inputFingerprint:hash,saved:null,...extra});
 const draft={projectId:id,revision:7,savedAt:'2026-11-05',content:content()};
 const native=(extra:object)=>vi.fn(async(_command:string,args?:Record<string,unknown>):Promise<unknown>=>args?.transport==='HEAD'?head(extra):args?.transport==='INPUT'?{draft:structuredClone(draft)}:{draft:structuredClone(draft),saved:null});
 const order:string[]=[],invoke=native({inputFirst:true}),onInput=vi.fn(()=>{order.push(invoke.mock.calls.map(([,args])=>args?.transport).join('>'));});
 const opened=await createProjectCouplingPort(invoke).openSummary!(id,undefined,undefined,onInput);
 expect(order).toEqual(['HEAD>INPUT']);expect(invoke.mock.calls.map(([,args])=>args?.transport)).toEqual(['HEAD','INPUT','SHARED']);
 expect(onInput).toHaveBeenCalledExactlyOnceWith(opened.draft);
 for(const extra of [{},{inputFirst:false},{inputFirst:true,saved:{}}]){
  const other=native(extra),pending=createProjectCouplingPort(other).openSummary!(id,undefined,undefined,onInput);
  if(Object.keys(extra).length)await expect(pending).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');else await pending;
  expect(other.mock.calls.some(([,args])=>args?.transport==='INPUT')).toBe(false);
 }
 const left=native({inputFirst:true}),port=createProjectCouplingPort(left);
 await expect(port.openSummary!(id,undefined,undefined,()=>{void port.disposeInput!();})).rejects.toThrow('PROJECT_RUN_STALE');
 expect(left.mock.calls.some(([,args])=>args?.transport==='SHARED')).toBe(false);
});
it('accepts a current bounded opening view and falls back safely for crossed or malformed display fields',async()=>{
 const input=content().couplingWorkspace!.input;
 const firstView={common:{...input.common,projectName:'Current storage',countryCode:'CN'},models:['STORAGE'],bill:input.bill};
 const head:any={kind:'PROJECT_OPEN_HEAD_V1',projectId:id,revision:7,savedAt:'2026-11-05',head:{projectName:'Current storage',countryCode:'CN',projectType:input.common.projectType,workspaceKind:'COUPLED',summary:{models:['STORAGE']},firstView}};
 const opened=vi.fn(),invoke=vi.fn(async(_command:string,args?:Record<string,unknown>):Promise<unknown>=>args?.transport==='HEAD'?structuredClone(head):{draft:{projectId:id,revision:7,savedAt:'2026-11-05',content:content()},saved:null});
 const port=createProjectCouplingPort(invoke);await port.openSummary!(id,undefined,opened);expect(opened.mock.calls[0]![0].head.firstView).toEqual(firstView);expect(Object.isFrozen(opened.mock.calls[0]![0].head.firstView)).toBe(true);
 for(const change of [(v:any)=>v.common.projectName='Other project',(v:any)=>v.common.countryCode='US',(v:any)=>v.models=['PV'],(v:any)=>v.common.monthlyEnergyKwh=[],(v:any)=>v.bill={months:'wrong'}]){
  const bad=structuredClone(head);change(bad.head.firstView);invoke.mockResolvedValueOnce(bad);opened.mockClear();await port.openSummary!(id,undefined,opened);expect(opened.mock.calls[0]![0].head.firstView).toBeUndefined();expect(bad.head).toHaveProperty('firstView');
 }
});
it('validates removal identity, revision and UTC receipt on the fixed command',async()=>{
 const receipt={projectId:id,removedAt:'2026-10-23T08:00:00Z'},invoke=vi.fn(async()=>receipt),p=createProjectCouplingPort(invoke);
 expect(await p.remove!(id,2)).toEqual(receipt);expect(invoke).toHaveBeenLastCalledWith('remove_project_coupling',{projectId:id,expectedRevision:2});
 await expect(p.remove!(id,0)).rejects.toThrow();expect(invoke).toHaveBeenCalledOnce();
 invoke.mockResolvedValueOnce({...receipt,projectId:token});await expect(p.remove!(id,2)).rejects.toThrow();
 invoke.mockResolvedValueOnce({...receipt,removedAt:'yesterday'});await expect(p.remove!(id,2)).rejects.toThrow();
});
it('uses fixed project commands and preserves exact draft values without extra result payloads',async()=>{
 const invoke=vi.fn(async(command:string)=>command==='begin_project_coupling_run'?{token,inputFingerprint:hash}:{projectId:id,draftRevision:2,projectVersionId:null,archiveSha256:null,savedAt:'2026-10-23T00:00:00Z'});
 const p=createProjectCouplingPort(invoke);expect(await p.begin(id,1,content())).toEqual({token,inputFingerprint:hash});
 expect(invoke.mock.calls[0]).toEqual(['begin_project_coupling_run',{projectId:id,expectedRevision:1,content:content()}]);
 await p.save(id,1,content(),null);expect(invoke.mock.calls[1]).toEqual(['save_project_coupling',{projectId:id,expectedRevision:1,content:content(),calculationReceipt:null}]);
 await p.cancel();expect(invoke).toHaveBeenLastCalledWith('cancel_formal_calculation',{requestId:null});
});
it('rejects malformed or cross-project open responses and invalid revision before transport',async()=>{
 const invoke=vi.fn(async()=>({draft:{projectId:token,revision:1,savedAt:'2026-10-23T00:00:00Z',content:content()},archive:null,archiveSha256:null}));
 const p=createProjectCouplingPort(invoke);await expect(p.open(id)).rejects.toThrow();
 await expect(p.begin(id,0,content())).rejects.toThrow();expect(invoke).toHaveBeenCalledTimes(1);
});
it('adds a run token only to coupled and finance operations, keeping original transport validation',async()=>{
 const invoke=vi.fn(async(_command:string,_args?:Record<string,unknown>)=>({})),p=createProjectFormalPort(()=>token,invoke);
 await p.calculate('COUPLED_FORMAL_FIRST_YEAR_V1',id,{requestId:id});
 expect(invoke.mock.calls[0]).toEqual(['calculate_formal_simulation',{request:{protocolVersion:1,requestId:id,operation:'COUPLED_FORMAL_FIRST_YEAR_V1',payload:{requestId:id}},projectRunToken:token}]);
 await p.calculate('CABLE_LOSS_REFERENCE_V1',id,{reference:'test'});expect(invoke.mock.calls[1]![1]).not.toHaveProperty('projectRunToken');
 await expect(createProjectFormalPort(()=>null,invoke).calculate('MODEL_FINANCIAL_STATEMENTS_V1',id,{requestId:id})).rejects.toThrow('PROJECT_RUN_REQUIRED');
});

it('transports only declared mutable fields after full prepare and rejects a stale identity receipt',async()=>{
 const invoke=vi.fn(async(_command:string,args?:Record<string,unknown>)=>{const q=args!.payload as any;return q.action==='dispose'?null:{inputOwnerId:q.inputOwnerId,sequence:q.sequence,sourceFingerprint:hash,projectId:id,draftRevision:q.expectedRevision+1,savedAt:'2026-10-25T00:00:00Z',token,inputFingerprint:hash};});
 const port=createProjectCouplingPort(invoke);const owner=await port.prepareInput!(id,1,content());
 const {projectInputDelta}=await import('../application/projectCouplingWorkflow');
 const delta=projectInputDelta(content().couplingWorkspace!);await port.editInput!(id,2,owner,delta);
 const q=(invoke.mock.calls.at(-1)![1]!.payload as any);expect(q.action).toBe('edit');expect(q).not.toHaveProperty('content');expect(q.delta).toEqual(delta);expect(q.sequence).toBeGreaterThan(owner.sequence);
 invoke.mockResolvedValueOnce({...owner,sequence:0});await expect(port.editInput!(id,3,owner,delta)).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');
 await port.disposeInput!();expect((invoke.mock.calls.at(-1)![1]!.payload as any).action).toBe('dispose');
});

it('reuses the original validated input only after matching the native saved content and revision',async()=>{
 const {ownSavedProjectDraft}=await import('../application/projectWorkflow');
 const initial=ownSavedProjectDraft({projectId:id,revision:1,savedAt:'2026-10-25',content:content()});
 const native={draft:structuredClone(initial),archive:null,archiveSha256:null};
 const invoke=vi.fn(async()=>native),p=createProjectCouplingPort(invoke);
 expect((await p.open(id,initial)).draft).toBe(initial);
 native.draft.content.projectName='后台另一修订';native.draft.revision=2;
 const changed=await p.open(id,initial);expect(changed.draft).not.toBe(initial);expect(changed.draft.content.projectName).toBe('后台另一修订');
 (native.draft.content as any).countryCode='invalid';await expect(p.open(id,initial)).rejects.toThrow();
});

it('opens saved metrics through a bounded view and rejects unbound or expanded projections',async()=>{
 const metrics=Object.fromEntries(['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback'].map(k=>[k,{value:'0',status:'COMPLETE'}]));
 const saved={readToken:token,projectVersionId:token,draftRevision:1,inputFingerprint:hash,archiveSha256:hash,matchesInput:true,result:{requestId:token,context:{scope:'TOOL',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',sessionId:token},runIdentity:{runId:id,inputSha256:hash},ledgerId:hash,evaluationIdentity:hash,evaluation:{operatingYears:25,discountRate:'0.06'},metrics}};
 const value={draft:{projectId:id,revision:1,savedAt:'2026-10-25',content:content()},saved},invoke=vi.fn(async():Promise<unknown>=>structuredClone(value)),p=createProjectCouplingPort(invoke) as any;
 expect(typeof p.openSummary).toBe('function');
 const opened=await p.openSummary(id);expect(opened.saved.result.metrics).toEqual(metrics);expect(Object.isFrozen(opened.saved.result)).toBe(true);
 expect(invoke).toHaveBeenLastCalledWith('open_project_coupling',{projectId:id,view:'METRICS',transport:'HEAD'});
 invoke.mockResolvedValueOnce({...value,records:{}});await expect(p.openSummary(id)).rejects.toThrow();
 invoke.mockResolvedValueOnce({...value,saved:{...saved,result:{...saved.result,context:{...saved.result.context,countryCode:'US'}}}});await expect(p.openSummary(id)).rejects.toThrow();
 invoke.mockResolvedValueOnce({...value,saved:{...saved,result:{...saved.result,metrics:{...metrics,projectIrr:{value:null,status:'COMPLETE'}}}}});await expect(p.openSummary(id)).rejects.toThrow();
 invoke.mockResolvedValueOnce({...value,saved:{...saved,matchesInput:false,result:saved.result}});await expect(p.openSummary(id)).rejects.toThrow();
});

it('accepts the bounded eleven-card saved view and rejects crossed financial and physical identities',async()=>{
 const {keyMetricNames}=await import('../application/couplingProjection');const metrics=Object.fromEntries(['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback'].map(k=>[k,{value:'0',status:'COMPLETE'}]));
 const keys:any={kind:'COUPLED_KEY_METRICS_V1',physicalIdentity:{runId:id,inputSha256:hash},physicalGeneration:2,adoptionSha256:hash,financialIdentity:{requestId:token,ledgerId:hash,evaluationIdentity:hash},values:Object.fromEntries(keyMetricNames.map(k=>[k,k==='confidenceRatio'?{value:null,status:'NOT_CALCULATED'}:{value:'0',status:'COMPLETE'}])),comparisons:{pvIndependentConsumptionRatio:{value:'0.3',status:'COMPLETE'},pvIndependentConfidenceRatio:{value:null,status:'NOT_CALCULATED'}}};
 const saved={readToken:token,projectVersionId:token,draftRevision:1,inputFingerprint:hash,archiveSha256:hash,matchesInput:true,result:{requestId:token,context:{scope:'TOOL',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',sessionId:token},runIdentity:{runId:id,inputSha256:hash},ledgerId:hash,evaluationIdentity:hash,evaluation:{operatingYears:25,discountRate:'0.06'},metrics,keyMetrics:keys}};
 const value={draft:{projectId:id,revision:1,savedAt:'2026-10-26',content:content()},saved},invoke=vi.fn(async():Promise<unknown>=>structuredClone(value)),p=createProjectCouplingPort(invoke);
 expect((await p.openSummary!(id)).saved!.result!.keyMetrics).toEqual(keys);
 const auxiliary={PV:{projectIrr:{value:'0.12',status:'COMPLETE'},equityIrr:{value:'0.18',status:'COMPLETE'},projectNpv:{value:'123456',status:'COMPLETE'},projectDynamicPayback:{value:null,status:'NOT_RECOVERED_WITHIN_HORIZON'}}};
 const withAux=structuredClone({...value,saved:{...saved,result:{...saved.result,baselineMetrics:auxiliary}}});withAux.draft.content.couplingWorkspace!.input.models=['PV'];invoke.mockResolvedValueOnce(withAux);
 expect((await p.openSummary!(id)).saved!.result).toHaveProperty('baselineMetrics',auxiliary);
 for(const change of [(b:any)=>b.PV.extra={value:'0',status:'COMPLETE'},(b:any)=>b.WIND=b.PV,(b:any)=>b.PV.projectNpv={value:null,status:'NO_IRR'},(b:any)=>b.PV.projectIrr={value:'NaN',status:'COMPLETE'}]){const bad=structuredClone(withAux);change(bad.saved.result.baselineMetrics);invoke.mockResolvedValueOnce(bad);await expect(p.openSummary!(id)).rejects.toThrow();}

 for(const change of [(k:any)=>k.physicalIdentity.inputSha256='b'.repeat(64),(k:any)=>k.financialIdentity.ledgerId='b'.repeat(64),(k:any)=>k.values.unexpected={value:'0',status:'COMPLETE'},(k:any)=>k.values.projectIrr.value='0.3',(k:any)=>k.values.confidenceRatio={value:'-0.1',status:'COMPLETE'}]){const bad=structuredClone(value);change(bad.saved.result.keyMetrics);invoke.mockResolvedValueOnce(bad);await expect(p.openSummary!(id)).rejects.toThrow();}
});


it('adopts a checked opened input using only the nine declared fields and a one-shot token',async()=>{
 const {projectInputDelta}=await import('../application/projectCouplingWorkflow');
 const openedInput={token,inputFingerprint:hash,sourceFingerprint:hash};
 const invoke=vi.fn(async(command:string,args?:Record<string,unknown>):Promise<unknown>=>{
  if(command==='open_project_coupling')return {draft:{projectId:id,revision:1,savedAt:'2026-10-26',content:content()},saved:null,openedInput};
  const q=args!.payload as any;return {inputOwnerId:q.inputOwnerId,sequence:q.sequence,sourceFingerprint:hash,projectId:id,draftRevision:q.expectedRevision+1,savedAt:'2026-10-26',token,inputFingerprint:hash};
 });
 const p=createProjectCouplingPort(invoke),summary=await p.openSummary!(id),delta=projectInputDelta(content().couplingWorkspace!);
 const owner=await p.adoptOpenedInput!(id,1,summary.openedInput!,delta);expect(owner.draftRevision).toBe(2);
 const q=(invoke.mock.calls.at(-1)![1]!.payload as any);expect(q.action).toBe('adopt-opened');expect(q.openedToken).toBe(token);expect(q.delta).toEqual(delta);expect(q).not.toHaveProperty('content');
 expect(()=>p.adoptOpenedInput!(id,2,openedInput,delta)).toThrow('PROJECT_INPUT_SOURCE_CHANGED');
 for(const bad of [{...openedInput,extra:1},{...openedInput,token:'invalid'},{...openedInput,sourceFingerprint:'wrong'}]){
  invoke.mockResolvedValueOnce({draft:{projectId:id,revision:1,savedAt:'2026-10-26',content:content()},saved:null,openedInput:bad});await expect(p.openSummary!(id)).rejects.toThrow();
 }
});


it('reads a small head before bounded shared input transport and preserves the original consumer',async()=>{
 const {webcrypto,createHash}=await import('node:crypto');const {deflateRawSync}=await import('node:zlib');const {DecompressionStream,ReadableStream}=await import('node:stream/web');
 vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('DecompressionStream',DecompressionStream);vi.stubGlobal('ReadableStream',ReadableStream);
 try{
  const fixture=(await import('../../../../../contracts/project-workspace/v1/golden-cases.json')).default;
  const id='10000000-0000-4000-8000-000000000029',content={schemaVersion:4,countryCode:'CN',objectiveText:'',projectName:'共享项目',geoSelection:null,touSelection:null,tariffSelection:null,retailSelection:null,couplingWorkspace:fixture.cases[0]!.value};
  function node(v:any):any{return Array.isArray(v)?{a:v.map(node)}:v&&typeof v==='object'?{o:Object.fromEntries(Object.keys(v).sort().map(k=>[k,node(v[k])]))}:{v};}
  const bytes=Buffer.from(JSON.stringify(node(content))),blockId=createHash('sha256').update('tree-v1').update(new Uint8Array([0])).update(bytes).digest('hex');
  const body=JSON.stringify({manifest:JSON.stringify({storageFormat:'YHC_PROJECT_SHARED_V1',logicalSha256:'a'.repeat(64),logicalBytes:Buffer.byteLength(JSON.stringify(content)),root:{r:blockId},blockIds:[blockId]}),blocks:{[blockId]:{encoding:'tree-v1',decodedBytes:bytes.length,data:deflateRawSync(bytes).toString('base64')}}});
  const frame={kind:'PROJECT_CONTENT_WIRE_V1',body,sha256:createHash('sha256').update(body).digest('hex')};
  const seen:string[]=[],head=vi.fn();const invoke=vi.fn(async(_command:string,args?:Record<string,unknown>)=>{seen.push(String(args?.transport));return args?.transport==='HEAD'?{kind:'PROJECT_OPEN_HEAD_V1',projectId:id,revision:1,savedAt:'2026-10-27T00:00:00.000Z',head:{projectName:'共享项目',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED',summary:{models:['PV','STORAGE']}}}:{draft:{projectId:id,revision:1,savedAt:'2026-10-27T00:00:00.000Z',contentWire:frame},saved:null};});
  const port=createProjectCouplingPort(invoke);const opened=await (port.openSummary as any)(id,undefined,head);
  expect(seen).toEqual(['HEAD','SHARED']);expect(head).toHaveBeenCalledOnce();expect(opened.draft.content).toEqual(content);expect(opened.saved).toBe(null);
  frame.sha256='0'.repeat(64);await expect((port.openSummary as any)(id)).rejects.toThrow('PROJECT_WORKSPACE_RESPONSE_INVALID');
 }finally{vi.unstubAllGlobals();}
});

it.runIf(!!process.env.YHC_STORAGE_REAL_INPUT)('restores the actual saved input through bounded shared wire without changing any field',async()=>{
 const {readFileSync}=await import('node:fs');const {webcrypto,createHash}=await import('node:crypto');const {deflateRawSync}=await import('node:zlib');const {DecompressionStream,ReadableStream}=await import('node:stream/web');const {decodeProjectContentWire}=await import('./projectCouplingBridge');
 vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('DecompressionStream',DecompressionStream);vi.stubGlobal('ReadableStream',ReadableStream);
 try{
  const original=JSON.parse(readFileSync(process.env.YHC_STORAGE_REAL_INPUT!,'utf8')).draft.content;
  function node(v:any):any{return Array.isArray(v)?{a:v.map(node)}:v&&typeof v==='object'?{o:Object.fromEntries(Object.keys(v).sort().map(k=>[k,node(v[k])]))}:{v};}
  const bytes=Buffer.from(JSON.stringify(node(original))),id=createHash('sha256').update('tree-v1').update(new Uint8Array([0])).update(bytes).digest('hex');
  const body=JSON.stringify({manifest:JSON.stringify({storageFormat:'YHC_PROJECT_SHARED_V1',logicalSha256:'a'.repeat(64),logicalBytes:Buffer.byteLength(JSON.stringify(original)),root:{r:id},blockIds:[id]}),blocks:{[id]:{encoding:'tree-v1',decodedBytes:bytes.length,data:deflateRawSync(bytes).toString('base64')}}});
  const frame={kind:'PROJECT_CONTENT_WIRE_V1',body,sha256:createHash('sha256').update(body).digest('hex')};
  expect(await decodeProjectContentWire(frame)).toEqual(original);
  const broken=JSON.parse(body);broken.blocks[id].decodedBytes--;const badBody=JSON.stringify(broken);
  await expect(decodeProjectContentWire({...frame,body:badBody,sha256:createHash('sha256').update(badBody).digest('hex')})).rejects.toThrow();
 }finally{vi.unstubAllGlobals();}
},120000);

it.runIf(!!process.env.YHC_SHARED_WIRE_OUTPUT&&!!process.env.YHC_STORAGE_REAL_INPUT)('decodes real Native page wires and preserves every original record and hash',async()=>{
 const {readFileSync}=await import('node:fs');const {webcrypto}=await import('node:crypto');const {DecompressionStream,ReadableStream}=await import('node:stream/web');const {decodeProjectContentWire}=await import('./projectCouplingBridge');
 vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('DecompressionStream',DecompressionStream);vi.stubGlobal('ReadableStream',ReadableStream);
 try{
  const original=JSON.parse(readFileSync(process.env.YHC_STORAGE_REAL_INPUT!,'utf8')).archive.calculation;
  for(const page of ['FINANCE','ANALYSIS']){
   const wire=JSON.parse(readFileSync(process.env.YHC_SHARED_WIRE_OUTPUT+'/'+page+'.json','utf8'));
   const value=await decodeProjectContentWire(wire,'PROJECT_PARTITION_WIRE_V1') as any;
   expect(value.selection).toEqual(original.selection);expect(Object.keys(value.records)).toHaveLength(3);
   for(const [id,record]of Object.entries(value.records))expect(record).toEqual(original.records[id]);
  }
 }finally{vi.unstubAllGlobals();}
},120000);

it('delivers saved display before computational input and never grants it a run token',async()=>{
 const metrics=Object.fromEntries(['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback'].map(k=>[k,{value:'12.3',status:'COMPLETE'}]));
 const result={requestId:token,context:{scope:'TOOL',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',sessionId:token},runIdentity:{runId:id,inputSha256:hash},ledgerId:hash,evaluationIdentity:hash,evaluation:{operatingYears:25,discountRate:'0.06'},metrics};
 const display={kind:'PROJECT_OPEN_DISPLAY_V2',projectId:id,revision:1,savedAt:'2026-10-27',head:{projectName:'已存项目',countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',workspaceKind:'COUPLED',summary:{models:['PV','STORAGE']}},inputFingerprint:hash,saved:{projectVersionId:token,draftRevision:1,inputFingerprint:hash,archiveSha256:hash,matchesInput:true,result}};
 let finish!:(v:unknown)=>void;const pending=new Promise(resolve=>{finish=resolve;});const onHead=vi.fn();
 const invoke=vi.fn(async(_c:string,a?:Record<string,unknown>)=>a?.transport==='HEAD'?display:pending);
 const port=createProjectCouplingPort(invoke);const opening=port.openSummary!(id,undefined,onHead);
 await vi.waitFor(()=>expect(onHead).toHaveBeenCalledOnce());expect(onHead.mock.calls[0]![0].saved.result.metrics.projectIrr.value).toBe('12.3');expect(onHead.mock.calls[0]![0].saved).not.toHaveProperty('readToken');
 finish({draft:{projectId:id,revision:1,savedAt:'2026-10-27',content:content()},saved:null});await opening;
 for(const bad of [{...display,saved:{...display.saved,inputFingerprint:'b'.repeat(64)}},{...display,saved:{...display.saved,matchesInput:false}},{...display,unknown:1}]){
  await expect(createProjectCouplingPort(vi.fn(async()=>bad)).openSummary!(id)).rejects.toThrow();
 }
});
