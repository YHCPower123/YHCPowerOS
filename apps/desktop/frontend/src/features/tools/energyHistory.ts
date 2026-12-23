import {invoke,isTauri} from '@tauri-apps/api/core';
import {mergeInterval,signalWindow,type Signals} from './rollup';
import type {Frame} from './energyLab';
import type {Plant} from './production';
import {gridFactor} from './parkMetrics';
import {addPair,mergeStats,type Stats,type Span} from './historyTotals';

// One origin and local Windows profile. The rolling screen cache is never the retention policy.
const name='yhc.desktop.simulation.lab01.archive.v1';
const stores=['config','readings','hours','packs','meta'];
export type ArchivedPlant={id:number;plant:Plant;grid:number;gas:number;first:number;last:number};
type Packet=Omit<Frame,'production'>&{roll?:Stats;signals?:Signals;version:number;seconds:number;points?:Frame['v'];outputs?:Frame['v']};
const hour=(n:number)=>Math.floor(n/3600);
function request<T>(op:IDBRequest<T>){
 return new Promise<T>((ok,fail)=>{op.onsuccess=()=>ok(op.result);op.onerror=()=>fail(op.error)});
}
let db:Promise<IDBDatabase>|undefined;
function database(){
 if(!db)db=new Promise<IDBDatabase>((ok,fail)=>{
  const op=indexedDB.open(name,2);
  op.onupgradeneeded=event=>{
   op.result.createObjectStore('packs',{keyPath:'hour'});
   op.result.createObjectStore('meta');
   if(event.oldVersion>=1)return;
   const c=op.result.createObjectStore('config',{keyPath:'id',autoIncrement:true});
   c.createIndex('byContent','signature',{unique:true});
   op.result.createObjectStore('readings',{keyPath:'at'});
   op.result.createObjectStore('hours');
  };
  op.onsuccess=()=>{
   const connection=op.result;
   connection.onversionchange=()=>{connection.close();db=undefined};
   connection.onclose=()=>{db=undefined};
   ok(connection);
  };
  op.onerror=()=>{db=undefined;fail(op.error)};
 });
 return db;
}
async function atomic<T>(mode:IDBTransactionMode,fn:(t:IDBTransaction)=>Promise<T>){
 const conn=await database(),tx=conn.transaction(stores,mode,{durability:'strict'});
 const done=new Promise<void>((ok,fail)=>{
  tx.oncomplete=()=>ok();tx.onabort=()=>fail(tx.error??Error('历史读数没有保存完整'));
 });
 try{
  const result=await fn(tx);await done;return result;
 }catch(e){
  try{tx.abort()}catch{/* already closed */}
  await done.catch(()=>{});
  if(tx.error?.name==='QuotaExceededError')throw tx.error;
  throw e;
 }
}
function full(f:Packet,v:ArchivedPlant):Frame{
 if(f.version!==v.id||!f.points||!f.outputs||f.process?.factor!==v.gas)throw Error('读数对应的设置不同');
 return {...f,production:{points:f.points,outputs:f.outputs,plant:v.plant}};
}
function step(a:Packet,b:Packet,v:ArchivedPlant){
 if(a.version!==v.id||b.version!==v.id||a.seconds!==b.seconds)return null;
 if(b.roll)return b.roll.first===a.at&&b.roll.last===b.at?b.roll:null;
 return addPair(full(a,v),full(b,v),b.seconds,v.grid);
}
type Pack={hour:number;first:number;last:number;count:number;size:number;bytes:ArrayBuffer};
type Retention={removed:number;cut:number;rotated:number;blocks:number;size:number;compressed:number};
export type ArchiveStatus=Retention&{first:number|undefined};
const rangeOf=(h:number)=>IDBKeyRange.bound(h*3600,(h+1)*3600,false,true);
async function retention(tx:IDBTransaction):Promise<Retention>{
 return await request(tx.objectStore('meta').get('retention'))??
  {removed:0,cut:0,rotated:-1,blocks:0,size:0,compressed:0};
}
async function inflate(bytes:ArrayBuffer){
 return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
async function unpack(p:Pack):Promise<Packet[]>{
 const rows:Packet[]=JSON.parse(await inflate(p.bytes));
 if(!rows.length||rows.length!==p.count||rows[0]!.at!==p.first||rows[rows.length-1]!.at!==p.last||
    rows.some((f,i)=>hour(f.at)!==p.hour||(i>0&&f.at<=rows[i-1]!.at)))throw Error('历史读数文件已损坏');
 return rows;
}
// Encode outside the transaction. Append-only, closed hours cannot receive new rows.
// A concurrent seal or rotation invalidates the compare-and-swap.
let sealedUntil:number|undefined;
async function seal(latest:number){
 if(sealedUntil===hour(latest))return;
 if(typeof CompressionStream==='undefined'||typeof DecompressionStream==='undefined')return;
 const packets=await atomic('readonly',async tx=>{
  const raw=tx.objectStore('readings');
  const first=(await request(raw.openKeyCursor()))?.key,last=(await request(raw.openKeyCursor(null,'prev')))?.key;
  if(typeof first!=='number'||typeof last!=='number'||hour(first)>=hour(last))return;
  return request(raw.getAll(rangeOf(hour(first)))) as Promise<Packet[]>;
 });
 if(!packets?.length){sealedUntil=hour(latest);return}
 const first=packets[0]!.at,last=packets[packets.length-1]!.at,h=hour(first);
 const text=JSON.stringify(packets),plain=new Blob([text]);
 const bytes=await new Response(plain.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
 if(await inflate(bytes)!==text)throw Error('新读数保存失败');
 await atomic('readwrite',async tx=>{
  const raw=tx.objectStore('readings'),r=rangeOf(h);
  if(await request(raw.count(r))!==packets.length||(await request(raw.openKeyCursor(r)))?.key!==first)return;
  const pack:Pack={hour:h,first,last,count:packets.length,size:plain.size,bytes};
  const m=await retention(tx);
  await request(tx.objectStore('packs').add(pack));
  await request(raw.delete(r));
  m.blocks++;m.size+=plain.size;m.compressed+=bytes.byteLength;
  await request(tx.objectStore('meta').put(m,'retention'));
 });
}

// Soft pressure rotates at most one completed hour per new sample-hour. This avoids
// repeated eviction on stale OS/quota estimates. A real quota error may force another turn.
// Rotation is in the SAME transaction as the new sample. A failed retry cannot lose history.
async function rotate(tx:IDBTransaction,last:number,forced:boolean){
 const m=await retention(tx);
 if(!forced&&m.rotated>=hour(last))return;
 const raw=tx.objectStore('readings'),packs=tx.objectStore('packs'),config=tx.objectStore('config');
 const sums=tx.objectStore('hours');
 const p:Pack|undefined=(await request(packs.openCursor()))?.value;
 const key=Number((await request(raw.openKeyCursor()))?.key);
 const h=Math.min(hour(key),p?.hour??Infinity);
 if(!Number.isFinite(h)||h>hour(last))throw Error('历史读数的时间异常');
 if(h===hour(last)&&!forced)return;
 const configs:ArchivedPlant[]=await request(config.getAll());
 for(const v of configs)await request(sums.delete([v.id,h]));
 if(p&&p.hour===h){
  await request(packs.delete(h));
  m.removed+=p.count;m.blocks--;m.size-=p.size;m.compressed-=p.bytes.byteLength;m.cut=(h+1)*3600;
 }else if(h<hour(last)){
  const r=rangeOf(h);
  m.removed+=await request(raw.count(r));m.cut=(h+1)*3600;
  await request(raw.delete(r));
 }else{
  // Only the active hour remains. Keep at least a pair of readings. Rebuild that hour
  // so the first surviving counter has no contribution from its evicted predecessor.
  const rows:Packet[]=await request(raw.getAll(rangeOf(h)));
  if(rows.length<=2)throw Error('电脑空间不足，无法继续保存读数');
  const drop=Math.min(60,Math.ceil(rows.length/10),rows.length-2);
  m.cut=rows[drop]!.at;m.removed+=drop;
  await request(raw.delete(IDBKeyRange.upperBound(m.cut,true)));
  const totals=new Map<number,Stats>();
  for(let i=drop+1;i<rows.length;i++){
   const a=rows[i-1]!,b=rows[i]!,v=configs.find(x=>x.id===b.version);
   if(!v)continue;
   const delta=step(a,b,v),old=totals.get(v.id);
   if(delta)totals.set(v.id,old?mergeStats(old,delta):delta);
  }
  for(const [id,stats] of totals)await request(sums.put(stats,[id,h]));
 }
 m.rotated=hour(last);
 await request(tx.objectStore('meta').put(m,'retention'));
}
let checkAt=0;
async function lowSpace(){
 if(Date.now()<checkAt)return false;
 checkAt=Date.now()+60000;
 try{
  const {quota,usage}=await navigator.storage.estimate();
  if(quota&&usage&&quota-usage<Math.min(quota*.01,64*1024**2))return true;
 }catch{/* Estimates are advisory. Never trim on unknown errors. */}
 try{
  if(isTauri())return (await invoke<boolean>('energy_lab_low_space'))===true;
 }catch{/* Old clients still have quota-triggered rotation. */}
 return false;
}
// Serialize writers, including backfill of the previous version's small cache.
// A sample, its configuration and the contribution of the preceding interval commit together.
async function append(frames:Frame[],seconds:number,backfill:boolean,low:boolean,forced:boolean){
 if(!frames.length)return;
 return atomic('readwrite',async tx=>{
  const raw=tx.objectStore('readings'),versions=tx.objectStore('config'),sums=tx.objectStore('hours');
  let previous:Packet|undefined=(await request(raw.openCursor(null,'prev')))?.value;
  const latest=previous?.at;
  for(const f of frames){
   if(previous&&f.at<=previous.at){
    if(backfill)continue;
    throw Error('采集时间重复或倒退');
   }
   const {production,...reading}=f;
   const next:Packet={...reading,seconds:f.jointSeconds??seconds,version:0};
   const width=next.archiveSeconds??1;
   let extend=false;
   if(production&&f.process){
    const signature=JSON.stringify([production.plant,f.process.factor,gridFactor,...(f.mapping?[f.mapping]:[])]);
    let v:ArchivedPlant|undefined=await request(versions.index('byContent').get(signature));
    if(!v){
     const item={signature,first:f.at,last:f.at,plant:production.plant,grid:gridFactor,gas:f.process.factor};
     const id=Number(await request(versions.add(item)));
     v={id,...item};
    }else{v.last=f.at;await request(versions.put(v))}
    next.version=v.id;next.outputs=production.outputs;next.points=production.points;
    if(previous){
     const contribution=step(previous,next,v);
     if(contribution){
      if(width>1){
       next.roll=mergeInterval(previous.archiveSeconds===width?previous.roll:undefined,contribution,width);
       extend=next.roll!==contribution;
      }
      const key=[v.id,hour(previous.at)];
      const old:Stats|undefined=await request(sums.get(key));
      await request(sums.put(old?mergeStats(old,contribution):contribution,key));
     }
    }
   }
   // Only the open interval is replaced in this transaction. Keep a boundary
   // sample, never replace a different version or the far side of a gap.
   if(previous&&width>1){
    const hasProcess=!!next.version;
    const compatible=!hasProcess&&!previous.version&&previous.seconds===next.seconds&&
      previous.session===next.session&&!next.gap&&next.mapping===previous.mapping&&next.at-previous.at<=next.seconds+2;
    if(compatible&&previous.signals&&previous.archiveSeconds===width){
     const bucket=Math.floor(previous.at/width);
     extend=Math.floor(previous.signals.start/width)===bucket&&Math.floor((next.at-1)/width)===bucket;
    }
    if(compatible||next.roll)next.signals=signalWindow(previous,next,extend?previous.signals:undefined);
    if(extend)await request(raw.delete(previous.at));
   }
   await request(raw.add(next));previous=next;
  }
  if(low&&previous&&latest!==undefined&&previous.at>latest)await rotate(tx,previous.at,forced);
 });
}
export async function archiveFrames(frames:Frame[],seconds:number,backfill=false){
 if(!frames.length)return;
 const low=await lowSpace();
 try{
  await append(frames,seconds,backfill,low,false);
 }catch(error){
  if(!(error instanceof DOMException&&error.name==='QuotaExceededError'))throw error;
  await append(frames,seconds,backfill,true,true);
 }
 // If compression is unavailable or fails, the verified raw rows remain readable.
 try{await seal(frames[frames.length-1]!.at)}catch{/* retry the oldest unsealed hour on the next append */}
}
export async function archiveCatalog(){
 return atomic('readonly',async tx=>{
  const items:ArchivedPlant[]=await request(tx.objectStore('config').getAll());
  const m=await retention(tx),firstPack:Pack|undefined=(await request(tx.objectStore('packs').openCursor()))?.value;
  const raw=tx.objectStore('readings');
  const rawKey=(await request(raw.openKeyCursor()))?.key;
  const head:Packet|undefined=(await request(raw.openCursor(null,'prev')))?.value;
  const recent=head&&{last:head.at,first:head.signals?.start??head.at,frames:head.signals?.frames??1,width:head.archiveSeconds??1};
  const first=firstPack?.first??(typeof rawKey==='number'?rawKey:undefined);
  const versions=items.filter(v=>v.last>=m.cut).map(v=>({...v,first:Math.max(v.first,first??0)})).sort((a,b)=>b.last-a.last);
  return {versions,recent,status:{...m,first}};
 });
}
type Edge={first:number;last:number;raw:Packet[];packs:Pack[]};
// The cut is frozen when the report opens. Whole hours read only the additive index.
// Snapshot boundary bytes in the same transaction, then decompress outside IndexedDB.
export async function archiveTotals(v:ArchivedPlant,span:Span){
 const start=Math.max(span.start,v.first),end=Math.min(span.end,v.last);
 if(start>=end)return null;
 const parts=await atomic('readonly',async tx=>{
  const raw=tx.objectStore('readings'),sums=tx.objectStore('hours'),packs=tx.objectStore('packs');
  const items:(Stats|Edge)[]=[];
  const lo=hour(start),hi=hour(end-1);
  for(let h=lo;h<=hi;h+=720){
   const range=IDBKeyRange.bound([v.id,h],[v.id,Math.min(hi,h+719)]);
   const list:Stats[]=await request(sums.getAll(range));
   let whole:Stats|null=null;
   for(const block of list){
    if(block.last<=start||block.first>=end)continue;
    if(block.first>=start&&block.last<=end){whole=whole?mergeStats(whole,block):block;continue}
    if(whole){items.push(whole);whole=null}
    const first=Math.max(block.first,start),last=Math.min(block.last,end);
    items.push({first,last,raw:await request(raw.getAll(IDBKeyRange.bound(first,last))),
      packs:await request(packs.getAll(IDBKeyRange.bound(hour(first),hour(last))))});
   }
   if(whole)items.push(whole);
  }
  return {items,cut:(await retention(tx)).cut};
 });
 let total:Stats|null=null;
 const include=(s:Stats)=>{total=total?mergeStats(total,s):s};
 for(const block of parts.items){
  if(!('raw' in block)){include(block);continue}
  const edges=block.raw;
  for(const p of block.packs){
   const rows=await unpack(p);
   for(const row of rows)if(row.at>=block.first&&row.at<=block.last)edges.push(row);
  }
  edges.sort((a,b)=>a.at-b.at);
  for(let i=1;i<edges.length;i++){
   const item=step(edges[i-1]!,edges[i]!,v);
   if(item)include(item);
  }
 }
 return {total:total as Stats|null,cut:parts.cut};
}
