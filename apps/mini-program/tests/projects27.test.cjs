const {test}=require('node:test'),assert=require('node:assert/strict');
let spec;
global.Page=p=>spec=p;
require('../src/pages/workspace/index');
const event=dataset=>({currentTarget:{dataset}});
const projectId='40536045-28c8-4111-91ae-787e787a3301';
const result={state:'projects',plansState:'ok',plans:[{projectId,name:'合成光储',source:'DESKTOP'}],
 energyState:'live',energy:{name:'智造一厂',end:1797759095},ttl:60};
function visit(options={open:'work'},trial=true){
 const p={...spec,data:structuredClone(spec.data),setData(d){Object.assign(this.data,d)}},actions=[],urls=[];
 global.getApp=()=>({miniEntryEnabled:true,trial});
 global.wx={login:o=>o.success({code:'synthetic'}),navigateTo:o=>urls.push(o.url),request:o=>{actions.push(o);return {abort(){}}}};
 p.onLoad(options);p.onShow();
 const send=(index,data,statusCode=200)=>actions[index].success({statusCode,data});
 return {p,actions,urls,send};
}
test('home button and previous deep link both use native project library; no WebView login',()=>{
 const h=visit({});h.p.setData({scanState:'account'});h.p.enterWorkspace();
 assert.deepEqual(h.urls,['/pages/workspace/index?open=projects']);
 for(const open of ['projects','work']){
  const {p,actions,send}=visit({open});
  assert.equal(p.data.libOpen,true);assert.equal(p.data.url,'');
  assert.equal(actions.length,1);assert.ok(actions[0].url.endsWith('/mini/choice'));
  assert.deepEqual(actions[0].data,{code:'synthetic',action:'projects'});
  send(0,result);
  assert.equal(p.data.planRows.length,1);assert.equal(p.data.site.name,'智造一厂');
  p.findProject({detail:{value:'光储'}});assert.equal(p.data.site,null);
  p.findProject({detail:{value:''}});p.filterProjects(event({kind:'energy'}));
  assert.equal(p.data.planRows.length,0);assert.equal(p.data.site.name,'智造一厂');
  p.onUnload();
 }
});
test('opened plan reauthorizes; background clears rows, stale response cannot reappear',()=>{
 const {p,actions,send}=visit();send(0,result);
 p.readProject(event({id:projectId}));assert.equal(actions.length,2);
 assert.deepEqual(actions[1].data,{action:'project',projectId,code:'synthetic'});
 send(1,{state:'project',item:{...result.plans[0],plans:[],files:1,missing:0}});
 assert.equal(p.data.planDetail.name,'合成光储');
 p.onHide();assert.equal(p.data.planDetail,null);assert.deepEqual(p.data.planRows,[]);assert.equal(p.data.site,null);
 p.onShow();p.onHide();send(2,result);assert.equal(p.data.site,null);assert.deepEqual(p.data.planRows,[]);
 p.onShow();send(3,{},403);assert.equal(p.data.libStatus,'error');assert.equal(p.data.url,'');p.onUnload();
});
test('synced energy opens real stream; never guest demo when revoked; back reads index again',()=>{
 const {p,actions,send}=visit();send(0,result);
 p.visitSite(event({key:'park'}));assert.equal(actions[1].data.action,'energy');assert.equal(p.data.model,null);
 send(1,{state:'off',revision:2});assert.equal(p.data.model,null);assert.equal(p.data.syncState,'off');
 p.goHome();assert.equal(actions[2].data.action,'projects');
 send(2,{...result,energy:null,energyState:'off'});assert.equal(p.data.site,null);assert.equal(p.data.moduleKey,'');
 p.visitSite(event({key:'park'}));assert.equal(actions.length,3);p.onUnload();
});
test('no cloud data on failure or non-trial, no fallthrough to old page',()=>{
 for(const args of [[false],[true]]){
  const {p,actions,send}=visit({open:'projects'},args[0]);
  if(args[0])send(0,{state:'known'});else assert.equal(actions.length,0);
  assert.equal(p.data.site,null);assert.deepEqual(p.data.planRows,[]);assert.equal(p.data.url,'');p.onUnload();
 }
});
test('site card to real cloud-shaped snapshot, footprint and report; hiding never shows fixture data',()=>{
 const {p,actions,send}=visit();send(0,result);
 const data=process.env.MINI_TEST_DATA?JSON.parse(require('node:fs').readFileSync(process.env.MINI_TEST_DATA,'utf8')):
  {...require('../src/lib/demo-carbon')[0],start:1000,end:1240,gridFactor:.5,factor:2};
 try{
  p.visitSite(event({key:'park'}));send(1,{state:'live',revision:1,now:data.end+1,record:data});
  assert.equal(p.data.model.company,data.company);
  p.openModule(event({key:'foot'}));assert.equal(p.data.moduleKey,'foot');
  p.openModule(event({key:'report'}));assert.equal(p.data.moduleKey,'report');
  assert.equal(p.data.model.stage.length,5);assert.equal(actions.length,2);
  p.onHide();assert.equal(p.data.model,null);assert.equal(p.data.site,null);
  p.onShow();send(2,{state:'unlinked'});assert.equal(p.data.model,null);
  p.goHome();assert.equal(actions[3].data.action,'projects');send(3,{...result,energy:null,energyState:'unlinked'});
  assert.equal(p.data.site,null);assert.equal(p.data.planRows.length,1);
 }finally{p.onUnload()}
});
test('approved account remains isolated from late detail responses, search filters are reversible',()=>{
 const {p,actions,send}=visit();send(0,result);
 p.readProject(event({id:'non-member'}));assert.equal(actions.length,1);
 p.filterProjects(event({kind:'plans'}));assert.equal(p.data.site,null);
 p.readProject(event({id:projectId}));p.onHide();p.onShow();
 send(2,{...result,plans:[],energy:null,energyState:'off'});
 send(1,{state:'project',item:{...result.plans[0],plans:[]}});
 assert.equal(p.data.planDetail,null);assert.equal(p.data.site,null);assert.equal(p.data.planRows.length,0);p.onUnload();
});
