// Read-only cloud index. Never keep a login, a project or a snapshot in local storage.
const origin='https://staging.example.com/api/v2/account/web-login/mini/choice';
const empty={readout:null,resultProject:"",planRows:[],site:null,planDetail:null,planCount:0,siteCount:0,planNote:'',siteNote:'',libNote:''};
const defaults={...empty,libOpen:false,libStatus:'loading',libQuery:'',libKind:'all',
  libKinds:[{key:'all',name:'全部'},{key:'plans',name:'测算方案'},{key:'energy',name:'能碳管理'}]};
const stamp=value=>Number.isSafeInteger(value)&&value>0&&value<253402271999?
  new Date((value+28800)*1000).toISOString().slice(0,16).replace('T',' '):'';
function drop(page){
  page.libTicket=(page.libTicket||0)+1;
  if(page.libTimer)clearTimeout(page.libTimer);
  if(page.libTask&&page.libTask.abort)page.libTask.abort();
  page.activeResult=null;
  page.libTask=null;page.libTimer=null;page.libraryIndex=null;
}
function hide(p){
  drop(p);
  p.savedPage=0;
  p.setData({...empty,libQuery:'',libStatus:'loading'});
}
function visible(p){
  const index=p.libraryIndex;
  if(!index)return;
  const q=p.data.libQuery.trim().toLowerCase(),kind=p.data.libKind;
  const matches=row=>row.name.toLowerCase().includes(q);
  p.setData({planRows:kind==='energy'?[]:index.plans.filter(matches),
    site:kind!=='plans'&&index.site&&matches(index.site)?index.site:null});
}
function card(row){
  if(!row||typeof row.name!=='string'||!row.name||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(row.projectId))throw Error();
  return {name:row.name,projectId:row.projectId,source:row.source==='H5'?'网页端':'桌面端'};
}
function display(p,d){
  if(d.state!=='projects'||!Array.isArray(d.plans)||!['ok','partial','error'].includes(d.plansState))throw Error();
  const plans=d.plans.map(card),state=d.energyState;
  const site=d.energy&&['live','stale','waiting'].includes(state)&&typeof d.energy.name==='string'?
    {name:d.energy.name,mode:state,status:state==='live'?'采集中':state==='waiting'?'等待采集':'数据过期',updated:stamp(d.energy.end)}:null;
  p.libraryIndex={plans,site};
  p.setData({libStatus:'ready',plansState:d.plansState,siteState:state,scanState:'account',planCount:plans.length,siteCount:site?1:0,
    planNote:d.plansState==='partial'?'部分云端项目暂时无法读取，请刷新后重试。':
      d.plansState==='error'?'暂时无法读取测算项目，请稍后刷新。':plans.length?'':'暂无测算项目。在桌面端「项目库」选择「上传云端」后可在这里查看。',
    siteNote:site?'':state==='off'?'企业同步已关闭，可前往「用户管理 → 企业云同步」开启。':
      state==='unlinked'?'当前账号暂无已开启云同步的能碳项目。':'暂时无法读取企业同步状态，请稍后刷新。'});
  visible(p);
  p.libTimer=setTimeout(()=>{if(!p.hidden&&!p.closed&&p.libraryIndex)load(p)},Math.max(1,Math.min(60,Number(d.ttl)||60))*1000);
}
function detail(p,id,d){
  if(d.state!=='project'||!d.item||d.item.projectId!==id)throw Error();
  const v=d.item;
  const plans=v.plans===null?null:v.plans.map((r,index)=>({key:index,scope:r.scope,number:r.number,at:stamp(r.at),basis:r.basis,
    basisName:r.basis==='MARKET'?'市场口径':r.basis==='INVESTOR'?'资方口径':'',
    resultKey:typeof r.resultKey==='string'&&/^[a-f0-9]{64}$/.test(r.resultKey)?r.resultKey:''}));
  p.setData({libStatus:'detail',planDetail:{...card(v),files:v.files,missing:v.missing,plans,total:v.total,page:v.page||0,pages:Math.ceil((v.total||0)/100)}});
}
function load(p,id,selection,page=0){
  if(!p.data.libOpen||p.closed||p.hidden||p.liveMode)return;
  drop(p);
  p.savedPage=selection?selection.page:page;
  const ticket=p.libTicket;
  p.setData({...empty,libStatus:'loading',resultProject:selection?id:''});
  const active=()=>!p.closed&&!p.hidden&&p.libTicket===ticket;
  function fail(msg){
    if(active())p.setData({...empty,libStatus:'error',libNote:msg,resultProject:selection&&selection.allowBack!==false?id:''});
  }
  const offline=()=>fail('暂时无法读取项目，请检查网络后重新加载。');
  if(!getApp().trial||!getApp().miniEntryEnabled)return fail('请从微信体验版打开，登录后查看你的云端项目。');
  wx.login({timeout:6500,fail:offline,success:({code})=>{
    if(!active()||!code)return offline();
    p.libTask=wx.request({url:origin,method:'POST',timeout:12000,
      data:selection?{code,action:'result',projectId:id,resultKey:selection.key,meter:selection.meter}:id?{code,action:'project',projectId:id,...(page?{planPage:page}:{})}:{code,action:'projects'},fail:offline,
      success:({statusCode,data})=>{
        if(!active())return;
        p.libTask=null;
        if(selection&&[401,403,404].includes(statusCode))selection.allowBack=false;
        if(selection&&statusCode===409)return fail('云端版本已变化或该方案的归档不完整。请返回方案列表重新选择。');
        if(statusCode===401||statusCode===403)return fail('请返回首页，登录后再查看项目。');
        if(statusCode===404)return fail('项目已不在当前账号的云端项目库中。');
        if(statusCode!==200)return offline();
        try{selection?inspectResult(p,data,selection):id?detail(p,id,data):display(p,data)}catch(e){drop(p);p.setData({...empty,libStatus:'error',libNote:'无法识别云端项目，请稍后重新加载。'})}
      }
    });
  }});
}
// Display only, no financial recomputation. Round decimal strings without passing through binary floats.
function amount(value,unit='',places=2){
  if(typeof value!=='string'||!/^-?\d+(\.\d+)?$/.test(value))return '—';
  const neg=value[0]==='-',parts=(neg?value.slice(1):value).split('.');
  const decimals=parts[1]||'',shift=unit==='%'?2:0;
  let raw=parts[0]+decimals+'000000000',point=parts[0].length+shift;
  let digits=raw.slice(0,point+places).split('');
  if(raw[point+places]>='5'){
    let i=digits.length-1;
    while(i>=0&&digits[i]==='9'){digits[i]='0';i--}
    if(i>=0)digits[i]=String(Number(digits[i])+1);else digits.unshift('1');
  }
  const text=digits.join(''),x=text.slice(0,-places).replace(/^0+(?=\d)/,'');
  const suffix=unit==='%'?'%':unit?' '+unit:'';
  return (neg&&/[1-9]/.test(text)?'-':'')+x.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+text.slice(-places)+suffix;
}
function renderResult(page,tab=0,year=0,table=0,month=0){
  const value=page.activeResult;
  if(!value)return;
  const {snapshot:s,meta,meter}=value,market=s.basis==='MARKET',metrics=s.metrics;
  const all=s.members.length>0&&!meter,periods=['建设期'];
  for(let i=1;i<=s.years;i++)periods.push('第 '+i+' 年');
  const tables=s.tables||[],months=s.months||[];
  const specs=[['projectIrr','全投资收益率','%'],['equityIrr','资本金收益率','%'],
    ['projectPayback',market?'全投资回收期':'全投资静态回收期','年'],['equityPayback',market?'资本金回收期':'资本金静态回收期','年'],
    ['projectNpv',market?'全投资净现值（未折现）':'全投资净现值','元'],['equityNpv',market?'资本金净现值（未折现）':'资本金净现值','元']];
  if(!market)specs.splice(2,0,['projectDynamicPayback','全投资动态回收期','年'],['equityDynamicPayback','资本金动态回收期','年']);
  const pay=market?'projectPayback':'projectDynamicPayback';
  const line=code=>{
    for(const t of tables){const rec=t.rows.find(r=>r.code===code);if(rec)return rec.values}
    return [];
  };
  const cash=line(market?'cash.project_cf':'project_cf.net_cashflow');
  const max=cash.reduce((peak,v)=>Math.max(peak,Math.abs(Number(v)||0)),0);
  const chart=cash.map((v,i)=>({i,missing:v===null,negative:Number(v)<0,
    size:v===null||!Number(v)||!max?0:Math.max(2,Math.round(Math.abs(Number(v))/max*94))}));
  const visible=months[month];
  const panel={tab,year,table,month,all,meter,scope:s.scope,number:s.number,name:meta.name,at:meta.at,
    basis:market?'市场口径':'资方口径',revision:s.revision||'',years:s.years||0,discount:amount(s.discount,'%'),
    meterNames:['计量点合计',...s.members],verified:Object.keys(metrics).length>0,
    capacities:(s.capacities||[]).map((c,i)=>({key:i,label:c.label,value:c.value+' '+c.unit})),
    metrics:specs.map(([key,label,unit])=>({key,label,value:amount(metrics[key],unit)})),
    irr:amount(metrics.projectIrr,'%'),payback:amount(metrics[pay],'年'),payLabel:market?'回收期':'动态回收期',
    investment:amount(line(market?'cash.total_investment':'project_cf.total_outflow')[0],'元'),
    periods,period:periods[year],names:tables.map(t=>t.label),head:tables[table]?tables[table].label:'',
    rows:tables[table]?tables[table].rows.map(r=>({code:r.code,label:r.label,unit:r.unit,value:amount(r.values[year],r.unit==='%'?'%':'')})):[],
    chart,net:amount(cash[year],'元'),months:months.map(m=>m.month),monthName:visible?visible.month:'',
    energy:visible?visible.values.map(v=>({label:v.label,value:amount(v.value,'kWh')})):[]};
  page.setData({libStatus:'result',readout:panel});
}
function selectResult(p,field,v){
  const r=p.data.readout;
  if(!r||p.data.libStatus!=='result')return;
  const limits={tab:3,year:r.periods.length,table:r.names.length,month:r.months.length};
  const i=Number(v);
  if(!Number.isInteger(i)||i<0||i>=limits[field])return;
  const next={...r,[field]:i};
  renderResult(p,next.tab,next.year,next.table,next.month);
}
function inspectResult(p,packet,meta){
  const {result:s}=packet;
  if(packet.state!=='result'||packet.projectId!==meta.id||packet.resultKey!==meta.key||
     packet.meter!==meta.meter||!s||s.number!==meta.number||stamp(s.at)!==meta.at||
     !Array.isArray(s.members)||!s.metrics||!['INVESTOR','MARKET'].includes(s.basis)||
     (meta.basis&&s.basis!==meta.basis)||s.scope!==(meta.meter?meta.members[meta.meter-1]:meta.scope))throw Error();
  p.activeResult={snapshot:s,meta:{...meta,members:s.members},meter:meta.meter};
  renderResult(p);
}
const resultActions={
  planPage(e){
    const d=this.data.planDetail,step=Number(e.currentTarget.dataset.step);
    if(!d||![1,-1].includes(step)||d.page+step<0||d.page+step>=Math.ceil(d.total/100))return;
    this.up();load(this,d.projectId,null,d.page+step);
  },
  openResult(e){
    const d=this.data.planDetail,key=e.currentTarget.dataset.key;
    const row=d&&d.plans&&d.plans.find(v=>v.resultKey===key);
    if(this.data.libStatus!=='detail'||!row||!/^[a-f0-9]{64}$/.test(key))return;
    this.up();load(this,d.projectId,{id:d.projectId,page:d.page,name:d.name,key,number:row.number,scope:row.scope,basis:row.basis,at:row.at,meter:0});
  },
  resultMeter(e){
    const a=this.activeResult,meter=Number(e.detail.value);
    if(!a||a.meter===meter||!Number.isInteger(meter)||meter<0||meter>a.snapshot.members.length)return;
    this.up();load(this,a.meta.id,{...a.meta,meter});
  },
  backToPlans(){
    const id=this.data.resultProject;
    this.up();load(this,id||undefined,null,this.savedPage||0);
  },
  resultTab(e){selectResult(this,'tab',e.currentTarget.dataset.index)},
  resultMonth(e){selectResult(this,'month',e.detail.value)},
  resultYear(e){selectResult(this,'year',e.detail.value)},
  resultTable(e){selectResult(this,'table',e.detail.value)},
  resultColumn(e){selectResult(this,'year',e.currentTarget.dataset.index)}
};

const actions={
  ...resultActions,
  refreshProjects(){load(this)},
  backToStart(){wx.navigateBack({fail:()=>wx.reLaunch({url:'/pages/workspace/index'})})},
  findProject(e){this.setData({libQuery:e.detail.value||''});visible(this)},
  clearSearch(){this.setData({libQuery:''});visible(this)},
  filterProjects(e){
    const kind=e.currentTarget.dataset.kind;
    if(!this.data.libKinds.some(k=>k.key===kind))return;
    this.setData({libKind:kind});visible(this);
  },
  readProject(e){
    const id=e.currentTarget.dataset.id;
    if(!this.data.planRows.some(r=>r.projectId===id))return;
    this.up();load(this,id);
  },
  visitSite(e){
    const key=e.currentTarget.dataset.key;
    if(!this.data.site||!this.data.libOpen||!this.data.modules.some(m=>m.key===key))return;
    drop(this);
    this.setData({...empty,libStatus:'loading'});
    this.openModule(e);
  }
};
module.exports={defaults,actions,load,hide};
