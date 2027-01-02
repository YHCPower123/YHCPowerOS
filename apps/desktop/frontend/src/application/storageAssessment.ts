import { nonActionableProposal } from './assistantProjectFlow';
import { readPvAssessmentEnergy } from './pvAssistantIntake';
import { assistantProjectName } from './assistantProjectName';
import type { BusinessLocation, CouplingCommon } from './couplingTypes';
import { couplingImportPower, withEstimatedTransformer } from './couplingProjection';
import { Exact } from './economicDecimal';
import type { ProjectAiSeed } from './projectAi';

/** One unit, and how many of them. */
export interface StorageDevice { powerKw: string; capacityKwh: string; quantity: number }
export type StorageAssessmentInputs = {
  operationId?: string;
  location?: BusinessLocation;
  country?: string;
  period: 'ANNUAL' | 'MONTHLY';
  energyKwh: string;
  shift?: 'DAY';
  device?: StorageDevice;
};

export type StorageAssessmentReply = {
  intent: 'ASSESS' | 'OTHER';
  model?: 'STORAGE' | null;
  location?: string | null;
};

// A non-writing storage discussion must not fall through to the older model-driven
// storage assessor or material routing after the daily action rejects it.
export function storageDiscussionOnly(text:string):boolean{
 return nonActionableProposal(text)||
   /假设|假定|假想|假使|设想|模拟一下(?:这个|这种)?情况|仅供参考|仅作参考|仅预估|只预估|先了解|仅了解|仅讨论|不落地|不保存|暂不建|先不建|不建项目|不要建|能装|是否|不算|暂不算/u.test(text)
   || /^(?:看看?|查看|解释|了解|请问|咨询|想了解|请说明)/u.test(text.trim());
}

// Deliberately separate a requested project from questions, quoted examples and exports.
export function requestsHomeStorageProject(text:string):boolean {
 const parts=text.split(/[，,。；;！!\n]+/u);
 return !storageDiscussionOnly(text)&&!/例如|能不能|不要|不用|不建|不做|先别|只导出|仅导出|上次|历史|已保存|当前项目|这个项目|本项目|光伏|光储|风电|充电桩|柴油/u.test(text)
  && parts.some(part=>/^(?:(?:请|帮我|给我|我想|我需要|现在|先|麻烦)\s*)*(?:(?:做|新建|建立|创建)(?:一个|一套|一份)?(?:工商业)?储能项目|(?:做|跑|出|生成|输出|给)(?:一个|一套|一份|一版)?(?:工商业)?储能方案|(?:算一下|算一算|测算|初测|估算|算|测一下)(?:一下)?(?:这家工厂的|这个厂的|工商业)?储能(?:项目|方案)?)[！!。]?$/u.test(part.trim()));
}
export function homeStorageEnergy(text:string) {
 const normalized=text.replace(/(?:一年|去年)(?:用了|用|用电)?\s*(?:了)?\s*(约|大约|大概|大致)?\s*(\d+(?:\.\d+)?\s*万?\s*(?:度电?|kWh|MWh|千瓦时|兆瓦时))/giu,
  (_match,approx:string|undefined,quantity:string)=>'全年用电'+(approx??'')+quantity.replace(/度电$/u,'度'));
 return readPvAssessmentEnergy(normalized);
}

export function isStorageAssessmentRequest(text: string): boolean {
  return !storageDiscussionOnly(text)&&/储能/u.test(text) && /帮我算|测算|初测|估算|算一下|算一算|测一下/u.test(text)
    && !/上次|历史|已保存|怎么|怎样|如何|为什么|原理|不要|不用|别算|先别|比如|举例|能否|是否/u.test(text)
    && !/^(?:看看?|查看|解释|了解|请问)/u.test(text.trim())
    && !/光伏|光储|风电|充电桩|柴油/u.test(text);
}

const scalar = (value: string) => Exact.of(value.replaceAll(',', '')).text();
const NUMBER = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,4})?|\\d{1,12}(?:\\.\\d{1,4})?)';
const energyPattern = new RegExp('(?:(年|每年|月|每月|单月)\\s*)?用电(?:量)?\\s*[为是:：约]?\\s*'
  + NUMBER + '\\s*(万)?\\s*(度|kWh|MWh|千瓦时|兆瓦时)', 'giu');

export function storageAssessment(text: string, reply: unknown, suppliedPeriod?: 'ANNUAL' | 'MONTHLY'):
  { question: string; field: 'MODEL' | 'ENERGY' | 'PERIOD' | 'LOCATION' | 'DEVICE' } | { seed: ProjectAiSeed } | null {
  const home=requestsHomeStorageProject(text);
  if (!(home || isStorageAssessmentRequest(text)) || !reply || typeof reply !== 'object') return null;
  const parsed = reply as Partial<StorageAssessmentReply>;
  if (parsed.intent !== 'ASSESS') return null;
  if (parsed.model !== 'STORAGE') return { field: 'MODEL', question: '这次要测算储能吗？请补充采用的模型。' };
  const energy = [...text.matchAll(energyPattern)].at(-1);
  const homeEnergy=home?homeStorageEnergy(text):null;
  if (home ? !homeEnergy : (!energy?.[2] || !energy[4])) return { field: 'ENERGY', question: '请提供年用电量或代表月的用电量。' };
  const period = suppliedPeriod ?? homeEnergy?.period ?? (energy?.[1]?.includes('年') ? 'ANNUAL' : energy?.[1]?.includes('月') ? 'MONTHLY' : null);
  if (!period) return { field: 'PERIOD', question: energy ? '这里的 ' + energy[2] + (energy[3] ? ' ' + energy[3] : ' ') + energy[4] + '是年用电量，还是一个月的用电量？' : '这笔用电量是全年用电量，还是一个典型月的用电量？' };
  const energyKwh = homeEnergy?.kwh ?? Exact.of(scalar(energy![2]!)).mul(energy![3] ? '10000' : '1')
    .mul(/MWh|兆瓦时/iu.test(energy![4]!) ? '1000' : '1').text();
  if (energyKwh === '0') return { field: 'ENERGY', question: '请提供大于零的用电量。' };
  const location = parsed.location?.trim();
  if (!location || location.length > 120 || !home&&!text.includes(location.replace(/[省市]$/u, ''))) {
    return { field: 'LOCATION', question: '项目在哪个省、市？' };
  }
  const transformer = [...text.matchAll(new RegExp(NUMBER + '\\s*(kVA|MVA|千伏安|兆伏安)(?![a-zA-Z])', 'giu'))].at(-1);
  const power = [...text.matchAll(new RegExp(NUMBER + '\\s*(?:kW|千瓦)(?![hH时a-zA-Z])', 'giu'))].at(-1);
  const capacity = [...text.matchAll(new RegExp(NUMBER + '\\s*(?:kWh|千瓦时)(?![a-zA-Z])', 'giu'))]
    .reverse().find(value => power?.index !== undefined && value.index > power.index);
  const quantity = /单台|一台/u.test(text) ? 1 : Number(text.match(/(\d{1,4})\s*台/u)?.[1] ?? '1');
  if (power?.[1] && (!capacity?.[1] || quantity < 1)) return { field: 'DEVICE', question: '这套设备的单台电量和台数是多少？' };
  const device = power?.[1] && capacity?.[1] ? { powerKw: scalar(power[1]), capacityKwh: scalar(capacity[1]), quantity } : undefined;
  const name=home?assistantProjectName({explicit:/(?:项目名称|项目名)\s*(?:叫|为|是|[:：])\s*([^，,。；;\n]+)/u.exec(text)?.[1],
    location,energy:{period,kwh:energyKwh},fallback:'储能项目'}):null;
  return { seed: {
    name: name ? name.name+(name.temporary?' · 储能':'') : location+'工商业储能初测',
    ...(name ? {temporaryName:name.temporary} : {}),
    locationText: location,
    models: ['STORAGE'],
    ...(transformer?.[1] ? { transformerKva: Exact.of(scalar(transformer[1]))
      .mul(/MVA|兆伏安/iu.test(transformer[2] ?? '') ? '1000' : '1').text() } : {}),
    ...(period === 'ANNUAL' ? { annualKwh: energyKwh } : {}),
    assessment: { period, energyKwh, ...(/白班/u.test(text) ? { shift: 'DAY' } : {}), ...(device ? { device } : {}) },
  } };
}

export function storageAssessmentSettings(common: CouplingCommon, seed: ProjectAiSeed, location: BusinessLocation): CouplingCommon {
  const request = seed.assessment;
  if (!request) throw Error('STORAGE_ASSESSMENT_INPUT_REQUIRED');
  const next: CouplingCommon = {
    ...common,
    ...location,
    projectName: seed.name ?? common.projectName,
    energyInputMode: request.period === 'ANNUAL' ? 'ANNUAL_ENERGY' : 'MONTHLY_ENERGY',
    ...(request.period === 'ANNUAL' ? { annualEnergyKwh: request.energyKwh }
      : { monthlyReferenceEnergyKwh: request.energyKwh }),
    transformerCapacityKva: seed.transformerKva ?? common.transformerCapacityKva,
  };
  if (next.transformerCapacityKva !== null) {
    next.gridImportLimitKw = couplingImportPower(next.transformerCapacityKva, next.transformerSafetyRatio);
  }
  next.gridExportLimitKw ??= withEstimatedTransformer(next).gridExportLimitKw;
  return next;
}
