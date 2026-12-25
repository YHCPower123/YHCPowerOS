const test=require('node:test'),assert=require('node:assert/strict');
let page;
global.Page=p=>page=p;
global.getApp=()=>({origin:'https://site.example.test',miniEntryEnabled:true});
require('../src/pages/pay/index.js');
function open(replies,{pay,sku='POINTS-SMALL',supported=true}={}){
 const sent=[],paid=[],timers=[];
 global.setTimeout=(f)=>{timers.push(f);return timers.length};
 global.wx={login:o=>o.success({code:'c'+sent.length}),navigateBack(){},
  request:o=>{sent.push({url:o.url.split('/mini/')[1],...o.data});const r=replies.shift();r?o.success({statusCode:r.code||200,data:r}):o.fail()}};
 if(supported)global.wx.requestVirtualPayment=o=>{paid.push(o);pay(o,paid.length)};
 const p={...page,data:structuredClone(page.data),setData(d){Object.assign(this.data,d)}};
 p.onLoad({sku});
 return {p,sent,paid,timers};
}
const order=(id,extra)=>({id,title:'300 源力点',amountFen:200,state:'WAITING',payment:{mode:'short_series_goods',signData:id,paySig:'a',signature:'b'},...extra});
const real=global.setTimeout;
test.afterEach(()=>{global.setTimeout=real});
test('shows the price of the server and says paid only after the server confirms',()=>{
 const {p,sent,paid,timers}=open([order('1'),{id:'1',state:'WAITING'},{id:'1',state:'FULFILLED'}],{pay:o=>o.success()});
 assert.equal(p.data.amount,'2.00');assert.equal(p.data.state,'ready');
 p.pay();
 assert.equal(paid[0].signData,'1');assert.equal(p.data.state,'checking');
 timers.shift()();
 assert.equal(p.data.state,'paid');
 assert.deepEqual(sent.map(s=>s.url),['payment','payment/check','payment/check']);
 assert.deepEqual(sent[1],{url:'payment/check',code:'c1',orderId:'1'});
});
test('a second attempt uses a new order',()=>{
 const {p,paid}=open([order('1'),order('2'),{id:'2',state:'FULFILLED'}],{pay:(o,n)=>n===1?o.fail({errCode:-2}):o.success()});
 p.pay();assert.equal(p.data.message,'付款已取消。');
 p.pay();p.pay();
 assert.deepEqual(paid.map(o=>o.signData),['1','2']);assert.equal(p.data.state,'paid');
});
test('an unconfirmed payment asks not to pay again',()=>{
 const {p,timers,paid}=open([order('1')],{pay:o=>o.success()});
 p.pay();while(timers.length)timers.shift()();
 assert.equal(p.data.state,'pending');p.pay();assert.equal(paid.length,1);
});
test('explains what stands in the way',()=>{
 assert.match(open([],{supported:false}).p.data.message,/更新微信/);
 assert.match(open([],{sku:'a b',pay(){}}).p.data.message,/用户管理/);
 assert.match(open([{code:409,detail:'OEM_EDITION_ALREADY_OWNED'}],{pay(){}}).p.data.message,/已经开通/);
 const {p}=open([order('1',{sandbox:true})],{pay:o=>o.fail({errCode:-1})});
 p.pay();assert.match(p.data.message,/安卓手机/);
});
