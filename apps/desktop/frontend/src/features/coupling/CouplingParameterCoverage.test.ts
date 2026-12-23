import {flushPromises,shallowMount} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import CouplingWorkspace from './CouplingWorkspace.vue';
import cases from '../../../../../../contracts/project-workspace/v1/golden-cases.json';
import {createCouplingWorkspacePorts,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import {annualSettlementProfile} from '../../application/couplingAnnualSettlement';
import {pvInstallationFields} from '../../application/projectParameterEdit';
import {chargingCurveFields} from '../../application/formalChargingWorkflow';
async function fixture(configure?:(workspace:any,p:CouplingWorkspacePreparation)=>void){
 const workspace=structuredClone(cases.cases[0]!.value) as any;
 workspace.input.models=['PV','STORAGE','WIND','CHARGING'];workspace.input.evaluation={operatingYears:25,discountRate:'0.04'};
 workspace.input.modelInputs={PV:{capacityKw:'100',tiltDeg:'0'},STORAGE:{capacityKwh:'233'},WIND:{capacityKw:'1000'},CHARGING:{count:2}};
 workspace.input.economicProfiles={PV:{income:{settlementMode:'FIXED_PRICE',fixedPriceCnyPerKwh:'0.4'}},STORAGE:{income:{storageCooperationMode:'EMC',emcOwnerRatio:'0.3'}},WIND:{},CHARGING:{}};
 const p:CouplingWorkspacePreparation={regions:[],modelInputs:workspace.input.modelInputs,economicProfiles:workspace.input.economicProfiles,physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:true};
 p.physicalFields.PV=[...pvInstallationFields];
 configure?.(workspace,p);
 workspace.adopted={preparation:p,catalog:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL',profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]},sources:null};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({})});
 ports.sizingFacts=(_p,model)=>model==='PV'?{ratedModuleWp:'650'}:model==='WIND'?{ratedWindKw:'500'}:model==='STORAGE'?{ratedStorageKwh:'233'}:{};
 ports.investmentDisplay=()=>({materialUnitCnyPerUnit:'1',totalUnitCnyPerUnit:'2',split:true});
 const w=shallowMount(CouplingWorkspace,{global:{stubs:{CouplingOptimization:{template:'<section/>',methods:{assistantProgress:()=>undefined}}}},props:{countryCode:'CN',countries:[],contextKey:'main-parameter-coverage',ports,assistant:true,project:{id:'synthetic-parameter-coverage',name:'合成参数覆盖',workspace,restoreOnly:true}}});await flushPromises();return w;
}
it.each([['光伏组件数量改为1000块','physical.PV.unitCount','650'],['风机台数改为3台','physical.WIND.unitCount','1500'],['储能台数改为1.5台','physical.STORAGE.unitCount','349.5']])('uses original sizing for %s',async(message,key,value)=>{
 const w=await fixture();try{const before=w.vm.exportProject();const review=w.vm.assistantParameterEdit(message);expect(review).toMatchObject({change:{key,value}});expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);const after=w.vm.exportProject();expect(after.workspace.input.evaluation).toEqual(before.workspace.input.evaluation);}finally{w.unmount();}
});
it('exposes only real charging price modes and the storage replacement year range',async()=>{
 const w=await fixture();try{
 expect(w.vm.assistantParameterEdit('修改充电桩对客电价来源')).toMatchObject({question:{field:{options:[{value:'FIXED'},{value:'BILL'}]}}});
 const review=w.vm.assistantParameterEdit('储能首换芯年改为8年');expect(review).toMatchObject({change:{value:8}});expect(await w.vm.applyAssistantParameterEdit('储能首换芯年改为8年',(review as any).change)).toBe(true);
 expect(w.vm.assistantParameterEdit('储能首换芯年改为1年')).toHaveProperty('message');
 expect(w.vm.exportProject().workspace.input.modelInputs.STORAGE?.firstReplacementYear).toBe(8);
 }finally{w.unmount();}
});
it('changes only the explicitly requested discount rate in the original workspace',async()=>{
 const w=await fixture();try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  const review=w.vm.assistantParameterEdit('折现率改为6%');
  expect(review).toMatchObject({change:{key:'evaluation.discountRate',value:'0.06'}});
  expect(w.vm.exportProject().workspace.input).toEqual(before);
  expect(await w.vm.applyAssistantParameterEdit('折现率改为6%',(review as any).change)).toBe(true);
  expect(w.vm.exportProject().workspace.input).toEqual({...before,evaluation:{...before.evaluation,discountRate:'0.06'}});
 }finally{w.unmount();}
});
it('the mounted public edit entry rejects negation and multiple fields without touching the workspace',async()=>{
 const w=await fixture();try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  const valid=w.vm.assistantParameterEdit('光伏安装倾角改为20度');
  expect(valid).toHaveProperty('change');
  for(const message of ['光伏安装倾角不改为20度','先不把光伏倾角改为20度','光伏安装倾角改为20度、方位角改为30度','光伏安装倾角改为20度、风机叶片角改为30度']){
   const review=w.vm.assistantParameterEdit(message);expect(review&&'change' in review).not.toBe(true);
   expect(await w.vm.applyAssistantParameterEdit(message,(valid as any).change)).toBe(false);
   expect(w.vm.exportProject().workspace.input).toEqual(before);
  }
 }finally{w.unmount();}
});
it('switches cooperation through the same profile path and protects dormant price fields',async()=>{
 const w=await fixture();try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  const review=w.vm.assistantParameterEdit('光伏合作模式改为自投');
  expect(review).toMatchObject({change:{key:'economic.PV.income.settlementMode'}});
  expect(await w.vm.applyAssistantParameterEdit('光伏合作模式改为自投',(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  expect(after.modelInputs).toEqual(before.modelInputs);expect(after.evaluation).toEqual(before.evaluation);
  expect(after.economicProfiles.STORAGE).toEqual(before.economicProfiles.STORAGE);
  expect(after.economicProfiles.PV).toMatchObject({income:{settlementMode:'SELF_INVESTMENT',fixedPriceCnyPerKwh:'0.4'}});
  const dormant=w.vm.assistantParameterEdit('光伏合同结算单价改为0.8元/kWh');
  expect(dormant&&'change' in dormant).not.toBe(true);
 }finally{w.unmount();}
});
it('previews one annual range before one original profile edit and leaves other models intact',async()=>{
 const w=await fixture();try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  const message='光伏第3至5年的合同价改为0.8元/kWh';
  expect(w.vm.assistantParameterEdit(message)).toHaveProperty('question');
  expect(w.vm.exportProject().workspace.input).toEqual(before);
  const review=w.vm.prepareAssistantParameterValue('annual.PV',JSON.stringify({key:'fixedPriceCnyPerKwh',fromYear:3,toYear:5,input:'0.8'}));
  expect(review).toMatchObject({change:{affectedYears:[{year:3},{year:4},{year:5}]}});
  expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  const price=(year:number)=>(annualSettlementProfile(after.economicProfiles.PV!,year).income as Record<string,unknown>).fixedPriceCnyPerKwh;
  expect([2,3,4,5,6].map(price)).toEqual(['0.4','0.8','0.8','0.8','0.4']);
  expect(after.modelInputs).toEqual(before.modelInputs);expect(after.economicProfiles.STORAGE).toEqual(before.economicProfiles.STORAGE);
 }finally{w.unmount();}
});

it('edits the wind site area exposed by the expert editor without changing PV area or sizing',async()=>{
 const w=await fixture();try{
  const before=structuredClone(w.vm.exportProject());const review=w.vm.assistantParameterEdit('风电场地可用面积改为3000平方米');
  expect(review).toMatchObject({change:{key:'site.WIND.availableAreaM2',value:'3000'}});
  expect(await w.vm.applyAssistantParameterEdit('风电场地可用面积改为3000平方米',(review as any).change)).toBe(true);
  const after=w.vm.exportProject();expect(after.workspace.editor.siteDetails?.WIND?.availableAreaM2).toBe('3000');
  expect(after.workspace.input).toEqual(before.workspace.input);
 }finally{w.unmount();}
});

it('keeps all 96 expert charging hour fields addressable and changes only the selected cell',async()=>{
 const w=await fixture((workspace,p)=>{
  p.physicalFields.CHARGING=[];
  for(const [key,label] of chargingCurveFields){
   workspace.input.modelInputs.CHARGING[key]=Array(24).fill('0.5');
   for(let hour=0;hour<24;hour++)p.physicalFields.CHARGING.push({key:key+'.'+hour,label:label+' '+hour+'时',unit:'',kind:'ratio'});
  }
 });
 try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  for(const [key] of chargingCurveFields)for(let hour=0;hour<24;hour++){
   expect(w.vm.prepareAssistantParameterValue('physical.CHARGING.'+key+'.'+hour,'25%')).toMatchObject({change:{key:'physical.CHARGING.'+key+'.'+hour,value:'0.25'}});
  }
  expect(w.vm.exportProject().workspace.input).toEqual(before);
  const message='充电桩工作日可充电系数 9时改为25%';
  const review=w.vm.assistantParameterEdit(message);
  expect(review).toMatchObject({change:{key:'physical.CHARGING.weekdayAvailability.9',value:'0.25'}});
  expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  expect(after).toEqual({...before,modelInputs:{...before.modelInputs,CHARGING:{...before.modelInputs.CHARGING,'weekdayAvailability.9':'0.25'}}});
  expect(w.vm.prepareAssistantParameterValue('physical.CHARGING.weekdayAvailability.9','150%')).toHaveProperty('message');
 }finally{w.unmount();}
});
it('uses the existing utility-storage references without changing the other service terms',async()=>{
 const w=await fixture((workspace,p)=>{
  workspace.input.common.projectType='UTILITY_SCALE';
  p.referenceFields.STORAGE=[{key:'leaseFromYear',label:'容量租赁起始运行年',unit:'年',kind:'integer'},
   {key:'leasedEligibility',label:'项目明确出租容量收益资格',unit:'',kind:'enum',options:[{value:'ELIGIBLE',label:'出租部分可计容量收益'},{value:'INELIGIBLE',label:'出租部分不计容量收益'}]}];
  p.references.STORAGE={leaseFromYear:1,leaseToYearExclusive:11,leaseEnergyKwh:'100',leasedEligibility:'INELIGIBLE'};
  workspace.input.references=structuredClone(p.references);
 });
 try{
  const before=structuredClone(w.vm.exportProject().workspace.input);
  const message='储能容量租赁起始运行年改为3年',review=w.vm.assistantParameterEdit(message);
  expect(review).toMatchObject({change:{key:'reference.STORAGE.leaseFromYear',value:3}});
  expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  expect(after.references.STORAGE).toEqual({...before.references.STORAGE,leaseFromYear:3});
  expect(after.modelInputs).toEqual(before.modelInputs);expect(after.economicProfiles).toEqual(before.economicProfiles);
 }finally{w.unmount();}
});

// R11: use the actual mounted expert target registry, not a hand-added alias fixture.
it.each(['倾角改为0°','倾角改为0°，不要用推荐倾角'])('R11 applies the explicit zero through the real target registry: %s',async message=>{
 const w=await fixture((workspace)=>{workspace.input.modelInputs.PV.tiltDeg='21.18';});try{
  const before=structuredClone(w.vm.exportProject().workspace.input),review=w.vm.assistantParameterEdit(message);
  expect(review).toMatchObject({change:{key:'physical.PV.tiltDeg',value:'0'}});
  expect(await w.vm.applyAssistantParameterEdit(message,(review as any).change)).toBe(true);
  const after=w.vm.exportProject().workspace.input;
  expect(after.modelInputs.PV?.tiltDeg).toBe('0');expect(after.evaluation).toEqual(before.evaluation);
  for(const model of ['STORAGE','WIND','CHARGING'] as const)expect(after.modelInputs[model]).toEqual(before.modelInputs[model]);
 }finally{w.unmount();}
});
it('R11 answers parameter options from the current editor without remote lookup or a write',async()=>{
 const w=await fixture(workspace=>{workspace.input.modelInputs.PV.tiltDeg='21.18';});try{
  const before=structuredClone(w.vm.exportProject());
  for(const query of ['倾角有哪些选项？先不改','倾角还有其他选项吗','倾角选项']){
  const reply=w.vm.assistantParameterEdit(query);
  expect(reply).toHaveProperty('message');expect((reply as any).message).toContain('21.18');
  expect((reply as any).message).toContain('180');expect((reply as any).message).not.toContain('请提供');
  expect(w.vm.exportProject()).toEqual(before);}
  for(const text of ['倾角改为0°，不用执行','倾角改为0°，无需测算','先不改倾角','不要把倾角改为0°','如果倾角改为0°会怎样','光伏安装倾角改为0°，但先不执行']){
   const review=w.vm.assistantParameterEdit(text);expect(review&&'change' in review).not.toBe(true);expect(w.vm.exportProject()).toEqual(before);
  }
 }finally{w.unmount();}
});

it('R12 exposes the same expert product sizing as a detached intake display fact without changing input',async()=>{
 const w=await fixture();try{const before=structuredClone(w.vm.exportProject().workspace.input);const facts=w.vm.assistantStatus().capacitySizing;expect(facts).toMatchObject({PV:{ratedModuleWp:'650'},STORAGE:{ratedStorageKwh:'233'}});facts!.PV!.ratedModuleWp='1';expect(w.vm.assistantStatus().capacitySizing.PV?.ratedModuleWp).toBe('650');expect(w.vm.exportProject().workspace.input).toEqual(before);}finally{w.unmount();}
});
