/** Small local journal only; canonical writes occur solely on controlled exit. */
export function createExitSave({scope,revision=null,draftScope=null,storage=globalThis.localStorage,capture,persist,current=()=>true,status=()=>{}}){
 if(typeof scope!=='string'||!scope||scope.length>2048)throw Error('VISUAL_SCOPE_REQUIRED');
 const key='yhc.site.pending-exit.v1.'+encodeURIComponent(scope),owner=globalThis.crypto.randomUUID();
 let baseline=revision??null,sequence=0,saved=0,durable=true,captured,rawPending=null,pending,recovery=false,invalid=false,conflict=false,journalFailed=false,inflight;
 try{
  rawPending=storage.getItem(key);
  if(rawPending!==null){
   pending=JSON.parse(rawPending);
   if(pending?.format!==1||pending.scope!==scope||!Number.isSafeInteger(pending.sequence)||pending.sequence<1
     ||!(pending.baseRevision===null||typeof pending.baseRevision==='string')||typeof pending.durable!=='boolean')throw Error('VISUAL_PENDING_INVALID');
   sequence=pending.sequence;durable=pending.durable;recovery=true;
  }
 }catch{invalid=true;status('草稿记录暂不可用，请保留此页面核对。');}
 function ownsJournal(){
  if(conflict||invalid)return false;
  try{if(storage.getItem(key)===rawPending)return true;}catch{journalFailed=true;status('暂不能读取本机草稿记录，请保留此页面并重试。');return false;}
  conflict=true;status('另一编辑会话更新了草稿；请保留此页面核对，未覆盖项目。');return false;
 }
 function journal(){
  if(!ownsJournal())return false;
  const value={format:1,scope,baseRevision:baseline,sequence,owner,durable,draftScope};
  try{const raw=JSON.stringify(value);storage.setItem(key,raw);pending=value;rawPending=raw;journalFailed=false;return true;}
  catch{journalFailed=true;status('本机草稿未能留存，请保留此页面并释放存储空间后重试。');return false;}
 }
 function mark({draftSaved=true}={}){
  if(!current())return;
  sequence++;durable=draftSaved;captured=undefined;
  if(recovery){status('发现本机待保存草稿，请先确认恢复。');return;}
  if(journal())status(draftSaved?'修改会自动保存，退出时存入项目。':'设计草稿未完整落盘，请保留此页面并重试退出保存。');
 }
 function recover(){
  if(!current()||invalid||conflict)return false;
  if(!recovery)return true;
  if(pending.baseRevision!==(revision??null)||!pending.durable){
   status('待保存草稿与当前项目不能直接合并；已保留本机内容，请先核对。');return false;
  }
  if(!ownsJournal())return false;
  baseline=pending.baseRevision;draftScope=pending.draftScope??draftScope;recovery=false;
  if(!journal())return false;
  status('已恢复本机待保存修改；退出编辑器时重试保存。');return true;
 }
 async function commit(){
  if(!current()||invalid||conflict)return false;
  if(recovery){status('发现本机待保存草稿，请先确认恢复后再退出。');return false;}
  if(journalFailed&&!journal())return false;
  if(sequence===0)return true;
  if(!ownsJournal())return false;
  // Retry marker cleanup without repeating a successful canonical write.
  if(saved!==sequence){
   const ticket=sequence;status('正在保存设计与成果，请稍候…');
   try{
    const design=captured?.ticket===ticket?captured.design:await capture();if(!current()||!ownsJournal())return false;
    if(sequence===ticket){captured={ticket,design};durable=true;if(!journal())return false;}
    const next=await persist(design,baseline);if(!current())return false;
    baseline=next??null;if(!ownsJournal())return false;saved=ticket;captured=undefined;
    if(sequence!==ticket){journal();status('保存期间又有修改，最新草稿已保留，请再次退出以保存。');return false;}
   }catch(error){const changed=/CONFLICT|409/.test(String(error));if(changed)conflict=true;status(changed?'项目已有另一版本，未覆盖；本机修改继续保留。':'保存未完成，请保留此页面并重试退出。');return false;}
  }
  try{if(!ownsJournal())return false;storage.removeItem(key);rawPending=null;pending=undefined;sequence=saved=0;status('设计与成果已保存。');return true;}
  catch{status('项目已写入，草稿收尾未完成；请重试退出，不会重复保存项目。');return false;}
 }
 return {mark,recover,get editingBlocked(){return recovery||invalid||conflict;},get canKeepPending(){return recovery||invalid||conflict||!journalFailed&&rawPending!==null&&durable&&sequence>0;},get recoveryScope(){return recovery&&pending?.baseRevision===(revision??null)&&pending?.durable?pending.draftScope:undefined;},get recoveryRequired(){return recovery;},get dirty(){return sequence!==0||recovery||invalid||conflict||journalFailed;},
  flush(){if(!inflight)inflight=commit().finally(()=>{inflight=undefined;});return inflight;}};
}

/** An origin-local edit lease guards actual canvas/reference/gallery writes,
 * including initialization, before the iframe becomes interactive. No storage
 * or server write is used to claim an untouched editor.
 */
export async function acquireExitLease(scope,locks=globalThis.navigator?.locks){
 if(!locks)throw Error('VISUAL_EDIT_LOCK_UNAVAILABLE');
 return new Promise((resolve,reject)=>{
  let release,finish;const held=new Promise(done=>release=done),finished=new Promise(done=>finish=done);
  locks.request('yhc-site-edit:'+scope,{ifAvailable:true},async lock=>{
   if(!lock){reject(Error('VISUAL_EDIT_ALREADY_OPEN'));return;}
   resolve(()=>{release();return finished;});await held;
  }).then(finish,error=>{finish();reject(error);});
 });
}
