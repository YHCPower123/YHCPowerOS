const test=require('node:test');
const assert=require('node:assert/strict');
let def,app;
global.Page=v=>{def=v};
global.App=v=>{app=v};
global.getApp=()=>app;
require('../src/app.js');
require('../src/pages/alarm/index.js');
function device(edition='trial'){
 const posts=[],state={accepted:false,submit:0,consent:0};
 global.wx={
  getAccountInfoSync:()=>({miniProgram:{appId:'wx0000000000000001',envVersion:edition}}),
  login:({success})=>success({code:'synthetic'}),
  request:({data,success})=>{
    posts.push(data.op)
    if(data.op==='pair'){
      assert.deepEqual(Object.keys(data).sort(),['code','op','pin']);
      return success({statusCode:200,data:{message:'123456789012345',template:'example',stage:'paired'}})
    }
    assert.equal(data.message,'123456789012345');
    if(data.op==='confirm')state.submit++;
    success({statusCode:200,data:{notice:{event:222,state:state.submit?'ack':'new'}}})
  },
  requestSubscribeMessage:({success})=>{state.consent++;success({example:state.accepted?'accept':'reject'})}
 };
 app.onLaunch();
 const ctx={...def,data:structuredClone(def.data),setData(d){Object.assign(this.data,d)}};
 ctx.onLoad({pair:'1'});ctx.onShow();
 return {ctx,state,posts}
}
test('trial only. no network on entry, no send on rejection, one subscription, distinct confirmation',()=>{
 const {ctx,state,posts}=device();
 assert.deepEqual(posts,[]);ctx.input({detail:{value:'12345678'}});ctx.pair();
 assert.equal(ctx.data.pin,'');assert.deepEqual(posts,['pair']);assert.equal(state.consent,0);
 ctx.subscribe();assert.deepEqual(posts,['pair']);state.accepted=true;ctx.subscribe();
 assert.deepEqual(posts,['pair','subscribe']);assert.equal(state.submit,0);
 assert.equal(ctx.data.template,'');ctx.subscribe();assert.equal(state.consent,2);
 const opened={...def,data:structuredClone(def.data),setData:ctx.setData};
 opened.onLoad({message:'123456789012345'});opened.onShow();
 assert.deepEqual(posts,['pair','subscribe','read']);assert.equal(state.submit,0);
 opened.confirm();opened.submit();opened.submit();assert.equal(state.submit,1);
 assert.equal(opened.data.notice.state,'ack');
});
test('formal mini-program disabled; no message hints forwarded',()=>{
 const {ctx,posts}=device('release');ctx.input({detail:{value:'12345678'}});ctx.pair();
 ctx.onLoad({message:'123456789012345'});ctx.onShow();assert.deepEqual(posts,[]);
});
