const {test}=require('node:test'),assert=require('node:assert/strict');
let spec;
global.Page=d=>spec=d;global.getApp=()=>({origin:'https://staging.example.com',miniEntryEnabled:true});
require('../src/pages/notification/index.js');
const launch=(opts={})=>{
 const page={...spec,data:structuredClone(spec.data),setData(d){Object.assign(this.data,d)}};
 page.onLoad(opts);
 return page;
};
const path='https://staging.example.com/api/v2/account/web-login/mini/notice-callback';
const oauth='https://open.weixin.qq.com/connect/oauth2/authorize?appid=wx0000000000000002&redirect_uri='+encodeURIComponent(path)+'&response_type=code&scope=snsapi_base&state='+'a'.repeat(48)+'#wechat_redirect';
test('follow starts on the destination without a navigation event, URL or phone data',()=>{
 let count=0;
 global.wx={login:o=>o.success({code:'fake'}),request:o=>{
   count++;
   assert.equal(o.url,path.replace('notice-callback','choice'));
   assert.deepEqual(o.data,{action:'bind',code:'fake'});
   o.success({statusCode:200,data:{url:oauth}});
 }};
 const p=launch({action:'follow'});assert.equal(count,1);assert.equal(p.data.url,oauth);p.loaded();p.onUnload();
});
test('invalid destination, unlinked identity and silent login cannot leave a spinner',()=>{
 global.wx={login:o=>o.success({code:'fake'}),request:o=>o.success({statusCode:200,data:{url:'https://example.com/untrusted'}})};
 const x=launch({action:'follow'});assert.ok(x.data.failed);assert.equal(x.data.url,'');
 wx.request=o=>o.success({statusCode:409,data:{detail:'MINI_SAME_WECHAT_UNAVAILABLE'}});
 const mismatch=launch({action:'follow'});assert.ok(mismatch.data.failed);assert.match(mismatch.data.message,/同一微信/);
 const saved=global.setTimeout;
 let run;global.setTimeout=f=>{run=f;return 99};
 try{wx.login=()=>{};const stuck=launch({action:'follow'});run();assert.ok(stuck.data.failed);stuck.onUnload()}finally{global.setTimeout=saved}
 assert.ok(launch({action:'subscribe'}).data.failed);
});
