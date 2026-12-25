const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
let spec,app;
global.App=d=>app=d;
global.Page=d=>spec=d;
global.getApp=()=>app;
require('../src/app');
require('../src/pages/workspace/index');
const qr={path:'pages/workspace/index',query:{},scene:1017};
const event=(tab)=>({currentTarget:{dataset:{tab}}});
function visit(known=true,entry={},envVersion='trial'){
 const calls=[],nav=[];
 const p={...spec,data:structuredClone(spec.data),setData(d){Object.assign(this.data,d)}};
 global.wx={showToast(){},getAccountInfoSync:()=>({miniProgram:{appId:'wx0000000000000001',envVersion}}),
  login:o=>o.success({code:'test'}),
  navigateTo:o=>nav.push(o.url),
  requestSubscribeMessage(){assert.fail('must never subscribe from login')},
  request:o=>{
    const a=o.data.action||'read';calls.push(a);
    if(a==='read')return o.success({statusCode:200,data:{rows:[],serviceBound:true,channels:{account:'service',project:'mini',article:'mini',alarm:'off'}}});
    assert.ok(o.url.endsWith('/choice')||o.url.endsWith('/authorize'));
    o.success({statusCode:200,data:a==='lookup'||a==='identify'?{state:known?'known':'register',nickname:known?'小源':''}:
      {state:o.data.scene?'confirmed':'registered'}});
  }};
 app.onLaunch({...qr,query:entry});
 p.onLoad(entry);
 return {p,calls,nav};
}
test('direct QR has a native first frame, then read-only lookup; known user lands on home without prompt',()=>{
 const {p,calls}=visit();
 assert.equal(p.data.tab,'home');assert.equal(p.data.scanState,'home');assert.deepEqual(calls,[]);
 p.onReady();p.onReady();assert.deepEqual(calls,['lookup']);
 assert.equal(p.data.scanState,'account');assert.equal(p.data.nickname,'小源');assert.equal(p.data.guide,false);
 p.switchTab(event('profile'));assert.equal(p.data.tab,'profile');
 p.manage();assert.equal(p.data.settings,true);assert.equal(p.data.accounts[0].via,'service');
 p.exitInbox();assert.equal(p.data.tab,'profile');assert.equal(p.data.guide,false);
 p.switchTab(event('messages'));assert.equal(p.data.settings,false);assert.equal(p.data.inboxOpen,true);
 p.switchTab(event('home'));assert.equal(p.data.inboxOpen,false);assert.equal(p.data.tab,'home');
 assert.deepEqual(calls,['lookup','read','read']);
});
test('guest home unchanged until explicit tap, one invitation only on actual registration; skip and reopen are inert',()=>{
 const {p,calls}=visit(false);p.onReady();assert.equal(p.data.scanState,'home');
 p.openAccount();assert.equal(p.data.scanState,'new');
 p.nicknameInput({detail:{value:'测试'}});p.openAccount();assert.equal(p.data.guide,true);
 p.dismissGuide();p.onShow();p.onReady();assert.equal(p.data.guide,false);
 assert.deepEqual(calls,['lookup','register']);
 const r=visit();r.p.onReady();assert.equal(r.p.data.guide,false);
});
test('PC QR never confirms by itself, includes invitation for new users only',()=>{
 for(const known of [true,false]){
  const {p,calls}=visit(known,{scene:'f'.repeat(32)});p.onReady();
  assert.deepEqual(calls,['identify']);p.nicknameInput({detail:{value:'测试'}});p.approve();
  assert.equal(p.data.guide,!known);p.goHome();assert.equal(p.data.tab,'home');
  assert.equal(p.data.scanState,'account');assert.deepEqual(calls,['identify',known?'confirm':'register']);
 }
});
test('ordinary access never replays a terminal login or swallows an invalid code',()=>{
 for(const args of [{scene:'invalid'},{article:'art7'},{verifyPhone:'1'},{browse:'knowledge'}]){
  const {p,calls}=visit(true,args);p.onReady();assert.deepEqual(calls,[]);
  if(args.scene)assert.equal(p.data.scanState,'error');
  if(args.browse)assert.ok(p.data.url.includes('workspace?entry=mini'));
 }
});
test('late lookup cannot resurrect a closed page; failed lookup retains a useful home',()=>{
 const {p}=visit();let o;wx.request=r=>{o=r};p.onReady();p.onUnload();
 o.success({statusCode:200,data:{state:'known',nickname:'old'}});
 assert.equal(p.data.nickname,'');
 const a=visit();wx.login=r=>r.fail();a.p.onReady();
 assert.equal(a.p.data.scanState,'home');assert.equal(a.p.data.busy,false);
 a.p.openWeb({currentTarget:{dataset:{view:'knowledge'}}});assert.ok(a.nav[0].endsWith('?browse=knowledge'));
});
test('explicit home entry and a missing trial route recover to a clean page without forwarding secrets',()=>{
 assert.equal(require('../src/app.json').entryPagePath,qr.path);
 visit();const urls=[];wx.reLaunch=o=>urls.push(o.url);
 app.onPageNotFound({path:'old',query:{from:'trial'}});
 app.onPageNotFound({path:'old',query:{scene:'b'.repeat(32)}});
 assert.deepEqual(urls,['/pages/workspace/index']);
 assert.match(fs.readFileSync(__dirname+'/../src/pages/workspace/index.wxml','utf8'),/用户管理/);
});
test('returning from an embedded page preserves an existing view, a fresh ordinary QR brings home up',()=>{
 const {p,calls}=visit();p.onReady();p.switchTab(event('profile'));
 global.getCurrentPages=()=>[p];p.route=qr.path;
 app.onShow({...qr,scene:1001});assert.equal(p.data.tab,'profile');
 app.onShow({...qr,scene:1047});assert.equal(p.data.tab,'home');assert.deepEqual(calls,['lookup']);
});
test('guest sample stays on one native page with the same period and product and no extra sign-in',()=>{
 const {p,calls,nav}=visit(false);p.onReady();
 const moduleTap=key=>p.openModule({currentTarget:{dataset:{key}}});
 const pick=index=>({currentTarget:{dataset:{index}}});
 moduleTap('park');p.pickMetric(pick(3));p.pickHour(pick(13));assert.equal(p.data.model.metricName,'光伏');
 p.pickDay({detail:{value:'1'}});moduleTap('foot');p.pickProduct(pick(1));
 const before=p.data.model;assert.equal(before.name,'密封组件');
 moduleTap('report');assert.deepEqual(p.data.model,before);
 p.toggleStage(pick(4));assert.equal(p.data.expanded,4);
 p.switchTab(event('profile'));assert.equal(p.data.moduleKey,'');
 assert.deepEqual(calls,['lookup']);assert.deepEqual(nav,[]);
});
test('clicking home categories opens registered messages in a single render, not a guest intermediary',()=>{
 const {p,calls}=visit();p.onReady();const states=[];
 p.setData=function(d){Object.assign(this.data,d);states.push({...this.data})};
 p.toMessages({currentTarget:{dataset:{filter:'project'}}});
 assert.equal(p.data.filter,'project');assert.equal(p.data.inboxOpen,true);
 assert.ok(states.every(d=>d.tab!=='messages'||d.inboxOpen));
 assert.deepEqual(calls,['lookup','read']);
});

test('a fresh plain QR returns from a nested page, never replays credentials or a device login',()=>{
 const {p,calls}=visit();p.onReady();
 const urls=[];wx.reLaunch=o=>urls.push(o.url);
 global.getCurrentPages=()=>[p,{route:qr.path,data:{url:'internal'}}];
 app.onShow({...qr,scene:1001});
 app.onShow({...qr,scene:1047,query:{scene:'b'.repeat(32)}});
 assert.deepEqual(urls,[]);
 app.onShow({...qr,scene:1047});
 assert.deepEqual(urls,['/pages/workspace/index']);
 assert.deepEqual(calls,['lookup']);
});
test('guest metric, product and report controls accept numeric dataset strings',()=>{
 const {p}=visit(false);p.onReady();
 p.openModule({currentTarget:{dataset:{key:'park'}}});
 const tap=index=>({currentTarget:{dataset:{index}}});
 p.pickMetric(tap('3'));p.pickHour(tap('12'));
 assert.equal(p.data.model.metricName,'光伏');
 p.openModule({currentTarget:{dataset:{key:'report'}}});
 p.pickProduct(tap('1'));p.toggleStage(tap('2'));assert.equal(p.data.expanded,2);
 assert.equal(p.data.model.name,'密封组件');
});
test('home illustration is distinct from the park shortcut',()=>{
 const ui=fs.readFileSync(__dirname+'/../src/pages/workspace/index.wxml','utf8');
 assert.match(ui,/class="sky" src="\/art\/landscape.svg"/);
 assert.notEqual(fs.readFileSync(__dirname+'/../src/art/landscape.svg','utf8'),fs.readFileSync(__dirname+'/../src/art/park.svg','utf8'));
});
