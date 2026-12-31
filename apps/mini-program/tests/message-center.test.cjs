const test=require('node:test'),assert=require('node:assert/strict');
let def;global.Page=d=>{def=d};global.getApp=()=>app;
const app={origin:'https://staging.example.com',miniEntryEnabled:true,released:false};
require('../src/pages/messages/index.js');
const at=topic=>({currentTarget:{dataset:topic}});
/** One member at the server: choices, permissions and what the phone asked for. */
function open({templates={},channels={},bound=false,rows=[]}={}){
  const sent=[],pages=[],ways={account:'mini',project:'mini',article:'mini',alarm:'mini',...channels},allowed={};
  global.wx={login:({success})=>success({code:'fake'}),navigateTo:({url})=>pages.push(url),requestSubscribeMessage:()=>assert.fail(),
    showModal:o=>o.success({confirm:true}),
    request:({url,data:{code,...data},success})=>{
      assert.equal(code,'fake');
      if(url.endsWith('/messages')){
        assert.deepEqual(data,{});
        const topics=Object.fromEntries(Object.keys(ways).map(k=>[k,{enabled:true,template:templates[k]||null,allowed:allowed[templates[k]]||0,service:true}]));
        return success({statusCode:200,data:{rows,channels:ways,topics,serviceBound:bound}});
      }
      assert.ok(url.endsWith('/choice'));sent.push(data);
      if(data.action==='channel')ways[data.topic]=data.via;
      if(data.action==='consent')for(const t of data.templates)allowed[t]=(allowed[t]||0)+1;
      success({statusCode:200,data:{state:'ok'}});
    }};
  const p={...def,data:structuredClone(def.data),setData(d){Object.assign(this.data,d)}};
  p.onShow();
  return {p,sent,pages,way:k=>p.data.accounts.find(a=>a.topic===k)};
}

test('the inbox shows the signed-in user\'s own messages and opens only known places',()=>{
  const {p,pages}=open({rows:[
    {kind:'alarm',title:'合成告警',message:'123456789012345'},{kind:'project',title:'云端临时项目即将到期',detail:'2 个项目 12月25日到期'},
    {kind:'article',title:'示例文章',article:'test-123'},{kind:'article',title:'坏链接',article:'../x'},{kind:'other'}]});
  assert.equal(p.data.rows.length,4);assert.equal(p.data.rows[1].detail,'2 个项目 12月25日到期');
  for(const index of [0,1,2,3])p.open(at({index}));
  assert.deepEqual(pages,['/pages/alarm/index?message=123456789012345','/pages/workspace/index?open=projects','/pages/workspace/index?article=test-123']);
  wx.login=({fail})=>fail();p.onShow();assert.deepEqual(p.data.rows,[]);
});

test('a day to watch in a project does not lead to the cloud projects',()=>{
  const {p,pages}=open({rows:[{kind:'project',title:'保险即将到期',detail:'1月30日，一号厂房：财产险'}]});
  p.open(at({index:0}));assert.deepEqual(pages,[]);
});

test('the mini program is the default and each kind has its own choice',()=>{
  const {p,sent,way}=open();
  assert.deepEqual(p.data.accounts.map(a=>a.via),['mini','mini','mini','mini']);
  assert.equal(p.data.canAllow,false);
  p.select(at({topic:'project',via:'off'}));assert.equal(way('project').via,'off');
  p.select(at({topic:'account',via:'service'}));assert.match(p.data.notice,/核验关注/);
  p.select(at({topic:'account',via:'mini'}));p.select(at({topic:'reply',via:'off'}));
  assert.deepEqual(sent,[{action:'channel',via:'off',topic:'project'}]);
});

test('a follower may choose the official account, except for articles, and can leave it',()=>{
  const {p,sent,way}=open({bound:true});
  p.select(at({topic:'account',via:'service'}));assert.equal(way('account').via,'service');
  p.select(at({topic:'article',via:'service'}));assert.equal(way('article').via,'mini');
  p.unbindService();assert.deepEqual(sent.map(x=>x.action),['channel','unbind']);
});

test('WeChat is asked once for at most three templates, and only what the user accepted is recorded',()=>{
  const {p,sent,way}=open({templates:{account:'t-a',project:'t-p',article:'t-n',alarm:'t-w'}});
  const asked=[];
  wx.requestSubscribeMessage=o=>{asked.push(o.tmplIds);o.success({'t-a':'accept','t-p':'reject','t-n':'accept'})};
  p.allow();
  assert.deepEqual(asked,[['t-a','t-p','t-n']]);
  assert.deepEqual(sent,[{action:'consent',templates:['t-a','t-n']}]);
  assert.match(way('account').status,/1 条/);
  // The kinds without a permission come first next time.
  p.allow();assert.deepEqual(asked[1],['t-p','t-w','t-a']);
});

test('a refusal records nothing and a permission given while the page closes is kept',()=>{
  const {p,sent}=open({templates:{account:'t-a'}});
  wx.requestSubscribeMessage=o=>o.success({'t-a':'reject'});p.allow();
  wx.requestSubscribeMessage=o=>o.fail({errCode:20004});p.allow();
  assert.deepEqual(sent,[]);assert.match(p.data.notice,/设置/);assert.equal(p.data.busy,false);
  let answer;wx.requestSubscribeMessage=o=>{answer=o.success};
  p.allow();p.onHide();answer({'t-a':'accept'});
  assert.deepEqual(sent,[{action:'consent',templates:['t-a']}]);
  p.onShow();assert.equal(p.data.busy,false);
});
