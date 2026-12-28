import type { RecognitionField } from './dataRecognitionPlugin';
import {
  decimalLoadValue, inspectLoadSamples, loadMinutes, readsLikeMeter,
  type LoadDataType, type LoadMinutes, type LoadUnit,
} from './loadIntervalConversion';
import {
  loadHeaderMinute, mapLoadWorksheet, type LoadColumnMapping, type LoadColumnRole, type WorkbookCell, type WorkbookSheet,
} from './loadWorkbookImport';

/**
 * How a load table is laid out, read from its own words. Anything the table does not say stays
 * undefined and is asked for; it is never guessed. New styles are added here and nowhere else:
 * manual entry, AI recognition and the chat attachments all use these rules.
 */
export interface LoadMeasure { dataType?: LoadDataType | undefined; unit?: LoadUnit | undefined }
export interface LoadLayout extends LoadMeasure {
  format: LoadColumnMapping['format'];
  roles: LoadColumnRole[];
}
export interface LoadDetection extends LoadLayout {
  headerRow: number;
  minutes?: LoadMinutes | undefined;
  multiplier?: string | undefined;
  notes: string[];
}

export const cleanHeader = (value: string) => value.normalize('NFKC').replace(/\s/gu, '').toLowerCase();
export const headerOf = (cell: WorkbookCell | undefined) => cleanHeader(cell?.text || String(cell?.value ?? ''));
export const meterHeader = /^(表计资产编号|计量点编号|计量点号|电表编号|表计编号|电能表编号|电能表资产编号|表号|meterid)$/;
const blank = (cell: WorkbookCell | undefined) => !cell || cell.value === null || String(cell.value).trim() === '';

export const isPrice = (s: string) => /电价|单价|元\/(?:kw)?h/.test(s);
export const isCost = (s: string) => !isPrice(s) && /费用|电费|金额|应付/.test(s);
/** Other quantities a meter export carries beside the load. */
const notLoad = /无功|视在|反向|发电|上网|外送|售电|线损|需量|最大|最小|电流|电压|因数|负荷率|负载率|倍率|类型|名称|等级|性质|编号|比例|时间|时刻|日期|状态|备注/;
const phase = /[abc]相|[abc](?:\(.*\))?$|尖|峰|平|谷/;

/** `null` marks a unit that is written but not supported, such as 万kWh. */
export function unitOf(s: string): LoadUnit | null | undefined {
  const m = /(万|千(?!瓦))?(mw[·.*]?h|兆瓦时|kw[·.*]?h|千瓦时|mw|兆瓦|kw|千瓦)(?![a-z])/.exec(s);
  if (!m) return /(?:^|[(/:,\[_])度(?=$|[)\],/])/.test(s) ? 'kWh' : undefined;
  if (m[1]) return null;
  const mega = /^(mw|兆)/.test(m[2]!);
  return /h$|时$/.test(m[2]!) ? (mega ? 'MWh' : 'kWh') : (mega ? 'MW' : 'kW');
}

/** What a column header, a title or a 单位 cell says about the numbers; undefined when it is not load. */
export function measureOf(header: string): LoadMeasure | undefined {
  const s = header.replace(/[,;(]?[已未]乘倍率后?/, '');
  if (!s || isPrice(s) || isCost(s) || notLoad.test(s)) return;
  const unit = unitOf(s);
  if (unit === null) return;
  const energyUnit = unit === 'kWh' || unit === 'MWh';
  const power = /功率|power/.test(s), load = /负荷|负载|load/.test(s), energy = /电量|电能|energy/.test(s);
  const as = (dataType: LoadDataType) =>
    unit && energyUnit === (dataType === 'POWER') ? undefined : { dataType, unit };
  if (power) return as('POWER');
  if (/累计|累积|表底|表码|底度|读数|示数|示值/.test(s)) return as('CUMULATIVE');
  if (energy) return as('ENERGY');
  if (load) return as(energyUnit ? 'ENERGY' : 'POWER');
  // 正向有功总 without 电量 or 功率 is the register on the meter.
  if (/正向有功|有功总/.test(s)) return as(unit && !energyUnit ? 'POWER' : 'CUMULATIVE');
  if (unit) return { dataType: energyUnit ? 'ENERGY' : 'POWER', unit };
  return /^(数据|数值|值|总|value)$/.test(s) ? {} : undefined;
}

function timeRole(s: string): LoadColumnRole {
  const name = s.replace(/\(.*\)$/, '');
  if (/^(日期时间|日期\+时间|(?:数据|采集|抄表|冻结|记录|业务|统计|采样)时间|时间戳|timestamp|datetime)$/.test(name)) return 'DATETIME';
  if (/^((?:用电|数据|采集|抄表|冻结|业务|统计)?日期|date)$/.test(name)) return 'DATE';
  if (/^(分时|时间|时刻|时间点|时段|时间段|小时|time)$/.test(name)) return 'TIME';
  return 'IGNORE';
}

/** Whether the first filled cells of a column hold a date, a clock time or both. */
function clockKind(rows: readonly WorkbookCell[][], column: number) {
  let date = false, clock = false, seen = 0;
  for (const row of rows) {
    const cell = row[column];
    if (blank(cell)) continue;
    if (typeof cell!.value === 'number') {
      const n = cell!.value;
      date ||= n > 366;
      clock ||= n < 2958465 && !Number.isInteger(n);
    } else {
      const s = String(cell!.value).trim();
      date ||= /^\d{4}[-/年]|^\d{8}(?!\d)/.test(s);
      clock ||= /\d{1,2}[:时点]/.test(s);
    }
    if (++seen === 4) break;
  }
  return { date, clock };
}

/** Column headers that together cover one whole day at an even spacing, such as 0:15 to 24:00. */
function dayColumns(header: readonly WorkbookCell[]) {
  const found = header.flatMap((cell, column) => {
    const minute = loadHeaderMinute(cell);
    return minute === undefined ? [] : [{ column, minute }];
  });
  if (found.length < 24) return [];
  const minutes = found.map(item => item.minute).sort((a, b) => a - b);
  const step = 1440 / found.length;
  return (loadMinutes as readonly number[]).includes(step) && (minutes[0] === 0 || minutes[0] === step) &&
    minutes.every((minute, i) => i === 0 || minute - minutes[i - 1]! === step) ? found.map(item => item.column) : [];
}

function only<T>(values: Iterable<T | undefined>): T | undefined {
  const known = new Set([...values].filter(value => value !== undefined));
  return known.size === 1 ? [...known][0] : undefined;
}

/** Titles, 单位 cells and the like that stand above or beside the table and hold for all of it. */
function surrounding(sheet: WorkbookSheet, start: number, from: number, body: readonly WorkbookCell[][]): LoadMeasure {
  const words = [cleanHeader(sheet.name)];
  for (const row of sheet.rows.slice(Math.max(from, start - 10), start)) {
    row.forEach((cell, i) => {
      const s = headerOf(cell);
      if (!s || typeof cell.value !== 'string') return;
      words.push(/^单位[:(]?$/.test(s) ? '单位:' + headerOf(row[i + 1]) : s);
    });
  }
  sheet.rows[start]?.forEach((cell, column) => {
    if (!/^(单位|计量单位|数据类型|数据项|数据项名称|数据名称|曲线类型|示数类型|指标)$/.test(headerOf(cell))) return;
    const values = new Set(body.filter(row => !blank(row[column])).map(row => headerOf(row[column])));
    if (values.size === 1) words.push([...values][0]!);
  });
  // A title that names several kinds, such as 用电负荷及电量, settles nothing.
  const measures = words.filter(s => !(/负荷|功率/.test(s) && /电量|电能|示数|读数/.test(s))).flatMap(s => measureOf(s) ?? []);
  const unit = only(measures.map(m => m.unit));
  // 单位:kWh alone does not tell energy per interval from a meter register.
  const named = only(words.flatMap(s => /单位|^[a-z]+$/.test(s) ? [] : [measureOf(s)?.dataType]));
  return { dataType: named ?? only(measures.map(m => m.dataType)), unit };
}

/** The one column that carries the load, preferring totals over phases and tariff bands. */
function loadColumn(found: { column: number; name: string }[]) {
  let rest = found;
  for (const keep of [(s: string) => !phase.test(s), (s: string) => /总|合计/.test(s)]) {
    if (rest.length < 2) break;
    const next = rest.filter(item => keep(item.name));
    if (next.length) rest = next;
  }
  return rest.length === 1 ? rest[0]!.column : undefined;
}

/**
 * The layout of the table whose header is at `start`. `from` is the first row that belongs to it
 * (after an earlier table in the same sheet), `end` the row after its last one.
 */
export function loadLayout(sheet: WorkbookSheet, start: number, options: {
  from?: number; end?: number; fields?: readonly RecognitionField[] | undefined;
} = {}): (LoadLayout & { measures: number[] }) | undefined {
  const header = sheet.rows[start];
  if (!header) return;
  const names = header.map(headerOf);
  const alias = (s: string) => options.fields?.find(field => field.aliases.some(a => cleanHeader(a) === s))?.key as LoadColumnRole | undefined;
  const roles = names.map(s => { const own = timeRole(s), set = alias(s); return own === 'IGNORE' && set && set !== 'DATA' ? set : own; });
  if (roles.every(role => role === 'IGNORE')) return;
  const columns = (role: LoadColumnRole) => roles.flatMap((r, i) => r === role ? [i] : []);
  const end = options.end ?? sheet.rows.length;
  const probe = sheet.rows.slice(start + 1, Math.min(end, start + 20));
  const day = dayColumns(header);

  if (!day.length && !columns('DATE').length) {
    // 时间 is often the header of a full date and time, and 数据时间 of a bare date beside 时刻.
    const time = columns('TIME').find(i => { const kind = clockKind(probe, i); return kind.date && kind.clock; });
    if (time !== undefined && !columns('DATETIME').length) roles[time] = 'DATETIME';
  }
  for (const i of columns('DATETIME')) {
    if (!clockKind(probe, i).clock && (day.length || columns('TIME').length === 1) && !columns('DATE').length) roles[i] = 'DATE';
  }
  if (!day.length && !columns('TIME').length && !columns('DATETIME').length) {
    const date = columns('DATE').find(i => { const kind = clockKind(probe, i); return kind.date && kind.clock; });
    if (date !== undefined) roles[date] = 'DATETIME';
  }
  if (columns('DATETIME').length === 1) for (const i of [...columns('DATE'), ...columns('TIME')]) roles[i] = 'IGNORE';

  const body = () => sheet.rows.slice(start + 1, end);
  if (day.length && columns('DATE').length === 1) {
    for (const i of [...columns('TIME'), ...columns('DATETIME')]) roles[i] = 'IGNORE';
    for (const i of day) roles[i] = 'DATA';
    return { format: 'WIDE', roles, measures: day, ...surrounding(sheet, start, options.from ?? 0, body()) };
  }
  if (columns('DATETIME').length !== 1 && !(columns('DATE').length === 1 && columns('TIME').length === 1)) return;

  const found = names.flatMap((name, column) => {
    if (roles[column] !== 'IGNORE') return [];
    const own = measureOf(name) ?? (alias(name) === 'DATA' ? {} : undefined);
    return own ? [{ column, name, own }] : [];
  });
  const measured = found.filter(item => item.own.dataType);
  const candidates = measured.length ? measured : found;
  const column = loadColumn(candidates);
  const measures = candidates.map(item => item.column);
  if (column === undefined) return { format: 'LONG', roles, measures };
  roles[column] = 'DATA';
  const own = candidates.find(item => item.column === column)!.own;
  if (own.dataType && own.unit) return { format: 'LONG', roles, measures, ...own };
  const around = surrounding(sheet, start, options.from ?? 0, body());
  const dataType = own.dataType ?? around.dataType;
  const fits = around.unit && (dataType === undefined || (dataType === 'POWER') === (around.unit === 'kW' || around.unit === 'MW'));
  return { format: 'LONG', roles, measures, dataType, unit: own.unit ?? (fits ? around.unit : undefined) };
}

/** The multiplier the table states: one value, `null` when it changes inside the table, undefined when absent. */
export function loadMultiplier(sheet: WorkbookSheet, start: number, body: readonly WorkbookCell[][], from = 0): string | null | undefined {
  const names = (sheet.rows[start] ?? []).map(headerOf);
  if (names.some(s => /已乘|乘倍率后/.test(s))) return '1';
  const columns = names.flatMap((s, i) => /倍率/.test(s) ? [{ s, i }] : []);
  const column = columns.find(item => /综合|总/.test(item.s)) ?? (columns.length === 1 ? columns[0] : undefined);
  const parsed = (cell: WorkbookCell | undefined) => {
    if (blank(cell) || cell!.excelError || typeof cell!.value === 'boolean') return;
    try { const value = decimalLoadValue(cell!.value as string | number); return value === '0' ? undefined : value; } catch { return; }
  };
  if (column) {
    const values = new Set(body.flatMap(row => parsed(row[column.i]) ?? []));
    if (values.size) return values.size === 1 ? [...values][0]! : null;
  }
  const stated = new Set<string>();
  for (const row of sheet.rows.slice(Math.max(from, start - 10), start)) row.forEach((cell, i) => {
    const s = headerOf(cell), inline = /倍率(?:\(.*?\))?[:=]?(\d+(?:\.\d+)?)/.exec(s)?.[1];
    if (/已乘/.test(s)) stated.add('1');
    else if (inline) { if (Number(inline) > 0) stated.add(decimalLoadValue(inline)); }
    else if (/倍率(?:\(.*\))?:?$/.test(s)) { const next = parsed(row[i + 1]); if (next) stated.add(next); }
  });
  return stated.size === 1 ? [...stated][0]! : stated.size ? null : undefined;
}

/** What manual entry fills in for a sheet; the user sees and can change every item. */
export function detectLoadSheet(sheet: WorkbookSheet, fields?: readonly RecognitionField[], headerRow?: number): LoadDetection | undefined {
  const rows = headerRow === undefined ? Array.from({ length: Math.min(30, sheet.rows.length) }, (_, i) => i) : [headerRow];
  for (const start of rows) {
    const layout = loadLayout(sheet, start, { fields });
    if (!layout) continue;
    const { format, roles, unit } = layout;
    let { dataType } = layout;
    const notes: string[] = [];
    if (!roles.includes('DATA')) {
      notes.push(layout.measures.length > 1 ? '表里有几列用电数据，请选择要采用的一列。' : '没有找到负荷列，请在表头上选择“数据”。');
      return { headerRow: start, format, roles, notes, dataType, unit };
    }
    let minutes: LoadMinutes | undefined;
    try {
      const samples = mapLoadWorksheet(sheet, { headerRow: start, format, roles });
      minutes = inspectLoadSamples(samples).minutes;
      if (dataType !== 'POWER' && dataType !== 'CUMULATIVE' && readsLikeMeter(samples)) {
        if (dataType === 'ENERGY') notes.push('这列数字一直在增加，已按电表读数处理。如果是每段用电量，请改回“每段用电量”。');
        dataType = 'CUMULATIVE';
      }
    } catch { /* The conversion below reports the exact cell. */ }
    if (!dataType) notes.push('表里没有写清是功率、用电量还是读数，请选择。');
    if (!unit) notes.push('表里没有写单位，请核对单位。');
    const multiplier = loadMultiplier(sheet, start, sheet.rows.slice(start + 1));
    if (multiplier === null) notes.push('表里的倍率不止一个，请按倍率分开导入。');
    else if (dataType && dataType !== 'CUMULATIVE' && multiplier && multiplier !== '1') {
      notes.push(`表里写有倍率 ${multiplier}。${dataType === 'POWER' ? '功率' : '用电量'}先按已乘倍率处理，请核对。`);
    }
    return { headerRow: start, format, roles, dataType, unit, minutes, multiplier: multiplier ?? undefined, notes };
  }
  return;
}
