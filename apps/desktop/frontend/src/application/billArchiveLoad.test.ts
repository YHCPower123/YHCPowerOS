import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { reviewBillArchiveLoad } from './billArchiveLoad';
import type { BillZipReviewData } from './billZipIntake';
import {readLoadWorkbook} from './loadWorkbook.worker';
import {classifyExcelWorkbook} from './excelWorkbookContent';
import {recognitionFileDigest} from './dataRecognitionPlugin';
import {billMaterialInputExport} from './billMaterialInputExport';

function workbook(energyByMonth: readonly number[], hoursInFirstMonth = 744) {
  const rows: unknown[][] = [['序号', '电力用户编码', '电力用户名称', '用电日期', '分时', '实际用电量（兆瓦时）']];
  for (const [index, energy] of energyByMonth.entries()) {
    const days = index === 0 ? 31 : 28;
    for (let hour = 0; hour < (index === 0 ? hoursInFirstMonth : days * 24); hour++) {
      rows.push([rows.length, 'ACCOUNT', '示例（工厂）', '2026' + String(index + 1).padStart(2, '0') +
        String(Math.floor(hour / 24) + 1).padStart(2, '0'), String(hour % 24).padStart(2, '0') + ':00', hour === 0 ? energy : 0]);
    }
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '分时用电量');
  return { name: '分时数据.xlsx', bytes: XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer };
}

function bills(totals: readonly (readonly string[])[]): Pick<BillZipReviewData, 'meters' | 'unreadablePdfs'> {
  return { unreadablePdfs: 0, meters: totals.map((amounts, index) => ({
    key: String(index), number: String(index), suffix: String(index), customerName: '示例(工厂)',
    months: amounts.map((totalKwh, month) => {
      const stamp = '2026-' + String(month + 1).padStart(2, '0');
      return { month: stamp, totalKwh, bandKwh: [], bandPrices: [], sources: [{
        pdfSha256: 'original', page: 1, start: stamp + '-01', end: stamp + (month === 0 ? '-31' : '-28'),
      }] };
    }),
  })) };
}

it('identifies complete hourly MWh as factory aggregate from the same customer and all meter bills', () => {
  const result = reviewBillArchiveLoad([workbook([1.25, 1.5])], bills([['250', '500'], ['400', '650'], ['600', '350']]));
  expect(result).toMatchObject({
    scope: 'FACTORY_AGGREGATE', workbookCount: 1, sourceRows: 1416, totalKwh: '2750', meterCount: 3,
    firstMonth: '2026-01', lastMonth: '2026-02', matchedMonths: 2, monthCount: 2,
  });
  expect(result).not.toHaveProperty('meterKey');
});

it('exports the actual classifier and archive-review projections with the same byte digest and source row convention',async()=>{
 const original=workbook([1.25]);const entry={...original,fileSha256:await recognitionFileDigest(original.bytes)};
 const billRows=bills([['250'],['400'],['600']]);
 const reviewed=reviewBillArchiveLoad([entry],billRows)!;
 const candidates=classifyExcelWorkbook(entry.name,readLoadWorkbook(entry.name,new Uint8Array(entry.bytes))).map(c=>({...c,source:{...c.source,fileSha256:entry.fileSha256}}));
 const data:BillZipReviewData={...billRows,pdfFiles:3,duplicates:0,meters:billRows.meters,hourlyLoad:reviewed,excelContent:{candidates},usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const exported=billMaterialInputExport(data,{settings:{name:'合成集成验收',businessMonth:'2026-11'},meters:data.meters.map((meter,i)=>({meter,ordinal:i+1,year:'2026'}))});
 expect(exported.meters).toHaveLength(4);expect(exported.meters.slice(0,3).every(m=>m.load.every(r=>r.kw===null))).toBe(true);
 expect(exported.meters[3]!.load.filter(r=>r.kw!==null)).toHaveLength(744);
 expect(exported.meters[3]!.load.find(r=>r.time==='2026-01-01T00:00:00')).toMatchObject({kw:'1250',origin:'实测'});
 candidates[0]!.source.fileSha256='f'.repeat(64);expect(()=>billMaterialInputExport(data,{settings:{businessMonth:'2026-11'},meters:data.meters.map((meter,i)=>({meter,ordinal:i+1,year:'2026'}))})).toThrow();
});

it('leaves the scope unresolved if equal grand totals conceal a monthly difference', () => {
  const result = reviewBillArchiveLoad([workbook([1.25, 1.5])], bills([['1000', '1000'], ['500', '250']]));
  expect(result).toMatchObject({ scope: 'UNCONFIRMED', totalKwh: '2750', matchedMonths: 0 });
});

it('leaves the scope unresolved for a missing hour, even if the available energy matches', () => {
  const result = reviewBillArchiveLoad([workbook([1.25], 743)], bills([['1000'], ['250']]));
  expect(result).toMatchObject({ scope: 'UNCONFIRMED', sourceRows: 743, matchedMonths: 0 });
});

it('does not infer factory or meter scope from a single matching meter', () => {
  const result = reviewBillArchiveLoad([workbook([1.25])], bills([['1250']]));
  expect(result).toMatchObject({ scope: 'UNCONFIRMED', totalKwh: '1250' });
});

it('does not treat a complete zero-load month as reconciling when there are no bills', () => {
  const result = reviewBillArchiveLoad([workbook([0])], bills([]));
  expect(result).toMatchObject({ scope: 'UNCONFIRMED', sourceRows: 744, matchedMonths: 0 });
});
