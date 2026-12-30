// A read-only projection of desktop reports. The sample boundary never reads
// a project, a device or an account on the phone.

const fmt=(v,d=2)=>Number.isFinite(v)?String(Number(v.toFixed(d))):'未核算';
const menus=[{key:'park',name:'能碳管理'},{key:'foot',name:'碳足迹'},{key:'report',name:'碳报告'}];
const names=['原材料','运输','生产工艺','产品使用','报废回收'];
const palettes=['#1879ae','#b6761c','#00836f','#7656ac','#557e27'];
const clock=t=>new Date((t+28800)*1000).toISOString().slice(11,19);
function viewModel(period=0,product=0,metric=0,hour=12,live=null){
  const samples=live?[live]:require('./demo-carbon.js');
  const record=samples[period];
  if(!Number.isInteger(period)||!record||!Number.isInteger(product)||!record.products[product]||
    !Number.isInteger(metric)||!record.metrics[metric]||!Number.isInteger(hour)||hour<0||hour>=record.metrics[metric].values.length)throw Error('未提供该演示数据');
  const current=record.products[product],series=record.metrics[metric];
  const peak=Math.max(...series.values);
  const stage=current.missing?[]:current.parts.map((x,i)=>({
    name:live?names[i]:x.name,amount:fmt(x.kg,live?6:2),each:fmt(x.each,6),share:fmt(x.percent,1),color:live?palettes[i]:x.color,
    method:current.sections[i].method,
    details:current.sections[i].rows.map((r,j)=>({
      key:'r'+j,label:r[0],value:r[r.length-1],
      values:r.slice(1,-1).map((v,k)=>({key:'c'+k,label:current.sections[i].columns[k+1],value:v}))
    }))
  }));
  const when=i=>live?clock(record.start+(i+1)*10):i+' 时';
  const label=i=>live?['用电','用水','蒸汽','光伏'][i]:record.metrics[i].label;
  const unit=i=>live?['kWh','m³','t','kWh'][i]:record.metrics[i].unit;
  return {
    missing:!!current.missing,window:record.period,gridFactor:record.gridFactor||0.5,factor:record.factor||2,
    left:live?clock(live.start):'',right:live?clock(live.end):'',
    timeLabel:when(hour),peakTime:when(series.values.indexOf(peak)),
    dates:samples.map(x=>x.period),date:record.period,company:record.company,products:record.products.map(x=>x.product),
    name:current.product,unit:current.unit||'',quantity:current.quantity||null,reportPeriod:current.period||'',
    intensity:fmt(current.intensity,6),batch:fmt(current.total,live?5:2),stage,comparison:current.comparison||'',
    finding:current.finding||'',scope:current.scope||'',source:current.note||'',
    carbon:fmt(record.carbon/1000,live?6:3),grid:fmt(record.grid,live?3:2),gas:fmt(record.gas,live?4:2),
    scopes:[{key:'直接排放',source:'天然气燃烧',value:fmt(record.scope1/1000,live?6:3)},
            {key:'间接排放',source:'外购电力',value:fmt(record.scope2/1000,live?6:3)},
            {key:'其他间接排放',source:'范围三',value:null}],
    metrics:record.metrics.map((x,i)=>({name:label(i),unit:unit(i),value:fmt(x.total,live?4:2),icon:['电','水','汽','光'][i]})),
    metricName:label(metric),metricUnit:unit(metric),metricReadout:fmt(series.values[hour],live?5:2),selectedHour:hour,
    peakHour:series.values.indexOf(peak),peak:fmt(peak,live?5:2),
    bars:series.values.map((v,i)=>({key:i,height:peak>0?fmt(100*v/peak):'0'}))
  };
}
function show(page,mod,values={},refresh=false){
  if(!menus.some(x=>x.key===mod))return;
  const prev=page.data.selection||{};
  const selection={period:0,product:0,metric:0,hour:12,...prev,...values};
  const s=selection;
  const live=page.liveMode?page.energyRecord:null;
  if(page.liveMode&&!live)return;
  if(live){
    s.period=0;
    const last=live.metrics[s.metric].values.length-1;
    if(!page.data.selection||s.hour>last||refresh&&s.follow!==false)s.hour=last;
    if(Object.prototype.hasOwnProperty.call(values,'hour'))s.follow=s.hour===last;
  }
  const model=viewModel(s.period,s.product,s.metric,s.hour,live);
  page.setData({moduleKey:mod,selection,model,expanded:refresh?page.data.expanded:-1});
}
module.exports={viewModel,menus,show};
