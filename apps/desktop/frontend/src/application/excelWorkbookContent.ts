import { Exact } from './economicDecimal';
import { inspectLoadSamples, decimalLoadValue, LoadImportError, type LoadSample, type LoadIntervalOptions } from './loadIntervalConversion';
import { mapLoadWorksheet, type WorkbookCell, type WorkbookData, type WorkbookSheet, type LoadColumnRole } from './loadWorkbookImport';

export interface ExcelContentRow {
 month:string; totalKwh:string|null; bandKwh:(string|null)[]; bandPrices:(string|null)[]; cost:string|null;
 row:number;
}
export interface ExcelContentCandidate {
 id:string; kind:'LOAD'|'ENERGY'|'PRICE'|'BILL'|'COST'|'UNKNOWN';
 source:{fileName:string;sheet:string;headerRow:number;startRow:number;endRow:number;headers:string[];fileSha256?:string;containerFileName?:string;attachmentIndex?:number};
 scope?:'FACTORY_AGGREGATE'|'METER'|'UNCONFIRMED';
 identity:{meterNumbers:string[];customerCodes:string[];customerNames:string[];projectNames?:string[]};
 issues:string[]; samples:LoadSample[]; rows:ExcelContentRow[];
 load?:LoadIntervalOptions; originalUnit?:string; duplicateOf?:string; overlaps:string[];
}
export interface ExcelContentReview { candidates:ExcelContentCandidate[];billDocuments?:{fileName:string;pages:string[];attachmentIndex?:number}[];workbookOnlyAttachments?:number[] }
const clean=(s:string)=>s.normalize('NFKC').replace(/\s/gu,'').toLowerCase();
const text=(c:WorkbookCell|undefined)=>String(c?.value??'').trim();
const nonempty=(row:WorkbookCell[])=>row.some(c=>c.value!==null&&text(c)!=='');
const band=(s:string)=>/尖/.test(s)?0:/深谷/.test(s)?4:/谷/.test(s)?3:/峰/.test(s)?1:/平/.test(s)?2:-1;
function column(s:string):LoadColumnRole {
 if(/^(日期时间|数据时间|时间戳|timestamp|datetime)(\(.*\))?$/.test(s))return 'DATETIME';
 if(/^(用电日期|日期|date)$/.test(s))return 'DATE';
 if(/^(分时|时间|时刻|time)$/.test(s))return 'TIME';
 return 'IGNORE';
}
const monthly=(s:string)=>/^(账期|月份|年月|统计月份|结算月份|period|month)$/.test(s);
const isPrice=(s:string)=>/电价|单价|元\/(?:kw)?h/.test(s);
const isCost=(s:string)=>!isPrice(s)&&/费用|电费|金额|应付/.test(s);
const isEnergy=(s:string)=>!isPrice(s)&&!isCost(s)&&/电量|电能|energy/.test(s);
const measureUnit=(s:string)=>/\(([^()]+)\)$/.exec(s)?.[1];
function loadOptions(s:string):Pick<LoadIntervalOptions,'dataType'|'unit'>|undefined {
 if(isPrice(s)||isCost(s))return;
 const unit=measureUnit(s);
 if(/功率|负荷|power|load/.test(s)&&['kw','千瓦'].includes(unit??''))return {dataType:'POWER',unit:'kW'};
 if(isEnergy(s)){
  if(['mwh','兆瓦时'].includes(unit??''))return {dataType:/累计|累积|表底|读数/.test(s)?'CUMULATIVE':'ENERGY',unit:'MWh'};
  if(['kwh','千瓦时','度'].includes(unit??''))return {dataType:/累计|累积|表底|读数/.test(s)?'CUMULATIVE':'ENERGY',unit:'kWh'};
 }
}
function header(row:WorkbookCell[]) {
 const h=row.map(c=>clean(c.text||text(c))),roles=h.map(column);
 const month=h.findIndex(monthly), data=h.flatMap((s,i)=>loadOptions(s)?[i]:[]);
 const hasTime=roles.includes('DATETIME')||roles.includes('DATE')&&roles.includes('TIME');
 const measures=h.some(s=>isEnergy(s)||isPrice(s)||isCost(s));
 return {h,roles,month,data,recognized:hasTime||month>=0&&measures};
}
function monthValue(cell:WorkbookCell|undefined,date1904:boolean) {
 const s=text(cell),m=/^(\d{4})[-/年]?(\d{1,2})(?:月)?$/.exec(s);
 if(m&&Number(m[2])>=1&&Number(m[2])<=12)return `${m[1]}-${m[2]!.padStart(2,'0')}`;
 // Date-formatted Excel serials use the same validated date mapper as load imports.
 if(typeof cell?.value==='number'&&/^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}/.test(cell.text)){
  const dummy:WorkbookCell={value:0,text:'0'};
  const mapped=mapLoadWorksheet({name:'month',date1904,rows:[[dummy,dummy],[cell,dummy]]},
   {format:'LONG',headerRow:0,roles:['DATE','DATA']});
  return mapped[0]!.timestamp.slice(0,7);
 }
 throw Error('账期需包含明确的年和月。');
}
function value(cell:WorkbookCell|undefined,row:number,col:number,scale='1'){
 if(!cell||text(cell)==='')return null;
 if(cell.excelError||cell.formula&&cell.value===null||typeof cell.value!=='string'&&typeof cell.value!=='number')throw Error('单元格没有可核对的有效数值。');
 return Exact.of(decimalLoadValue(cell.value,{row,column:col+1})).mul(scale).text();
}
function identities(h:string[],rows:WorkbookCell[][]){
 const get=(pattern:RegExp)=>[...new Set(rows.flatMap(row=>h.flatMap((s,i)=>pattern.test(s)&&text(row[i])?[text(row[i])]:[])))].sort();
 return {meterNumbers:get(/^(表计资产编号|计量点编号|计量点号|电表编号|表计编号|meterid)$/),
  customerCodes:get(/^(电力用户编码|用户编号|用户编码|户号)$/),customerNames:get(/^(电力用户名称|用电企业|企业名称|客户名称)$/),projectNames:get(/^(项目名称|项目名)$/)};
}
export function classifyExcelWorkbook(fileName:string,book:WorkbookData,offset=0):ExcelContentCandidate[]{
 const candidates:ExcelContentCandidate[]=[];
 for(const sheet of book.sheets){
  let starts=sheet.rows.flatMap((r,i)=>header(r).recognized?[i]:[]);
  if(!starts.length)starts=[0];
  for(let b=0;b<starts.length;b++){
   const start=starts[b]!,end=(starts[b+1]??sheet.rows.length);
   const {h,roles,month,data,recognized}=header(sheet.rows[start]??[]);
   const body=sheet.rows.slice(start+1,end);while(body.length&&!nonempty(body.at(-1)!))body.pop();
   const c:ExcelContentCandidate={id:`excel-${offset+candidates.length+1}`,kind:'UNKNOWN',
    source:{fileName,sheet:sheet.name,headerRow:start+1,startRow:start+2,endRow:start+1+body.length,headers:sheet.rows[start]?.map(c=>c.text||text(c))??[]},
    identity:identities(h,body),issues:[],samples:[],rows:[],overlaps:[]};
   c.scope=sheet.rows.slice(0,start+1).some(r=>r.some(cell=>/全厂|全站|全企业|全园区|项目合计/.test(text(cell))))||body.some(r=>r.some(cell=>/^(全厂合计|全厂汇总|全厂总负荷|项目合计)$/.test(text(cell))))?'FACTORY_AGGREGATE':c.identity.meterNumbers.length===1?'METER':'UNCONFIRMED';
   const extras:ExcelContentCandidate[]=[];
   try{
    if(h.some(s=>/发电量|上网|外送|售电|线损电量|无功|视在功率/.test(s)))throw Error('此区块含发电、上网或其他非用电口径，请分别核对，不能当作用电量或购电价。');
    for(const row of body)for(let i=0;i<h.length;i++)if(/^(表计资产编号|计量点编号|计量点号|电表编号|表计编号|meterid)$/.test(h[i]!)){
     const cell=row[i];if(cell?.excelError||cell?.formula||typeof cell?.value==='number'&&(!Number.isSafeInteger(cell.value)||cell.text!==String(cell.value)))throw Error('计量点编号含公式、精度或前导零歧义，请使用原始文本编号确认。');
    }
     for(const row of body)for(let i=0;i<h.length;i++)if(/^(项目名称|项目名|电力用户名称|用电企业|企业名称|客户名称)$/.test(h[i]!)&&(row[i]?.formula||row[i]?.excelError))throw Error('项目或企业名称需要核对，请使用明确的名称。');
    if(!recognized||!body.some(nonempty))throw Error('未找到可确定的时间、单位和业务字段，请选择内容类型并核对表头。');
    if(roles.includes('DATETIME')||roles.includes('DATE')&&roles.includes('TIME')){
     const legacy=h.includes('表计资产编号')&&h.includes('数据时间')&&data.some(i=>clean(text(body[0]?.[i]))==='总');
     const measures=legacy?data.filter(i=>clean(text(body[0]?.[i]))==='总'):data;
     if(measures.length!==1)throw Error('无法确定哪一列是功率或电量，请在负荷导入中选择列和单位。');
     const opts=loadOptions(h[measures[0]!]!)!;
     if(opts.dataType==='CUMULATIVE'&&opts.unit!=='kWh')throw Error('累计读数须按现有负荷入口核对单位，不能直接按区间电量采用。');
     const normalized:WorkbookSheet={...sheet,rows:sheet.rows.slice(0,start+1).concat(body.map(row=>row.map((cell,i)=>{
      if(roles[i]!=='DATE')return cell;const m=/^(\d{4})(\d{2})(\d{2})$/.exec(text(cell));
      return m?{...cell,value:m.slice(1).join('-')}:cell;
     })))};
     const meterColumn=h.findIndex(s=>/^(表计资产编号|计量点编号|计量点号|电表编号|表计编号|meterid)$/.test(s));
     if(meterColumn>=0&&body.some((row,i)=>(!legacy||i>0)&&nonempty(row)&&!text(row[meterColumn])))throw Error('部分有效记录缺少完整计量点编号，不能丢弃这些行或自动归到其他点。');
     const ids=c.identity.meterNumbers.length?[...c.identity.meterNumbers]:[undefined];
     if(ids.length>128||ids.length*body.length>2000000)throw Error('本区块计量点或记录超过分组预算，请分批核对。');
     for(let group=0;group<ids.length;group++){
      const number=ids[group];
      const target=group===0?c:{...c,id:`excel-${offset+candidates.length+group+1}`,source:{...c.source},issues:[],samples:[],rows:[],overlaps:[]};
      target.identity=identities(h,number?body.filter(row=>text(row[meterColumn])===number):body);
      target.scope=c.scope==='FACTORY_AGGREGATE'?'FACTORY_AGGREGATE':number?'METER':'UNCONFIRMED';
      target.samples=mapLoadWorksheet(normalized,{format:'LONG',headerRow:start,roles:roles.map((r,i)=>i===measures[0]?'DATA':r)},undefined,
       (row,line)=>(!legacy||line>=start+3)&&(!number||text(row[meterColumn])===number));
      const source=inspectLoadSamples(target.samples);
      target.load={...opts,minutes:source.minutes,multiplier:'1'};target.originalUnit=opts.unit;target.kind='LOAD';
      if(legacy)target.source.startRow=start+3;
      if(!number)target.issues.push('未找到完整计量点编号；客户编码不是计量点。请确认这是合计还是某一个计量点的数据。');
      if(group)extras.push(target);
     }
    }else{
     for(let i=0;i<body.length;i++){
      const row=body[i]!;if(!nonempty(row))continue;
      const line=start+i+2;
      const out:ExcelContentRow={month:monthValue(row[month],sheet.date1904),totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null),cost:null,row:line};
      for(let j=0;j<h.length;j++){
       const s=h[j]!,k=band(s);
       if(isPrice(s)){
        if(!['元/kwh','元/千瓦时','元/度'].includes(measureUnit(s)??''))throw Error('电价单位或倍率尚不支持，请核对为元/kWh 后导入。');
        if(k<0)throw Error('电价未说明分时档位，不能猜作五档价格。');
        if(out.bandPrices[k]!==null)throw Error('同档电价有多列，请核对。');
        out.bandPrices[k]=value(row[j],line,j);
       }else if(isEnergy(s)){
        const unit=measureUnit(s);
        if(!['kwh','mwh','千瓦时','兆瓦时','度'].includes(unit??''))throw Error('电量单位或倍率尚不支持，请核对原单位；未自动换算。');
        const n=value(row[j],line,j,['mwh','兆瓦时'].includes(unit!)?'1000':'1');
        if(k>=0){if(out.bandKwh[k]!==null)throw Error('同档电量有多列，请核对。');out.bandKwh[k]=n;}
        else {if(out.totalKwh!==null)throw Error('总电量有多列，请核对。');out.totalKwh=n;}
       }else if(isCost(s)){
        if(measureUnit(s)!=='元')throw Error('费用单位或倍率尚不支持，请核对原单位。');
        if(out.cost!==null)throw Error('费用包含不同类型，请先核对。');out.cost=value(row[j],line,j);
       }
      }
      c.rows.push(out);
     }
     if(new Set(c.rows.map(r=>r.month)).size!==c.rows.length)throw Error('同一区块账期重复，需确认是否为不同计量点或重复汇总。');
     const energy=c.rows.some(r=>r.totalKwh!==null||r.bandKwh.some(v=>v!==null));
     const price=c.rows.some(r=>r.bandPrices.some(v=>v!==null));const cost=c.rows.some(r=>r.cost!==null);
     c.kind=energy&&(price||cost)?'BILL':energy?'ENERGY':price&&!cost?'PRICE':cost&&!price?'COST':'UNKNOWN';
     if(c.kind==='UNKNOWN')throw Error('无法判断这些数据的含义，请选择类型后再采用。');
     if(!c.identity.meterNumbers.length)c.issues.push('未找到完整计量点编号，请确认资料归属。');
    }
   }catch(e){extras.length=0;c.kind='UNKNOWN';delete c.load;c.issues.push(e instanceof LoadImportError?e.issues.map(x=>x.message).join('；'):e instanceof Error?e.message:'内容需人工复核。');}
   candidates.push(c,...extras);
  }
 }
 return candidates;
}
export function reconcileExcelCandidates(candidates:ExcelContentCandidate[]):ExcelContentReview {
 const seen=new Map<string,string>();
 for(const c of candidates){
  const semantic=JSON.stringify([c.kind,c.identity,c.load,c.samples.map(s=>[s.timestamp,s.value]),c.rows.map(({row,...r})=>r)]);
  if(c.kind!=='UNKNOWN'){const old=seen.get(semantic);if(old)c.duplicateOf=old;else seen.set(semantic,c.id);}
 }
 const periods=(c:ExcelContentCandidate)=>new Set(c.kind==='LOAD'?c.samples.map(x=>x.timestamp.slice(0,7)):c.rows.map(x=>x.month));
 const monthSets=candidates.map(periods);
 const ranges=candidates.map(c=>c.samples.reduce<{first:string;last:string}|null>((range,s)=>range?{first:s.timestamp<range.first?s.timestamp:range.first,last:s.timestamp>range.last?s.timestamp:range.last}:{first:s.timestamp,last:s.timestamp},null));
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
  const a=candidates[i]!,b=candidates[j]!;if(a.duplicateOf||b.duplicateOf||a.kind==='UNKNOWN'||b.kind==='UNKNOWN')continue;
  if(a.identity.meterNumbers.length&&b.identity.meterNumbers.length&&!a.identity.meterNumbers.some(n=>b.identity.meterNumbers.includes(n)))continue;
  const overlap=a.kind==='LOAD'&&b.kind==='LOAD'
   ? !!ranges[i]&&!!ranges[j]&&ranges[i]!.first<=ranges[j]!.last&&ranges[j]!.first<=ranges[i]!.last
   : [...monthSets[i]!].some(m=>monthSets[j]!.has(m));
  if(overlap){a.overlaps.push(b.id);b.overlaps.push(a.id);}
 }
 return {candidates};
}
