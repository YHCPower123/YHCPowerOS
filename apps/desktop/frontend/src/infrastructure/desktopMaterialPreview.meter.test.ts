import {readFileSync} from 'node:fs';
import {mount,flushPromises} from '@vue/test-utils';
import BillZipReview from '../components/BillZipReview.vue';
import {afterEach,expect,it,vi} from 'vitest';
import {utils,write} from 'xlsx';
import JSZip from 'jszip';
import {createLoadWorkbookHost} from '../application/loadWorkbook.worker';
import type {LoadWorkbookRequest} from '../application/loadWorkbookImport';
import {prepareDesktopMaterial} from './desktopMaterialPreview';
import {completePerMeterArchiveLoads} from '../application/singleMeterArchiveLoad';
import {couplingPeriods} from '../application/couplingPeriods';
import {pvClassificationAxis} from '../application/pvGenerationClassification';

const invoke=vi.hoisted(()=>vi.fn());
vi.mock('./desktopBridge',()=>({invokeDesktopCommand:invoke}));
const numbers=['SYNFACTORY64M1','SYNFACTORY64M2'];
class InProcessWorkbookWorker {
 private host=createLoadWorkbookHost();
 onmessage:((evt:{data:ReturnType<ReturnType<typeof createLoadWorkbookHost>>})=>void)|null=null;
 postMessage(req:LoadWorkbookRequest){queueMicrotask(()=>this.onmessage?.({data:this.host(req)}));}
 terminate(){}
}
afterEach(()=>{vi.unstubAllGlobals();invoke.mockReset();});

async function parseArchive(bytes:Uint8Array,businessMonth:string){
 vi.stubGlobal('Worker',InProcessWorkbookWorker);
 const zip=await JSZip.loadAsync(bytes);
 const members=await Promise.all(Object.values(zip.files).filter(e=>/\.xlsx$/.test(e.name)).map(async entry=>({name:entry.name,base64:await entry.async('base64')})));
 invoke.mockImplementation(async cmd=>{
  if(cmd==='unpack_desktop_load_archive')return members;
  if(cmd==='inspect_desktop_bill_archives')return {meters:numbers.map(number=>({number,key:number,suffix:number.slice(-4),locationText:'广东省东莞市',
    months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),totalKwh:'1000',bandKwh:[],bandPrices:[],sources:[]})),
    })),
    attachmentMembers:{workbooks:members.length,images:0,other:0,workbookArchives:[0]},pdfFiles:2,duplicates:0,unreadablePdfs:0,
    usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
  throw Error(cmd);
 });
 const content=Uint8Array.from(bytes).buffer;
 const file=new File([content],'meter-pair.zip');
 Object.defineProperty(file,'arrayBuffer',{value:async()=>content.slice(0)});
 const {data}=await prepareDesktopMaterial([file]);
 return {data,result:completePerMeterArchiveLoads(data,businessMonth)};
}

async function syntheticZip(kind:'two-meters'|'duplicate-hour'|'missing-id'){
 const zip=new JSZip(),axis=pvClassificationAxis(couplingPeriods('2027-01').history);
 for(const [i,number] of numbers.entries()){
  const rows:(string|number)[][]=[['电力用户编码','电力用户名称','用电日期','分时','实际用电量(兆瓦时)','表计资产编号'],
    ...axis.map((time,h)=>['SYN-OWNER','合成企业',time.slice(0,10),time.slice(11,16),h===0?0:(i+1)*0.011,kind==='missing-id'&&i===1?'':number])];
  if(kind==='duplicate-hour'&&i===1)rows.push([...rows[1]!]);
  const wb=utils.book_new();utils.book_append_sheet(wb,utils.aoa_to_sheet(rows),'逐时用电');
  zip.file('meter'+i+'.xlsx',new Uint8Array(write(wb,{type:'array',bookType:'xlsx'})));
  zip.file('bill'+i+'.pdf','%PDF synthetic native-response fixture');
 }
 return zip.generateAsync({type:'uint8array'});
}
it.each(['two-meters','duplicate-hour','missing-id'] as const)('keeps duplicate detection inside the right meter: %s',async kind=>{
 const {result,data}=await parseArchive(await syntheticZip(kind),'2027-01');
 if(kind==='two-meters'){
  expect(invoke.mock.calls.filter(([cmd])=>cmd==='unpack_desktop_load_archive')).toHaveLength(1);
  expect(data.hourlyLoadIssue).toBeUndefined();
  expect(result?.meters.map(m=>[m.number,m.hourly.series.load_kw![0],m.hourly.series.load_kw![1]])).toEqual([[numbers[0],'0','11'],[numbers[1],'0','22']]);
 }else expect(result).toBeNull();
},15000);

const fixture=process.env.YHC_R5_REPRO_ZIP;
it.skipIf(!fixture)('processes the original synthetic ZIP that was blocked in Windows',async()=>{
 const {result,data}=await parseArchive(readFileSync(fixture!), '2027-01');
 expect(data.hourlyLoadIssue).toBeUndefined();
 expect(result?.meters.map(m=>[m.number,m.hourly.timestamps.length])).toEqual(numbers.map(number=>[number,8760]));
 const w=mount(BillZipReview,{props:{data,project:false,busy:false,automatic:true,
   objective:'新建光储项目，项目名 合成双表，项目地址：广东省东莞市，业务起点2027年1月，组件倾角0度，输出方案'}});
 try{
   await flushPromises();
   expect(w.emitted('autoBatch')).toHaveLength(1);
   expect(w.emitted('confirmBatch')).toBeUndefined();
   expect(w.emitted('autoBatch')?.[0]?.[0]).toMatchObject({settings:{modelInputs:{PV:{tiltDeg:'0'}}},meters:numbers.map(number=>expect.objectContaining({meter:expect.objectContaining({number})}))});
 }finally{w.unmount();}
},15000);
