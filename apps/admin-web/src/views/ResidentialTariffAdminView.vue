<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { listAdminCatalog, fetchPublishedGeoOptions, fetchResidentialEffective, fetchResidentialMonths, getAdminCatalog, createCatalogDraft, updateCatalogDraft, catalogAction, type CatalogRecord, type PriceAreaAdministrativeSelection, type PublishedGeoOptions } from '../api/catalog';
import { residentialGroupMatches } from '../lib/residentialAreaSelection';
import { getOrCreateLocalAuditActor } from '../lib/localAuditActor';
import ResidentialImportPanel from '../components/ResidentialImportPanel.vue';
import { errorText } from '../lib/errorText';

const props = defineProps<{ context?: Readonly<{ countryCode:string; year:string; month:string; groupBindings?:PublishedGeoOptions['residentialGroupBindings']; regions?:PublishedGeoOptions['regions']; location:PriceAreaAdministrativeSelection|null; priceAreaObjectId:string|null; priceAreas:readonly {objectId:string;releaseId:string;label:string}[] }> }>();
const emit = defineEmits<{ guardChange:[blocked:boolean] }>();

type Status = 'KNOWN' | 'UNKNOWN' | 'NOT_APPLICABLE';
type Fact = { status: Status; value: string | null };
type Band = 'PEAK' | 'FLAT' | 'VALLEY';
type Period = { status: Status; intervals: { startMinute: number; endMinute: number }[] };
type Tier = { lowerExclusiveKwh: string; upperInclusiveKwh: string | null; allDayPrice: Fact; prices: Record<Band, Fact> };
type Season = { seasonId: string; applicability: { kind: string; months?: number[]; startMonthDay?: string; endMonthDayExclusive?: string }; periods: Record<Band, Period>; tiers: Tier[] };
type Data = { countryCode: string; priceAreaObjectId: string; priceAreaReleaseId: string; priceAreaReferences?: {fromMonth:string;toMonthExclusive:string|null;priceAreaReleaseId:string}[]; usePurpose: 'RESIDENTIAL'; voltageBand: 'LT_1_KV'; schemeCode: string; displayName: string; effectiveFromMonth: string; effectiveToMonthExclusive: string | null; currency: string; energyUnit: string; taxTreatment: string; cycle: { kind: string; anchorMonthDay?: string | null; boundaryDescription?: string }; seasons: Season[]; provenance: { kind: string; libraryFileId?: string; recordId: string; version: string; researchCutoff?: string; readyForProductionImport?: false; fieldPaths: Record<string,string> }; sourceNotes?: string };
const bands: Band[] = ['PEAK','FLAT','VALLEY'];
const detailsOpen = ref(false);
const detailsDrawer = ref<HTMLElement|null>(null);
const detailsTrigger = ref<HTMLElement|null>(null);
type SummaryBand = Band | 'SHARP' | 'DEEP_VALLEY';
const summaryNames:Record<SummaryBand,string>={SHARP:'尖',PEAK:'峰',FLAT:'平',VALLEY:'谷',DEEP_VALLEY:'深谷'};
function displayBands(season:Season):SummaryBand[]{return (['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'] as SummaryBand[]).filter(band=>bands.includes(band as Band)||Object.hasOwn(season.periods,band)||season.tiers.some(tier=>Object.hasOwn(tier.prices,band)));}
function displayPrice(tier:Tier,band:SummaryBand){return (tier.prices as Partial<Record<SummaryBand,Fact>>)[band]??null;}
function displayPeriod(season:Season,band:SummaryBand){return (season.periods as Partial<Record<SummaryBand,Period>>)[band]??null;}
function displayMonth(season:Season,band:SummaryBand){return displayPeriod(season,band)?.status==='NOT_APPLICABLE'&&season.tiers.every(tier=>displayPrice(tier,band)?.status==='NOT_APPLICABLE')?'-':applicabilityText(season);}
const priceUnit = (value:Data)=>value.currency==='CNY'?'元/kWh':value.energyUnit||'未注明';
function factText(fact:Fact|null):string {return !fact||fact.status==='NOT_APPLICABLE'?'-':fact.status==='KNOWN'?(fact.value??'未知'):statusNames[fact.status];}
function rangeText(tier:Tier):string {
 const lower=tier.lowerExclusiveKwh==='UNKNOWN'?'下界未知':tier.lowerExclusiveKwh||'下界未填写';
 if(tier.upperInclusiveKwh===null)return tier.lowerExclusiveKwh==='UNKNOWN'?'下界未知，上界不限':`> ${lower}`;
 return `(${lower}, ${tier.upperInclusiveKwh==='UNKNOWN'?'上界未知':tier.upperInclusiveKwh}]`;
}
function applicabilityText(season:Season):string {
 const a=season.applicability;
 return a.kind==='ALL_YEAR'?'全年':a.kind==='MONTHS'?`${a.months?.join('、')||'未知'}月`:a.kind==='DATE_RANGE'?`${a.startMonthDay||'未知'} 至 ${a.endMonthDayExclusive||'未知'}（不含）`:'未知';
}
function periodDisplay(period:Period|null):string {return !period||period.status==='NOT_APPLICABLE'?'-':period.status==='KNOWN'?periodText(period)||'未知':statusNames[period.status];}
async function readSourceDetails(){
 if(!current.value||hasSourceDetails.value||busy.value)return;
 const token=generation,identity=String(current.value.release.releaseId);busy.value=true;
 try{
  const found=await getAdminCatalog('retail-tou-tariffs',identity,actor);
  if(token!==generation||String(current.value?.release.releaseId)!==identity)return;
  if(found.release.releaseId!==identity||found.release.status!==current.value!.release.status||found.release.schemaVersion!=='2.0.0'||found.data.countryCode!==data.value.countryCode||found.data.priceAreaObjectId!==data.value.priceAreaObjectId)throw new Error('数据来源已变化，请重载已保存版本。');
  const wasDirty=dirty.value;const notes=String(found.data.sourceNotes??'');
  // Trace hydration never replaces edited business values or the selected record.
  data.value.sourceNotes=notes;current.value={...current.value!,data:{...current.value!.data,sourceNotes:notes}};
  if(!wasDirty)saved.value=valueSignature();
 }catch(e){if(token===generation)message.value=`来源读取失败：${errorText(e)}`;}
 finally{if(token===generation)busy.value=false;}
}
async function openDetails(){detailsOpen.value=true;await readSourceDetails();await nextTick();if(detailsOpen.value)detailsDrawer.value?.focus();}
async function closeDetails(){detailsOpen.value=false;await nextTick();detailsTrigger.value?.focus();}
function detailsKeydown(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();void closeDetails();return;}
 if(event.key!=='Tab'||!detailsDrawer.value)return;
 const nodes=Array.from(detailsDrawer.value.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]')).filter(node=>node.getClientRects().length);
 const first=nodes[0],last=nodes.at(-1);
 if(!first){event.preventDefault();detailsDrawer.value.focus();}
 else if(event.shiftKey&&(document.activeElement===first||document.activeElement===detailsDrawer.value)){event.preventDefault();last?.focus();}
 else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===detailsDrawer.value)){event.preventDefault();first.focus();}
}

const names = { PEAK:'峰', FLAT:'平', VALLEY:'谷' };
const statuses: Status[] = ['KNOWN','UNKNOWN','NOT_APPLICABLE'];
const statusNames = { KNOWN:'已知', UNKNOWN:'未知', NOT_APPLICABLE:'不适用' };
const clone = <T,>(x:T):T => JSON.parse(JSON.stringify(x));
const unknown = ():Fact => ({ status:'UNKNOWN', value:null });
const newTier = ():Tier => ({lowerExclusiveKwh:'',upperInclusiveKwh:null,allDayPrice:unknown(),prices:{PEAK:unknown(),FLAT:unknown(),VALLEY:unknown()}});
const newSeason = ():Season => ({seasonId:'',applicability:{kind:'UNKNOWN'},periods:{PEAK:{status:'UNKNOWN',intervals:[]},FLAT:{status:'UNKNOWN',intervals:[]},VALLEY:{status:'UNKNOWN',intervals:[]}},tiers:[newTier()]});
function emptyData(country:string):Data { return {countryCode:country,priceAreaObjectId:'',priceAreaReleaseId:'',usePurpose:'RESIDENTIAL',voltageBand:'LT_1_KV',schemeCode:'',displayName:'',effectiveFromMonth:'2023-01',effectiveToMonthExclusive:null,currency:'',energyUnit:'',taxTreatment:country==='CN'?'INCLUDED':'UNKNOWN',cycle:{kind:'UNKNOWN'},seasons:[newSeason()],provenance:{kind:'SOURCE_REVIEW',libraryFileId:'',recordId:'',version:'',researchCutoff:'',readyForProductionImport:false,fieldPaths:{}},sourceNotes:''}; }
const actor = getOrCreateLocalAuditActor();
const country = ref('CN');
const data = ref<Data>(emptyData('CN'));
const current = ref<CatalogRecord|null>(null);
const records = ref<readonly CatalogRecord[]>([]);
const areas = ref<PublishedGeoOptions['priceAreas']>([]);
const sourceLocator = ref('');
const saved = ref('');
const busy = ref(false);
const message = ref('');
const errors = ref<Record<string,string>>({});
const creating = ref(false);
const writing = ref(false);
const importOpen=ref(false),importBusy=ref(false);
const scheme = ref('');
const monthAreas = ref<readonly {month:string;area:string|null;status:string}[]>([]);
const ambiguousAreaMonths = computed(()=>monthAreas.value.filter(m=>m.status==='AMBIGUOUS_MATCH').map(m=>m.month));
const effectiveRecords = ref<readonly CatalogRecord[]>([]);
const missingMonths = ref<readonly string[]>([]);
let queryAbort:AbortController|null=null;
let generation = 0;
const valueSignature = () => JSON.stringify([data.value,sourceLocator.value]);
const dirty = computed(()=>valueSignature()!==saved.value || Object.keys(errors.value).length>0);
const readOnly = computed(()=>current.value?.release.status==='PUBLISHED');
const hasSourceDetails = computed(()=>data.value.sourceNotes!==undefined);
const residentialRecords = computed(()=>records.value.filter(r=>r.release.schemaVersion==='2.0.0' && r.release.categoryCode==='RETAIL_TOU_TARIFF' && r.data.countryCode===country.value && r.data.usePurpose==='RESIDENTIAL' && r.data.voltageBand==='LT_1_KV' && (!props.context || r.release.scopeType==='GLOBAL')));
const inSelectedMonths = (r:CatalogRecord) => monthAreas.value.some(m=>m.area===r.data.priceAreaObjectId && String(r.data.effectiveFromMonth)<=m.month && (r.data.effectiveToMonthExclusive===null || m.month<String(r.data.effectiveToMonthExclusive)));
const filtered = computed(()=>props.context ? residentialRecords.value.filter(r=>r.release.status==='DRAFT' && monthAreas.value.some(m=>m.area===r.data.priceAreaObjectId)) : residentialRecords.value);
const schemes = computed(()=>[...new Map(residentialRecords.value.filter(r=>r.release.status==='PUBLISHED'&&inSelectedMonths(r)&&residentialGroupMatches(props.context?.groupBindings?.find(b=>b.objectId===r.release.objectId),props.context?.location??null,props.context?.regions??[])).map(r=>[String(r.data.schemeCode),{code:String(r.data.schemeCode),label:String(r.data.displayName)}])).values()]);
const summaryEntries = computed(()=>creating.value||current.value?.release.status==='DRAFT'||!props.context
 ? [{key:'editor',data:data.value,record:null as CatalogRecord|null}]
 : effectiveRecords.value.map(record=>({key:String(record.release.releaseId),data:record.data as Data,record})));
async function openRecordDetails(record:CatalogRecord|null,event:MouseEvent){if(record&&!readOnly.value&&current.value&&dirty.value&&record.release.releaseId!==current.value.release.releaseId)return;detailsTrigger.value=event.currentTarget as HTMLElement;if(record&&record.release.releaseId!==current.value?.release.releaseId)adopt(record);await openDetails();}
const showEditor = computed(()=>!props.context || current.value!==null || creating.value);
const canCreate = computed(()=>props.context && props.context.month && monthAreas.value.length===1 && monthAreas.value[0]?.area && props.context.priceAreas.some(a=>a.objectId===monthAreas.value[0]?.area));
watch([dirty,readOnly,writing,creating,current,importBusy],()=>emit('guardChange',writing.value || importBusy.value || Boolean((current.value||creating.value)&&!readOnly.value&&dirty.value)),{flush:'sync'});
async function imported(){if(props.context)await loadContext();else await changeCountry();}
function reset(){ detailsOpen.value=false;current.value=null;creating.value=false;data.value=emptyData(country.value);sourceLocator.value='';errors.value={};message.value='';saved.value=valueSignature(); }
async function changeCountry(){ const token=++generation;reset();records.value=[];areas.value=[];busy.value=true;try {
 const [all,geo]=await Promise.all([listAdminCatalog('retail-tou-tariffs',actor),fetchPublishedGeoOptions(country.value)]);
 if(token!==generation)return;records.value=all;areas.value=geo.priceAreas;
 }catch(e){if(token===generation)message.value=errorText(e);}finally{if(token===generation)busy.value=false;} }
function adopt(record:CatalogRecord){if(record.release.schemaVersion!=='2.0.0'||record.data.countryCode!==country.value || (props.context && !monthAreas.value.some(m=>m.area===record.data.priceAreaObjectId)))throw new Error('记录国家、价区或格式不匹配。');current.value=record;creating.value=false;data.value=clone(record.data) as Data;if(record.release.status==='DRAFT'&&data.value.countryCode==='CN')data.value.taxTreatment='INCLUDED';sourceLocator.value=String((record.release.sourceRefs as {locator:string}[])[0]?.locator??'');errors.value={};saved.value=valueSignature();}
async function open(record:CatalogRecord) {
 const token=++generation;busy.value=true;message.value='';current.value=null;
 try {
  const found=await getAdminCatalog('retail-tou-tariffs',String(record.release.releaseId),actor);
  if(token!==generation)return;
  if(found.release.releaseId!==record.release.releaseId)throw new Error('内容刚刚有变化，请重新读取。');
  adopt(found);
 }catch(e){if(token===generation)message.value=errorText(e);}
 finally{if(token===generation)busy.value=false;}
}
function areaChanged(){delete data.value.priceAreaReferences;const area=areas.value.find(a=>a.priceAreaObjectId===data.value.priceAreaObjectId);data.value.priceAreaReleaseId=area?.priceAreaReleaseId??'';}
function setStatus(fact:Fact,event:Event){fact.status=(event.target as HTMLSelectElement).value as Status;fact.value=null;}
function setPeriodStatus(period:Period,event:Event,key:string){period.status=(event.target as HTMLSelectElement).value as Status;period.intervals=[];delete errors.value[key];}
function removeSeason(index:number){data.value.seasons.splice(index,1);errors.value=Object.fromEntries(Object.entries(errors.value).flatMap(([key,value])=>{const [position,band]=key.split('-');const n=Number(position);return n===index?[]:[[`${n>index?n-1:n}-${band}`,value]];}));}
function price(tier:Tier,key:Band|'allDayPrice'){return key==='allDayPrice'?tier.allDayPrice:tier.prices[key];}
function setPrice(tier:Tier,key:Band|'allDayPrice',event:Event){price(tier,key).value=(event.target as HTMLInputElement).value;}
function clock(n:number){return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;}
function periodText(period:Period){return period.intervals.map(i=>`${clock(i.startMinute)}–${clock(i.endMinute)}`).join(', ');}
function setPeriod(period:Period,event:Event,key:string){const text=(event.target as HTMLInputElement).value;const intervals=[];for(const part of text.split(',')){const m=part.trim().match(/^(\d{2}):([0-5]\d)[–-](\d{2}):([0-5]\d)$/);if(!m){errors.value[key]='时段请填写 08:00–22:00，多段用逗号分隔；跨日拆为两段。';return;}const start=Number(m[1])*60+Number(m[2]),end=Number(m[3])*60+Number(m[4]);if(start>=end||end>1440){errors.value[key]='时段须在 00:00–24:00 内且开始早于结束。';return;}intervals.push({startMinute:start,endMinute:end});}delete errors.value[key];period.intervals=intervals;}
function setCycle(event:Event){const kind=(event.target as HTMLSelectElement).value;data.value.cycle=kind==='METERING_YEAR'?{kind,anchorMonthDay:null,boundaryDescription:''}:kind==='BILLING_MONTH'?{kind,boundaryDescription:''}:{kind};}
function setSeason(season:Season,event:Event){const kind=(event.target as HTMLSelectElement).value;season.applicability=kind==='MONTHS'?{kind,months:[]}:kind==='DATE_RANGE'?{kind,startMonthDay:'',endMonthDayExclusive:''}:{kind};}
function setMonths(season:Season,event:Event){season.applicability.months=(event.target as HTMLInputElement).value.split(',').map(x=>Number(x.trim()));}
function payload(){const old=current.value;const value=clone(data.value);if(value.countryCode==='CN')value.taxTreatment='INCLUDED';value.energyUnit=`${value.currency}/kWh`;const refs=clone((old?.release.sourceRefs??[{sourceId:crypto.randomUUID(),sourceTypeCode:'SOURCE_REVIEW',locator:sourceLocator.value}]) as {locator:string}[]);refs[0]!.locator=sourceLocator.value;return {categoryCode:'RETAIL_TOU_TARIFF',objectId:old?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,validFrom:(value.effectiveFromMonth||'2023-01')+'-01T00:00:00Z',validTo:value.effectiveToMonthExclusive?value.effectiveToMonthExclusive+'-01T00:00:00Z':null,sourceRefs:refs,data:value};}
async function save(){const token=++generation;busy.value=true;writing.value=true;message.value='';try{const body=payload();const result=current.value?await updateCatalogDraft('retail-tou-tariffs',String(current.value.release.releaseId),body,actor):await createCatalogDraft('retail-tou-tariffs',body,actor,'2.0.0');if(token!==generation)return;adopt(result);message.value='草稿已保存。';const refreshed=await refreshRecords();if(token===generation)records.value=refreshed;}catch(e){if(token===generation)message.value=errorText(e);}finally{writing.value=false;if(token===generation)busy.value=false;}}
async function publish() {
 if(!current.value||dirty.value)return;
 const token=++generation;busy.value=true;writing.value=true;message.value='';
 try {
  const result=await catalogAction('retail-tou-tariffs',String(current.value.release.releaseId),'publish',actor);
  if(token!==generation)return;
  adopt(result);message.value='已发布。';
  const refreshed=await refreshRecords();
  if(token!==generation)return;
  records.value=refreshed;
  if(props.context){scheme.value=String(result.data.schemeCode);await queryScheme();}
 }catch(e){if(token===generation)message.value=errorText(e);}
 finally{writing.value=false;if(token===generation)busy.value=false;}
}
async function copy(){if(!current.value)return;const token=++generation;busy.value=true;writing.value=true;message.value='';try{const result=await catalogAction('retail-tou-tariffs',String(current.value.release.releaseId),'copy',actor);if(token===generation){adopt(result);message.value='已复制为维护草稿；发布会替换重叠月份，并保留其余历史月份。';}}catch(e){if(token===generation)message.value=errorText(e);}finally{writing.value=false;if(token===generation)busy.value=false;}}

function readScope(area:string,months:readonly string[]){
 const first=months[0]!,last=months[months.length-1]!;const [y,m]=last.split('-').map(Number);
 return {countryCode:country.value,priceAreaObjectId:area,schemaVersion:'2.0.0',fromMonth:first,toMonthExclusive:m===12?`${y!+1}-01`:`${y}-${String(m!+1).padStart(2,'0')}`};
}
async function refreshRecords(signal?:AbortSignal){
 if(!props.context)return listAdminCatalog('retail-tou-tariffs',actor,fetch,signal);
 const area=monthAreas.value[0]?.area;
 return area?listAdminCatalog('retail-tou-tariffs',actor,fetch,signal,readScope(area,monthAreas.value.map(m=>m.month))):[];
}
async function loadContext() {
 const context=props.context;if(!context)return;
 queryAbort?.abort();const abort=new AbortController();queryAbort=abort;const token=++generation;
 country.value=context.countryCode;reset();scheme.value='';records.value=[];effectiveRecords.value=[];monthAreas.value=[];missingMonths.value=[];busy.value=true;
 try {
  if(!context.location&&!context.priceAreaObjectId)return;
  const months=context.month?[`${context.year}-${context.month}`]:Array.from({length:12},(_,i)=>`${context.year}-${String(i+1).padStart(2,'0')}`);
  // The parent supplies existing, country/path-compatible identity options.
  // Policy months select resident prices, never GEO ingestion timestamps.
  const ids=context.priceAreas.map(a=>a.objectId);
  const selected=context.priceAreaObjectId;
  const area=selected?(ids.includes(selected)?selected:null):ids.length===1?ids[0]!:null;
  const status=area?'RESOLVED':ids.length>1?'AMBIGUOUS_MATCH':'MISSING';
  const resolved=months.map(month=>({month,area,status}));
  monthAreas.value=resolved;
  if(!area)return;
  const all=await listAdminCatalog('retail-tou-tariffs',actor,fetch,abort.signal,readScope(area,months));
  if(token!==generation||abort.signal.aborted)return;
  records.value=all;monthAreas.value=resolved;
  await queryScheme();
 }catch(e){if(token===generation&&!abort.signal.aborted)message.value=errorText(e);}
 finally{if(token===generation)busy.value=false;}
}
async function queryScheme() {
 queryAbort?.abort();const abort=new AbortController();queryAbort=abort;const token=++generation;
 reset();effectiveRecords.value=[];missingMonths.value=[];busy.value=true;
 try {
  const requested=monthAreas.value;const area=requested[0]?.area;
  const batches=await Promise.all(schemes.value.map(async group=>{
   return area&&requested.length>1
    ? (await fetchResidentialMonths(country.value,area,requested.map(m=>m.month),group.code,fetch,abort.signal)).months.map(({businessMonth,...result})=>({month:businessMonth,result}))
    : await Promise.all(requested.map(async m=>({month:m.month,result:m.area?await fetchResidentialEffective(country.value,m.area,m.month,group.code,fetch,abort.signal):{status:'MISSING',record:null}})));
  }));
  if(token!==generation||abort.signal.aborted)return;
  const results=batches.flat();
  missingMonths.value=requested.filter(m=>!results.some(r=>r.month===m.month&&r.result.status!=='MISSING')).map(m=>m.month);
  if(results.some(r=>!['RESOLVED','MISSING'].includes(r.result.status)))message.value='这组居民电价有多份，请核对。';
  effectiveRecords.value=[...new Map(results.flatMap(r=>r.result.status==='RESOLVED'&&r.result.record?[[String(r.result.record.release.releaseId),r.result.record] as const]:[])).values()];
  if(effectiveRecords.value.length===1){
   const selected=effectiveRecords.value[0]!;
   const authorized=records.value.find(r=>r.release.releaseId===selected.release.releaseId&&r.release.status==='PUBLISHED');
   if(authorized)adopt(authorized);else await open(selected);
  }
 }catch(e){if(token===generation&&!abort.signal.aborted)message.value=errorText(e);}
 finally{if(token===generation)busy.value=false;}
}
function createInContext(){if(!canCreate.value||!props.context)return;reset();creating.value=true;const area=props.context.priceAreas.find(a=>a.objectId===monthAreas.value[0]?.area)!;data.value.priceAreaObjectId=area.objectId;data.value.priceAreaReleaseId=area.releaseId;data.value.effectiveFromMonth=`${props.context.year}-${props.context.month}`;saved.value=valueSignature();}
// Metadata labels/releases can refresh while a draft is being edited. Only a
// business selection change invalidates it; a late confirmation of the already
// resolved sole area is the same selection, not a request to discard edits.
const contextScope = () => props.context ? JSON.stringify([props.context.countryCode,props.context.year,props.context.month,props.context.location]) : '';
let pendingGroupRefresh=false;
watch([contextScope,()=>props.context?.priceAreaObjectId,()=>JSON.stringify(props.context?.priceAreas.map(a=>a.objectId).sort()),()=>JSON.stringify(props.context?.groupBindings)],([scope,area,ids,bindings],previous)=>{
 const [oldScope,oldArea,oldIds,oldBindings]=previous??[];
 if(scope===oldScope&&area===oldArea&&ids===oldIds){
  if(bindings!==oldBindings&&!((current.value||creating.value)&&!readOnly.value&&dirty.value)){
   if(busy.value)pendingGroupRefresh=true;else void queryScheme();
  }
  return;
 }
 const options=props.context?.priceAreas??[];
 const selected=area??(options.length===1?options[0]!.objectId:null);
 if(scope===oldScope && (current.value||creating.value) && selected===data.value.priceAreaObjectId && options.some(a=>a.objectId===selected))return;
 if(scope===oldScope && ids===oldIds && oldArea===null && area && monthAreas.value.length && monthAreas.value.every(m=>m.area===area))return;
 pendingGroupRefresh=false;
 void loadContext();
},{immediate:true,flush:'sync'});
watch(busy,value=>{if(!value&&pendingGroupRefresh){pendingGroupRefresh=false;if(!((current.value||creating.value)&&!readOnly.value&&dirty.value))void queryScheme();}});
onMounted(()=>{if(!props.context)void changeCountry();});
onBeforeUnmount(()=>{++generation;queryAbort?.abort();emit('guardChange',false);});
</script>

<template>
<section class="catalog-view residential-view" data-residential-view>
 <div v-if="!context" class="toolbar"><label>国家<select v-model="country" data-country :disabled="importBusy" @change="changeCountry"><option value="CN">中国</option><option value="VN">越南</option></select></label><button :disabled="importBusy||busy" @click="++generation;reset()">新增居民方案</button><button class="quiet" data-residential-import-open :disabled="writing||importBusy" @click="importOpen=!importOpen">{{importOpen?'收起导入':'表格导入'}}</button></div>
 <div v-else class="toolbar">
  <button :disabled="importBusy||busy||!canCreate||(!readOnly&&dirty)" data-new-residential @click="createInContext">新增居民方案</button>
  <button class="quiet" data-residential-import-open :disabled="writing||importBusy" @click="importOpen=!importOpen">{{importOpen?'收起导入':'表格导入'}}</button>
 </div>
 <ResidentialImportPanel v-if="importOpen" :country-code="country" :blocked="writing||Boolean((current||creating)&&!readOnly&&dirty)" @busy="importBusy=$event" @imported="imported" />
 <template v-if="context">
  <p v-if="busy" role="status">正在读取当前地区、月份的居民电价…</p>
  <p v-else-if="!context.location&&!context.priceAreaObjectId">请选择省、市、区县或适用的实际电价区域。</p>
  <p v-else-if="!message&&ambiguousAreaMonths.length">这个省分几个电价区域，请在上方“实际电价区域”里选择一个。</p>
  <p v-else-if="!message&&!schemes.length" data-residential-missing>还没有居民电价。</p>
  <p v-else-if="!message&&scheme&&!effectiveRecords.length" data-residential-missing>当前地区、月份暂无居民电价。</p>
  <p v-if="missingMonths.length">以下月份暂无居民电价：{{missingMonths.join('、')}}。</p>
  <div v-if="effectiveRecords.length>1" class="records"><p>这一年有多份电价，请选择一份，或在上方选择月份。</p><button v-for="record in effectiveRecords" :key="String(record.release.releaseId)" :disabled="importBusy||busy||(!readOnly&&dirty)" @click="open(record)">{{record.data.displayName}} · {{record.data.effectiveFromMonth}} 至 {{record.data.effectiveToMonthExclusive??'延续'}}</button></div>
 </template>
 <p v-if="message" role="status">{{ message }}</p><p v-for="(error,key) in errors" :key="key" role="alert">{{ error }}</p>
 <div v-if="!context||filtered.length" class="records"><p v-if="context">这个地区还没发布的草稿</p><p v-else-if="!filtered.length">该国家暂无居民记录。</p><button v-for="record in filtered" :key="String(record.release.releaseId)" data-open-record :disabled="importBusy||busy||Boolean(context&&!readOnly&&dirty)" @click="open(record)">{{ record.data.displayName }} · {{ record.data.effectiveFromMonth }} · {{ record.release.status }}</button></div>
 <div v-for="entry in summaryEntries" :key="entry.key" class="residential-summary" data-residential-summary>
  <h3 v-if="summaryEntries.length>1">{{entry.data.displayName}} · {{entry.data.effectiveFromMonth}} 至 {{entry.data.effectiveToMonthExclusive??'延续'}}</h3>
  <p v-if="summaryEntries.length>1&&!context?.groupBindings">这里有多组电价，请按各组的适用范围核对。</p>
  <p v-if="entry.record&&context?.groupBindings?.find(b=>b.objectId===entry.record?.release.objectId)?.qualification" data-residential-qualification>{{context?.groupBindings?.find(b=>b.objectId===entry.record?.release.objectId)?.qualification}}</p>
   <section v-for="(season,si) in entry.data.seasons" :key="si" class="summary-season">
   <h3 v-if="entry.data.seasons.length>1">{{applicabilityText(season)}}</h3>
   <section class="summary-card"><h3>居民阶梯与分时电价</h3><div class="table-scroll"><table class="resident-matrix" data-residential-tier-table data-residential-matrix><thead><tr><th>档位</th><th>档位范围（kWh）</th><th>电费单价（{{priceUnit(entry.data)}}）</th><th class="matrix-label"></th><th v-for="band in displayBands(season)" :key="band">{{summaryNames[band]}}</th></tr></thead><tbody>
    <tr v-for="(tier,ti) in season.tiers" :key="ti" data-summary-tier><th scope="row">第{{ti+1}}档</th><td>{{rangeText(tier)}}</td><td>{{factText(tier.allDayPrice)}}</td><td></td><td v-for="band in displayBands(season)" :key="band" :data-period="band">{{factText(displayPrice(tier,band))}}</td></tr>
    <tr data-time-row><td colspan="3"></td><th scope="row" class="matrix-label">时间</th><td v-for="band in displayBands(season)" :key="band" :data-period="band">{{periodDisplay(displayPeriod(season,band))}}</td></tr>
    <tr data-month-row><td colspan="3"></td><th scope="row" class="matrix-label">月份</th><td v-for="band in displayBands(season)" :key="band" :data-period="band">{{displayMonth(season,band)}}</td></tr>
   </tbody></table></div><p class="table-note">{{applicabilityText(season)}}；“-”表示没有这个时段。生效：{{entry.data.effectiveFromMonth}} 至 {{entry.data.effectiveToMonthExclusive??'延续'}}。</p></section>
  </section>
  <div class="summary-actions"><button data-residential-details-open :disabled="busy||importBusy||writing" @click="openRecordDetails(entry.record,$event)">详细信息</button></div>
 </div>
 <div v-show="showEditor&&detailsOpen" class="residential-details-backdrop" @click.self="closeDetails">
  <aside ref="detailsDrawer" data-residential-details class="residential-details" role="dialog" aria-modal="true" aria-labelledby="residential-details-title" tabindex="-1" @keydown="detailsKeydown">
   <header class="details-header"><h3 id="residential-details-title">详细信息 · {{data.displayName||'居民方案'}}</h3><button data-residential-details-close aria-label="关闭居民电价详细信息" @click="closeDetails">×</button></header>
 <p v-if="showEditor&&hasSourceDetails&&data.provenance.readyForProductionImport===false">资料截至 {{data.provenance.researchCutoff||'未注明'}}，等待核对。</p>
   <p v-if="current">{{readOnly?'已发布方案':'维护草稿'}} · {{data.countryCode==='CN'?'中国':data.countryCode==='VN'?'越南':data.countryCode}}</p>
   <button v-if="showEditor&&current&&!hasSourceDetails" data-source-detail :disabled="busy||importBusy" @click="readSourceDetails">查看来源</button>
 <fieldset v-if="showEditor" :disabled="importBusy||busy||readOnly" class="residential-form">
  <div class="editor">
   <label v-if="!context">实际价区<select v-model="data.priceAreaObjectId" data-area @change="areaChanged"><option value="">请选择</option><option v-for="area in areas" :key="area.priceAreaObjectId" :value="area.priceAreaObjectId">{{ area.displayName }}</option></select></label>
   <label>方案名称<input v-model="data.displayName" /></label><label>方案代码<input v-model="data.schemeCode" placeholder="例如：一户一表" /></label>
   <label>生效月份<input v-model="data.effectiveFromMonth" data-effective-from type="month" /></label><label>结束月份（不含，空为延续）<input :value="data.effectiveToMonthExclusive??''" type="month" @input="data.effectiveToMonthExclusive=($event.target as HTMLInputElement).value||null" /></label>
   <label>阶梯周期<select :value="data.cycle.kind" @change="setCycle"><option value="UNKNOWN">未知</option><option value="NOT_APPLICABLE">不适用</option><option value="CALENDAR_YEAR">自然年</option><option value="METERING_YEAR">计量年 / 非自然年</option><option value="BILLING_MONTH">账单月 / 抄表边界</option></select></label>
   <label v-if="data.cycle.kind==='METERING_YEAR'">年锚点（MM-DD，空为未知）<input :value="data.cycle.anchorMonthDay??''" @input="data.cycle.anchorMonthDay=($event.target as HTMLInputElement).value||null" /></label>
   <label v-if="'boundaryDescription' in data.cycle">结算边界说明<input v-model="data.cycle.boundaryDescription" /></label>
  </div>
  <section v-for="(season,si) in data.seasons" :key="si" class="season">
   <div class="toolbar"><label>季节标识<input v-model="season.seasonId" /></label><label>适用季节<select :value="season.applicability.kind" @change="setSeason(season,$event)"><option value="UNKNOWN">未知</option><option value="ALL_YEAR">全年</option><option value="MONTHS">月份集合</option><option value="DATE_RANGE">年内日期区间（可跨年）</option></select></label>
    <label v-if="season.applicability.kind==='MONTHS'">月份（逗号分隔）<input :value="season.applicability.months?.join(',')" @input="setMonths(season,$event)" /></label>
    <template v-if="season.applicability.kind==='DATE_RANGE'"><label>开始 MM-DD<input v-model="season.applicability.startMonthDay" /></label><label>结束 MM-DD（不含）<input v-model="season.applicability.endMonthDayExclusive" /></label></template>
   </div>
   <div class="table-scroll"><table><thead><tr><th>下界 kWh（不含）</th><th>上界 kWh（含）</th><th>不分时价</th><template v-for="band in bands" :key="band"><th>{{ names[band] }}时段</th><th>{{ names[band] }}价</th></template><th>阶梯</th></tr></thead><tbody>
    <tr v-for="(tier,ti) in season.tiers" :key="ti" data-tier-row>
     <td><input :value="tier.lowerExclusiveKwh==='UNKNOWN'?'未知':tier.lowerExclusiveKwh" aria-label="下界kWh" placeholder="数值或未知" @input="tier.lowerExclusiveKwh=($event.target as HTMLInputElement).value==='未知'?'UNKNOWN':($event.target as HTMLInputElement).value" /></td><td><input :value="tier.upperInclusiveKwh==='UNKNOWN'?'未知':tier.upperInclusiveKwh??''" aria-label="上界kWh，空为不限" placeholder="数值、未知；空为不限" @input="tier.upperInclusiveKwh=($event.target as HTMLInputElement).value==='未知'?'UNKNOWN':($event.target as HTMLInputElement).value||null" /></td>
     <td><select :value="tier.allDayPrice.status" aria-label="不分时价状态" @change="setStatus(tier.allDayPrice,$event)"><option v-for="status in statuses" :key="status" :value="status">{{ statusNames[status] }}</option></select><input :data-price="`allDayPrice-${si}-${ti}`" :value="tier.allDayPrice.value??''" :disabled="tier.allDayPrice.status!=='KNOWN'" aria-label="不分时价" @input="setPrice(tier,'allDayPrice',$event)" /></td>
     <template v-for="band in bands" :key="band"><td><select :value="season.periods[band].status" :aria-label="`${names[band]}时段状态`" @change="setPeriodStatus(season.periods[band],$event,`${si}-${band}`)"><option v-for="status in statuses" :key="status" :value="status">{{ statusNames[status] }}</option></select><input :value="periodText(season.periods[band])" :disabled="season.periods[band].status!=='KNOWN'" :aria-label="`${names[band]}时段`" @input="setPeriod(season.periods[band],$event,`${si}-${band}`)" /></td><td><select :value="tier.prices[band].status" :aria-label="`${names[band]}价状态`" @change="setStatus(tier.prices[band],$event)"><option v-for="status in statuses" :key="status" :value="status">{{ statusNames[status] }}</option></select><input :data-price="`${band}-${si}-${ti}`" :value="tier.prices[band].value??''" :disabled="tier.prices[band].status!=='KNOWN'" :aria-label="`${names[band]}价`" @input="setPrice(tier,band,$event)" /></td></template>
     <td><button :disabled="season.tiers.length===1" @click="season.tiers.splice(ti,1)">移除草稿行</button></td>
    </tr></tbody></table></div>
   <button data-add-tier @click="season.tiers.push(newTier())">增加阶梯</button><button :disabled="data.seasons.length===1" @click="removeSeason(si)">移除草稿季节</button>
  </section>
  <button @click="data.seasons.push(newSeason())">增加季节</button>
  <section class="source-details"><h3>币种、含税和来源</h3><div class="editor">
   <label>币种<input v-model="data.currency" data-currency placeholder="CNY / VND" /></label><label>单位<input :value="data.currency?`${data.currency}/kWh`:''" disabled /></label>
   <label>税口径<select v-model="data.taxTreatment" data-tax-treatment><option v-if="data.countryCode!=='CN'||readOnly" value="UNKNOWN">未知</option><option value="INCLUDED">含税</option><option v-if="data.countryCode!=='CN'||readOnly" value="EXCLUDED">不含税</option></select></label>
   <template v-if="hasSourceDetails">
   <label>来源定位<input v-model="sourceLocator" /></label><label>原记录编号<input v-model="data.provenance.recordId" /></label><label>资料版本<input v-model="data.provenance.version" /></label>
   <template v-if="data.provenance.kind==='SOURCE_REVIEW'"><label>文件编号<input v-model="data.provenance.libraryFileId" /></label><label>资料核查截止<input v-model="data.provenance.researchCutoff" type="date" /></label><p>这是整理的资料，请核对后再使用。</p></template><p v-else-if="data.provenance.kind==='USER_FILE'">来自上传的表格。</p><p v-else>测试数据</p>
   <label class="span">来源说明<textarea v-model="data.sourceNotes" /></label>
   </template>
  </div></section>
 </fieldset>
 <div v-if="showEditor" class="actions"><button v-if="readOnly" data-copy :disabled="importBusy||busy" @click="copy">复制为维护草稿</button><button data-save :disabled="importBusy||busy||readOnly||Object.keys(errors).length>0" @click="save">保存草稿</button><button data-reload :disabled="importBusy||busy||!current" @click="current&&open(current)">重载已保存值</button><button data-publish :disabled="importBusy||busy||readOnly||!current||dirty" @click="publish">发布已保存草稿</button><button v-if="context&&creating" :disabled="importBusy||busy" @click="reset">放弃新增</button></div>
 <p v-if="readOnly">已保存的项目不变。</p>
  </aside>
 </div>
</section>
</template>

<style scoped>
.residential-view>.toolbar{margin:0;border:0;box-shadow:none}
.residential-view,.residential-view.content-card{width:100%;max-width:none;box-sizing:border-box;margin-left:0;margin-right:0;padding-left:0;padding-right:0}.resident-matrix{min-width:40rem}.summary-card .matrix-label{width:4rem}
.residential-form{border:0;padding:0;margin:0;min-width:0}.table-scroll{overflow-x:auto;margin-bottom:1rem}table{width:100%;border-collapse:collapse}th,td{border:1px solid var(--yhc-line);padding:.5rem;min-width:8rem;text-align:left}td input,td select{min-width:7rem}select{padding:.6rem;border:1px solid var(--yhc-control-line);border-radius:4px;background:var(--yhc-surface);color:var(--yhc-text)}td select{width:100%;margin-bottom:.25rem}.season{margin:1rem 0;padding:1rem;border:1px solid var(--yhc-line);background:var(--yhc-surface)}.season>button{margin-right:.5rem}details{margin:1rem 0}summary{cursor:pointer;margin-bottom:1rem}

.residential-summary{margin-top:1rem}.summary-season{margin-bottom:1rem}.summary-card{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-panel,8px);background:var(--yhc-surface);overflow:hidden}.summary-card h3{margin:0;padding:.75rem 1rem;font-size:1rem;border-bottom:1px solid var(--yhc-line)}.summary-card .table-scroll{margin:0}.summary-card th,.summary-card td{min-width:0;padding:.6rem .75rem;font-size:.875rem;vertical-align:top;white-space:normal}.summary-card table{border-style:hidden}.summary-card .tier-group th{font-weight:600;background:var(--yhc-paper)}.table-note{margin:.65rem .75rem;color:var(--yhc-text-muted);font-size:.8rem}.summary-actions{display:flex;justify-content:flex-end}.residential-details-backdrop{position:fixed;inset:0;z-index:30;background:var(--yhc-overlay,rgba(0,0,0,.25))}.residential-details{box-sizing:border-box;position:absolute;inset:0 0 0 auto;width:min(58rem,100vw);padding:1.25rem;overflow:auto;background:var(--yhc-paper);color:var(--yhc-text);border-left:1px solid var(--yhc-line);box-shadow:var(--yhc-shadow-dialog)}.details-header{display:flex;justify-content:space-between;align-items:center;gap:1rem}.details-header h3{margin:0}.details-header button{width:var(--yhc-control-height);height:var(--yhc-control-height);font-size:1.5rem}.source-details{margin:1rem 0}.residential-details .actions{flex-wrap:wrap}
</style>
