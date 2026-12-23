const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const root = process.env.WX_CHECK_PROJECT || path.join(__dirname, '..');
const manifest = require(path.join(root, 'project.config.json'));
const src = path.join(root, manifest.miniprogramRoot);
const app = require(path.join(src, 'app.json'));
test('test home shows native login without requesting profile, phone, subscription, webview or network',()=>{
  let profile,route;
  global.wx={getAccountInfoSync(){return {miniProgram:{appId:manifest.appid,envVersion:'trial'}}}};
  global.App=x=>profile=x;
  global.getApp=()=>profile;
  global.Page=x=>route=x;
  require(path.join(src,'app.js'));profile.onLaunch();
  assert.equal(profile.miniEntryEnabled,true);
  require(path.join(src,app.pages[0]+'.js'));
  const home={...route,data:structuredClone(route.data),setData(d){Object.assign(this.data,d)}};
  home.onLoad({});
  assert.equal(home.data.scanState,'home');
  assert.equal(home.data.url,'');
  const view=fs.readFileSync(path.join(src,app.pages[0]+'.wxml'),'utf8');
  assert.match(view,/小程序注册 \/ 登录/);
  assert.match(view,/浏览产品与电价/);
  assert.doesNotMatch(view,/\b(?:open-type="getPhoneNumber"|type="nickname")/);
  assert.equal((view.match(/<account-field\b/g)||[]).length,3);
  assert.equal((view.match(/bind:verify="verifyPhone"/g)||[]).length,2);
  assert.match(view,/bind:edit="nicknameInput"/);
  assert.match(view,/bindtap="toMessages"/);
});
test('authorized controls are mounted in the account view only and cannot fire during startup',()=>{
  const conf=require(path.join(src,'pages/workspace/index.json'));
  const ui=path.join(src,conf.usingComponents['account-field']);
  const form=fs.readFileSync(ui+'.wxml','utf8');
  assert.match(form,/type="nickname"/);
  assert.match(form,/open-type="getPhoneNumber"/);
  assert.equal(require(ui+'.json').component,true);
  const events=[];
  let c;
  global.Component=x=>c=x;
  require(ui+'.js');
  const obj={...c.methods,triggerEvent:(type,detail)=>events.push({type,detail})};
  assert.deepEqual(events,[]);
  obj.onEdit({detail:{value:'用户',other:'unused'}});
  obj.onPhone({detail:{errMsg:'cancel'}});
  obj.onPhone({detail:{code:'synthetic',unrelated:1}});
  assert.deepEqual(events,[{type:'edit',detail:{value:'用户'}},{type:'verify',detail:{code:''}},{type:'verify',detail:{code:'synthetic'}}]);
});
test('only mount the full-screen web view under a resolved URL branch',()=>{
 for(const [name,attr] of [['workspace','elif'],['notification','if']]){
   const w=fs.readFileSync(path.join(src,'pages',name,'index.wxml'),'utf8');
   assert.equal((w.match(/<web-view\b/g)||[]).length,1);
   assert.ok(w.includes('<block wx:'+attr+'="{{url}}"><web-view src="{{url}}"'));
   assert.match(w,/<web-view [^>]+\/><\/block>/);
 }
});
