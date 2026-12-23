const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const root=process.env.WX_CHECK_PROJECT||path.join(__dirname,'..');
const source=path.join(root,'src');
let def;
global.Page=x=>def=x;
global.getApp=()=>({miniEntryEnabled:true});
require(path.join(source,'pages/workspace/index.js'));
const account=def;
require(path.join(source,'pages/messages/index.js'));
const inbox=def;
function start(state='account'){
 const calls=[],routes=[];
 const row={kind:'account',title:'合成到账',at:1000};
 const data={rows:[row],channels:{account:'mini',project:'mini',article:'mini',alarm:'mini'},topics:{}};
 global.wx={login:o=>o.success({code:'fake'}),request:o=>{calls.push(o);assert.ok(o.url.endsWith('/messages'));assert.deepEqual(o.data,{code:'fake'});o.success({statusCode:200,data})},
   navigateTo:o=>routes.push(o.url)};
 const p={...account,data:{...structuredClone(account.data),scanState:state,nickname:'模拟'},setData(d){Object.assign(this.data,d)}};
 return {p,calls,routes,data};
}
test('authenticated workspace renders every category without waiting for a second route',()=>{
 for(const state of ['account','confirmed']){
   const {p,calls,routes}=start(state);
   p.toMessages();p.toMessages();
   assert.deepEqual(routes,[]);
   assert.equal(p.data.inboxOpen,true);assert.equal(p.data.accounts.length,4);
   assert.equal(calls.length,1);
   p.choose({currentTarget:{dataset:{type:'alarm'}}});
   assert.deepEqual(p.data.rows,[]);
   p.bindService();assert.deepEqual(routes,['/pages/notification/index?action=follow']);
   p.onHide();assert.equal(p.data.accounts.length,0);
   p.onShow();assert.equal(calls.length,2);
   p.exitInbox();assert.equal(p.data.inboxOpen,false);
   assert.equal(p.data.scanState,state);assert.equal(p.data.nickname,'模拟');
   assert.deepEqual(p.data.rows,[]);assert.deepEqual(p.data.accounts,[]);
   p.onShow();assert.equal(calls.length,2);
 }
});
test('disabled entry, guest, pending phone action and stale response never grant or navigate',()=>{
 for(const state of ['new','register','home','checking','error','account']){
  const {p,routes,calls}=start(state);p.data.busy=state==='account';p.toMessages();
  assert.deepEqual(routes,[]);assert.equal(calls.length,0);
 }
 const {p,calls}=start();
 let late;
 wx.request=o=>{late=o.success};
 p.toMessages();assert.ok(p.data.inboxOpen);
 p.exitInbox();late({statusCode:200,data:{rows:[],serviceBound:true}});
 assert.deepEqual(p.data.accounts,[]);assert.equal(p.data.bound,false);assert.equal(calls.length,0);
});
test('failure or timeout leaves the title, manual refresh and return available with no automatic retries',()=>{
 const {p,calls}=start();const timers=new Map();const st=global.setTimeout,ct=global.clearTimeout;
 let late;
 try{
  global.setTimeout=(fn,ms)=>{assert.ok(ms>=1000&&ms<=22000);timers.set(fn,ms);return fn};
  global.clearTimeout=id=>timers.delete(id);
  wx.login=o=>{late=o.success};
  p.toMessages();assert.equal(p.data.busy,true);assert.equal(timers.size,1);
  for(const f of [...timers.keys()])f();
  assert.equal(p.data.busy,false);assert.match(p.data.hint,/超时/);
  late({code:'fake'});assert.equal(calls.length,0);
  wx.login=o=>o.fail();p.refreshInbox();
  assert.equal(p.data.busy,false);assert.match(p.data.hint,/刷新/);assert.equal(timers.size,0);
  p.choose({currentTarget:{dataset:{type:'alarm'}}});assert.match(p.data.hint,/刷新/);
  p.exitInbox();assert.equal(p.data.inboxOpen,false);
 }finally{global.setTimeout=st;global.clearTimeout=ct}
});
test('legacy deep link and workspace use one view and one set of delivery actions',()=>{
 const html=name=>fs.readFileSync(path.join(source,'pages',name,'index.wxml'),'utf8');
 assert.match(html('workspace'),/inboxOpen/);assert.match(html('workspace'),/返回账号/);
 assert.match(html('workspace'),/include src="..\/messages\/index.wxml"/);
 assert.match(html('messages'),/允许微信通知/);
 for(const fn of ['load','allow','select','bindService','display'])assert.equal(account[fn],inbox[fn]);
});
