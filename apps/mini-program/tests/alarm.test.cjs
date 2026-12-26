// Offline contract of the actual Page. Never uses the WeChat network.
const test=require('node:test');
const assert=require('node:assert/strict');
let def,app;
global.Page=o=>{def=o};
global.getApp=()=>app;
require('../src/pages/alarm/index.js');
function device(){
  const actions=[];
  const data={event:902,state:'new',title:'高于上限',label:'仿真进线',grade:'重要',at:'18:00',reading:'201 kW > 195 kW'};
  app={energyAlarmEnabled:true,origin:'https://staging.example.com'};
  let writes=0;
  global.wx={
    login:({success})=>success({code:'synthetic'}),
    request:({url,data:body,success})=>{
      assert.equal(url,'https://staging.example.com/api/v2/energy/alarms/mini');
      assert.deepEqual(Object.keys(body).sort(),['code','message','op']);
      assert.equal(body.message,'12');actions.push(body.op);
      if(body.op==='confirm'){writes++;data.state='ack'}
      success({statusCode:200,data:{notice:{...data},template:'lab-incident-v1'}});
    },
    requestSubscribeMessage:({tmplIds,success})=>success({[tmplIds[0]]:'accept'})
  };
  return {ctx:{...def,data:structuredClone(def.data),setData(d){Object.assign(this.data,d)}},actions,writes:()=>writes};
}
test('loading a card never confirms it, confirmation requires the specific message and stops repeating',async()=>{
  const {ctx,actions,writes}=device();
  ctx.onLoad({message:'12'});ctx.onShow();assert.deepEqual(actions,['read']);
  ctx.confirm();assert.equal(writes(),0);
  ctx.submit();ctx.submit();assert.equal(writes(),1);
  assert.equal(ctx.data.notice.state,'ack');
  assert.deepEqual(actions,['read','confirm']);
});
test('subscription is separate and is recorded only on acceptance',()=>{
  const {ctx,actions}=device();ctx.onLoad({message:'12'});ctx.onShow();ctx.subscribe();
  assert.deepEqual(actions,['read','subscribe']);
  wx.requestSubscribeMessage=({success})=>success({'lab-incident-v1':'reject'});
  ctx.subscribe();assert.deepEqual(actions,['read','subscribe']);
});
test('inactive deployment, invalid cards and revoked access cannot operate',()=>{
  const {ctx,actions}=device();app.energyAlarmEnabled=false;ctx.onLoad({message:'12'});ctx.onShow();
  assert.deepEqual(actions,[]);
  app.energyAlarmEnabled=true;ctx.onLoad({message:'invalid'});ctx.onShow();assert.deepEqual(actions,[]);
  ctx.onLoad({message:'12'});ctx.onShow();wx.request=({success})=>success({statusCode:403});
  ctx.onShow();assert.equal(ctx.data.notice,null);ctx.submit();assert.deepEqual(actions,['read']);
});
