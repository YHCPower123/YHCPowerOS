import {Exact} from './economicDecimal';
import type {PvAssessmentEnergy} from './pvAssistantIntake';

export function readPvAssessmentEnergy(text: string): PvAssessmentEnergy | null {
  const qty = '([+-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,12})(?:\\.[0-9]{1,4})?)\\s*(万)?\\s*(兆瓦时|千瓦时|MWh|kWh|度)?';
  const period = '(年均|每年|全年|年|月均|每月|月|上个月|上月|本月|单月|代表月|典型月)?';
  const approximate = '(?:约|大约|大概|大致)?\\s*';
  // A literal 万 can stand for 万度 only after a usage label and at a clause
  // boundary. Never consume the prefix of a price, power, or a longer number.
  const end = '(?![\\d.]|,\\d|[A-Za-z])';
  const forward = new RegExp(period + '\\s*(?:的)?\\s*用电(?:量)?\\s*[为是:：]?\\s*' + approximate + qty + end, 'giu');
  const complete = (m:RegExpMatchArray) => !!m[4] || !!m[3] && /^(?:[，,。；;？！!?\n]|$)/u.test(text.slice(m.index!+m[0].length));
  const reverse = new RegExp('(每月|月均|全年|每年|年均|典型月|代表月)\\s*' + approximate + qty + '\\s*(?:的)?用电(?:量)?', 'giu');
  const shorthand = new RegExp('(每月|月均|全年|每年|年均|典型月|代表月)\\s*' + approximate + qty + '(?=\\s*(?:[，,。；;？！!?]|$))', 'giu');
  const matches = [
    ...Array.from(text.matchAll(forward)).filter(complete),
    ...Array.from(text.matchAll(reverse)).filter(m => m[3] || m[4]),
    ...[...text.matchAll(shorthand)].filter(m => m[4]),
  ];
  const values=matches.map(normalizeConsumption);
  const first=values[0];
  return first&&values.every(v=>v?.period===first.period&&v.kwh===first.kwh)?first:null;
}

function normalizeConsumption([,rawPeriod,rawKwh,factor,unit]:RegExpMatchArray):PvAssessmentEnergy|null {
  if (!rawKwh || !/^[0-9]/u.test(rawKwh)) return null;
  const value = Exact.of(rawKwh.replaceAll(',', '')).mul(factor ? '10000' : '1').mul(/MWh|兆瓦时/iu.test(unit ?? '') ? '1000' : '1');
  if (value.compare('0') <= 0) return null;
  const normalized = /^(每年|年|年均|全年)$/u.test(rawPeriod ?? '') ? 'ANNUAL'
    : /^(每月|月|月均|典型月|代表月)$/u.test(rawPeriod ?? '') ? 'MONTHLY' : null;
  return { period: normalized, kwh: value.text() };
}
