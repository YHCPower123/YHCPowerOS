// Read-only adapter for one identified local synthetic commissioning scope.
// Never consume or acknowledge the desktop queue. No device addresses leave this module.
'use strict';
const path=require('node:path'), fs=require('node:fs'), crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const PLAN=13, VER=4, STEP=10, INTERVALS=24;
function approved(text,hash){
 assert.equal(crypto.createHash('sha256').update(text).digest('hex'),hash,'unapproved simulation configuration');
 return JSON.parse(text);
}
function append(old,frame){
 if(!frame)return [];
 const prior=old.at(-1);
 if(prior&&frame.at<=prior.at)return old;
 if(!prior||frame.gap||frame.at-prior.at!==STEP||frame.session!==prior.session)return [frame];
 return old.concat(frame).slice(-INTERVALS-1);
}
function combine(devices,rows,at){
 const vector=[],counters=[];
 const byDevice=new Map(rows.filter(r=>r.at===at&&r.code==='ok').map(r=>[r.device,r.body]));
 for(const d of devices){
   const values=JSON.parse(byDevice.get(d.id)||'null');
   assert.ok(Array.isArray(values)&&values.length===d.points.length&&values.every(Number.isFinite),'missing sample');
   // Exact order and scaling of this plan pinned below; values are already in engineering units.
   d.points.forEach((p,i)=>{
     if(d.productionSource)counters.push({id:p.id,device:d.id,kind:d.kind,field:p.key,unit:p.unit,value:values[i]});
     else vector.push(values[i]);
   });
 }
 assert.ok(vector.length===27&&counters.length===14&&vector.every((v,i)=>Math.abs(v)<2147484&&(i===6||v>=0)&&(i!==7||v<=100))&&counters.every(x=>x.value>=0&&x.value<=Number.MAX_SAFE_INTEGER),'incomplete frame');
 return {vector,counters};
}
function read(){
 const file=path.join(process.env.LOCALAPPDATA,'YHCPowerOS','EnergyLabV1','67c23b7793db75c7b745f907fa42a8e6','queue.sqlite3');
 assert.equal(fs.realpathSync.native(file).toLowerCase(),file.toLowerCase());
 const db=new DatabaseSync(file,{readOnly:true,timeout:300,allowExtension:false});
 try{
   db.exec('PRAGMA query_only=ON; BEGIN');
   const ctl=db.prepare('SELECT desired,version,status,heartbeat,last FROM control WHERE id=1').get();
   const now=Math.floor(Date.now()/1000);
   assert.ok(ctl&&ctl.desired===1&&ctl.status==='live'&&ctl.version===VER&&Math.abs(ctl.heartbeat-now)<=15&&Math.abs(ctl.last-now)<=25,'collector not ready');
   const cfg=approved(db.prepare('SELECT config FROM versions WHERE id=?').get(VER).config,'51f85a8758a5e9b83781ead5044adb8d48496099c3179f7195e4750b524cfb23');
   const plan=db.prepare('SELECT id,config FROM feed_plans ORDER BY id DESC LIMIT 1').get();
   assert.equal(plan.id,PLAN);
   const ds=approved(plan.config,'2c134c046f721a4ea0dd163590edf337def88e61a3cfd2f5e3510e2515fb5d1e')
      .filter(d=>d.parkSource||d.productionSource).sort((a,b)=>a.kind-b.kind);
   const packets=db.prepare("SELECT device,at,code,body FROM feed_packets WHERE plan=? AND at BETWEEN ? AND ?").all(PLAN,ctl.last-30,ctl.last);
   const query=db.prepare("SELECT slot,width,session,gaps,at FROM point_bins WHERE plan=? AND point=? AND slot>=? ORDER BY slot");
   const histories=ds.flatMap(d=>d.points.map(p=>query.all(PLAN,p.id,ctl.last-100)));
   return {packets,ds,cfg,histories,last:ctl.last};
 } finally {db.close()}
}
function desktop(build){
 const lib=name=>require(path.join(build,name+'.js'));
 const {measuredProcess,defaultGas,industry}=lib('industry');
 const {takeProduction}=lib('production');
 const {createFootprintReport,atTime}=lib('footprintReport');
 const {overview}=lib('parkAnalysis');
 function update(prev,snap=read()){
   const {packets,ds,cfg,histories,last}=snap;
   let frames=prev;
   for(let at=last-30;at<=last;at+=STEP){
     if(at<=(frames.at(-1)?.at??0))continue;
     try{
       const bins=histories.map(a=>a.find(x=>x.slot<=at&&x.slot+x.width>at));
       const session=bins[0].session;
       assert.ok(session&&bins.every(x=>x&&x.session===session&&x.at>=at));
       const gap=histories.some(a=>a.some(x=>x.slot<=at&&x.slot+x.width>at-STEP&&(x.gaps||x.session!==session)));
       const {vector,counters}=combine(ds,packets,at);
       const f={at,session,v:vector.slice(0,18),mapping:'park:'+PLAN,jointSeconds:STEP,gap};
       f.process=measuredProcess(f,vector,cfg.gasFactor??defaultGas);
       f.production=takeProduction(f,cfg.production,counters);
       assert.equal(f.production.plant.name,'智造一厂');
       frames=append(frames,f);
     }catch(err){frames=[];if(at===last)throw err}
   }
   return frames;
 }
 function project(frames){
   assert.ok(frames.length>=2&&frames.length<=INTERVALS+1);
   const head=frames[0],last=frames.at(-1),plant=last.production.plant;
   assert.ok(frames.every((f,i)=>f.session===head.session&&f.at===head.at+i*STEP&&(!i||!f.gap)));
   const {grid,gas,total,direct,gridKwh,factor,gridFactor}=industry(frames);
   const metrics=[s=>overview(s).window.consumed,s=>s.at(-1).v[13]-s[0].v[13],s=>industry(s).steam/1000,s=>overview(s).window.pv]
      .map(calc=>({total:calc(frames),values:frames.slice(1).map((_,i)=>calc(frames.slice(i,i+2)))}));
   const products=plant.products.map(p=>{
     try{
       const r=createFootprintReport(frames,plant.name,p.name,STEP);
       const {product,unit,quantity,intensity,total,period,comparison,finding,scope,note,sections}=r;
       const parts=r.parts.map(({kg,each,percent})=>({kg,each,percent}));
       return {product,unit,quantity,intensity,total,period,comparison,finding,scope,note,sections,parts};
     }catch{return {product:p.name,missing:true}}
   });
   assert.ok([grid,gas,total,direct,gridKwh,factor,gridFactor,...metrics.flatMap(x=>[x.total,...x.values])].every(v=>Number.isFinite(v)&&v>=0),'unavailable metric');
   return {start:head.at,end:last.at,period:atTime(head.at)+' 至 '+atTime(last.at),company:plant.name,
     grid:gridKwh,gas,scope1:direct,scope2:grid,carbon:total,factor,gridFactor,metrics,products};
 }
 return {update,project};
}
module.exports={read,combine,append,desktop};
