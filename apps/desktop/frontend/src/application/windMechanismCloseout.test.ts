import {describe, expect, it} from 'vitest';
import {Exact} from './economicDecimal';
import {selectEffectiveMechanism, type MechanismList, type MechanismRecord} from './mechanismPriceWorkflow';
import {pvExportMonth, type PvExportSettlementOptions} from './modelEconomicSettlement';
import {parameterInput, readProjectParameterEdit, type ProjectParameterTarget} from './projectParameterEdit';

// Synthetic assumptions only: not published policy, eligibility or allocation.
const province = '00000000-0000-4000-8000-000000000001';
const cityA = '00000000-0000-4000-8000-000000000002';
const cityB = '00000000-0000-4000-8000-000000000003';
const record: MechanismRecord = {
  release: {releaseId:'00000000-0000-4000-8000-000000000004', objectId:'00000000-0000-4000-8000-000000000005',
    categoryCode:'MECHANISM_PRICE', schemaVersion:'5.0.0', scopeType:'GLOBAL', ownerOemId:null,
    status:'PUBLISHED', version:1, sourceRefs:[{sourceTypeCode:'SYNTHETIC_ACCEPTANCE', locator:'Isolated test assumption; no policy claim'}]},
  data: {countryCode:'CN', regionObjectId:province, applicableRegionObjectIds:[cityA],
    displayName:'Synthetic city A wind assumption', modelCode:'WIND', projectType:'COMMERCIAL_INDUSTRIAL',
    projectBatch:null, applicableCondition:null, effectiveFromMonth:'2026-11', effectiveToMonthExclusive:null,
    eligibleRatio:'0.75', executionYears:10, mechanismPriceCnyPerKwh:'0.36', marketReferenceCnyPerKwh:null,
    eligibleLimitKwh:null, currency:'CNY', taxIncluded:null},
};
const list: MechanismList = {contractVersion:'1.0.0', formalRevision:1, records:[record]};
const policy: PvExportSettlementOptions = {method:'WIND_EXPORT_VOLUME_SPLIT_V1', enabled:true,
  executionStartMonth:'2026-11', policy:{ratio:'0.75', executionYears:10, mechanismPrice:'0.36',
    eligibleLimitKwh:null, source:{kind:'SYNTHETIC_ACCEPTANCE'}}};
const values = (result:ReturnType<typeof pvExportMonth>) =>
  Object.fromEntries(Object.entries(result).map(([key,value])=>[key,value?.text()??null]));

describe('wind mechanism project-stage closeout boundaries', () => {
  it('does not borrow another city assumption from the same province and month', () => {
    expect(selectEffectiveMechanism(list,'WIND','COMMERCIAL_INDUSTRIAL','2026-11',
      {regionPath:[cityB,province]})).toMatchObject({status:'MISSING',record:null});
    expect(selectEffectiveMechanism(list,'WIND','COMMERCIAL_INDUSTRIAL','2026-11',
      {regionPath:[cityA,province]})).toMatchObject({status:'AVAILABLE',record});
    expect(selectEffectiveMechanism(list,'WIND','COMMERCIAL_INDUSTRIAL','2026-10',
      {regionPath:[cityA,province]})).toMatchObject({status:'MISSING',record:null});
  });

  it('keeps positive export settlement unknown when either required policy input is missing', () => {
    for (const partial of [{ratio:null},{executionYears:null},{ratio:null,executionYears:null}]) {
      const options={...policy,policy:{...policy.policy!,...partial}};
      expect(values(pvExportMonth(Exact.of('100'),Exact.of('20'),'2026-12',options)))
        .toEqual({eligible:null,trade:null,nominal:null,market:null});
    }
  });

  it('runs the enabled branch with explicit synthetic inputs without modifying the source quantity', () => {
    const quantity=Exact.of('100');
    expect(values(pvExportMonth(quantity,Exact.of('20'),'2026-12',policy)))
      .toEqual({eligible:'75',trade:'25',nominal:'27',market:'5'});
    expect(quantity.text()).toBe('100');
    expect(values(pvExportMonth(quantity,Exact.of('20'),'2036-11',policy)))
      .toEqual({eligible:'0',trade:'100',nominal:'0',market:'20'});
  });

  it('retains a true zero rather than requiring invented policy values', () => {
    expect(values(pvExportMonth(Exact.of('0'),Exact.of('0'),'2026-12',{...policy,policy:null})))
      .toEqual({eligible:'0',trade:'0',nominal:'0',market:'0'});
  });

  it('documents the existing AI two-field limitation without applying either edit', () => {
    const applied:unknown[]=[];
    const field=(key:string,label:string,kind:'ratio'|'integer',unit:string):ProjectParameterTarget=>({
      key,label,model:'WIND',names:[label],display:'未设置',
      read:text=>parameterInput({key,label,kind,unit,...(kind==='integer'?{min:'1',max:'9999'}:{})},text),
      apply:value=>{applied.push(value);},
    });
    const result=readProjectParameterEdit('风电机制上网比例改为75%，机制执行年限改为10年',[
      field('reference.WIND.eligibleRatio','机制上网比例','ratio','%'),
      field('reference.WIND.executionYears','机制执行年限','integer','年'),
    ]);
    expect(result).toEqual({message:'请一次提交一项参数变更。'});
    expect(applied).toEqual([]);
  });
});
