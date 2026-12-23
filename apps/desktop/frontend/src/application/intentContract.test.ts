import {it,expect} from 'vitest';
import {readCapacityInputs} from './intakeCapacity';
import {readPvAssessmentEnergy,readPvProjectIntake} from './pvAssistantIntake';
import {requestsKnowledgeAnswer} from './homeConversation';
import {projectAiIntent} from './projectAi';
import {assistantProjectGoal} from './assistantProjectFlow';

const proposal='广州，年用电量300万度，屋顶面积10000平方米，做光伏配储项目';
it('uses device scope in either order and does not consume demand or a transformer',()=>{
 expect(readCapacityInputs('500kW光伏，1200kWh储能')).toEqual({PV:'500',STORAGE:'1200'});
 expect(readPvProjectIntake(proposal+'，0.5001234 MW光伏，1.2005678 MWh储能')?.settings?.modelInputs)
 .toMatchObject({PV:{capacityKw:'500.1234'},STORAGE:{capacityKwh:'1200.5678'}});
 expect(readCapacityInputs('用电量300万度，变压器500kVA，做光伏项目')).toEqual({});
 expect(readCapacityInputs('500kWh光伏，1200kW储能')).toEqual({PV:null,STORAGE:null});
 expect(readCapacityInputs('光伏容量五百千瓦')).toEqual({PV:null});
});
it('deduplicates only dimensionally identical consumption',()=>{
 expect(readPvAssessmentEnergy('年用电量300万度，全年用电3000000kWh')).toEqual({period:'ANNUAL',kwh:'3000000'});
 expect(readPvAssessmentEnergy('年用电量300万度，月用电3000000kWh')).toBeNull();
 expect(readPvAssessmentEnergy('年用电量300万度，全年用电3100000kWh')).toBeNull();
});
it('denies execution before interpreting quoted goals',()=>{
 const knowledge='只查知识库，以下是待查询的原句，'+proposal;
 expect(requestsKnowledgeAnswer(knowledge)).toBe(true);
 for(const text of [knowledge,'引用原文：“请替我建个项目”，'+proposal,'假如'+proposal,'举例，'+proposal]){
   expect(assistantProjectGoal(text)).toBeNull();
   expect(readPvProjectIntake(text)).toBeNull();
   expect(projectAiIntent(text,false)?.kind).not.toBe('CREATE');
 }
 expect(assistantProjectGoal('只导出基础数据，'+proposal)).toBe('EXPORT');
 expect(assistantProjectGoal(proposal)).toBe('PROPOSAL');
});
it('retains explicit create and never treats it as general chat',()=>{
 for(const text of ['请替我建个项目','麻烦帮我新建一个项目','给我建一项工程'])expect(projectAiIntent(text,false)).toEqual({kind:'CREATE'});
});

import {verifiedInterpretation} from './semanticIntake';
it('revalidates semantic fields against the original quote, scope and expert units',()=>{
 const text='麻烦为厂区规划一套光伏方案，电站定在0.5MW';
 const field={key:'PV_KW',normalized:'500',quotes:[{quote:'电站定在0.5MW',value:'0.5',unit:'MW'}]};
 const proposal={action:null,version:'YHC_INTENT_V1',source:'DAILY',goal:'PROPOSAL',target:'NEW',supported:true,
  model:'deepseek-flash',fields:[field],missing:[],conflicts:[],measuredOnly:false};
 expect(verifiedInterpretation(text,'DAILY',proposal).inputs.PV).toBe('500');
 for(const change of [{action:'WRITE'},{source:'PROJECT'},{target:'CURRENT'},{fields:[{...field,normalized:'505'}]},
  {fields:[{...field,quotes:[{quote:'0.5MW',value:'5',unit:'MW'}]}]}]){
   expect(()=>verifiedInterpretation(text,'DAILY',{...proposal,...change})).toThrow();
 }
 expect(()=>verifiedInterpretation('只查知识库，'+text,'DAILY',proposal)).toThrow();
 expect(()=>verifiedInterpretation('如果'+text,'DAILY',proposal)).toThrow();
 expect(()=>verifiedInterpretation(text+'，光伏容量480kW','DAILY',proposal)).toThrow();
});

import {assistantBoundary} from './assistantIntent';
import {projectMaterialScope} from './pvAssistantIntake';
it('does not conflate an excluded project with a refusal of a separate proposal',()=>{
 const text='这份是另一家厂的，单独做个光储项目，不改当前项目';
 for(const source of ['DAILY','PROJECT','ATTACHMENT','WEB'] as const){
  expect(assistantBoundary(text,source)).toMatchObject({goal:'PROPOSAL',target:'NEW',excludeCurrent:true});
  expect(assistantBoundary('只整理导出，不建项目、不测算',source)).toMatchObject({exportOnly:true});
 }
 expect(projectMaterialScope(text)).toBe('NEW');
 expect(assistantProjectGoal(text)).toBe('PROPOSAL');
 expect(assistantProjectGoal('假如'+text)).toBeNull();
 expect(assistantProjectGoal(text+'，不要做方案')).toBeNull();
 expect(assistantProjectGoal('只整理导出，不建项目、不测算')).toBe('EXPORT');
 expect(projectMaterialScope('不新建光储项目，把这份账单补充到当前项目')).toBe('CURRENT');
});

it('binds quantities to distinct neighbouring devices and refuses ranges in either direction',()=>{
 for(const join of ['、','','，',' '])expect(readCapacityInputs('500kW光伏'+join+'1200kWh储能')).toEqual({PV:'500',STORAGE:'1200'});
 for(const x of ['500kW或600kW光伏','500～600kW光伏','光伏容量500kW 或 600kW'])expect(readCapacityInputs(x)).toEqual({PV:null});
 expect(readCapacityInputs('电站定在0.5MW')).toEqual({PV:'500'});
});
it('rejects quoted commands and inadmissible semantic rewrites',()=>{
 const fields=[{key:'STORAGE_KWH',normalized:'1200',quotes:[] as {quote:string,unit:string,value:string}[]}];
 const candidate={goal:'EDIT',target:'CURRENT',version:'YHC_INTENT_V1',action:null,supported:true,source:'PROJECT',model:'deepseek-flash',fields,missing:[],conflicts:[]};
 for(const text of ['他说：『把储能容量改为1200kWh』','请帮我把储能容量调高，年用电1200kWh','请把储能容量调高年用电1200kWh']){
  fields[0]!.quotes=[{quote:text,unit:'kWh',value:'1200'}];
  expect(()=>verifiedInterpretation(text,'PROJECT',candidate)).toThrow();
 }
 expect(assistantBoundary('请解释这句话：“地点广州，做光伏项目，年用电300万度，可用面积10000平方米”','DAILY').readOnly).toBe(true);
 expect(assistantBoundary('另一家厂，做光储项目，不要修改当前项目','ATTACHMENT').target).toBe('NEW');
});

it('does not truncate equipment sizes at thousands separators',()=>{
 expect(readCapacityInputs('1,500kW光伏，1,200.5678kWh储能')).toEqual({PV:'1500',STORAGE:'1200.5678'});
 expect(readCapacityInputs('储能容量1,200kWh')).toEqual({STORAGE:'1200'});
 expect(readCapacityInputs('1,20kWh储能')).toEqual({STORAGE:null});
});

it.each(['广东中山，年用电量256万，做个光伏和储能的方案。','广东省中山市，每年用电256万度，帮我做一份光伏与储能方案。','中山,全年用电256万,请出一套光伏配储的方案','给我一个光储的方案，年用电量2560000kWh，广东中山'])('R75-send keeps the named models and annual energy without equipment or meters · %s',text=>{
 expect(readPvAssessmentEnergy(text)).toEqual({period:'ANNUAL',kwh:'2560000'});
 expect(assistantProjectGoal(text)).toBe('PROPOSAL');
 const intake=readPvProjectIntake(text);
 expect(intake).toMatchObject({energy:{period:'ANNUAL',kwh:'2560000'},models:['PV','STORAGE']});
 expect(intake?.settings?.meteringPoint).toBeUndefined();
 expect(intake?.settings?.modelInputs).toBeUndefined();
 expect(intake?.settings?.transformerKva).toBeUndefined();
});
it.each(['年用电量256万元','年用电量256万千瓦','年用电量256万kW','年用电量256万.5','年用电量256万，全年用电260万度','年用电量256'])('R75-send does not coerce a different unit, conflict or bare number · %s',text=>{
 expect(readPvAssessmentEnergy(text)).toBeNull();
});
it.each(['能否做个光伏和储能的方案？','不要做个光伏和储能的方案。','如果年用电256万，做个光伏和储能的方案。','引用原文：“做个光伏和储能的方案。”','只查知识库，做个光伏和储能的方案。','介绍光伏和储能的方案','修改另一个项目的参数'])('R75-send discussion or another project is not a new proposal · %s',text=>{
 expect(assistantProjectGoal(text)).toBeNull();
 expect(readPvProjectIntake(text)).toBeNull();
});

it.each(['广东中山，年用电量256万，做个光伏和储能的方案。','帮我做一份光伏与储能方案','请出一套光伏配储的方案','请帮我做一个光储项目'])('web handoff skips inference without granting project actions · %s',text=>{
  expect(assistantProjectGoal(text)).toBe('PROPOSAL');
  expect(assistantBoundary(text,'WEB')).toMatchObject({goal:'PROPOSAL',interpret:false,allowed:[]});
});
it.each(['什么是相对湿度？只解释，不建项目','对方说：“帮我做光储项目”','别做方案','不要修改当前项目','假如做个光储项目，结果会怎样？'])('web and desktop protect discussion · %s',text=>{
  for(const source of ['WEB','DAILY','ATTACHMENT','PROJECT'] as const)
    expect(assistantBoundary(text,source)).toMatchObject({readOnly:true,interpret:false});
});
