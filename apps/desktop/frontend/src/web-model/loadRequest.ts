import type { CurrentLoadPolicy } from '../application/loadPolicy';

// Arranges a load configuration for the model's `yhc_load` entry. It is the
// browser's counterpart of load_configurations.rs and calculates nothing;
// shared/load-configuration-cases.json is checked by both.

type Data = Record<string, any>;
const shifts = ['morning', 'afternoon', 'evening', 'night'];
const presets = ['白班', '白班+晚班', '白班+晚班+夜班', '白班+夜班', '晚班+夜班', '24小时连续生产'];
const bands = ['SHARP', 'PEAK', 'FLAT', 'VALLEY', 'DEEP_VALLEY'];
const decimal = (value: string) => value.length <= 200 && /^\d+(?:\.\d+)?$/.test(value);
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const uuid = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

function published(request: Data): Data {
  const current = request.current as CurrentLoadPolicy | undefined;
  if (current?.countryCode !== request.countryCode || !current?.policySnapshot || !current.defaultParameters) throw Error('LOAD_POLICY_RESPONSE_INVALID');
  if (current.status !== 'PUBLISHED') throw Error('LOAD_CONFIGURATION_UNAVAILABLE');
  return current.defaultParameters as unknown as Data;
}
function windowOf(request: Data): [string, string] {
  const { historyWindowStart: start, historyWindowEndExclusive: end, year } = request, pad = (value: number) => String(value).padStart(4, '0');
  if (!start && !end && year > 0 && year < 9999) return [`${pad(year)}-01-01`, `${pad(year + 1)}-01-01`];
  const valid = [start, end].every(value => typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(value));
  if (!valid || Number(end.slice(0, 4)) !== Number(start.slice(0, 4)) + 1 || end.slice(5) !== start.slice(5)) throw Error('LOAD_PREVIEW_INPUT_INVALID');
  return [start, end];
}
function calendarOf(defaults: Data, start: string, end: string) {
  const years = defaults.productionCalendar?.years as Data[] | undefined;
  if (!years) throw Error('LOAD_CALENDAR_REQUIRED');
  const last = Number(end.slice(0, 4)) - (end.slice(5, 7) === '01' ? 1 : 0), rows: Data[] = [];
  for (let year = Number(start.slice(0, 4)); year <= last; year++) {
    const row = years.find(item => item.year === year);
    if (!row) throw Error('LOAD_CALENDAR_YEAR_REQUIRED');
    rows.push(row);
  }
  const inside = (date: string) => date >= start && date < end;
  return {
    holidays: rows.flatMap(row => row.holidays).filter(inside),
    adjustedWorkdays: rows.flatMap(row => row.adjustedWorkdays).filter(inside),
    holidayGroupsByDate: Object.fromEntries(rows.flatMap(row => row.holidayGroups as Data[])
      .flatMap(group => (group.dates as string[]).filter(inside).map(date => [date, [group.id]]))),
  };
}
function entered(value: Data, start: string, end: string, country: string, sparse: boolean) {
  const { monthlyTargets, bandTargets, classification: c } = value;
  const month = (key: string) => monthPattern.test(key) && key >= start.slice(0, 7) && key < end.slice(0, 7);
  const targets = Object.entries(monthlyTargets as Record<string, string>), rows = Object.entries(bandTargets as Record<string, Record<string, string>>);
  if (!sparse && c && targets.length !== 12 || targets.some(([key, energy]) => !month(key) || !decimal(energy))
    || rows.some(([key, row]) => !month(key) || !sparse && !Object.hasOwn(monthlyTargets, key)
      || Object.entries(row).some(([band, energy]) => !bands.includes(band) || !decimal(energy)))) throw Error('LOAD_ENTERED_ENERGY_INVALID');
  if (!c) {
    if (rows.length) throw Error('LOAD_ENTERED_ENERGY_INVALID');
    return { effectiveMonthlyTargets: monthlyTargets, preserveEnteredEnergy: true };
  }
  const minutes = c.minuteCounts as number[][] | undefined, references = c.sourceReferences as Data[] | undefined;
  if (Object.keys(c).length !== 3 || !['TOU', 'SPOT'].includes(c.mode) || minutes?.length !== 8760
    || minutes.some(row => row.length !== 5 || row.some(count => !Number.isInteger(count) || count < 0 || count > 60) || row.reduce((a, b) => a + b, 0) !== 60)
    || !references?.length || references.some(row => row.countryCode !== country || !uuid.test(row.releaseId)
      || Object.keys(row).length !== ('copyId' in row ? 4 : 2) || 'copyId' in row && (!uuid.test(row.copyId) || !(row.copyRevision > 0)))) throw Error('LOAD_ENTERED_ENERGY_INVALID');
  return { effectiveMonthlyTargets: monthlyTargets, effectiveBandTargets: bandTargets, hourlyBandMinuteCounts: minutes, preserveEnteredEnergy: true };
}
function settingsOf(defaults: Data): Data {
  if (!defaults.productionSettings) throw Error('LOAD_PRODUCTION_SETTINGS_REQUIRED');
  return defaults.productionSettings;
}
function shiftRows(settings: Data): Data[] {
  return shifts.map(id => {
    const row = (settings.shifts as Data[]).find(item => item.id === id);
    if (!row) throw Error('LOAD_PRODUCTION_SETTINGS_INVALID');
    return row;
  });
}
function schedule(defaults: Data, ratios: string[]) {
  const settings = settingsOf(defaults);
  const rows = shiftRows(settings).map(({ baseLoadRatioPercent: _base, newProjectRandomAmplitudePercent: _amplitude, ...row }, index): Data =>
    ({ ...row, startHour: row.startHour === 24 ? 0 : row.startHour, loadRatio: ratios[index] }));
  return {
    ...defaults.productionSchedule,
    restLoadRatio: settings.restLoadRatio,
    statutoryHolidayEnabled: settings.statutoryHolidayEnabled,
    ...(settings.holidaySelections === undefined ? {} : { holidaySelections: settings.holidaySelections }),
    weekendLoadRatio: settings.weekendRatio,
    statutoryHolidayLoadRatio: settings.statutoryHolidayRatio,
    weekendMode: settings.weeklyRestType === '无休' ? '不休' : settings.weeklyRestType,
    // With explicit intervals this label does not select or invent production hours.
    shiftType: presets.includes(settings.shiftType) ? settings.shiftType : '白班',
    shifts: rows,
    handovers: rows.map((row, index) => {
      const end = row.endHour % 24, gap = (rows[(index + 1) % 4]!.startHour + 24 - end) % 24;
      return { id: row.id, enabled: gap > 0, startHour: end, endHour: end + 1, loadRatio: settings.restLoadRatio };
    }),
  };
}

export function percentageInput(defaults: Data) {
  if (!defaults.monthlyProfile) throw Error('LOAD_MONTHLY_PROFILE_REQUIRED');
  const base = shiftRows(settingsOf(defaults)).map(row => row.baseLoadRatioPercent);
  if (base.some(value => typeof value !== 'string')) throw Error('LOAD_CONFIGURATION_PERCENTAGES_REQUIRED');
  return { operation: 'COMPOSE_CONFIGURATION_PERCENTAGES', monthlyBaseRatiosPercent: defaults.monthlyProfile.baseRatiosPercent, shiftBaseRatiosPercent: base,
    monthlyOffsetsPercent: Array(12).fill('0'), shiftOffsetsPercent: Array(4).fill('0') };
}

export function previewPlan(request: Data) {
  const defaults = published(request);
  if (!['ANNUAL_ENERGY', 'MONTHLY_ENERGY'].includes(request.inputMode)) throw Error('ENERGY_INPUT_MODE_UNSUPPORTED');
  if (!defaults.productionCalendar) throw Error('LOAD_CALENDAR_REQUIRED');
  const [start, end] = windowOf(request);
  const energy = request.enteredEnergy ? entered(request.enteredEnergy, start, end, request.countryCode, request.inputMode === 'MONTHLY_ENERGY') : {};
  const calendar = calendarOf(defaults, start, end);
  return {
    percentages: percentageInput(defaults),
    parameters(percentages: Data, seed: string): Data {
      const parameters: Data = {
        year: request.year, inputMode: request.inputMode, monthlyRatiosPercent: percentages.monthly.effectiveRatiosPercent,
        productionSchedule: schedule(defaults, percentages.shifts.effectiveRatios), calendar, variationSeed: seed,
        ...(request.historyWindowStart ? { historyWindowStart: start, historyWindowEndExclusive: end } : {}),
      };
      if (request.inputMode === 'ANNUAL_ENERGY') parameters.annualEnergyKwh = request.energy;
      else {
        const month = request.billingMonth as string | null | undefined;
        if (!month) throw Error('LOAD_BILLING_MONTH_REQUIRED');
        if (month.length !== 7 || month < start.slice(0, 7) || month >= end.slice(0, 7)) throw Error('LOAD_BILLING_MONTH_INVALID');
        Object.assign(parameters, { billingMonth: month, monthlyEnergyKwh: request.energy });
      }
      Object.assign(parameters, energy);
      const observed = request.observedLoadKw as (string | null)[] | undefined;
      if (observed) {
        if (observed.length !== 8760 || observed.some(value => value !== null && !/^\d{1,30}(?:\.\d{1,24})?$/.test(value))) throw Error('LOAD_OBSERVED_VALUE_INVALID');
        parameters.observedLoadKw = observed;
      }
      return parameters;
    },
  };
}

export function statisticsParameters(request: Data): Data {
  if (!/^[A-Z]{2}$/.test(request.countryCode)) throw Error('LOAD_POLICY_COUNTRY_INVALID');
  const defaults = request.current ? published(request) : null, [start, end] = windowOf(request);
  const { timestamps, loadKw } = request.statistics as { timestamps: unknown[]; loadKw: unknown[] };
  if (timestamps.length !== 8760 || loadKw.length !== 8760) throw Error('LOAD_STATISTICS_INPUT_INVALID');
  const totals = request.billTotals as Record<string, string | null> | undefined;
  const rows = Object.entries(totals ?? {});
  const parameters = { historyWindowStart: start, historyWindowEndExclusive: end, timestamps, loadKw,
    productionSettings: null as unknown, calendar: null as unknown, ...(totals ? { billTotals: totals } : {}) };
  if (defaults) {
    if (!defaults.productionCalendar) throw Error('LOAD_CALENDAR_REQUIRED');
    Object.assign(parameters, { productionSettings: settingsOf(defaults), calendar: calendarOf(defaults, start, end) });
  }
  if (totals && (rows.length !== 12 || rows.some(([month, value]) => month.length !== 7 || month < start.slice(0, 7) || month >= end.slice(0, 7)
    || value !== null && !decimal(value)))) throw Error('LOAD_STATISTICS_BILL_INVALID');
  return parameters;
}
