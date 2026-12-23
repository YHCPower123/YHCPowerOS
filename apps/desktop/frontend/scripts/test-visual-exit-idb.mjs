// Real IndexedDB in a fresh headless test profile, never a product/session.
import assert from 'node:assert/strict';
import {readFile,mkdtemp} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import ts from 'typescript';
const root=fileURLToPath(new URL('../',import.meta.url));
const source=await readFile(join(root,'src/infrastructure/projectVisuals.ts'),'utf8');
const module=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const exitSource=await readFile(join(root,'public/visual-v62/site-exit-save.js'),'utf8');
const checks=async()=>{
 const expect=(v,why)=>{if(!v)throw Error(why);};
 const api=await import('/projectVisuals.js'),scope='account:synthetic:project:exit-cas';
 const {acquireExitLease}=await import('/site-exit-save.js');
 const release=await acquireExitLease(scope);let locked=false;
 try{await acquireExitLease(scope);}catch(e){locked=String(e).includes('ALREADY_OPEN');}
 expect(locked,'another editor acquired shared draft write access');await release();
 const again=await acquireExitLease(scope);await again();
 const design=name=>({version:1,draft:{schema:'yhc.site.canvas.v1',name},capacity:{pvKw:null,moduleCount:0,qualified:false}});
 const empty=await api.readSiteDesignVersioned(scope);expect(!empty.design&&empty.revision===null,'empty state');
 const first=await api.saveSiteDesignIfCurrent(scope,design('first'),null);
 let rejected=false;try{await api.saveSiteDesignIfCurrent(scope,design('stale'),null);}catch(e){rejected=String(e).includes('CONFLICT');}
 expect(rejected&&(await api.readSiteDesign(scope)).draft.name==='first','stale version overwritten');
 const results=await Promise.allSettled([api.saveSiteDesignIfCurrent(scope,design('one'),first),api.saveSiteDesignIfCurrent(scope,design('two'),first)]);
 expect(results.filter(x=>x.status==='fulfilled').length===1,'concurrent CAS accepted twice');
 const before=await api.readSiteDesignVersioned(scope);let current=true;const original=IDBObjectStore.prototype.get;
 IDBObjectStore.prototype.get=function(key){const request=original.call(this,key);if(String(key).startsWith('@yhc-site-revision:'))request.addEventListener('success',()=>{current=false;},{once:true});return request;};
 let stale=false;try{await api.saveSiteDesignIfCurrent(scope,design('retired'),before.revision,()=>current);}catch(e){stale=String(e).includes('STALE');}
 finally{IDBObjectStore.prototype.get=original;}
 const after=await api.readSiteDesignVersioned(scope);
 expect(stale&&after.revision===before.revision&&JSON.stringify(after.design)===JSON.stringify(before.design),'retired account wrote after asynchronous get');
 await api.saveSiteDesign(scope,design('ordinary writer'));
 expect((await api.readSiteDesignVersioned(scope)).revision!==before.revision,'ordinary writer did not advance CAS token');
 return {ok:true,checks:6,realIndexedDB:true,realWebLocks:true,nonceOnlyCsp:true,actualWindowsProduct:false};
};
let report;const outcome=new Promise(resolve=>report=resolve),errors=[];
const server=createServer(async(req,res)=>{try{
 if(req.url==='/result'&&req.method==='POST'){let text='';for await(const chunk of req){text+=chunk;if(text.length>8192)throw Error('bound');}report(JSON.parse(text));res.end('ok');return;}
 if(req.url==='/projectVisuals.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(module);return;}
 if(req.url==='/site-exit-save.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(exitSource);return;}
 if(req.url==='/favicon.ico'){res.writeHead(204).end();return;}
 if(req.url!=='/')throw Error('unexpected source');
 const code=`(${checks})().then(r=>fetch('/result',{method:'POST',body:JSON.stringify(r)})).catch(e=>fetch('/result',{method:'POST',body:JSON.stringify({ok:false,error:String(e)})}));`;
 res.writeHead(200,{'content-type':'text/html','Content-Security-Policy':"default-src 'none'; script-src 'nonce-synthetic-exit-test'; connect-src 'self'"}).end('<!doctype html><script nonce="synthetic-exit-test">'+code+'</script>');
 }catch(e){errors.push(String(e));res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile=await mkdtemp(join(tmpdir(),'yhc-exit-idb-test-'));
const browser=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);assert(browser,'existing browser required');
const child=spawn(browser,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',`--user-data-dir=${profile}`,`http://127.0.0.1:${server.address().port}`],{stdio:'ignore',windowsHide:true});
child.on('error',e=>report({ok:false,error:String(e)}));const timer=setTimeout(()=>report({ok:false,error:'bounded timeout'}),30000);
try{const result=await outcome;console.log(JSON.stringify(result));assert.equal(result.ok,true);assert.deepEqual(errors,[]);}
finally{clearTimeout(timer);child.kill();server.closeAllConnections();server.close();}
