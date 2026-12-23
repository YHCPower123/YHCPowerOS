const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
let page;
global.getApp=()=>({miniEntryEnabled:true,trial:true});
global.Page=p=>page=p;
require('../src/pages/workspace/index');
const fixture=()=>{
 if(process.env.MINI_TEST_DATA)return JSON.parse(fs.readFileSync(process.env.MINI_TEST_DATA,'utf8'));
 const x=structuredClone(require('../src/lib/demo-carbon')[0]);
 return {...x,start:1000,end:1240,gridFactor:.5,factor:2};
};
function mount(){
 const calls=[];
 global.wx={login:o=>o.success({code:'test'}),request:o=>calls.push(o),showModal:o=>o.success({confirm:true})};
 const p={...page,data:{...structuredClone(page.data),scanState:'account'},setData(d){Object.assign(this.data,d)}};
 return {p,calls,open:key=>p.openModule({currentTarget:{dataset:{key}}})};
}
test('registered trial obtains one authenticated record across three modules, clears on background',()=>{
 const {p,calls,open}=mount();
 const record=fixture();
 open('park');assert.equal(p.data.model,null);
 assert.deepEqual(calls[0].data,{code:'test',action:'energy'});
 calls[0].success({statusCode:200,data:{now:record.end+1,state:'live',revision:1,record}});
 try{
   assert.equal(p.data.model.company,record.company);
   assert.equal(p.data.model.bars.length,record.metrics[0].values.length);
   open('foot');p.pickProduct({currentTarget:{dataset:{index:'1'}}});
   assert.equal(p.data.model.stage.length,5);
   assert.equal(+p.data.model.intensity,+record.products[1].intensity.toFixed(6));
   open('report');assert.equal(p.data.model.reportPeriod,record.products[1].period);
   assert.equal(calls.length,1);p.toggleStage({currentTarget:{dataset:{index:2}}});
 }finally{p.onHide()}
 assert.equal(p.data.model,null);
 p.onShow();assert.equal(calls.length,2);p.goHome();
 calls[1].success({statusCode:200,data:{state:'live',record}});assert.equal(p.data.model,null);
});
test('unknown, disabled, expired, failed do not fall through to a sample',()=>{
 for(const state of ['off','unlinked','waiting','bad','offline']){
   const {p,calls,open}=mount();open('report');
   calls[0].success({statusCode:state==='offline'?503:200,data:{state,revision:1}});
   assert.equal(p.data.model,null);
   p.onUnload();
 }
});
test('withdrawal changes one revision, no cached fallback',()=>{
 const {p,calls,open}=mount();open('foot');
 calls[0].success({statusCode:200,data:{state:'stale',record:fixture(),revision:7}});
 try{
   assert.equal(p.data.syncState,'stale');
   p.toggleEnergy();assert.deepEqual(calls[1].data,{action:'energy-off',code:'test',revision:7});
   calls[1].success({statusCode:200,data:{state:'off',revision:8}});
   assert.equal(p.data.model,null);assert.equal(p.data.syncState,'off');
 }finally{p.onUnload()}
});
