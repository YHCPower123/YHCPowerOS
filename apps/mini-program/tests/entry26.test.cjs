const {test}=require('node:test'),assert=require('node:assert/strict');
let appSpec,spec;
global.App=s=>appSpec=s;
global.Page=s=>spec=s;
require('../src/app.js');
require('../src/pages/workspace/index.js');
const path='pages/workspace/index',qr={path,scene:1047,query:{}};
function launch(options=qr){
 const app={...appSpec},timers=new Map(),urls=[],stack=[],calls=[],dialogs=[];
 global.getApp=()=>app;
 global.getCurrentPages=()=>stack;
 global.wx={
   getAccountInfoSync:()=>({miniProgram:{envVersion:'trial',appId:'wx0000000000000001'}}),
   login:o=>{calls.push('login');o.success({code:'synthetic'})},
   request:o=>{calls.push(o.data.action);o.success({statusCode:200,data:{state:'known',nickname:'test'}})},
   reLaunch:o=>{urls.push(o.url);o.success?.();o.complete?.()},
   showToast(){},showModal:o=>dialogs.push(o)
 };
 function page(visible=true,route=path,opts={}){
    const p={...spec,route,options:opts,data:structuredClone(spec.data),setData(patch){Object.assign(this.data,patch)}};
    stack.push(p);
    p.onLoad(opts);
    wx.createSelectorQuery=()=>({in(){return this},select(){return this},boundingClientRect(cb){this.cb=cb;return this},exec(cb){
       const box=visible?{width:370,height:582}:null;
       this.cb?.(box);cb?.([box]);
    }});
    return p;
 }
 const time=global.setTimeout,clear=global.clearTimeout;
 global.setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn};
 global.clearTimeout=fn=>timers.delete(fn);
 app.onLaunch(options);
 return {app,stack,urls,calls,dialogs,page,
   tick(ms=Infinity){for(const [fn,t] of [...timers])if(t<=ms&&timers.delete(fn))fn()},
   done(){global.setTimeout=time;global.clearTimeout=clear}};
}
function scenario(label,run,options){
 test(label,()=>{const h=launch(options);try{run(h)}finally{h.done()}});
}
scenario('initial native frame contains the home even before the first page callback',()=>{
 assert.equal(spec.data.scanState,'home');assert.equal(spec.data.tab,'home');assert.equal(spec.data.url,'');
});
for(const [label,opts] of Object.entries({
  extra:{...qr,query:{wx_scan_code:'opaque',from:'trial'}},
  marked:{path:'/pages/workspace/index.html',scene:1047,query:{source:'qr'}},
  basic:qr
})){
 scenario('unmounted trial QR recovers fast once, clean path only '+label,({app,tick,urls,calls,page})=>{
    app.onShow(opts);tick(2000);
    assert.deepEqual(urls,['/'+path]);assert.deepEqual(calls,[]);
    const p=page();p.onReady();p.onReady();tick();tick();
    assert.deepEqual(calls,['login','lookup']);assert.equal(urls.length,1);
 },opts);
}
scenario('ready callback without a rendered root cannot disarm the initial check',({app,urls,tick,page,calls})=>{
 app.onShow(qr);const p=page(false);p.onReady();tick();
 assert.deepEqual(urls,['/'+path]);assert.deepEqual(calls,[]);
});
scenario('warm scan on a stack entry with no onLoad cannot be treated as success',({app,urls,tick,stack})=>{
 app.onShow(qr);app.onHide();stack.push({route:path,data:{},options:{}});
 app.onShow(qr);tick();
 assert.deepEqual(urls,['/'+path]);
});
scenario('unready ordinary page on second QR does not call goHome on an invisible page',({app,urls,tick,page})=>{
 app.onShow(qr);page();app.onHide();app.onShow(qr);tick();
 assert.deepEqual(urls,['/'+path]);
});
scenario('extra scan metadata cannot disable recovery of a missing legacy route',({app,urls})=>{
 app.onPageNotFound({path:'pages/retired/index',query:{origin:'trial',q:'opaque'}});
 assert.deepEqual(urls,['/'+path]);
});
scenario('busy, authorization and notification recipients are never interrupted by the watchdog',({app,tick,stack,urls})=>{
 for(const custom of [{scene:'valid'},{data:{busy:true}},{data:{guide:true}},{data:{verifying:true}},{options:{scene:'x'}},{data:{scanState:'register'}}]){
  stack[0]={route:path,...custom};
  app.onShow(qr);tick();app.onHide();
 }
 assert.deepEqual(urls,[]);
});
scenario('new ordinary QR can recover again after a different launch, never loops on one launch',({app,tick,urls})=>{
 app.onShow(qr);tick();tick();tick();assert.equal(urls.length,1);
 app.onHide();app.onShow(qr);tick();assert.equal(urls.length,2);
});
scenario('loading the real page cancels guards even when a later user changes tabs',({app,page,tick,urls,calls})=>{
 app.onShow(qr);const p=page();p.onReady();p.switchTab({currentTarget:{dataset:{tab:'profile'}}});tick();
 assert.equal(p.data.tab,'profile');assert.deepEqual(urls,[]);assert.deepEqual(calls,['login','lookup']);
});
for(const query of [{scene:'a'.repeat(32)},{scene:'broken'},{verifyPhone:'1'},{open:'work'},{article:'doc'},{login:'1'},{action:'subscribe'},{message:'1'},{alarmTrial:'1'}]){
 scenario('business input cannot become ordinary recovery '+Object.keys(query)[0],({app,tick,urls,calls})=>{
    app.onShow({...qr,query});tick();assert.deepEqual(urls,[]);assert.deepEqual(calls,[]);
 },{...qr,query});
}
scenario('partially attached QR shell triggers a clean launch, page never stays empty',({app,tick,stack,urls})=>{
 stack.push({data:{},route:''});app.onShow(qr);tick(1800);assert.deepEqual(urls,['/'+path]);
});
scenario('automatic recovery happens once; no repeated actions when WeChat explicitly rejects the route',({app,tick,dialogs,urls,calls})=>{
 wx.reLaunch=o=>{urls.push(o.url);o.fail();o.complete?.()};
 app.onShow(qr);tick(1500);tick(6000);tick(6000);
 assert.equal(urls.length,1);assert.equal(dialogs.length,1);assert.deepEqual(calls,[]);
 app.onHide();dialogs[0].success({confirm:true});assert.equal(urls.length,1);
});
scenario('a stale delayed measurement cannot start identity lookup after hiding the page',({app,tick,urls,calls,page})=>{
 app.onShow(qr);const p=page();let next;wx.nextTick=f=>{next=f};
 p.onReady();p.onHide();app.onHide();next();tick();
 assert.deepEqual(calls,[]);assert.deepEqual(urls,[]);
});
scenario('return from the background before first paint can finish startup',({app,page,urls,calls,tick})=>{
 app.onShow(qr);const p=page();p.onHide();app.onHide();
 app.onShow(qr);p.onShow();tick();
 assert.deepEqual(calls,['login','lookup']);assert.deepEqual(urls,[]);
});
scenario('scan 1011: a slow simulator must not put an error modal over a late working home',({app,tick,page,dialogs,calls,urls})=>{
 app.onShow({...qr,scene:1011});tick(1500);tick(6000);tick(20000);
 const p=page();p.onReady();tick();
 assert.equal(urls.length,1);assert.equal(dialogs.length,0);assert.deepEqual(calls,['login','lookup']);
});
scenario('scan 1011: reLaunch still in flight is not a failed route',({app,tick,page,dialogs,calls,urls})=>{
 let resolve;wx.reLaunch=o=>{urls.push(o.url);resolve=()=>{o.success?.();o.complete?.()}};
 app.onShow({...qr,scene:1011});tick(1500);tick(6000);
 const p=page();resolve();p.onReady();tick();
 assert.equal(urls.length,1);assert.equal(dialogs.length,0);assert.deepEqual(calls,['login','lookup']);
});
scenario('late explicit reLaunch failure after the original page appears cannot interrupt the home',({app,tick,page,dialogs,calls,urls})=>{
 let finish;wx.reLaunch=o=>{urls.push(o.url);finish=o.fail};
 app.onShow(qr);tick(1500);const p=page();p.onReady();finish();tick();
 assert.equal(urls.length,1);assert.equal(dialogs.length,0);assert.deepEqual(calls,['login','lookup']);
});

scenario('a slow empty QR gives non-blocking native feedback and clears it on the first layout',({app,tick,page,calls})=>{
 const notes=[];wx.showLoading=o=>{assert.equal(o.mask,false);notes.push(o.title)};wx.hideLoading=()=>notes.push('hide');
 app.onShow(qr);tick(300);assert.deepEqual(notes,[]);tick(1700);assert.deepEqual(notes,['正在打开首页']);
 const p=page();p.onReady();p.onReady();tick();
 assert.deepEqual(notes,['正在打开首页','hide']);assert.deepEqual(calls,['login','lookup']);
});
scenario('a pending home never leaves a spinner after hiding or a bounded wait',({app,tick})=>{
 let visible=false;wx.showLoading=()=>{visible=true};wx.hideLoading=()=>{visible=false};
 app.onShow(qr);tick(1700);assert.ok(visible);app.onHide();assert.ok(!visible);
 app.onShow(qr);tick(1700);assert.ok(visible);tick(20000);assert.ok(!visible);
});
scenario('an already visible home or an explicit scan never shows a waiting indicator',({app,tick,page})=>{
 wx.showLoading=()=>assert.fail('must not flash a spinner');
 app.onShow(qr);page().onReady();tick();
 app.onHide();app.onShow({...qr,query:{scene:'a'.repeat(32)}});tick();
});
