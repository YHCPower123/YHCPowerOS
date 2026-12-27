const test=require('node:test'),assert=require('node:assert/strict');
let app,page;
global.App=x=>app=x;global.Page=x=>page=x;global.getApp=()=>app;
require('../src/app.js');
require('../src/pages/workspace/index.js');
const workspace=page;
require('../src/pages/notification/index.js');
const notification=page;
function launch(envVersion,appId='wx0000000000000001'){
 app={...app,origin:'https://staging.example.com'};
 global.wx={getAccountInfoSync:()=>({miniProgram:{appId,envVersion}})};
 app.onLaunch({path:'pages/messages/index'});
 const calls=[];
 Object.assign(wx,{login:({success})=>success({code:'c'}),request:o=>calls.push(o)});
 const open=(spec,options)=>{
   const p={...spec,data:structuredClone(spec.data),setData(d){Object.assign(this.data,d)}};
   p.onLoad(options);return p;
 };
 return {calls,open};
}
const site='https://yhcpower.com';
test('the released version signs in at the production site, others at the test site',()=>{
 for(const [env,origin] of [['release',site],['trial','https://staging.example.com'],['develop','https://staging.example.com']]){
   const {calls,open}=launch(env);
   open(workspace,{scene:'b'.repeat(32)});
   assert.equal(calls[0].url,origin+'/api/v2/account/web-login/mini/authorize');
 }
 launch('release','other');
 assert.equal(app.miniEntryEnabled,false);assert.equal(app.released,false);
});
test('without a test site every version belongs to the one site, and without a public address the released version stays closed',()=>{
 const own=require('../src/site.js'),before={...own};
 try{
   Object.assign(own,{appId:'wx00000000000000aa',origin:'https://sun.example',testOrigin:''});
   for(const env of ['release','trial','develop']){
     launch(env,'wx00000000000000aa');
     assert.deepEqual([app.origin,app.released,app.trial,app.energyAlarmEnabled],['https://sun.example',true,false,false]);
   }
   Object.assign(own,{testOrigin:'https://test.sun.example'});
   for(const [env,origin] of [['release','https://sun.example'],['trial','https://test.sun.example'],['develop','https://test.sun.example']]){
     launch(env,'wx00000000000000aa');assert.equal(app.origin,origin);
   }
   Object.assign(own,{origin:'',testOrigin:'https://test.sun.example'});
   launch('release','wx00000000000000aa');assert.equal(app.miniEntryEnabled,false);
   launch('trial','wx00000000000000aa');assert.deepEqual([app.origin,app.trial],['https://test.sun.example',true]);
 }finally{Object.assign(own,before)}
});
test('the released version keeps trial features closed and offers messages after registration',()=>{
 const {calls,open}=launch('release');
 assert.equal(app.trial,false);assert.equal(app.energyAlarmEnabled,false);
 const p=open(workspace,{scene:'b'.repeat(32)});
 calls[0].success({statusCode:200,data:{state:'register'}});
 p.nicknameInput({detail:{value:'昵称'}});p.approve();
 calls[1].success({statusCode:200,data:{state:'confirmed'}});
 assert.equal(p.data.scanState,'confirmed');assert.equal(p.data.guide,true);p.dismissGuide();
 p.enterWorkspace();
 assert.equal(calls[2].url,site+'/api/v2/account/web-login/mini/start');
 calls[2].success({statusCode:200,data:{url:site+'/mini-login#'+'a'.repeat(43)}});
 assert.equal(p.data.url,site+'/mini-login#'+'a'.repeat(43)+'.projects');
 open(notification,{action:'follow'}).onUnload();
 assert.equal(calls[3].url,site+'/api/v2/account/web-login/mini/choice');assert.equal(calls[3].data.action,'bind');
});
test('an administrator sign-in is named as such',()=>{
 const {calls,open}=launch('release');
 const p=open(workspace,{scene:'ad3c15a0'+'b'.repeat(24)});
 calls[0].success({statusCode:200,data:{state:'known',target:'admin'}});
 assert.equal(p.data.admin,true);
});
test('a promotion code goes with the first registration only',()=>{
 const scene='i.'+'A'.repeat(22);
 const {calls,open}=launch('release');
 let p=open(workspace,{scene});
 assert.equal(calls[0].url,site+'/api/v2/account/web-login/mini/choice');
 assert.deepEqual(calls[0].data,{code:'c',action:'lookup'});
 calls[0].success({statusCode:200,data:{state:'register'}});
 assert.equal(p.data.scanState,'new');assert.equal(p.data.invited,true);
 p.nicknameInput({detail:{value:'昵称'}});p.openAccount();
 assert.deepEqual(calls[1].data,{code:'c',action:'register',nickname:'昵称',invite:scene});
 calls[1].success({statusCode:200,data:{state:'registered'}});
 assert.equal(p.data.scanState,'account');assert.equal(p.data.invited,false);assert.equal(p.data.message,'');
 p=open(workspace,{scene});
 calls[2].success({statusCode:200,data:{state:'known',nickname:'老用户'}});
 assert.equal(p.data.scanState,'account');assert.match(p.data.message,/已注册/);
 p=open(workspace,{scene:'i.'+'A'.repeat(21)});
 assert.equal(p.data.scanState,'error');assert.equal(calls.length,3);
});
test('an ordinary link of this site carries the same sign-in code',()=>{
 const code='b'.repeat(32),path='/auth/wechat/go/main/';
 const {calls,open}=launch('release');
 open(workspace,{q:encodeURIComponent(site+path+code)});
 assert.equal(calls[0].url,site+'/api/v2/account/web-login/mini/authorize');
 assert.equal(calls[0].data.scene,code);assert.equal(calls[0].data.action,'identify');
 let p=open(workspace,{q:encodeURIComponent(site+path+'test')});
 assert.match(p.data.message,/设置正确/);
 for(const q of ['https://other.example'+path+code,site+'.other.example'+path+code,site+path+code+'0',site+path]){
   p=open(workspace,{q:encodeURIComponent(q)});
   assert.equal(p.data.scanState,'error');assert.match(p.data.message,/登录码无效/);
 }
 assert.equal(calls.length,1);
 // Any other link opens the mini program as usual.
 for(const q of [encodeURIComponent(site+'/login'),'opaque','%E0%A4%A'])assert.notEqual(open(workspace,{q}).data.scanState,'error');
});
