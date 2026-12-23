// Isolated, read-only evaluation publisher. No credentials or raw telemetry at rest.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {desktop}=require('./mirror.cjs');
const origin='https://staging.example.com';
const now=()=>Math.floor(Date.now()/1000);
async function main(dir){
 const config=JSON.parse(fs.readFileSync(path.join(dir,'consent.json'),'utf8'));
 assert.deepStrictEqual(config,{enabled:true,scope:'energy-lab:4:13:智造一厂',until:config.until});
 assert(Number.isSafeInteger(config.until)&&config.until>now()&&config.until<=now()+86400);
 const project=desktop(path.join(dir,'desk'));
 const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
 const publicHex=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('hex');
 const file=path.join(dir,'device-public.json');
 const audit=(event,data={})=>fs.appendFileSync(path.join(dir,'sync.jsonl'),JSON.stringify({at:now(),event,...data})+'\n');
 let seq=0,frames=[],stopped=false,authorized=false;
 const allowed=()=>now()<config.until&&!fs.existsSync(path.join(dir,'stop'))&&
    JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir,'consent.json'),'utf8')))===JSON.stringify(config);
 async function send(revision,record){
    if(!allowed())throw Error();
    const packet=JSON.stringify({at:now(),revision,record});
    const signature=crypto.sign(null,Buffer.from('yhc-sim-energy-v25\n'+packet),privateKey).toString('hex');
    const res=await fetch(origin+'/api/v2/account/web-login/mini/choice',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(7500),headers:{'content-type':'application/json'},body:JSON.stringify({packet,signature,action:'mirror'})});
    if(!res.ok){audit('denied',{status:res.status});if(res.status===403)stopped=true;throw Error()}
    return res.json();
 }
 // A fresh public key has to be enrolled for this session before one byte of data is sent.
 frames=project.update([]);
 fs.writeFileSync(file,JSON.stringify({publicHex,until:config.until,pid:process.pid}),{flag:'wx'});
 audit('ready');
 let delay=1000,prev='';
 while(allowed()&&!stopped){
   let phase='waiting';
   try{
     if(!fs.existsSync(path.join(dir,'approved'))) {await new Promise(r=>setTimeout(r,1500));continue}
     phase='state';
     const current=await send(0,null);
     if(current.state==='off'){
        frames=[];authorized=false;seq=0;phase='disabled';delay=10000;
     }else{
        assert(current.state==='enabled'&&Number.isSafeInteger(current.revision));
        if(authorized!==current.revision){frames=[];seq=current.last;authorized=current.revision}
        phase='acquisition';frames=project.update(frames).filter(f=>f.at>=current.since);
        const end=frames.at(-1)?.at||0;
        delay=1000*Math.max(2,Math.min(10,end+11-now()));
        if(frames.length>1&&end>Math.max(seq,current.last)){
          phase='projection';
          const data=project.project(frames);
          const encoded=JSON.stringify(data);
          phase='push';
          const result=await send(current.revision,data);
          if(result.state!=='stored'||result.last!==end)throw Error();
          seq=end;
          audit('stored',{start:data.start,end,samples:frames.length,products:data.products.map(x=>x.missing?null:[x.quantity,x.intensity]),grid:data.grid,
            carbon:data.carbon,digest:crypto.createHash('sha256').update(encoded).digest('hex')});
        }
        phase='enabled';
     }
   }catch{delay=10000;frames=[]}
   if(phase!==prev){audit(phase);prev=phase}
   await new Promise(r=>setTimeout(r,delay));
 }
 audit('stopped');
}
if(require.main===module){
 if(process.argv[2]!=='--enable-staging-simulation')throw Error('Explicit simulation opt-in required');
 main(path.resolve(process.argv[3])).catch(()=>{console.error('Scope unavailable. Not syncing.');process.exitCode=1});
}
