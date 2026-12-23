const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
let spec;
global.Page=p=>spec=p;
require('../src/pages/workspace/index');
const evt=dataset=>({currentTarget:{dataset}}), key='a'.repeat(64),id='40536045-28c8-4111-91ae-787e787a3301';
const item={projectId:id,name:'合成光储',source:'DESKTOP',plans:[{scope:'项目',number:3,at:1780000000,resultKey:key,basis:'INVESTOR'}],total:1};
function view(){
 const p={...spec,data:structuredClone(spec.data),setData(d){Object.assign(this.data,d)}},actions=[];
 global.getApp=()=>({miniEntryEnabled:true,trial:true});
 global.wx={login:o=>o.success({code:'synthetic'}),request:o=>{actions.push(o);return {abort(){}}}};
 p.onLoad({open:'projects'});p.onShow();
 const send=(i,data,statusCode=200)=>actions[i].success({statusCode,data});
 send(0,{state:'projects',plansState:'ok',plans:[item],energyState:'off'});
 p.readProject(evt({id}));send(1,{state:'project',item});
 return {p,actions,send};
}
const result={basis:'INVESTOR',number:3,scope:'项目',at:1780000000,revision:9,years:1,capacities:[],
 metrics:{projectIrr:'0.1871109479818',projectDynamicPayback:'5.81199',projectNpv:'0',equityNpv:null},
 months:[],members:[],tables:[{label:'全投资现金流量表',rows:[{code:'project_cf.net_cashflow',label:'净现金流量',unit:'元',values:['-100','0']}]}]};
test('saved version, true zero, unavailable and period switching',()=>{
 const {p,actions,send}=view();p.openResult(evt({key}));p.openResult(evt({key}));
 assert.equal(actions.length,3);
 assert.deepEqual(actions[2].data,{action:'result',code:'synthetic',projectId:id,resultKey:key,meter:0});
 send(2,{state:'result',projectId:id,resultKey:key,meter:0,result});
 assert.equal(p.data.libStatus,'result');
 assert.equal(p.data.readout.irr,'18.71%');
 assert.equal(p.data.readout.period,'建设期');
 assert.equal(p.data.readout.rows[0].value,'-100.00');
 p.resultYear({detail:{value:'1'}});
 assert.equal(p.data.readout.rows[0].value,'0.00');
 assert.ok(p.data.readout.metrics.some(v=>v.value==='—'));
 p.backToPlans();assert.equal(p.data.readout,null);
 assert.equal(actions[3].data.action,'project');
 p.onUnload();
});
test('wrong version, expired or hidden never show stale results',()=>{
 for (const status of [200,403,404,409,503]){
  const {p,actions,send}=view();
  p.openResult(evt({key:'b'.repeat(64)}));assert.equal(actions.length,2);
  p.openResult(evt({key}));send(2,{state:'result',projectId:id,resultKey:'b'.repeat(64),meter:0,result},status);
  assert.equal(p.data.readout,null);assert.equal(p.data.libStatus,'error');
  p.onUnload();
 }
 const {p,send}=view();p.openResult(evt({key}));p.onHide();
 send(2,{state:'result',projectId:id,resultKey:key,meter:0,result});assert.equal(p.data.readout,null);assert.equal(p.activeResult,null);
});
test('real engine response is navigable and serialized data stays bounded',()=>{
 if(!process.env.MINI_VIEW_FIXTURE)return;
 const {p,send}=view();p.openResult(evt({key}));
 const snapshot=JSON.parse(fs.readFileSync(process.env.MINI_VIEW_FIXTURE,'utf8'));
 send(2,{state:'result',projectId:id,resultKey:key,meter:0,result:{...snapshot,number:3,at:1780000000}});
 assert.equal(p.data.readout.irr,'18.71%');assert.equal(p.data.readout.months.length,12);
 for(let table=0;table<8;table++){
  p.resultTable({detail:{value:String(table)}});
  for(let y=0;y<=25;y++){
   p.resultYear({detail:{value:String(y)}});
   assert.equal(p.data.readout.rows.length,snapshot.tables[table].rows.length);
   assert.ok(JSON.stringify(p.data.readout).length<50000);
  }
 }
 p.onUnload();
});
test('saved totals never add points on the client, a member loads pinned to the same proposal',()=>{
 const {p,send,actions}=view();p.openResult(evt({key}));
 const multi={scope:'项目',basis:'INVESTOR',number:3,at:1780000000,metrics:{},members:['计量点 1','计量点 2']};
 send(2,{state:'result',projectId:id,resultKey:key,meter:0,result:multi});
 assert.equal(p.data.readout.verified,false);
 p.resultMeter({detail:{value:'2'}});
 assert.equal(actions[3].data.resultKey,key);
 assert.equal(actions[3].data.meter,2);
 send(3,{state:'result',projectId:id,resultKey:key,meter:2,result:{...result,members:multi.members,scope:'计量点 2'}});
 assert.equal(p.data.readout.scope,'计量点 2');assert.equal(p.data.readout.irr,'18.71%');
 p.onUnload();
});
test('navigate to an older page and back to exact project page',()=>{
 const {p,send,actions}=view();
 p.setData({'planDetail':{...p.data.planDetail,total:101}});
 p.planPage({currentTarget:{dataset:{step:1}}});
 assert.equal(actions[2].data.planPage,1);
 send(2,{state:'project',item:{...item,page:1,total:101}});
 p.openResult(evt({key}));p.backToPlans();
 assert.equal(actions[4].data.planPage,1);
 p.onUnload();
});
