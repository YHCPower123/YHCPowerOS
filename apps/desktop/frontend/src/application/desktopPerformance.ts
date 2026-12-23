/** Opt-in local diagnostics. Fixed categories and numbers only; no project data. */
const phases=['projectOpen','projectHead','projectInput','projectFirstScreen','projectOpeningReady','projectClickToFirstScreen','projectClickToAllReports','projectChartsReady','projectPartitionDecode','projectPartitionRestore','projectAnalysis','projectFinance','projectAllReports','projectSave','projectEditToMetrics','projectEditToComplete','prepareBasics','prepareCatalog','prepareModels','prepareWeather','prepareReferences','prepareProducts','prepareScenes','prepareDefaults','nativeProject','nativeWeather','nativeWind','nativeDefaults','nativeCatalog','nativeSpot','nativeProducts','nativeScenes','nativeLoad','nativeResident','nativeFormal','nativeOptimization','nativeOther'] as const;
export type DesktopTimingPhase=typeof phases[number];
export interface DesktopTimingEvent {phase:DesktopTimingPhase;startMs:number;durationMs:number;ok:boolean}
type Sink=(events:DesktopTimingEvent[]|null)=>Promise<boolean>;
const noop=(_ok=true)=>{};
export function createDesktopTimingRecorder(sink:Sink,now=()=>performance.timeOrigin+performance.now()){
 let enabled=false,used=0,scheduled=false;const queue:DesktopTimingEvent[]=[];
 const record=(phase:DesktopTimingPhase,startMs:number,durationMs:number,ok=true)=>{
  if(!enabled||used>=20000||!phases.includes(phase)||!Number.isFinite(startMs)||startMs<0||!Number.isFinite(durationMs)||durationMs<0||durationMs>3600000)return;
  used++;queue.push({phase,startMs,durationMs,ok});if(scheduled)return;scheduled=true;
  queueMicrotask(()=>{scheduled=false;while(queue.length){const batch=queue.splice(0,64);try{void sink(batch).catch(()=>{});}catch{/* diagnostics cannot fail a business operation */}}});
 };
 return {
  async enable(){try{enabled=await sink(null)===true;}catch{enabled=false;}return enabled;},
  record,
  start(phase:DesktopTimingPhase,startedAt?:number){
   if(!enabled)return noop;let start:number;try{start=typeof startedAt==='number'&&Number.isFinite(startedAt)&&startedAt>=0?startedAt:now();}catch{return noop;}let ended=false;
   return(ok=true)=>{if(ended)return;ended=true;try{record(phase,start,now()-start,ok);}catch{/* diagnostics remain optional */}};
  },
 };
}
export function nativeTimingPhase(command:string):DesktopTimingPhase{
 if(command.includes('project')||command==='open_working_draft'||command==='save_working_draft')return 'nativeProject';
 if(command.includes('weather'))return 'nativeWeather';
 if(command.includes('wind'))return 'nativeWind';
 if(command==='execute_coupled_resident')return 'nativeResident';
 if(command==='calculate_formal_simulation')return 'nativeFormal';
 if(command==='execute_coupling_optimization')return 'nativeOptimization';
 if(command.includes('preview_defaults')||command.includes('preset')||command.includes('parameter_suite')||command.includes('financial_capability'))return 'nativeDefaults';
 if(command.includes('spot'))return 'nativeSpot';
 if(command.includes('product'))return 'nativeProducts';
 if(command.includes('scene'))return 'nativeScenes';
 if(command.includes('load'))return 'nativeLoad';
 if(command.includes('catalog'))return 'nativeCatalog';
 return 'nativeOther';
}
export function preparationTimingPhase(name:string):DesktopTimingPhase|null{
 const match=/^coupling\.prepare\.([^.]+)(?:\.|$)/.exec(name);if(!match)return null;
 const names:Record<string,DesktopTimingPhase>={basics:'prepareBasics',catalog:'prepareCatalog',models:'prepareModels',weather:'prepareWeather',references:'prepareReferences',products:'prepareProducts',scenes:'prepareScenes',defaults:'prepareDefaults',suite:'prepareDefaults','financial-rule':'prepareDefaults'};
 return names[match[1]!]??null;
}
let recorder:ReturnType<typeof createDesktopTimingRecorder>|null=null;
export const beginDesktopTiming=(phase:DesktopTimingPhase,startedAt?:number)=>recorder?.start(phase,startedAt)??noop;
/** Each edit owns its presentation intervals. A cancelled generation cannot finish them later. */
export function createResultPresentationTiming(start:(phase:DesktopTimingPhase)=>(ok?:boolean)=>void=beginDesktopTiming){
 const endMetrics=start('projectEditToMetrics'),endComplete=start('projectEditToComplete');let active=true;
 return {metrics(){if(active)endMetrics();},complete(){if(active){endMetrics();endComplete();active=false;}},cancel(){if(active){endMetrics(false);endComplete(false);active=false;}}};
}
export async function enableDesktopTiming(sink:Sink){
 const next=createDesktopTimingRecorder(sink);if(!await next.enable())return;recorder=next;
 try{const observer=new PerformanceObserver(list=>{for(const entry of list.getEntries()){const phase=preparationTimingPhase(entry.name);if(phase)next.record(phase,performance.timeOrigin+entry.startTime,entry.duration);}});observer.observe({type:'measure',buffered:true});}catch{/* native timings still work without PerformanceObserver */}
}
