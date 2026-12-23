const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.env.WX_CHECK_PROJECT||path.join(__dirname,'..');
let spec;
global.App=x=>spec=x;
require(path.join(root,'src/app.js'));
const home={path:'pages/workspace/index',query:{}};
function check({env='trial',appId='wx0000000000000001',opts=home,show=opts,hidden=false,pages=[],secondShow=false,loaded=false}={}){
  const app={...spec};
  const calls=[];
  const pending=new Set();
  const st=global.setTimeout,ct=global.clearTimeout;
  global.getCurrentPages=()=>pages;
  global.wx={getAccountInfoSync(){return {miniProgram:{envVersion:env,appId}}},showToast(){},reLaunch(o){calls.push(o.url);o.fail()}};
  global.setTimeout=(fn,n)=>{assert.ok(n>0);pending.add(fn);return fn};
  global.clearTimeout=k=>pending.delete(k);
  try{
    app.onLaunch(opts);
    if(app.onShow)app.onShow(show);
    if(hidden&&app.onHide)app.onHide();
    if(loaded)app.cancelHomeCheck();
    for(const fn of [...pending]){pending.delete(fn);fn()}
    if(secondShow&&app.onShow)app.onShow(home);
    for(const fn of [...pending]){pending.delete(fn);fn()}
    return calls;
  }finally{global.setTimeout=st;global.clearTimeout=ct}
}
test('an unmounted direct trial home can recover once without credentials or an API call',()=>{
 assert.deepEqual(check({secondShow:true}),['/pages/workspace/index']);
});
test('no recovery of a loaded, inactive, scanned, message, article or non-trial entry',()=>{
 for(const x of [{pages:[{}]},{loaded:true},{hidden:true},{appId:'other'},{opts:{path:'pages/messages/index'}},{opts:{path:'pages/alarm/index'}},{opts:{path:home.path,query:{scene:'123'}}},{opts:{path:home.path,query:{article:'abc'}}},{show:{path:home.path,query:{scene:'q'}}},{opts:{path:home.path,query:{login:'1'}}}]){
    assert.deepEqual(check(x),[],JSON.stringify(x));
 }
});
