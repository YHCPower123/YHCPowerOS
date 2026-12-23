import { Exact } from './economicDecimal';
import { projectAiNumber, type ProjectAiCard, type ProjectAiFact, type ProjectAiPage, type ProjectAiState } from './projectAi';
import type { ModelCode } from './couplingTypes';

const clarification = '需要补充查询条件';
const monthPattern = /(20\d{2})(?:年\s*|-)(0?[1-9]|1[0-2])(?:月|(?!\d))/u;
const monthOnlyPattern = /(?<!\d)(0?[1-9]|1[0-2])月/u;
const bases = { INVESTOR:'资方', MARKET:'市场' } as const;
const modelNames = {PV:'光伏',WIND:'风电',STORAGE:'储能',CHARGING:'充电桩',DIESEL:'柴油发电'} as const;
const bands = ['尖段','峰段','平段','谷段','深谷段'];
const tariffQuery = /峰谷(?:电价)?价差|(?:尖|峰|平|谷|深谷)段.*(?:单价|电价|时段)|分时(?:电价|时段)|月度电价|代理购电(?:单价|价)|实时电价|现货电价|节点五档|几点.*(?:峰|谷)/u;
const monthlyLoadQuery = /最大负荷|峰值负荷|最大需量|票面总电量|(?:尖|峰|平|谷|深谷)段用电量|月用电量|月度用电/u;

export function projectAiNeedsConditions(card?: ProjectAiCard): boolean {
  return card?.status === clarification;
}

export function completeProjectAiQuestion(text:string, previous?:ProjectAiCard):string {
  if (!projectAiNeedsConditions(previous)) return text;
  // Only short replies consisting of selectors can continue the last query.
  const selectors = /20\d{2}(?:年\s*|-)(?:1[0-2]|0?[1-9])(?!\d)月?|(?:0?[1-9]|1[0-2])月|第\s*\d{1,2}\s*年|本月|当前月份|上个?月|业务起点|首年|第一年|运营期|全周期|资方|投资方|市场|光伏|风电|储能|充电桩|柴油(?:发电)?|耦合|独立运行|全投资|资本金|业主收益|收入合计|首年收入|节省电费|净利润|净现金收入|IRR|收益率|回收期|NPV|净现值|净收入|总投资|负荷来源|最大负荷|最大需量|月用电量|口径|算法|按|看|[\s，、,。？?]/giu;
  const remainder = text.replace(selectors,'');
  const query = previous?.rows.find(([label])=>label==='原问题')?.[1];
  return query && !remainder && text.length<=64 ? query+' '+text : text;
}

export function clarifyProjectAiQuestion(page:ProjectAiPage,label:string,question:string,needed:string):ProjectAiCard {
  return {page,label,status:clarification,rows:[['请补充',needed],['原问题',question.slice(0,240)]]};
}

function monthFor(text:string, current:string, business:string|undefined, periods:readonly string[]):string|null {
  const explicit=text.match(monthPattern);
  if(explicit) return explicit[1]+'-'+explicit[2]!.padStart(2,'0');
  const number=text.match(monthOnlyPattern)?.[1]?.padStart(2,'0');
  if(number){
    const matches=[...new Set(periods.filter(month=>month.endsWith('-'+number)))];
    return matches.length===1?matches[0]!:null;
  }
  if(/业务起点|项目起始月/u.test(text))return business||null;
  if(/本月|当前月份/u.test(text))return current;
  if(/上个?月/u.test(text)){
    const [year,month]=current.split('-').map(Number);
    if(year&&month)return month===1?(year-1)+'-12':year+'-'+String(month-1).padStart(2,'0');
  }
  return null;
}

const hasCalendarMonth=(text:string)=>monthPattern.test(text)||monthOnlyPattern.test(text)||/本月|当前月份|上个?月|业务起点|项目起始月/u.test(text);

export function priorityProjectAiCard(text:string,state:ProjectAiState|null,currentMonth:string,
  requestedModels:readonly ModelCode[],independent:boolean):ProjectAiCard|undefined {
  if(/^(?:请问[，,\s]*)?(?:什么是|如何计算|怎么计算|如何理解|请解释)/u.test(text)&&!/本项目|当前项目/u.test(text))return;
  const details=state?.details;
  const facts=details?.facts??[];
  const card=(page:ProjectAiPage,label:string,status:string,rows:ProjectAiCard['rows']):ProjectAiCard=>({page,label,status,rows});
  const empty=(page:ProjectAiPage,label:string,status:string,rows:ProjectAiCard['rows']=[])=>
    card(page,label,(!state||details?.loading?'正在读取项目资料 · ':'暂无对应数据 · ')+status,rows);
  const ask=(page:ProjectAiPage,label:string,needed:string)=>clarifyProjectAiQuestion(page,label,text,needed);
  const adopted='基础信息 · 已采用资料';
  const current='模拟假设 · 当前项目参数';
  const loadOrigin=state?.loadOrigin==='GENERATED'?'模拟负荷（已采用用能资料和排班）':state?.loadOrigin?'已采用导入负荷':'';
  const months=(source:readonly ProjectAiFact[])=>source.flatMap(f=>f.period&&/^20\d{2}-\d{2}$/u.test(f.period)?[f.period]:[]);

  if(tariffQuery.test(text)||monthlyLoadQuery.test(text)||
    hasCalendarMonth(text)&&/用电量/u.test(text)&&!/年用电量/u.test(text)){
    const page='BASICS';
    const tariff=tariffQuery.test(text);
    const label=tariff?'项目月度电价':'项目月度用能';
    const calendar=[...(details?.tariffs.map(row=>row.month)??[]),...months(facts.filter(f=>f.page===page))];
    const month=monthFor(text,currentMonth,state?.businessMonth,calendar);
    if(!month)return ask(page,label,'想查哪一年、哪个月？可回复「2026年10月」或「上个月」。');
    const monthRow:[string,string]=['月份',month];
    const selected=facts.filter(f=>f.page===page&&f.period===month);
    if(tariff){
      const row=details?.tariffs.find(item=>item.month===month);
      const spread=/价差/u.test(text), spot=/实时|现货|节点/u.test(text);
      const name=spot?'项目实时电价五档':spread?'项目峰谷价差':/代理购电/u.test(text)?'项目代理购电单价':'项目分时电价';
      if(spot&&spread)return ask(page,name,'请选择分时电价的峰、谷档价差，或查看实时电价五档。');
      const source=adopted+(spot?' · 实时电价':spread?' · 峰段减谷段':' · 电费单与分时时段');
      if(spread){
        if(row?.peak==null||row.valley==null)return empty(page,name,source,[monthRow,['缺少档位',[row?.peak==null?'峰段':'',row?.valley==null?'谷段':''].filter(Boolean).join('、')]]);
        const price=(value:string,origin:string)=>projectAiNumber(value,4)+' 元/kWh'+(origin?' · '+origin:'');
        return card(page,name,source,[monthRow,['峰段单价',price(row.peak,row.peakSource)],['谷段单价',price(row.valley,row.valleySource)],
          ['峰谷价差',projectAiNumber(Exact.of(row.peak).sub(row.valley).text(),4)+' 元/kWh']]);
      }
      const band=/(深谷|尖|峰|平|谷)段/u.exec(text)?.[1];
      const intervals=selected.filter(f=>f.label.endsWith('段时段')&&(!band||f.label===band+'段时段'));
      const timeOnly=/时段|几点/u.test(text)&&!/单价|电价/u.test(text);
      const agency=selected.filter(f=>f.label==='代理购电单价');
      const prices=band?row?.rows.filter(([name])=>name===band+'段')??[]:row?.rows??[];
      const rows:ProjectAiCard['rows']=spot?selected.filter(f=>f.label.startsWith('实时电价')&&f.label!=='实时电价节点').map(f=>[f.label,f.value]):
        /代理购电/u.test(text)?agency.map(f=>[f.label,f.value]):
        [...intervals.map((f):[string,string]=>[f.label,f.value]),...(!timeOnly?prices:[])];
      if(!rows.length)return empty(page,name,source,[monthRow]);
      const missing=spot||timeOnly||/代理购电/u.test(text)?[]:(band?[band+'段']:bands).filter(tier=>!prices.some(([key])=>key===tier));
      return card(page,name,source,[monthRow,...rows,...(missing.length?[['无已采用单价',missing.join('、')] as [string,string]]:[])]);
    }
    const band=/(深谷|尖|峰|平|谷)段用电量/u.exec(text)?.[1];
    const field=band?band+'段用电量':/最大需量/u.test(text)?'最大需量':/最大负荷|峰值负荷/u.test(text)?'最大负荷':
      /票面总电量/u.test(text)?'票面总电量':'月用电量';
    const fact=selected.find(f=>f.label===field);
    const source=adopted+(field==='最大负荷'&&loadOrigin?' · '+loadOrigin+' · 已有小时值最大值':' · 电费单');
    return fact?card(page,field,source,[[month+' · '+field,fact.value]]):empty(page,field,source,[monthRow]);
  }

  if(/负荷(?:曲线)?.*(?:来源|依据|哪来|怎么来)|用电曲线.*来源/u.test(text)){
    if(hasCalendarMonth(text)){
      const month=monthFor(text,currentMonth,state?.businessMonth,months(facts.filter(f=>f.label==='最大负荷')));
      if(!month)return ask('BASICS','负荷来源','请提供要查看的年月。');
      const exists=facts.some(f=>f.label==='最大负荷'&&f.period===month);
      return exists&&loadOrigin?card('BASICS','负荷来源',adopted,[['月份',month],['负荷来源',loadOrigin]]):
        empty('BASICS','负荷来源',adopted,[['月份',month]]);
    }
    return loadOrigin?card('BASICS','负荷来源',adopted,[['负荷来源',loadOrigin]]):empty('BASICS','负荷来源',adopted);
  }
  if(/^(?:(?:这个|当前|本)项目(?:的)?)?(?:负荷|用电负荷)(?:情况|是多少|多大|多少|怎么样)?[？?。]?$/u.test(text))
    return ask('BASICS','项目负荷','要查负荷来源、月用电量还是某月最大负荷？');

  if(/年用电量|年耗电量|一年.*用电量/u.test(text)&&!hasCalendarMonth(text)){
    const value=state?.defaultValues.find(([label])=>label==='年用电量')?.[1];
    const source='基础信息 · 当前项目参数 · 设置的年用电量';
    if(/第\s*\d+\s*年|首年|运营期|20\d{2}年/u.test(text))
      return empty('BASICS','指定年度用电量','请按年月查询本项目已采用的月用电量');
    return value?card('BASICS','年用电量',source,[['年用电量',value]]):empty('BASICS','年用电量',source);
  }

  if(!/方案|推荐|寻优|敏感性|历史|发电量|装机.{0,8}收益/u.test(text)&&
    (/装机容量|装机规模|装机(?:是|有|了|为)?(?:多少|多大)|储能.{0,8}(?:多大|容量|充电功率|放电功率)|(?:光伏|风电).{0,6}容量/u.test(text))){
    const page='ASSUMPTIONS',label='当前项目装机';
    const models=requestedModels.length?requestedModels:details?.models.length===1?details.models:[];
    if(!models.length&&details?.models.length)return ask(page,label,'请指定模型：'+details.models.map(model=>modelNames[model]).join('、')+'。');
    if(!models.length)return empty(page,label,current);
    if(hasCalendarMonth(text)||/第\s*\d+\s*年|首年|运营期|上次|测算时/u.test(text))
      return empty(page,label,'这里读取当前项目参数，指定时期请核对相应已保存方案');
    const rows=models.flatMap((model):[string,string][]=>{
      if(!details?.models.includes(model))return [[modelNames[model],'当前项目未采用']];
      const keys=model==='STORAGE'
        ? /放电功率/u.test(text)?['dischargePowerKw']:/充电功率/u.test(text)?['chargePowerKw']:['capacityKwh']
        : model==='PV'||model==='WIND'?['capacityKw']:['ratedPowerKw','count'];
      return keys.map(key=>{
        const fact=facts.find(f=>f.page===page&&f.model===model&&f.parameterKey===key);
        const fallback=key==='capacityKw'&&model==='PV'?state?.defaultValues.find(([label])=>label==='光伏装机容量')?.[1]:
          key==='capacityKwh'?state?.defaultValues.find(([label])=>label==='储能容量')?.[1]:undefined;
        const title=key==='capacityKw'?modelNames[model]+'装机容量':key==='capacityKwh'?'储能容量':
          key==='chargePowerKw'?'单台充电功率':key==='dischargePowerKw'?'单台放电功率':
          key==='count'?modelNames[model]+'台数':modelNames[model]+'单台额定功率';
        return [fact?.label??title,fact?.value??fallback??'暂无对应参数'];
      });
    });
    return card(page,label,current,rows);
  }

  if(/方案|寻优|敏感性|投资单价|第三方|补贴/u.test(text))return;
  const equity=/资本金/u.test(text);
  const investor=/资方|投资方/u.test(text), market=/市场(?:算法|口径|版|\s|$|[。？?])|市场(?:的)?(?:IRR|收益率|回收期|净收入)/iu.test(text);
  const periodic=/业主.*(?:收益|赚多少)|收入|支出|净利润|净现金/u.test(text)&&!/收益率|净收入/u.test(text);
  const metric=/IRR|(?:内部|投资|资本金|动态)收益率|收益率/iu.test(text)?'IRR':/回本|回收期|多久回收/u.test(text)?'PAYBACK':
    /NPV|净现值/iu.test(text)?'NPV':/全投资净收入/u.test(text)?'NET':/总投资|投资额|投资金额/u.test(text)?'INVESTMENT':null;
  if(!metric&&!periodic&&!/收益(?:是多少|多少|怎么样|如何|好不好)|赚多少/u.test(text))return;
  const page='FINANCE',label='项目收益与财务指标',saved='财务分析 · 已保存测算结果';
  if(!metric&&!periodic)return ask(page,label,'要查业主收益、项目收入、IRR 还是回收期？');
  if(investor===market)return ask(page,label,'要查资方口径还是市场口径？');
  if(requestedModels.length>1||independent&&!requestedModels.length)return ask(page,label,'请指定要查的单个模型；项目整体请说明按项目整体查询。');
  const model=requestedModels[0];
  const basis=market?'MARKET':'INVESTOR';
  const source=saved+' · '+bases[basis]+'口径 · '+(model?modelNames[model]+' · '+(independent?'独立运行':'项目内单模型'):'项目整体');
  if(!state?.result)return empty(page,label,source);
  const qualified=facts.filter(f=>f.page===page&&f.basis===basis&&f.model===model&&(f.scope==='INDEPENDENT')===independent);
  const year=text.match(/第\s*(\d{1,2})\s*年/u)?.[1];
  const first=/首年|第一年/u.test(text), lifecycle=/运营期|全周期/u.test(text), calendar=hasCalendarMonth(text);
  const period=calendar?monthFor(text,currentMonth,state.businessMonth,months(qualified)):year?'Y'+Number(year):undefined;
  if(calendar&&!period)return ask(page,label,'请提供要查询的完整年月，例如「2026年10月」。');
  if(metric){
    if(calendar||year||first)return empty(page,label,source,[['口径说明','此指标按完整运营期展示，未提供所问时期的同名指标。']]);
    const prefix=equity?'资本金':'全投资';
    const labels=metric==='IRR'?[prefix+(market?'收益率':'动态收益率'),...(!market&&equity?['资本金内部收益率']:[])]:
      metric==='PAYBACK'?[prefix+(market?'回收期':'动态回收期')]:
      metric==='INVESTMENT'?['总投资']:metric==='NET'?(market?['全投资净收入']:[]):(market?[]:['全投资净现值','项目净现值']);
    const result=qualified.find(f=>!f.period&&labels.includes(f.label));
    const compact=!market&&!model&&!independent?state.result.metrics.find(([key])=>labels.includes(key)):undefined;
    const found:[string,string]|undefined=result?[result.label,result.value]:compact?.[1]!=='未计算'?compact:undefined;
    return found?card(page,found[0],source,[found]):empty(page,label,source);
  }
  if(!calendar&&!year&&!first&&!lifecycle)return ask(page,label,'想查首年、整个运营期，还是指定运营年度或月份？');
  const field=/业主/u.test(text)?'业主收益':/节省电费/u.test(text)?'收入及节省电费':/净利润/u.test(text)?'净利润':
    /净现金/u.test(text)?'经营净现金收入':/支出/u.test(text)?'支出合计':'收入合计';
  const key=(period?'':first?'首年':'运营期')+field+(lifecycle&&!period&&field==='净利润'?'合计':'');
  const fact=qualified.find(f=>f.label===key&&f.period===period);
  const periodText=period?.startsWith('Y')?'第 '+period.slice(1)+' 年':period;
  return fact?card(page,field,source,[[[periodText,key].filter(Boolean).join(' · '),fact.value]]):
    empty(page,field,source,periodText?[['所问时期',periodText]]:[]);
}
