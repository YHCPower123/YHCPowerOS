import { readAgencyPrice } from './billAgencyPrice';
import type { CatalogQueryWorkflow, ClassifiedResponse, GeoNavigationRegion } from './catalogQueryWorkflow';
import type { CatalogContentScope, CatalogRecord } from './catalogTypes';
import { Exact } from './economicDecimal';
import {tariffLocation,tariffSource,type TariffOriginalRef} from "./tariffSource";
import { assistantBoundary } from './assistantIntent';
import { isSystemGuideQuestion } from './systemGuide';
import {selectSpotMonths,spotLocalRegionChain,type SpotPricePort,type SpotMonth} from './spotPriceLibrary';

const tariffTerms = /代理购电(?:单价|价格?)?|实时节点(?:电价)?|电价|购电单价|现货价格|峰谷价差|分时时段|峰谷时段|时段规则/u;
const tutorial = /为什么|什么是|什么意思|怎么|怎样|如何|计算方法|区别|差异|原理|优缺点|解释|说明|好处/u;
const fieldReply = /全省通用|省级通用|按省级|只看时段|^(?:那|看看|查|请问)?(?:各档)?(?:单价|时段)(?:呢|是多少|是什么)?[？?。]?$/u;
const calendarMonth = /(20\d{2})\s*(?:年|[-/])\s*(\d{1,2})(?:月|\b)/u;
const relativeMonth = /[上下]个?月|这个月|本月|当月/u;

function isExplanation(text:string,dated:boolean) {
  return tutorial.test(text) || (text.includes('是什么') && !dated && !fieldReply.test(text));
}

function businessMonth(text: string, today: Date | null) {
  const explicit = text.match(calendarMonth);
  if (explicit && Number(explicit[2])>=1 && Number(explicit[2])<=12) return explicit[1] + '-' + explicit[2]!.padStart(2, '0');
  const relative = text.match(relativeMonth);
  if (!relative || !today) return undefined;
  const offset = relative[0].startsWith('上') ? -1 : relative[0].startsWith('下') ? 1 : 0;
  const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  return month.getFullYear() + '-' + String(month.getMonth() + 1).padStart(2, '0');
}

function monthLabel(month: string) {
  return month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月';
}

// Catalog lookup is a read-only capability of the daily desktop workspace.
// A question mark does not imply a model call. Mentioning a tariff in a
// quotation, an explanation or a project instruction is not a price lookup.
export function isDailyTariffLookup(question:string,boundary=assistantBoundary(question),previous?:PendingTariffQuestion):boolean {
  if(boundary.source!=='DAILY'||!boundary.allowed.includes('READ_ONLY')||boundary.target!=='NONE'||
    boundary.knowledge||boundary.reported||boundary.refused||boundary.exportOnly||isSystemGuideQuestion(question))return false;
  const text=question.normalize('NFKC').replace(/\s/g,'').replace(/[?。!]+$/u,'');
  if(/(?:不要|不用|无需|不想|不必|先不|暂不|别|禁止)(?:再|帮我|给我|去)*(?:查|看|读|提供|显示)/u.test(text))return false;
  if(/项目|方案|测算|收益|影响|分析|预测|趋势|如果|假如|假设|引用|知识库|[“”「」『』"]/u.test(text))return false;
  const dated=calendarMonth.test(text)||relativeMonth.test(text);
  if(isExplanation(text,dated))return false;
  const field=tariffTerms.exec(text);
  if(!field){
    if(!previous)return false;
    if(fieldReply.test(text))return true;
    if(/吗|什么|多少|能否|是否|请问|为何/u.test(text))return false;
    // The catalog must still match actual regions, dates and available choices.
    const location=previous.fields?.some(f=>f.id==='location')||/[省市区县]$/u.test(text);
    return dated || /^(?:那|换成|改为|改查)?\d{1,2}月(?:呢)?$/u.test(text) ||
      dimensions.some(([, , pattern])=>pattern.test(text)) ||
      !!previous.choices?.some(choice=>normalized(text)===normalized(choice)) ||
      (!!location && /^[\p{Script=Han}、,]{2,30}$/u.test(text));
  }
  // Strip only catalog qualifiers. A date alone does not turn a comparison
  // or a free-form question into a single-month catalog lookup.
  let suffix=text.slice(field.index+field[0].length).replace(calendarMonth,'').replace(relativeMonth,'');
  for(const [, , pattern] of dimensions)suffix=suffix.replace(pattern,'');
  suffix=suffix.replace(/[,、：:]/gu,'');
  return (dated && suffix==='是什么') ||
    /^(?:表|目录|查询|呢|(?:是|为|有)?(?:多少|几点|几时|哪些|哪几个)(?:钱|元|一度|时段|钱一度|元一度)?)?$/u.test(suffix);
}

export function platformTariffGuidance(question: string, today: Date | null = new Date()): string | null {
  const text = question.normalize('NFKC');
  if (!isDailyTariffLookup(question)) return null;
  const month = businessMonth(text, today);
  const period = month ? monthLabel(month) : '所需月份';
  return `查询 ${period}的分时电价，请确认实际电价区域，必要时细化到市或区县。你要看峰、平、谷的分时时段，还是各档单价？查单价还需选择适用的用电类别、电压等级和计费方式。也可以在电价库按地区和月份查看。`;
}

export interface PendingTariffQuestion {
  month?: string;
  inputs: string[];
  choices?: string[];
  kind?: TariffKind;
  scopeKey?:string;
  fields?:TariffQuestionField[];
  locationPending?:boolean;
  nodeId?:string;
  regionId?:string;
}
export type TariffKind='TOU'|'PROXY'|'BOTH'|'SPOT';
export interface TariffQuestionField {id:string;label:string;kind:'text'|'radio';required:true;options?:{value:string;label:string}[];placeholder?:string;maxLength?:number}
export interface TariffDetail {
  originals?:TariffOriginalRef[];
  kind:TariffKind;countryCode:string;scopeType:CatalogContentScope['scopeType'];ownerOemId:string|null;
  month:string;province:string;city?:string;county?:string;provinceId:string;cityId?:string;countyId?:string;
  dimensions:Record<string,string|boolean|null>;nodeId?:string;releaseId?:string;
}
interface TariffReply { text: string; pending?: PendingTariffQuestion;context?:PendingTariffQuestion;card?:TariffDetail }
const sourceKey=(scope:CatalogContentScope)=>JSON.stringify([scope.countryCode,scope.scopeType,scope.ownerOemId,[...scope.featureCodes].sort()]);
export function tariffContextFromDetail(card:TariffDetail,scope:CatalogContentScope|null):PendingTariffQuestion|undefined{
  if(!scope||card.countryCode!==scope.countryCode||card.scopeType!==scope.scopeType||card.ownerOemId!==scope.ownerOemId)return undefined;
  return {kind:card.kind,month:card.month,scopeKey:sourceKey(scope),regionId:card.countyId??card.cityId??card.provinceId,...(card.nodeId?{nodeId:card.nodeId}:{}),inputs:[[card.province,card.city,card.county].filter(Boolean).join(' / '),card.month,...Object.values(card.dimensions).map(displayDimension).filter(Boolean),...(card.nodeId?[card.nodeId]:[])]};
}
function queryKind(text:string):TariffKind|undefined{
  if(/实时电价|实时节点|节点电价|现货电价|现货价格/u.test(text))return 'SPOT';
  if(/只看时段|分时时段|峰谷时段|时段规则|峰谷.{0,6}几点|^(?:那|看|查)?时段(?:呢)?[？?。]?$/u.test(text)&&!/单价|价差/u.test(text))return 'TOU';
  if(/代理购电|各档单价|峰谷价差|购电单价/u.test(text))return 'PROXY';
  return /电价/u.test(text)?'BOTH':undefined;
}
const questionField=(id:string,label:string,options?:string[]):TariffQuestionField=>({id,label,kind:options?'radio':'text',required:true,...(options?{options:options.map(value=>({value,label:value}))}:{maxLength:100})});

const dimensions = [
  ['userCategory', '用电类别', /工商业(?:用电)?|大工业(?:用电)?|一般工商业|居民(?:生活)?用电|农业(?:生产)?用电/u],
  ['userType', '用户类型', /常规代理购电|普通代理购电|1\.5倍(?:代理购电)?|市场化用户/u],
  ['billingMode', '计费方式', /两部制|单一制|单部制|三部制/u],
  ['voltageLevel', '电压等级', /(?:\d+(?:\.\d+)?\s*(?:[-—–~至]\s*\d+)?)\s*(?:[（(]\d+[)）])?\s*(?:kV|千伏)(?:及以上|及以下|以下)?/iu],
  ['capacityBand', '容量档位', /\d+\s*(?:kVA|千伏安)/iu],
  ['priceComponent', '价格口径', /到户分时电价|TOTAL_RETAIL_TOU/u],
  ['taxIncluded', '税费口径', /不含税|含税/u],
] as const;

function normalized(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
    .replace(/[—–~至]/gu, '-').replace(/kv/gu, '千伏')
    .replace(/^工商业$/u, '工商业用电').replace(/^单部制$/u, '单一制');
}

function matchingRegions(text: string, rows: readonly GeoNavigationRegion[]) {
  const matches = rows.filter(row => {
    const short = row.displayName.replace(/壮族自治区$|回族自治区$|维吾尔自治区$|自治区$|特别行政区$|[省市区县]$/u, '');
    return text.includes(row.displayName) || (short.length >= 2 && text.includes(short));
  });
  const ancestors = new Set<string>();
  for (const match of matches) {
    const parent = rows.find(row => row.regionObjectId === match.parentRegionObjectId);
    if (parent) ancestors.add(parent.regionObjectId);
    if (parent?.parentRegionObjectId) ancestors.add(parent.parentRegionObjectId);
  }
  return matches.filter(row => !ancestors.has(row.regionObjectId));
}

function locationPath(region: GeoNavigationRegion, rows: readonly GeoNavigationRegion[]) {
  const parent = rows.find(row => row.regionObjectId === region.parentRegionObjectId);
  const county = region.level === 'DISTRICT' || region.level === 'COUNTY' ? region : undefined;
  const city = region.level === 'CITY' ? region : parent?.level === 'CITY' ? parent : undefined;
  const province = region.level === 'PROVINCE' ? region
    : rows.find(row => row.regionObjectId === (city?.parentRegionObjectId ?? region.parentRegionObjectId) && row.level === 'PROVINCE');
  return province ? { province, city, county } : undefined;
}

const tiers = [['SHARP', '尖'], ['PEAK', '峰'], ['FLAT', '平'], ['VALLEY', '谷'], ['DEEP_VALLEY', '深谷']] as const;
const dayLabels: Record<string, string> = {
  ALL_DAYS: '每日', ORDINARY: '普通日', WORKDAY: '工作日', WEEKEND: '周末', HOLIDAY: '节假日',
  MON_SAT: '周一至周六', SATURDAY: '周六', SUNDAY: '周日',
};
const time = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');

function sources(record: CatalogRecord | undefined) {
  if (!record) return '';
  return tariffSource(record).text;
}

/** Presentation only, including known old answers. Never rewrites archived turns. */
export function tariffAnswerText(text:string,detail?:TariffDetail):string {
  if(!/分时时段|代理购电|平台分时电价|电价目录/u.test(text))return text;
  const uuid='[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
  const header=text.replace(/^([^\n·]+)(?= · \d{4} 年 \d{1,2} 月 · (?:分时时段|代理购电价|平台分时电价|实时节点))/u,
    path=>tariffLocation(path.split(' / ')));
  const readable=header.split('\n').map(line=>! /https?:\/\//u.test(line)
    && /(?:LOOPBACK|CATALOG)_[A-Z0-9_]+/u.test(line)
    && /^(?:(?:平台)?电价.*(?:失败|错误|不可用)|(?:Error:[ 　]*)?(?:LOOPBACK|CATALOG)_)/u.test(line.trim())
      ? '电价资料暂时未能读取，请稍后重试。':line).join('\n');
  const presented=readable.replace(new RegExp('(?:分时时段出处|代理购电价出处)[\\t 　]*平台目录发布记录[\\t 　]*'+uuid+'(?:[\\t 　]*[、,，·][\\t 　]*'+uuid+')*','gu'),'')
    .replace(/[ 　]*[·｜][ 　]*[A-Z]{2,5}-20\d{2}-[A-Z0-9-]+\b/gu,'')
    .replace(/\bTOTAL_RETAIL_TOU\b/gu,'到户分时电价')
    .split('\n').filter(line=>line.trim()).join('\n');
  if(detail && detail.kind!=='SPOT' && !/分时时段出处|代理购电价出处|历史答复未附原文链接/u.test(presented)
    && /代理购电价（元|到户分时单价|每日\s+尖|每日\s+峰/u.test(presented)){
    return presented+'\n来源　平台电价库 · 历史答复未附原文链接';
  }
  return presented;
}

function displayDimension(value: unknown) {
  return value==='TOTAL_RETAIL_TOU'?'到户分时电价':typeof value === 'string' ? value : value === true ? '含税' : value === false ? '不含税' : '';
}

function publishedRow(item: ClassifiedResponse, category: string) {
  return item.status === 'RESOLVED' && item.record?.release.categoryCode === category && item.record.release.status === 'PUBLISHED'
    ? item.record : undefined;
}

function resultText(month: string, location: string, tou: CatalogRecord | undefined, tariff: CatalogRecord | undefined, priceStatus: string,kind:TariffKind,touStatus:string) {
  const lines = [`${location} · ${monthLabel(month)} · ${kind==='TOU'?'分时时段':kind==='PROXY'?'代理购电价':'平台分时电价'}`];
  const periods: { month: number; dayTypeCode: string; tierCode: string; startMinute: number; endMinute: number }[] = tou?.data.periods ?? [];
  const monthly = periods.filter(period => period.month === Number(month.slice(5)));
  if (kind!=='PROXY'&&monthly.length) {
    const days = [...new Set(monthly.map(period => period.dayTypeCode))];
    const schedules = days.map(day => {
      const bands = tiers.flatMap(([code, label]) => {
        const spans = monthly.filter(period => period.dayTypeCode === day && period.tierCode === code)
          .sort((a, b) => a.startMinute - b.startMinute).map(period => time(period.startMinute) + '–' + time(period.endMinute));
        return spans.length ? [label + ' ' + [...new Set(spans)].join('、')] : [];
      });
      return (dayLabels[day] ?? day) + '　' + bands.join('；');
    });
    lines.push('分时时段' + (tou?.data.displayName ? ' · ' + tou.data.displayName : ''), ...schedules);
  } else if(kind!=='PROXY')lines.push(touStatus==='STOPPED'?'该月分时时段已停用。':'该月暂无可用的分时时段。');
  if (kind!=='TOU'&&tariff) {
    const rates: { tierCode: string; energyPrice: string | number | null }[] = tariff.data.rates ?? [];
    const price = (tier: string) => rates.find(rate => rate.tierCode === tier)?.energyPrice;
    const peak = price('PEAK'), valley = price('VALLEY');
    const labels = dimensions.map(([key]) => displayDimension(tariff.data[key])).filter(Boolean);
    if (labels.length) lines.push('适用条件　' + labels.join(' · '));
    lines.push('代理购电价（元/kWh） '+(readAgencyPrice(tariff.data)??'未公布'),
      '到户分时单价（元/kWh）', tiers.map(([code, label]) => label + ' ' + (price(code) ?? '未公布')).join('；'),
      '峰谷价差（峰－谷）　' + (peak == null || valley == null ? '缺少峰价或谷价，无法计算' : Exact.of(String(peak)).sub(String(valley)).text() + ' 元/kWh'));
  } else if(kind!=='TOU')lines.push(priceStatus === 'STOPPED' ? '该月适用代理购电价已停用。' : '该月暂无适用的代理购电价，无法计算峰谷价差。');
  const touSource=sources(tou),tariffSource=sources(tariff);
  if (touSource) lines.push('分时时段出处　' + touSource);
  if (tariffSource) lines.push('代理购电价出处　' + tariffSource);
  return tariffAnswerText(lines.join('\n'));
}

export async function answerPlatformTariff(
  message: string, previous: PendingTariffQuestion | undefined,
  catalog: Pick<CatalogQueryWorkflow, 'navigation' | 'geo' | 'query' | 'collection'> | null,
  scope: CatalogContentScope | null, today = new Date(),spot?:Pick<SpotPricePort,'regions'|'year'|'month'>|null,
): Promise<TariffReply | null> {
  const text = message.normalize('NFKC').trim();
  if (isExplanation(text,!!businessMonth(text,today))) return null;
  const starts = tariffTerms.test(text);
  const base=previous?.scopeKey===(scope?sourceKey(scope):undefined)?previous:undefined;
  if (!starts && !base) return null;
  const monthOnly=text.match(/(?:改为|改查|换成|查询|看)?\s*(0?[1-9]|1[0-2])月/u);
  const explicitMonth = businessMonth(text, today)??(monthOnly&&base?.month?base.month.slice(0,5)+monthOnly[1]!.padStart(2,'0'):undefined);
  const month = explicitMonth ?? base?.month;
  const kind=queryKind(text)??(base?.kind==='TOU'&&/单价/u.test(text)?'PROXY':base?.kind)??'BOTH';
  const inputs = [...(base?.inputs ?? []), text].slice(-8);
  const context:PendingTariffQuestion={inputs,kind,...(month?{month}:{}),...(scope?{scopeKey:sourceKey(scope)}:{}),...(kind==='SPOT'&&base?.nodeId?{nodeId:base.nodeId}:{}),...(base?.regionId?{regionId:base.regionId}:{})};
  const ask = (text: string, fields:TariffQuestionField[]=[]): TariffReply => ({text,pending:{...context,fields,choices:fields.flatMap(f=>f.options?.map(o=>o.value)??[])}});
  const rawMonth=text.match(calendarMonth);
  if(rawMonth&&(Number(rawMonth[2])<1||Number(rawMonth[2])>12)){delete context.month;return ask('请填写有效的查询年月，例如 2026年10月。',[questionField('month','查询年月')]);}
  if (!month) {
    if (!starts && !isDailyTariffLookup(text,undefined,base)) return null;
    return ask('请补充查询月份，例如 2026年10月。已提供的其他条件会继续采用。',[questionField('month','查询年月')]);
  }
  if (!scope || (!catalog&&kind!=='SPOT')) return { text: '暂时查不到电价，请检查网络和登录状态后重试。' };
  if (scope.countryCode !== 'CN') return { text: '对话里目前只能查中国电价。请切换到中国，或打开电价库查询当前国家。' };

  try {
    const spotContext=kind==='SPOT'?await spot?.regions?.({source:'platform',countryCode:scope.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']}}):null;
    if(kind==='SPOT'&&(!spot||!spotContext))return {text:'暂时查不到实时节点电价，请在电价库检查连接后重试。',context};
    if(spotContext&&(spotContext.countryCode!==scope.countryCode||spotContext.scopeType!==scope.scopeType||spotContext.ownerOemId!==scope.ownerOemId))throw Error('TARIFF_SOURCE_MISMATCH');
    const regions:readonly GeoNavigationRegion[]=spotContext?spotContext.regions.filter(r=>r.level!=='COUNTRY').map(r=>({regionObjectId:r.id,regionReleaseId:'',parentRegionObjectId:r.parentId,regionCode:r.code,displayName:r.name,level:r.level as GeoNavigationRegion['level']})):(await catalog!.navigation(scope, month)).response.regions;
    if(!regions.length)return {text:`${monthLabel(month)}暂时没有可查询的电价。请先更新数据，查询条件仍保留。`,context};
    const currentMatches = matchingRegions(text, regions);
    const priorChoices = base?.choices ?? [];
    const recognized = currentMatches.length || explicitMonth || dimensions.some(([, , pattern]) => pattern.test(text))
      || priorChoices.some(choice => normalized(text).includes(normalized(choice))) || fieldReply.test(text);
    if(!currentMatches.length&&(base?.locationPending||/(?:改查|改为|换成|地区|地点).*(?:省|市|区|县)/u.test(text))){context.locationPending=true;return ask('未能确定这次填写的用电地区，请选择或填写实际省市。',[questionField('location','用电地区')]);}
    if (!starts && !recognized) {
      if(base?.fields?.some(f=>f.id==='location') && isDailyTariffLookup(text,undefined,base)) {
        context.locationPending=true;
        return ask('未能确定这次填写的用电地区，请选择或填写实际省市。',[questionField('location','用电地区')]);
      }
      return null;
    }
    const matches = inputs.map(input => matchingRegions(input, regions)).reverse().find(rows => rows.length) ?? [];
    const label = monthLabel(month);
    const region = matches.length === 1 ? matches[0] : undefined;
    const location = region && locationPath(region, regions);
    if (!location) return ask(`${label}的电价需要确认用电地点。请回复省市，必要时补充区县。`,[questionField('location','用电地区')]);
    const { province, city, county } = location;
    if (!city && !county && regions.some(row => row.parentRegionObjectId === province.regionObjectId)
        && !inputs.some(input => /全省通用|省级通用|按省级/u.test(input))) {
      return ask(`${province.displayName} · ${label}。请补充实际用电所在的市或区县。`,[questionField('location','用电地区')]);
    }
    const path = { provinceObjectId: province.regionObjectId, ...(city ? { cityObjectId: city.regionObjectId } : {}),
      ...(county ? { countyObjectId: county.regionObjectId } : {}) };
    const locationLabel = tariffLocation([province,city,county].flatMap(row=>row?[row.displayName]:[]));
    const card:TariffDetail={kind,countryCode:scope.countryCode,scopeType:scope.scopeType,ownerOemId:scope.ownerOemId,month,
      province:province.displayName,provinceId:province.regionObjectId,...(city?{city:city.displayName,cityId:city.regionObjectId}:{}),...(county?{county:county.displayName,countyId:county.regionObjectId}:{}),dimensions:{}};
    if(kind==='SPOT'){
      if(context.regionId&&context.regionId!==region!.regionObjectId)delete context.nodeId;
      context.regionId=region!.regionObjectId;
      const chain=spotLocalRegionChain(spotContext!,scope.countryCode,region!.regionObjectId);
      const request={source:'platform' as const,countryCode:scope.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain};
      const records=await spot!.year(request,Number(month.slice(0,4)));
      const candidates=selectSpotMonths(records,scope.countryCode,chain,Number(month.slice(0,4)))[Number(month.slice(5))-1]!.candidates;
      if(!candidates.length)return {text:`${locationLabel} · ${label}暂无适用的实时节点电价，不以其他地区或月份的价格代替。`,context,card};
      const names=[...new Set(candidates.map(r=>r.displayName))];
      const selected=inputs.slice().reverse().map(input=>candidates.filter(r=>input===r.nodeId||input===r.displayName||input.includes(r.displayName))).find(rows=>rows.length);
      if(!selected?.length&&context.nodeId&&!candidates.some(r=>r.nodeId===context.nodeId))return ask(`${locationLabel} · ${label}原节点暂无可用资料，请明确选择其他节点后再查。`,[questionField('node','实时节点',names)]);
      const row=selected?.length===1?selected[0]:context.nodeId?candidates.find(r=>r.nodeId===context.nodeId):candidates.length===1?candidates[0]:undefined;
      if(!row)return ask(`${locationLabel} · ${label}有多个实时节点，请选择本次要看的节点。`,[questionField('node','实时节点',names)]);
      const result=await spot!.month({...request,nodeId:row.nodeId},month,row.releaseId);
      if(!result||result.countryCode!==scope.countryCode||result.nodeId!==row.nodeId||result.regionObjectId!==row.regionObjectId||result.billingPeriod!==month||result.summary.yearMonth!==month||(row.releaseId&&result.releaseId!==row.releaseId))throw Error('TARIFF_VERSION_MISMATCH');
      context.nodeId=row.nodeId;
      return {text:spotResultText(locationLabel,result),context,card:{...card,nodeId:row.nodeId,...(row.releaseId?{releaseId:row.releaseId}:{})}};
    }
    const area = async (catalogType: 'tou-plans' | 'proxy-tariffs') =>
      (await catalog!.geo(scope, { priceAreaObjectId: '', month, dimensions: { ...path, catalogType } })).response;
    const [touArea, priceArea] = await Promise.all([kind==='PROXY'?null:area('tou-plans'),kind==='TOU'?null:area('proxy-tariffs')]);
    if ([touArea, priceArea].some(item => item?.status === 'AMBIGUOUS_MATCH')) {
      return ask(`${locationLabel} · ${label}对应多个实际电价区域，请补充区县后再查。`,[questionField('location','用电地区')]);
    }
    const [schedule, prices] = await Promise.all([
      touArea?.status === 'RESOLVED' && touArea.priceAreaObjectId
        ? catalog!.query(scope, { catalogType: 'tou-plans', priceAreaObjectId: touArea.priceAreaObjectId, month, dimensions: {} }) : null,
      priceArea?.status === 'RESOLVED' && priceArea.priceAreaObjectId
        ? catalog!.collection(scope, { catalogType: 'proxy-tariffs', priceAreaObjectId: priceArea.priceAreaObjectId, month, dimensions: {} }) : null,
    ]);
    const tou = schedule ? publishedRow(schedule.response, 'TOU_PLAN') : undefined;
    const items = prices?.response.items ?? [];
    const value = (item: ClassifiedResponse, key: string) => displayDimension(item.dimensions?.[key] ?? item.record?.data[key]);
    let matching = items;
    const rejected: string[] = [];
    for (const [key, field, pattern] of dimensions) {
      const options = [...new Set(items.map(item => value(item, key)).filter(Boolean))];
      for (const input of [...inputs].reverse()) {
        const exactOption=options.filter(option=>normalized(input).includes(normalized(option))).sort((a,b)=>b.length-a.length)[0];
        const explicit=[...input.matchAll(new RegExp(pattern.source,pattern.flags+'g'))].at(-1)?.[0];
        const hint = explicit&&(!exactOption||normalized(explicit).length>=normalized(exactOption).length)?explicit:exactOption;
        const query = normalized(hint ?? input);
        const exact = options.filter(option => hint ? normalized(option) === query : query.includes(normalized(option)));
        if (!hint && !exact.length) continue;
        if (!exact.length) rejected.push(field);
        matching = matching.filter(item => exact.includes(value(item, key)));
        break;
      }
    }
    if (items.length && matching.length !== 1) {
      const candidates = matching.length ? matching : items;
      const questionFields:TariffQuestionField[]=[];
      const fields = dimensions.flatMap(([key, field]) => {
        const choices = [...new Set(candidates.map(item => value(item, key)).filter(Boolean))];
        if (choices.length < 2 && !rejected.includes(field)) return [];
        questionFields.push(questionField(key,field,choices.length?choices:undefined));
        return [field + '（' + (choices.join('、') || '请核对目录') + '）'];
      });
      if (fields.length) return ask(`${locationLabel} · ${label}。\n${matching.length ? '请补充' : '未找到这组条件对应的价格，请核对'}${fields.join('、')}。`, questionFields);
      return { text: `${locationLabel} · ${label}。暂时无法确定适用的代理购电价，请在电价库核对完整条件。`,context,card };
    }
    const item = matching[0];
    const tariff = item ? publishedRow(item, 'PROXY_TARIFF') : undefined;
    if(tariff&&(tariff.data.billingPeriod!==month||tariff.data.priceAreaObjectId!==priceArea?.priceAreaObjectId))throw Error('TARIFF_VERSION_MISMATCH');
    card.dimensions=Object.fromEntries(dimensions.flatMap(([key])=>tariff&&Object.hasOwn(tariff.data,key)?[[key,tariff.data[key]]]:[]));
    if(tariff)card.releaseId=tariff.release.releaseId;
    const originals=[tou,tariff].flatMap(row=>row?tariffSource(row).original??[]:[]);
    if(originals.length)card.originals=originals;
    const result = resultText(month, locationLabel, tou, tariff, item?.status ?? priceArea?.status??'MISSING',kind,schedule?.response.status??touArea?.status??'MISSING');
    return { text: Array.from(result).length <= 2000 ? result : `${locationLabel} · ${label}的内容较多，请打开电价库查看完整时段、各档价格和出处。`,context,card };
  } catch(error) {
    if(/403|401|AUTHORIZATION/u.test(String(error)))return {text:'当前账号不能查看这项电价，请在账户与电价库核对访问状态。',context};
    if(/MISMATCH|VERSION/u.test(String(error)))return {text:'电价资料已更新或与本次查询不符，请重新查询；本次不提供旧价格。',context};
    return ask('电价读取失败，请检查网络和登录状态后重试。');
  }
}

function spotResultText(location:string,row:SpotMonth){
  const names:Record<number,string>={1:'最低价档',2:'低价档',3:'中间价档',4:'高价档',5:'最高价档'};
  const source=({SIMULATED_REFERENCE:'模拟参考数据（非实测）',CLEANED_REFERENCE:'整理的参考数据',USER_UPLOADED:'用户上传的数据'} as Record<string,string>)[row.sourceKind]??(/[\p{Script=Han}]/u.test(row.sourceKind)?row.sourceKind:'平台节点电价');
  const summary=row.summary;
  return [`${location} · ${monthLabel(row.billingPeriod)} · 实时节点电价`,
    `节点：${row.displayName} · ${source}。按该节点本月数据统计，实时五档不等于代理购电分时时段。`,
    `最低 ${summary.minimumPriceCnyPerKwh??'未公布'}；最高 ${summary.maximumPriceCnyPerKwh??'未公布'}（元/kWh）`,
    '五档均价（元/kWh）：'+[1,2,3,4,5].map(band=>names[band]+' '+(summary.bands.find(b=>b.band===band)?.averagePriceCnyPerKwh??'未公布')).join('；'),
    `数据覆盖 ${summary.sourceHourCount} 小时；缺失 ${summary.missingHourCount} 小时。`,
    '来源：实时电价库 · '+source].join('\n');
}
