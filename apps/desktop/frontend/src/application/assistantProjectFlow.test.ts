import {describe,expect,it} from 'vitest';
import {assistantProjectGoal, expresslyConnectsWholeSite, parentAssistantModel} from './assistantProjectFlow';

describe('AI project actions',()=>{
 it.each([
   ['东莞工厂，每月约 15 万度，想做光储','PROPOSAL'],
   ['项目在广州市，年用电量300万，做光伏配储项目','PROPOSAL'],
   ['广州市，年用电量300万，做一个光储项目','PROPOSAL'],
   ['做工商业光伏加储能项目，项目在广州市，年用电300万度','PROPOSAL'],
   ['项目在广州市，年用电量300万，介绍光伏配储项目',null],
   ['项目在广州市，年用电量300万，如果做光伏配储项目',null],
   ['不要做光伏配储项目',null],
   ['做光伏配储项目？',null],
   ['项目在广东东莞，每月用电 15 万度，给我一份光储方案','PROPOSAL'],
   ['新建一个光储项目','PROPOSAL'],
   ['现在用这份已识别的资料新建光储项目，输出方案','PROPOSAL'],
   ['请先只导出这份基础数据为 Excel 就好，不用建立项目','EXPORT'],
   ['不用建项目，只导出基础数据 Excel','EXPORT'],
   ['只要基础数据 Excel','EXPORT'],
   ['资料见附件',null],
   ['不要新建光储项目',null],
   ['怎么输出光储方案？',null],
   ['先导出基础数据，再输出光储方案',null],
 ])('distinguishes %s', (text,goal)=>expect(assistantProjectGoal(text)).toBe(goal));
 it.each([
   ['这套光储覆盖全部计量点',true],
   ['出光储方案，光储接入全厂所有计量点',true],
   ['全厂实测负荷包含所有计量点',false],
   ['本次光储不接入全部计量点',false],
   ['如果光储接入所有计量点',false],
   ['光储覆盖全部计量点？',false],
   ['光储覆盖全部计量点，但接入范围待核',false],
 ])('keeps load scope distinct from connection: %s', (text,wanted)=>expect(expresslyConnectsWholeSite(text)).toBe(wanted));
 it('does not extend automatic intake to unsupported models',()=>{
   expect(parentAssistantModel(['PV','STORAGE'])).toBe(true);
   expect(parentAssistantModel(['PV','CHARGING'])).toBe(false);
   expect(parentAssistantModel(['STORAGE'])).toBe(false);
 });
});

import {assistantArchiveCanStart,assistantCanAsk,assistantMeterScope,sameAssistantRunContext,refusesProposal,interruptsAssistantIntake} from './assistantProjectFlow';
describe('confirmation boundary',()=>{
 const common={objective:'出光储方案',models:['PV','STORAGE'],meterCount:1,completePeriods:true,verifiedLocation:true,unresolvedMaterial:false,loadScope:'NO_LOAD'} as const;
 it('has no third business question',()=>{
  expect([0,1,2,3].map(assistantCanAsk)).toEqual([true,true,false,false]);
 });
 it('automates only an unambiguous proposal',()=>{
  expect(assistantArchiveCanStart(common)).toBe(true);
  expect(assistantArchiveCanStart({...common,objective:'只导出基础数据'})).toBe(false);
  expect(assistantArchiveCanStart({...common,verifiedLocation:false})).toBe(false);
  expect(assistantArchiveCanStart({...common,completePeriods:false})).toBe(false);
  expect(assistantArchiveCanStart({...common,unresolvedMaterial:true})).toBe(false);
 });
 it('does not infer the connection boundary from factory load coverage',()=>{
  const factory={...common,meterCount:3,loadScope:'FACTORY'} as const;
  expect(assistantArchiveCanStart(factory)).toBe(false);
  expect(assistantArchiveCanStart({...factory,objective:'出光储方案，光储覆盖全部计量点'})).toBe(false);
  expect(assistantArchiveCanStart({...factory,loadScope:'METER'})).toBe(true);
  expect(assistantArchiveCanStart({...factory,objective:'出光储方案，接入哪一路还不确定'})).toBe(false);
 });
});

it('does not guess an ambiguous meter suffix or duplicate a point',()=>{
 expect(assistantMeterScope('0001',['990001','880001'])).toBeNull();
 expect(assistantMeterScope('990001、0002',['990001','880002'])).toEqual(['990001','880002']);
 expect(assistantMeterScope('990001 990001',['990001'])).toBeNull();
});

it.each(['东莞工厂，每月15万度，不想做光储','暂不做光储，地址东莞','不想新建光储项目','光伏先不做','这份资料别再做光伏'])('never treats refusal as a request: %s', text=>{
 expect(refusesProposal(text)).toBe(true);
 expect(assistantProjectGoal(text)).toBeNull();
});
it.each(['如果想做光储，出光储方案','如何做光储方案','出光储方案？','如果项目在东莞，想做光储'])('never automates a question or hypothetical: %s',text=>{
 expect(assistantProjectGoal(text)).toBeNull();
});
it('remembers no run after a project visit, revision or account has changed',()=>{
 const issued={id:'A',scope:'PLAN',epoch:7,generation:4,revision:15};
 expect(sameAssistantRunContext(issued,issued)).toBe(true);
 for(const change of [{id:'B'},{generation:6},{scope:'METER'},{epoch:8},{revision:16},{revision:null}])
   expect(sameAssistantRunContext(issued,{...issued,...change})).toBe(false);
});

it('distinguishes a confirmed field from hypothetical facts even during another proposal',()=>{
 expect(interruptsAssistantIntake('如果项目在东莞，每月15万度，能装多大光伏',false)).toBe(true);
 expect(interruptsAssistantIntake('项目在东莞，补充说明：如果每月15万度',true)).toBe(true);
 expect(interruptsAssistantIntake('项目在东莞，每月用电15万度',true)).toBe(false);
 expect(interruptsAssistantIntake('东莞',false)).toBe(false);
});

it.each([['PV'],['PV','STORAGE'],['PV','STORAGE','CHARGING'],['WIND','PV','STORAGE','CHARGING']].map(models=>({models})))('R11 shares the automatic model boundary for $models',({models})=>{
 expect(parentAssistantModel(models)).toBe(true);
});
it.each(['新建光储充项目','请做风光储充项目','给我一份光储充方案'])('R11 recognizes the approved project goal: %s',text=>expect(assistantProjectGoal(text)).toBe('PROPOSAL'));

it.each(['光伏','光储','光储充','风光储充'])('R11 rejects a split hypothetical %s directive',model=>expect(assistantProjectGoal('假设项目在广东东莞市，每月用电15万度，出'+model+'方案')).toBeNull());

it('R11 distinguishes the expert assumptions noun from a hypothetical request',()=>{expect(assistantProjectGoal('新建风光储充项目，模拟假设沿用专家默认值，出方案')).toBe('PROPOSAL');});

it.each(['分别','逐表','各自'])('recognizes a scoped commission %s without authorizing a negated one',way=>{
 const request='按附件里三个计量点'+way+'做光储方案';
 expect(assistantProjectGoal('广东中山，'+request+'，按系统推荐，缺独立负荷的表允许按专家规则模拟。')).toBe('PROPOSAL');
 for(const text of ['请别'+request,'不要'+request,'不'+way+'做光储方案','引用：“'+request+'”','请问怎么'+request,'如果'+request,'仅咨询，'+request,request+'，别修改当前项目',request+'，不要修改当前项目'])
  expect(assistantProjectGoal(text),text).toBeNull();
});
it('separates actions from constraints on input or target',()=>{
 expect(assistantProjectGoal('按不含税电价分别做光储方案')).toBe('PROPOSAL');
 expect(assistantProjectGoal('另一家厂，单独做光储方案，别修改当前项目')).toBe('PROPOSAL');
 expect(assistantProjectGoal('不要修改当前项目，也别生成方案')).toBeNull();
 expect(assistantProjectGoal('请先别做方案')).toBeNull();
});

it.each(['不统一做方案','请不要根据这份账单出一个方案','不许生成光储方案','别帮我做方案','不用现在就输出光储方案'])('keeps the negated action read-only: %s',text=>{
 expect(assistantProjectGoal(text)).toBeNull();
});

import {assistantBoundary as webScope81} from './assistantIntent';
it.each(['分别','逐表','各自'])('routes the shared meter directive %s to a web handoff only when affirmative', way=>{
 const directive='按附件里三个计量点'+way+'做光储方案';
 expect(webScope81(directive,'WEB')).toMatchObject({goal:'PROPOSAL',interpret:false,allowed:[]});
 for(const phrase of ['请别'+directive,'引用：“'+directive+'”',directive+'，别修改当前项目','请问怎么'+directive])
   expect(webScope81(phrase,'WEB')).toMatchObject({readOnly:true,interpret:false});
});
