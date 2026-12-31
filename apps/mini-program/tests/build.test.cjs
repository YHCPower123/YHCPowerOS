const test=require('node:test'),assert=require('node:assert/strict');
let page;
global.Page=p=>page=p;
global.getApp=()=>({origin:'https://site.example.test',miniEntryEnabled:true});
const lib=require('../src/lib/build.js');
require('../src/pages/build/index.js');
const project='a'.repeat(8)+'-0000-4000-8000-'+'0'.repeat(12),step='b'.repeat(8)+'-0000-4000-8000-'+'0'.repeat(12);
const base='https://site.example.test/api/v2/account/web-login/mini/build';
const inDays=n=>new Date(Date.now()+n*86400000-60000).toISOString();
const file=more=>({id:'f1',kind:'PHOTO',name:'一.jpg',mime:'image/jpeg',bytes:3,by:'小王',uploadedAt:'2026-12-31T20:00:00Z',void:false,onServer:true,keepUntil:inDays(15),...more});
const record=(more={},files=[])=>({keepDays:15,steps:[{id:step,position:1,name:'组件安装',hint:'',mark:null,fields:[{label:'块数',type:'NUMBER'}],answers:{},note:'',state:'TODO',confirmedAt:null,files,...more}]});
function open(replies,options={},wxMore={}){
  lib.forget();
  const sent=[],said={saved:[],shown:[]};let codes=0;
  global.wx={login:o=>o.success({code:'c'+codes++}),env:{USER_DATA_PATH:'wxfile://usr'},
    request:o=>{
      sent.push(o);
      if(o.url===base&&o.method==='POST')return o.success({statusCode:200,data:{ticket:'t'+codes}});
      const r=replies.shift();r?o.success({statusCode:r.status||200,data:r.data!==undefined?r.data:r}):o.fail();
    },
    compressImage:o=>o.success({tempFilePath:o.src+'.small'}),
    getFileSystemManager:()=>({readFile:o=>o.success({data:new Uint8Array([0xff,0xd8,0xff]).buffer}),writeFile:o=>{said.saved.push(o.filePath);o.success()}}),
    previewImage:o=>said.shown.push(o.urls[0]),openDocument:o=>said.shown.push(o.filePath),
    showModal:o=>o.success({confirm:true}),navigateTo:o=>said.to=o.url,...wxMore};
  const p={...page,data:structuredClone(page.data),setData(d){Object.assign(this.data,d)}};
  p.onLoad(options);p.onShow();
  return {p,sent,said};
}
test('lists the own projects, then the steps, each opened as its own page',()=>{
  let {p,sent,said}=open([{projects:[{id:project,code:'YP1',name:'一号厂房',place:'',steps:10,done:2}]}]);
  assert.deepEqual(sent[0].data,{code:'c0'});assert.equal(sent[1].header['X-Mini-Ticket'],'t1');
  assert.equal(p.data.projects[0].progress,'2 / 10 个环节已完成');
  p.openProject({currentTarget:{dataset:{id:project}}});assert.equal(said.to,'/pages/build/index?project='+project);
  ({p,sent}=open([record({},[file(),file({void:true})])],{project}));
  assert.equal(sent[1].url,base+'/'+project+'/build');assert.deepEqual(p.data.steps[0],{id:step,position:1,name:'组件安装',state:'未开始',key:'TODO',files:1});
});
test('shows the work orders first and opens one, at once when it has a single step',()=>{
  const row=more=>({id:'c'.repeat(8)+'-0000-4000-8000-'+'0'.repeat(12),project,projectName:'一号厂房',kind:'CLEAN',title:'春季清洗',plannedOn:'2027-01-02',person:'小王',mine:true,state:'TODO',onlyStep:step,...more});
  let {p,said}=open([{projects:[],orders:[row(),row({id:'two',mine:false,onlyStep:null,state:'DOING'})]}]);
  assert.deepEqual(p.data.orders.map(item=>[item.about,item.state,item.mine]),[['清洗，计划 2027-01-02','待处理',true],['清洗，计划 2027-01-02，交给 小王','处理中',false]]);
  p.openOrder({currentTarget:{dataset:{id:row().id}}});
  assert.equal(said.to,'/pages/build/index?project='+project+'&order='+row().id+'&step='+step);
  p.openOrder({currentTarget:{dataset:{id:'two'}}});assert.equal(said.to,'/pages/build/index?project='+project+'&order=two');
  let sent;({p,sent,said}=open([{...record(),order:row()}],{project,order:row().id}));
  assert.equal(sent[1].url,base+'/'+project+'/orders/'+row().id);assert.equal(p.data.title,'春季清洗');
  p.openStep({currentTarget:{dataset:{id:step}}});assert.equal(said.to,'/pages/build/index?project='+project+'&order='+row().id+'&step='+step);
  ({p,sent}=open([{...record(),order:row()},{...record({state:'DONE'}),order:row()}],{project,order:row().id,step}));
  p.finish();assert.equal(sent[2].url,base+'/'+project+'/build/steps/'+step);assert.equal(p.data.step.done,true);
});
test('a photo from the camera is made smaller and carries its time, and the place only when wanted',()=>{
  const files=[{tempFilePath:'one'},{tempFilePath:'two'}];let asked=0;
  const media={chooseMedia:o=>{assert.deepEqual(o.sourceType,['camera']);o.success({tempFiles:files})},getLocation:o=>{asked++;o.success({longitude:113.93,latitude:22.53})}};
  const {p,sent}=open([record(),record({state:'DOING'},[file()]),record({state:'DOING'},[file(),file({id:'f2'})]),record()],{project,step},media);
  p.answer({currentTarget:{dataset:{label:'块数'}},detail:{value:'12'}});
  p.camera();
  assert.equal(asked,0);assert.equal(sent.length,4);assert.equal(p.data.message,'已上传 2 张。');
  const url=new URL(sent[2].url);
  assert.equal(url.pathname.endsWith('/build/steps/'+step+'/files'),true);assert.equal(sent[2].header['content-type'],'image/jpeg');assert.equal(sent[2].data.byteLength,3);
  assert.ok(Date.parse(url.searchParams.get('takenAt')));assert.equal(url.searchParams.has('longitude'),false);assert.match(url.searchParams.get('name'),/^现场照片\d{8}-1\.jpg$/);
  assert.equal(p.data.answers['块数'],'12');   // What was typed stays.
  p.placeOn({detail:{value:true}});files.length=1;p.camera();
  assert.equal(asked,1);assert.equal(new URL(sent[4].url).searchParams.get('longitude'),'113.930000');
});
test('without leave to know the place the photo is sent all the same; an album picture has neither time nor place',()=>{
  const media={chooseMedia:o=>o.success({tempFiles:[{tempFilePath:'one'}]}),getLocation:o=>o.fail()};
  const {p,sent}=open([record(),record({},[file()]),record({},[file()])],{project,step},media);
  p.placeOn({detail:{value:true}});p.camera();
  assert.match(p.data.message,/已上传 1 张。没有取得位置/);
  p.album();
  assert.equal(new URL(sent[3].url).searchParams.has('takenAt'),false);
});
test('says how many photos were not sent and why',()=>{
  const media={chooseMedia:o=>o.success({tempFiles:[{tempFilePath:'one'},{tempFilePath:'two'},{tempFilePath:'three'}]})};
  const {p}=open([record(),record({},[file()]),{status:409,detail:'BUILD_STORAGE_FULL'}],{project,step},media);
  p.album();
  assert.match(p.data.message,/^已上传 1 张。还有 2 张没有上传：文件空间用完了/);assert.equal(p.data.step.files.length,1);assert.equal(p.data.busy,'');
});
test('fills in and finishes a step; a confirmed one is closed',()=>{
  let {p,sent}=open([record(),record({state:'DONE',answers:{块数:'12'}})],{project,step});
  p.answer({currentTarget:{dataset:{label:'块数'}},detail:{value:' 12 '}});p.write({detail:{value:'好'}});p.finish();
  assert.equal(sent[2].method,'PUT');assert.deepEqual(sent[2].data,{answers:{块数:'12'},note:'好',state:'DONE'});
  assert.equal(p.data.step.done,true);assert.equal(p.dirty,false);
  ({p}=open([record({state:'DONE',confirmedAt:'2026-12-31T00:00:00Z'})],{project,step}));
  assert.equal(p.data.step.locked,true);assert.equal(p.data.step.state,'已确认');
});
test('shows only what is still on the server, says when it goes soon, and opens and voids it',()=>{
  const {p,sent,said}=open([record({},[file({keepUntil:inDays(2)}),file({id:'f2',onServer:false}),file({id:'f3',void:true}),file({id:'f4',name:'单.pdf',mime:'application/pdf',keepUntil:null})]),
    {data:new ArrayBuffer(3)},{data:new ArrayBuffer(3)},record()],{project,step});
  assert.deepEqual(p.data.step.files.map(row=>[row.id,row.left,row.soon]),[['f1','云端还保存 2 天',true],['f4','云端长期保存',false]]);assert.equal(p.data.step.gone,1);
  assert.equal(p.data.step.files[0].day,'2027-01-01');   // By the clock of China.
  p.view({currentTarget:{dataset:{id:'f1'}}});p.view({currentTarget:{dataset:{id:'f4'}}});
  assert.deepEqual(said.shown,['wxfile://usr/build-photo.jpg','wxfile://usr/build-file.pdf']);
  p.drop({currentTarget:{dataset:{id:'f1'}}});assert.equal(sent.at(-1).method,'DELETE');
});
test('a ticket that ran out is renewed once; a stranger is asked to sign in; a broken line says so',()=>{
  let {p,sent}=open([{projects:[]},{status:401,detail:'ACCOUNT_SIGN_IN_REQUIRED'},{projects:[]}]);
  p.onShow();
  assert.equal(p.data.state,'ready');assert.equal(sent.filter(row=>row.method==='POST').length,2);
  ({p}=open([{status:401}]));assert.equal(p.data.state,'signin');
  ({p}=open([]));assert.equal(p.data.state,'failed');assert.match(p.data.message,/检查网络/);
});
