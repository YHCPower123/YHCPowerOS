import { describe, expect, it } from 'vitest';
import { homeStorageEnergy, requestsHomeStorageProject, isStorageAssessmentRequest, storageAssessment, storageAssessmentSettings } from './storageAssessment';
import { CouplingSession } from './couplingSession';

describe('storage assessment requests', () => {
  it('recognizes an explicit calculation and leaves project reads and explanations alone', () => {
    expect(isStorageAssessmentRequest('东莞，年用电 100 万度，帮我算一下储能')).toBe(true);
    expect(isStorageAssessmentRequest('储能收益是怎么测算的？')).toBe(false);
    expect(isStorageAssessmentRequest('看看上次储能测算结果')).toBe(false);
    expect(isStorageAssessmentRequest('先不要帮我测算储能')).toBe(false);
  });

  it('asks for the energy period before accepting an unqualified 100 万度', () => {
    expect(storageAssessment('东莞，用电 100 万度，帮我算储能', { intent: 'ASSESS', location: '东莞', model: 'STORAGE' }))
      .toEqual({ field: 'PERIOD', question: '这里的 100 万度是年用电量，还是一个月的用电量？' });
  });

  it('keeps the supplied annual load, transformer and one matching device specification', () => {
    const request = storageAssessment('东莞，年用电 300 万度，白班，2,000 kVA，单台 125 kW／261 kWh，帮我算储能',
      { intent: 'ASSESS', location: '东莞', model: 'STORAGE' });
    expect(request).toHaveProperty('seed');
    if (!request || !('seed' in request)) throw Error('invalid fixture');
    expect(request.seed.assessment?.device).toEqual({ powerKw: '125', capacityKwh: '261', quantity: 1 });
    const initial = new CouplingSession('CN').common;
    const common = storageAssessmentSettings(initial, request.seed, {
      provinceObjectId: 'gd', cityObjectId: 'dg', countyObjectId: null,
    });
    expect(common).toMatchObject({ annualEnergyKwh: '3000000', transformerCapacityKva: '2000', cityObjectId: 'dg', gridExportLimitKw: '1800' });
    expect(request.seed.assessment?.shift).toBe('DAY');
  });
});

it.each([
 ['月用电20万，广东中山，做储能项目','MONTHLY','200000'],
 ['东莞这家工厂一年100万度电，帮我算一下储能','ANNUAL','1000000'],
 ['去年用了约100万度电，给我跑一个储能方案','ANNUAL','1000000'],
] as const)('extracts executable storage inputs without provider wording: %s',(input,period,kwh)=>{
 expect(requestsHomeStorageProject(input)).toBe(true);
 expect(homeStorageEnergy(input)).toEqual({period,kwh});
 const result=storageAssessment(input,{intent:'ASSESS',model:'STORAGE',location:'中山市'});
 expect(result).toMatchObject({seed:{models:['STORAGE'],temporaryName:true,assessment:{period,energyKwh:kwh}}});
});
it.each(['广东中山，月用电20万度，能装多大储能？先估一下，不建项目','如果月用电20万，广东中山，做储能项目','广东中山，月用电20万，只导出基础数据，不做储能项目','给当前项目做储能方案','月用电20万，广东中山，做光储方案'])('does not silently create a single storage project: %s',input=>{
 expect(requestsHomeStorageProject(input)).toBe(false);
});

it.each([
 '假设月用电20万，广东中山，做储能项目',
 '只是了解，月用电20万，广东中山，做储能项目',
 '想了解一下，月用电20万，广东中山，做储能项目',
 '假定月用电20万，广东中山，帮我算一下储能',
 '仅供参考，月用电20万，广东中山，帮我测算储能',
 '月用电20万，广东中山，先看能装多大储能',
])('blocks both the current action and legacy assessor for discussion: %s',text=>{
 expect(requestsHomeStorageProject(text)).toBe(false);
 expect(isStorageAssessmentRequest(text)).toBe(false);
 expect(storageAssessment(text,{intent:'ASSESS',model:'STORAGE',location:'中山'})).toBeNull();
});
