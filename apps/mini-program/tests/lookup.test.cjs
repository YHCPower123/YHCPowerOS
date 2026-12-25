const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
let page;
const site='https://staging.example.com',ticket=site+'/mini-login#'+'a'.repeat(43);
global.Page=p=>page=p;
global.getApp=()=>({origin:site,miniEntryEnabled:true,trial:true});
require('../src/pages/workspace/index.js');
function open(options,known=true){
 const calls=[],nav=[];
 global.wx={login:o=>o.success({code:'c'}),navigateTo:o=>nav.push(o.url),request:o=>{
   const action=o.url.endsWith('/mini/start')?'start':o.data.action;
   calls.push(action);
   o.success({statusCode:200,data:action==='start'?{url:ticket}:{state:known?'known':'register',nickname:'用户'}});
 }};
 const p={...page,data:structuredClone(page.data),setData(d){Object.assign(this.data,d)}};
 p.onLoad(options);
 return {p,calls,nav};
}
const tap=view=>({currentTarget:{dataset:{view}}});
test('prices, products and the account open signed in, on the part that was asked for',()=>{
 for(const view of ['tariff','products','account']){
  const {p,calls}=open({browse:view});
  assert.deepEqual(calls,['start']);assert.equal(p.data.url,ticket+'.'+view);
 }
 const {p,calls}=open({browse:'knowledge'});
 assert.deepEqual(calls,[]);assert.equal(p.data.url,site+'/workspace?entry=mini&view=knowledge');
});
test('a guest registers before looking up prices, articles stay open',()=>{
 const {p,nav}=open({},false);
 p.checkAccount(true);
 p.openWeb(tap('tariff'));
 assert.equal(p.data.scanState,'new');assert.deepEqual(nav,[]);
 p.goHome();p.openWeb(tap('knowledge'));p.openWeb(tap('anything'));
 assert.deepEqual(nav,['/pages/workspace/index?browse=knowledge']);
});
test('a registered reader opens the articles signed in, and still reads if that fails',()=>{
 const {p,nav}=open({});
 p.checkAccount(true);p.openWeb(tap('knowledge'));
 assert.deepEqual(nav,['/pages/workspace/index?browse=knowledge&member=1']);
 assert.equal(open({browse:'knowledge',member:'1'}).p.data.url,ticket+'.knowledge');
 const {p:q}=open({});
 wx.login=o=>o.fail();q.webView='knowledge';q.signIn();
 assert.equal(q.data.url,site+'/workspace?entry=mini&view=knowledge');assert.equal(q.data.busy,false);
});
test('a tap during recognition opens once the account is known',()=>{
 const {p,nav}=open({});
 let answer;
 wx.request=o=>{answer=()=>o.success({statusCode:200,data:{state:'known',nickname:'用户'}})};
 p.checkAccount(true);p.openWeb(tap('tariff'));
 assert.deepEqual(nav,[]);
 answer();
 assert.deepEqual(nav,['/pages/workspace/index?browse=tariff']);
});
test('a page that asks for sign-in gets a session and a way back',()=>{
 const {p,calls}=open({login:'1',return:'1'});
 assert.deepEqual(calls,['lookup','start']);assert.equal(p.data.url,ticket+'.return');
});
test('the mini program has no recorder, no assistant and no page for them',()=>{
 const root=path.join(__dirname,'../src'),files=fs.readdirSync(root,{recursive:true}).filter(f=>/\.(js|json|wxml)$/.test(f));
 for(const file of files){
  const text=fs.readFileSync(path.join(root,file),'utf8');
  assert.doesNotMatch(text,/\bAI\b|人工智能|语音|录音|麦克风|getRecorderManager|scope\.record/,file);
 }
 for(const {icon} of page.data.tools)assert.ok(fs.existsSync(path.join(root,'art',icon+'.svg')));
});
