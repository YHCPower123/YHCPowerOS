import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { RecognitionLoadRules } from './dataRecognitionPlugin';
import { receiptSettings } from './dataRecognitionPlugin';
import { measureOf, unitOf } from './loadFormat';
import { convertLoadIntervals, loadMinuteText, type LoadConversion } from './loadIntervalConversion';
import { convertMeterLoadArchive, createLoadWorkbookHost } from './loadWorkbook.worker';

const rules = {
  enabled: true, method: 'LOAD_IMPORT_HOURLY_V1', inputTypes: ['POWER', 'ENERGY', 'CUMULATIVE'], formats: ['LONG', 'WIDE'], intervals: [15, 30, 60],
  defaultType: 'POWER', defaultFormat: 'LONG', defaultInterval: 60, maxFileBytes: 33554432,
  maxExpandedBytes: 268435456, maxRows: 100000, maxColumns: 128, maxCells: 2000000, previewRows: 50,
  fields: [
    { key: 'DATETIME', label: '日期时间', aliases: ['日期时间', '记录点'], required: false },
    { key: 'DATE', label: '日期', aliases: ['日期'], required: false },
    { key: 'TIME', label: '时间', aliases: ['时间'], required: false },
    { key: 'DATA', label: '数据', aliases: ['数据', '负荷', '功率', '电量', '读数', '用能'], required: false },
  ],
} satisfies RecognitionLoadRules;
const period = { start: '2026-01-01', endExclusive: '2027-01-01' };
const day = Date.UTC(2026, 0, 1) / 60000;
const at = (minute: number) => loadMinuteText(day + minute).replace('T', ' ').slice(0, 16);
const clock = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
const slots = (minutes: number, days = 2) => Array.from({ length: days * 1440 / minutes }, (_, i) => i * minutes);

function bytes(rows: unknown[][], name = '数据') {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}
/** Read, detect and convert exactly as manual entry does. */
function run(rows: unknown[][], change: Record<string, unknown> = {}, name?: string) {
  const host = createLoadWorkbookHost();
  const ask = (request: object) => {
    const result = host({ id: 1, ...request } as never);
    if (!result.ok) throw Error(result.issues[0]!.message);
    return result.data;
  };
  ask({ kind: 'READ', fileName: '负荷.xlsx', bytes: bytes(rows, name), rules });
  const found = ask({ kind: 'DETECT', sheet: 0 }) as any;
  const { headerRow, format, roles, dataType, unit, minutes, multiplier } = found;
  const convert = () => ask({ kind: 'CONVERT', sheet: 0, mapping: { headerRow, format, roles }, period,
    options: { dataType, unit, minutes, multiplier: dataType === 'CUMULATIVE' ? multiplier ?? '' : '1', ...change } }) as LoadConversion;
  return { found, convert };
}
const classify = (rows: unknown[][]) => {
  const result = createLoadWorkbookHost()({ id: 1, kind: 'CLASSIFY_CONTENT', entries: [{ name: '表.xlsx', bytes: bytes(rows) }] }) as any;
  expect(result.ok).toBe(true);
  return result.data.candidates;
};
const hours = (value: LoadConversion, count = 48) => value.hourly.series.load_kw!.slice(0, count).map(Number);

describe.each([5, 10, 15, 20, 30, 60])('%i-minute load tables', minutes => {
  it('averages power in kW and MW', () => {
    for (const [unit, value] of [['kW', 120], ['MW', 0.12]] as const) {
      const { found, convert } = run([['数据时间', `有功功率(${unit})`], ...slots(minutes).map(t => [at(t), value])]);
      expect(found).toMatchObject({ dataType: 'POWER', unit, minutes, format: 'LONG', notes: [] });
      expect(new Set(hours(convert()))).toEqual(new Set([120]));
    }
  });
  it('adds energy per interval in kWh and MWh', () => {
    for (const [unit, value] of [['kWh', 7], ['MWh', 0.007]] as const) {
      const { found, convert } = run([['时间', `用电量（${unit}）`], ...slots(minutes).map(t => [at(t), value])]);
      expect(found).toMatchObject({ dataType: 'ENERGY', unit, minutes });
      expect(new Set(hours(convert()))).toEqual(new Set([7 * 60 / minutes]));
    }
  });
  it('subtracts meter readings and applies the multiplier in the table', () => {
    for (const [unit, step] of [['kWh', 0.5], ['MWh', 0.0005]] as const) {
      const { found, convert } = run([
        ['表计资产编号', '数据时间', `正向有功总示数(${unit})`, '正向有功峰示数(kWh)', '综合倍率'],
        ...[...slots(minutes), 2880].map((t, i) => ['0001', at(t), Number((1000 + i * step).toFixed(6)), 3, 80]),
      ]);
      expect(found).toMatchObject({ dataType: 'CUMULATIVE', unit, minutes, multiplier: '80' });
      expect(new Set(hours(convert()).map(v => Number(v.toFixed(6))))).toEqual(new Set([0.5 * 80 * 60 / minutes]));
    }
  });
  it('reads one day per row, also when the columns name the end of each interval', () => {
    const starts = slots(minutes, 1);
    for (const shift of [0, minutes]) {
      const rows = [['某企业用电负荷'], ['单位：kW'], ['日期', ...starts.map(t => clock(t + shift))],
        ...['2026-01-01', '2026-01-02'].map(date => [date, ...starts.map(t => Math.floor(t / 60) + 1)])];
      const { found, convert } = run(rows);
      expect(found).toMatchObject({ headerRow: 2, format: 'WIDE', dataType: 'POWER', unit: 'kW', minutes });
      const result = convert();
      expect(result.endLabelled).toBe(shift > 0);
      expect(hours(result)).toEqual([...slots(60, 1), ...slots(60, 1)].map(t => t / 60 + 1));
    }
  });
});

it('asks for the multiplier when a reading table states none, and never assumes 1', () => {
  const rows = [['抄表时间', '电表读数(kWh)'], ...slots(60).map((t, i) => [at(t), i])];
  const { found, convert } = run(rows);
  expect(found).toMatchObject({ dataType: 'CUMULATIVE', unit: 'kWh' });
  expect(found.multiplier).toBeUndefined();
  expect(convert).toThrow('请填写倍率');
  expect(hours(run(rows, { multiplier: '40' }).convert(), 3)).toEqual([40, 40, 40]);
  expect(classify([['表计资产编号', ...rows[0]!], ...rows.slice(1).map(r => ['A1', ...r])])[0]).toMatchObject({ kind: 'UNKNOWN', issues: [expect.stringContaining('倍率')] });
});
it('takes the multiplier from the title and keeps 1 when the header says it is already applied', () => {
  const body = slots(60).map((t, i) => [at(t), i]);
  expect(run([['户名', '某企业', '倍率：', 1200], ['数据时间', '表底示数(kWh)'], ...body]).found.multiplier).toBe('1200');
  expect(run([['倍率:30'], ['数据时间', '表底示数(kWh)'], ...body]).found.multiplier).toBe('30');
  expect(run([['数据时间', '累计电量(kWh,已乘倍率)'], ...body]).found.multiplier).toBe('1');
});
it('uses each meter\'s own multiplier and refuses one that changes within a meter', () => {
  const rows = (second: number) => [['电表编号', '数据时间', '示数(kWh)', '倍率'],
    ...slots(60).flatMap((t, i) => [['A', at(t), i, 10], ['B', at(t), i, i > 20 ? second : 20]])];
  expect(classify(rows(20)).map((c: any) => [c.identity.meterNumbers[0], c.load])).toEqual([
    ['A', { dataType: 'CUMULATIVE', unit: 'kWh', minutes: 60, multiplier: '10' }],
    ['B', { dataType: 'CUMULATIVE', unit: 'kWh', minutes: 60, multiplier: '20' }]]);
  expect(classify(rows(30))[0]).toMatchObject({ kind: 'UNKNOWN', issues: [expect.stringContaining('倍率不止一个')] });
});
it('notices a register under an energy header, but not real energy per interval', () => {
  const table = (value: (i: number) => number) => [['数据时间', '用电量(kWh)'], ...slots(15).map((t, i) => [at(t), value(i)])];
  expect(run(table(i => 100 + i)).found).toMatchObject({ dataType: 'CUMULATIVE', notes: [expect.stringContaining('一直在增加')] });
  expect(run(table(i => 5 + i % 7)).found.dataType).toBe('ENERGY');
  expect(run(table(() => 0)).found.dataType).toBe('ENERGY');
});
it('says what is missing instead of guessing the type, the unit or the column', () => {
  const body = slots(60).map((t, i) => [at(t), i % 5, 2]);
  expect(run([['数据时间', '负荷'], ...body]).found).toMatchObject({ dataType: 'POWER', notes: ['表里没有写单位，请核对单位。'] });
  expect(run([['记录点', '用能'], ...body]).found.dataType).toBeUndefined();
  const two = run([['数据时间', '有功功率(kW)', '用电量(kWh)'], ...body]).found;
  expect(two.roles).not.toContain('DATA');
  expect(two.notes[0]).toContain('有几列用电数据');
});
it('skips reactive, reverse, phase and voltage columns beside the load', () => {
  const rows = [['数据时间', '有功功率总(kW)', 'A相有功功率(kW)', 'B相有功功率(kW)', '无功功率(kvar)', '反向有功总(kWh)', 'A相电压(V)'],
    ...slots(15).map(t => [at(t), 9, 3, 3, 1, 0, 220])];
  expect(run(rows).found.roles.indexOf('DATA')).toBe(1);
  expect(classify(rows)[0]).toMatchObject({ kind: 'LOAD', load: { dataType: 'POWER', unit: 'kW' } });
});
it('reads compact dates, interval ranges and Chinese clock words', () => {
  const rows = (time: (h: number) => string) => [['日期', '时段', '电量(kWh)'], ...slots(60, 1).map(t => [20260101, time(t / 60), t / 60])];
  for (const time of [(h: number) => `${h}:00-${h + 1}:00`, (h: number) => `${h}点`, (h: number) => `${h}：00～${h + 1}：00`]) {
    expect(hours(run(rows(time)).convert(), 24)).toEqual(slots(60, 1).map(t => t / 60));
  }
});
it('accepts the last interval of the year when it is labelled 24:00', () => {
  const samples = Array.from({ length: 8760 }, (_, i) => ({ timestamp: loadMinuteText(day + (i + 1) * 60), value: '1', row: i + 2, column: 2 }));
  const result = convertLoadIntervals(samples, { dataType: 'ENERGY', unit: 'kWh', minutes: 60, multiplier: '1' }, period);
  expect(result.hourly.requiresConfirmation).toBe(false);
  expect(result.hourlyEnergyKwh).toBe('8760');
});
it('keeps thirds of an hour within the precision the project accepts', () => {
  const samples = slots(5, 1).map((t, i) => ({ timestamp: loadMinuteText(day + t), value: i % 12 ? '0' : '1', row: i + 2, column: 2 }));
  const result = convertLoadIntervals(samples, { dataType: 'POWER', unit: 'kW', minutes: 5, multiplier: '1' }, period);
  expect(result.hourly.series.load_kw![0]).toBe('0.083333333333');
  expect(result.hourlyEnergyKwh).toBe('2');
});
it('finds the requested meter in an archive of readings, one day across or energy', () => {
  const entry = (name: string, date: string) => ({ name, bytes: bytes([['电表编号', '日期', '倍率', ...slots(15, 1).map(clock)],
    ...['A', 'B'].map(id => [id, date, 1, ...slots(15, 1).map(() => id === 'A' ? 4 : 8)])], '用电量(kWh)') });
  const result = convertMeterLoadArchive([entry('1.xlsx', '2026-01-01'), entry('2.xlsx', '2026-01-02')], 'B', period, rules);
  expect(result).toMatchObject({ meters: ['A', 'B'], files: 2, options: { dataType: 'ENERGY', unit: 'kWh', minutes: 15 } });
  expect(new Set(hours(result.conversion))).toEqual(new Set([32]));
});
it('reads a whole year at 5 minutes', () => {
  const { found, convert } = run([['数据时间', '有功功率(kW)'], ...slots(5, 365).map(t => [at(t), 60])]);
  expect(found.minutes).toBe(5);
  const result = convert();
  expect(result.sourceSamples).toBe(105120);
  expect(result.hourly.requiresConfirmation).toBe(false);
  expect(result.hourlyEnergyKwh).toBe('525600');
}, 60000);

it('reads units and measures from the header words', () => {
  expect(['功率(kW)', '电量kWh', '电量/MW·h', '功率（兆瓦）', '电量(度)', '电量(万kWh)', '温度(℃)', '无功(kvar)', '容量(kVA)'].map(s => unitOf(s.normalize('NFKC').toLowerCase())))
    .toEqual(['kW', 'kWh', 'MWh', 'MW', 'kWh', null, undefined, undefined, undefined]);
  expect(['最大需量(kw)', '功率因数', '负荷率(%)', '电价(元/kwh)', '电费(元)', '上网电量(kwh)', '用电量(万kwh)', '功率(kwh)'].map(measureOf)).toEqual(Array(8).fill(undefined));
});
it('keeps receipts readable for installed versions', () => {
  const settings = { format: 'LONG' as const, headerRow: 0, roles: ['DATETIME' as const, 'DATA' as const], dataType: 'POWER' as const, unit: 'kW' as const, minutes: 15 as const, multiplier: '1', period };
  expect(receiptSettings(settings)).toBe(settings);
  expect(receiptSettings({ ...settings, minutes: 5 })).toBeNull();
  expect(receiptSettings({ ...settings, unit: 'MW' })).toBeNull();
});
