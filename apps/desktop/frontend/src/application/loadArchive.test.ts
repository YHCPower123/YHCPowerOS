import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { convertMeterLoadArchive, convertMeterLoadBatch } from './loadWorkbook.worker';
import type { RecognitionLoadRules } from './dataRecognitionPlugin';

const rules = {
  enabled: true, method: 'LOAD_IMPORT_HOURLY_V1', inputTypes: ['POWER'], formats: ['LONG'], intervals: [15, 30, 60],
  defaultType: 'POWER', defaultFormat: 'LONG', defaultInterval: 15, maxFileBytes: 33554432,
  maxExpandedBytes: 268435456, maxRows: 100000, maxColumns: 128, maxCells: 2000000, previewRows: 50,
  fields: [
    {key:'DATETIME', label:'日期时间', aliases:['日期时间'], required:false},
    {key:'DATE', label:'日期', aliases:['日期'], required:false},
    {key:'TIME', label:'时间', aliases:['时间'], required:false},
    {key:'DATA', label:'功率', aliases:['功率'], required:false},
  ],
} satisfies RecognitionLoadRules;
const period = { start: '2026-01-01', endExclusive: '2027-01-01' };

function member(name: string, hour: number, mappedError = false) {
  const rows: unknown[][] = [['表计资产编号', '数据时间', '有功功率(kW)', '内部公式'], [null, null, '总', null]];
  for (const minute of ['00', '15', '30', '45']) {
    rows.push(['0001', `2026-01-01 0${hour}:${minute}:00`, 20, null]);
    rows.push(['0002', `2026-01-01 0${hour}:${minute}:00`, 200, null]);
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet.D3 = { t: 'e', v: 7, f: '1/0' };
  if (mappedError) sheet.C3 = { t: 'e', v: 7, f: '1/0' };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '原表');
  return { name, bytes: XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer };
}

it('combines original workbooks by exact meter asset number and keeps missing hours', () => {
  const entries = [member('二.xlsx', 2), member('一.xlsx', 1)];
  const result = convertMeterLoadArchive(entries, '0001', period, rules);
  expect(result.meters).toEqual(['0001', '0002']);
  expect(result.source.minutes).toBe(15);
  expect(result.conversion.hourlyEnergyKwh).toBe('40');
  expect(result.conversion.hourly.series.load_kw?.slice(0, 4)).toEqual([null, '20', '20', null]);
  expect(() => convertMeterLoadArchive(entries, '001', period, rules)).toThrow('未找到');
});

it('points to the original member, sheet, row and column for mapped errors and duplicates', () => {
  expect(() => convertMeterLoadArchive([member('月份.xlsx', 1, true)], '0001', period, rules))
    .toThrow('文件“月份.xlsx” · 工作表“原表” · 第3行 · 第3列');
  expect(() => convertMeterLoadArchive([member('一.xlsx', 1), member('二.xlsx', 1)], '0001', period, rules))
    .toThrow('文件“二.xlsx” · 工作表“原表” · 第3行 · 第3列');
});

it('automatically groups all meters into one batch on a common trailing 12-month calendar', () => {
  const result = convertMeterLoadBatch([member('二.xlsx', 2), member('一.xlsx', 1)], rules);

  expect(result).toMatchObject({
    period: { start: '2025-02-01', endExclusive: '2026-02-01' },
    files: 2,
    meters: [
      { number: '0001', firstTimestamp: '2026-01-01T01:00:00', lastTimestamp: '2026-01-01T02:45:00', minutes: 15, missingHours: 8758, energyKwh: '40' },
      { number: '0002', firstTimestamp: '2026-01-01T01:00:00', lastTimestamp: '2026-01-01T02:45:00', minutes: 15, missingHours: 8758, energyKwh: '400' },
    ],
  });
  expect(result?.meters[0]?.hourly.timestamps).toHaveLength(8760);
  expect(convertMeterLoadBatch([member('一.xlsx', 1)], rules, period)?.meters[1]?.hourly.series.load_kw?.slice(0, 3)).toEqual([null, '200', null]);
});
it('does not let an explicit factory total with an asset ID fall through to the legacy single-meter converter',()=>{
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
 ['表计资产编号','数据时间','有功功率(kW)','统计范围'],[null,null,'总','全厂合计'],
 ['0001','2026-01-01 00:00',1],['0001','2026-01-01 00:15',2],
 ]),'表');
 const entry={name:'合成全厂.xlsx',bytes:XLSX.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer};
 expect(convertMeterLoadBatch([entry],rules,period)).toBeUndefined();
});

it('routes unrelated workbooks back to the caller and keeps recognized load errors', () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['账单月份', '电量'], ['1月', 10]]), '账单');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  expect(convertMeterLoadBatch([{ name: '账单.xlsx', bytes }], rules)).toBeUndefined();
  expect(() => convertMeterLoadBatch([member('月份.xlsx', 1, true)], rules))
    .toThrow('文件“月份.xlsx” · 工作表“原表” · 第3行 · 第3列');
});
