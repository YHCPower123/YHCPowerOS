import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { renderProjectInputPackage, renderProjectInputWorkbook, renderWeatherInputWorkbook, type ProjectInputWorkbookData } from './projectInputWorkbook';
import { pvClassificationAxis } from './pvGenerationClassification';
import { CouplingSession } from './couplingSession';
import { emptyBill } from './couplingProjection';
import { meterInputWorkbook } from './projectInputExportRows';

const timestamps=pvClassificationAxis({start:'2025-01-01',endExclusive:'2026-01-01'});
const data: ProjectInputWorkbookData = {
 identity: { name: '=untrusted', region: '广东东莞', snapshot: 'test-1', timescale: '北京时间', scope: '计量点1',
  meterNumber:'000001',transformerKva:'1250',billing:'容量计费' },
 bill: [
  { month:'2025-01', meter:'000001', note:'模拟账单', band:'谷', energyKwh:'100', rate:'0.40', energyOrigin:'模拟', rateOrigin:'用户提供' },
  { month:'2025-02', meter:'000001', note:'实录', band:'谷', energyKwh:'200', rate:'0.85', energyOrigin:'实录', rateOrigin:'实录' },
 ],
 tou:[{month:'2025-01',hour:0,bands:'谷',detail:'00:00–01:00 谷',origin:'平台参考'}],
 load: timestamps.map((time,i)=>({time,kw:i===1?null:i===0?'0':'12.5',origin:i===1?'缺测':i===0?'实测':'模拟'})),
 monthlyReferences:{'2025-01':{method:'CAPACITY',value:'450'},'2025-02':{method:'DEMAND',value:'120'}},
 weather:{ source:'示例气象，非现场实测', columns:[{name:'风速',unit:'m/s'}], rows:[{time:'2025-02-01T01:00:00', values:['4.21e0']}] },
};
it('exports four sheets with native numbers, the meter identity and exactly 8760 data rows', () => {
 const book = XLSX.read(renderProjectInputWorkbook(data));
 expect(book.SheetNames).toEqual(['基础信息','电量与电价','全年负荷','月度曲线与热力图']);
 expect(book.Sheets['基础信息']!.B2).toMatchObject({t:'s',v:'=untrusted'});
 expect(book.Sheets['基础信息']!.B5).toMatchObject({t:'s',v:'000001'});
 expect(book.Sheets['基础信息']!.B6).toMatchObject({t:'n',v:1250});
 expect(book.Sheets['基础信息']!.B14?.v).toBe('谷');
 expect(book.Sheets['电量与电价']!.C16).toMatchObject({t:'n',v:0.85});
 expect(book.Sheets['全年负荷']!['!ref']).toBe('A1:C8761');
 expect(book.Sheets['全年负荷']!.C2).toMatchObject({t:'n',v:0});
 expect(book.Sheets['全年负荷']!.C3).toBeUndefined();
 expect(book.Sheets['全年负荷']!.B3?.v).toBeCloseTo(1/24);
 expect(Object.values(book.Sheets['基础信息']!).some(cell=>cell?.v===4.21)).toBe(true);
});
it('packages 12 charts sharing cells with each month’s heat table', () => {
 const zip = XLSX.CFB.read(renderProjectInputWorkbook(data),{type:'array'});
 const read = (p:string) => new TextDecoder().decode(XLSX.CFB.find(zip,p).content);
 expect(read('/xl/charts/chart2.xml')).toContain('月度曲线与热力图');
 expect(read('/xl/charts/chart12.xml')).toContain('lineChart');
 expect(read('/xl/charts/chart1.xml')).toContain('变压器安全值');
 expect(read('/xl/charts/chart2.xml')).toContain('最大需量值');
 expect(read('/xl/worksheets/sheet4.xml')).not.toContain('计费基准');
 expect(read('/xl/charts/chart1.xml').match(/<c:ser>/g)).toHaveLength(32);
 expect(read('/xl/charts/chart1.xml')).toContain("$P$6:$AM$6");
 expect(read('/xl/drawings/drawing1.xml')).toContain('<xdr:col>13</xdr:col>');
 expect(read('/xl/worksheets/sheet4.xml')).toMatch(/conditionalFormatting.*val="450"/s);
});

it('exports meter totals by timestamp and leaves differing common tariffs or missing load blank',()=>{
 const common={...new CouplingSession('CN').common,businessMonth:'2026-01',transformerCapacityKva:'125'};
 const bills=[emptyBill('2026-01'),emptyBill('2026-01')];
 bills[0]!.months[0]!.totalKwh='530';bills[1]!.months[0]!.totalKwh='970';
 bills[0]!.months[0]!.bandPrices[1]='0.8';bills[1]!.months[0]!.bandPrices[1]='0.9';
 const points=bills.map((bill,i)=>({projectName:'合成多点',common,models:[],revision:10,bill,billEnergyEntered:true,
  load:{timestamps:[...timestamps],series:{load_kw:timestamps.map((_,j)=>i===1&&j===1?null:String(i+2))},
   missingIndexes:{load_kw:i===1?[1]:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760}}));
 const scopes=[{workspaceId:'a',ordinal:1,number:'000001'},{workspaceId:'b',ordinal:2,number:'000002'}];
 expect(()=>meterInputWorkbook(scopes,points,true)).toThrow('未核实');
 const total=meterInputWorkbook(scopes,points,true,true);
 expect(total.identity).toMatchObject({scope:'计量点合计',meterNumber:'000001、000002',transformerKva:'250'});
 expect(total.bill.find(row=>row.band==='合计')).toMatchObject({energyKwh:'1500'});
 expect(total.bill.find(row=>row.band==='峰')?.rate).toBeNull();
 expect(total.load.slice(0,2).map(row=>row.kw)).toEqual(['5',null]);
 expect(meterInputWorkbook([scopes[1]!],[points[1]!],false).identity.meterNumber).toBe('000002');
});
it('rejects an unordered axis or an inconsistent missing value', () => {
 const load=[...data.load];load[1]=load[0]!;
 expect(()=>renderProjectInputWorkbook({...data,load})).toThrow(/重复/);
 load[1]={time:timestamps[1]!,kw:null,origin:'实测'};
 expect(()=>renderProjectInputWorkbook({...data,load})).toThrow(/缺测/);
});

it('exports five separate weather charts and numeric hourly resource tables', () => {
 const bytes=renderWeatherInputWorkbook({
  region:'广东 / 东莞',longitude:113.75,latitude:23,source:'验收样例',axis:timestamps,
  series:{temperature_c:timestamps.map((_,i)=>i===0?'-2.5':i===1?null:'25'),ghi_w_m2:timestamps.map(()=> '100')},
 });
 const book=XLSX.read(bytes);
 expect(book.SheetNames).toEqual(['资源信息','全年风光资源','总辐射','散射辐射','风速','温度','湿度']);
 expect(book.Sheets['资源信息']!.B3?.v).toBe(113.75);
 expect(book.Sheets['全年风光资源']!['!ref']).toBe('A1:G8761');
 expect(book.Sheets['全年风光资源']!.F2?.v).toBe(-2.5);
 expect(book.Sheets['温度']!.P6?.v).toBe(-2.5);
 expect(book.Sheets['温度']!.Q6).toBeUndefined();
 const zip=XLSX.CFB.read(bytes,{type:'array'});
 const read=(path:string)=>new TextDecoder().decode(XLSX.CFB.find(zip,path).content);
 expect(read('/xl/drawings/drawing5.xml').match(/<xdr:twoCellAnchor>/g)).toHaveLength(12);
 expect(read('/xl/charts/chart37.xml')).toContain('<c:v>-2.5</c:v>');
 expect(read('/xl/charts/chart37.xml')).not.toContain('<c:min val="0"/>');
 expect(read('/xl/drawings/_rels/drawing5.xml.rels')).toContain('../charts/chart60.xml');
});

it('packages distinct workbooks and preserves Chinese filenames in a single ZIP',async()=>{
 const {default:JSZip}=await import('jszip');
 const archive=await JSZip.loadAsync(await renderProjectInputPackage({
  meters:[{...data,identity:{...data.identity,scope:'计量点合计'}},data],
  weather:{region:'东莞',longitude:null,latitude:null,source:'合成验收',axis:timestamps,series:{rh_pct:timestamps.map(()=> '50')}},
 }));
 expect(Object.keys(archive.files)).toEqual(['01-计量点合计.xlsx','02-计量点1.xlsx','风光资源数据.xlsx']);
 const workbook=XLSX.read(await archive.file('风光资源数据.xlsx')!.async('uint8array'));
 expect(workbook.Sheets['湿度']!.P6?.v).toBe(50);
});
