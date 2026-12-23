const test=require('node:test'),assert=require('node:assert/strict');
let page;
global.Page=p=>page=p;
global.getApp=()=>({origin:'https://staging.example.com',miniEntryEnabled:true,energyAlarmEnabled:false});
require('../src/pages/workspace/index.js');
function open(state){
 const calls=[];
 const p={...page,data:structuredClone(page.data),setData(d){Object.assign(this.data,d)}};
 global.wx={
   login:({success})=>success({code:'test'}),
   request:({url,data,success})=>{
     assert.equal(url,'https://staging.example.com/api/v2/account/web-login/mini/authorize');
     assert.deepEqual(Object.keys(data).sort(),data.action==='register'?['action','code','nickname','scene']:['action','code','scene']);
     calls.push(data.action);
     success({statusCode:200,data:{state:data.action==='identify'?state:'confirmed'}});
   },
   requestSubscribeMessage(){assert.fail('login never asks for subscriptions')}
 };
 p.onLoad({scene:'b'.repeat(32)});
 return {p,calls};
}
for(const [state,op] of [['known','confirm'],['register','register']]){
 test(state+' requires explicit tap; no follow, no forced subscription, no second submit',()=>{
   const {p,calls}=open(state);
   assert.deepEqual(calls,['identify']);assert.equal(p.data.url,'');
   if(op==='register'){p.approve();assert.deepEqual(calls,['identify']);p.nicknameInput({detail:{value:'昵称'}})}
   p.approve();p.approve();
   assert.deepEqual(calls,['identify',op]);assert.equal(p.data.scanState,'confirmed');
 });
}
test('unknown scope, conflicting identity and expired code do not proceed',()=>{
 for(const s of ['unavailable','expired','linked-elsewhere']){
   const {p,calls}=open(s);p.approve();
   assert.deepEqual(calls,['identify']);assert.equal(p.data.url,'');
 }
});
