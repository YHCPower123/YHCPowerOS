const test=require('node:test'),assert=require('node:assert/strict');
let page;
global.Page=p=>page=p;
global.getApp=()=>({origin:'https://site.example.test',miniEntryEnabled:true});
require('../src/pages/team/index.js');
function open(replies,options={}){
 const sent=[];
 global.wx={login:o=>o.success({code:'c'+sent.length}),reLaunch(){},
  request:o=>{sent.push({...o.data});const r=replies.shift();r?o.success({statusCode:r.status||200,data:r}):o.fail()}};
 const p={...page,data:structuredClone(page.data),setData(d){Object.assign(this.data,d)}};
 p.onLoad(options);
 return {p,sent};
}
const member=(id,name,role,me=false)=>({id,name,role,me});
const team=(role,extra)=>({team:{name:'某某新能源',role,seats:20,active:true,members:[member('1','张三','OWNER',role==='OWNER'),member('2','李四','MEMBER',role==='MEMBER')],...extra},canCreate:false});
test('a manager fetches the invitation first and then sends the card',()=>{
 const {p,sent}=open([team('OWNER'),{...team('OWNER'),invite:{code:'ABCDEFGHJK',expiresAt:'2027-01-07T08:00:00+00:00',team:'某某新能源'}}]);
 assert.equal(p.data.team.count,'2 / 20');assert.equal(p.data.manages,true);assert.equal(p.data.members[0].name,'张三（我）');
 assert.deepEqual(p.onShareAppMessage(),{title:'源和储',path:'/pages/workspace/index'});
 p.prepare();
 assert.deepEqual(sent,[{code:'c0',action:'read'},{code:'c1',action:'invite'}]);
 assert.deepEqual(p.data.share,{code:'ABCDEFGHJK',until:'2027-01-07'});
 assert.deepEqual(p.onShareAppMessage(),{title:'邀请你加入团队「某某新能源」',path:'/pages/team/index?invite=ABCDEFGHJK'});
});
test('a member sees the team but cannot invite',()=>{
 const {p,sent}=open([team('MEMBER')]);
 assert.equal(p.data.manages,false);p.prepare();assert.equal(sent.length,1);
});
test('shows the wallet of the team and what is left for the own use',()=>{
 let {p}=open([{...team('MEMBER'),points:{balance:500,left:120}}]);
 assert.deepEqual(p.data.points,{balance:500,left:'120 点'});
 ({p}=open([{...team('MEMBER'),points:{balance:80,left:120}}]));
 assert.equal(p.data.points.left,'80 点');
 ({p}=open([{...team('OWNER'),points:{balance:500,left:null}}]));
 assert.equal(p.data.points.left,'不限');
 ({p}=open([team('OWNER')]));
 assert.equal(p.data.points,null);
});
test('a card names the team and joins only after a tap',()=>{
 const {p,sent}=open([{team:null,canCreate:false,invitedTo:'某某新能源'},team('MEMBER')],{invite:'ABCDEFGHJK'});
 assert.equal(p.data.invitedTo,'某某新能源');assert.equal(sent.length,1);
 p.join();
 assert.deepEqual(sent[1],{code:'c1',action:'join',invite:'ABCDEFGHJK'});
 assert.equal(p.data.message,'已加入团队。');assert.equal(p.data.team.role,'成员');assert.equal(p.data.invitedTo,'');
});
test('says why a card does not work, and asks a stranger to sign in first',()=>{
 let {p}=open([{team:null,canCreate:false,invitedTo:null}],{invite:'ABCDEFGHJK'});
 assert.match(p.data.message,/已过期或被收回/);assert.equal(p.data.invitedTo,'');
 ({p}=open([{team:null,canCreate:false,invitedTo:'某某新能源'},{status:409,detail:'TEAM_FULL'}],{invite:'ABCDEFGHJK'}));
 p.join();assert.match(p.data.message,/名额已满/);assert.equal(p.data.state,'ready');
 ({p}=open([{status:403,detail:'MINI_LOGIN_REJECTED'}],{invite:'ABCDEFGHJK'}));
 assert.equal(p.data.state,'signin');
 ({p}=open([],{invite:'<bad>'}));
 assert.equal(p.data.state,'failed');assert.equal(p.invite,'');
});
