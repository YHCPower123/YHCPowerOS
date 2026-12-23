import {describe, expect, it} from 'vitest';
import {readProjectParameterEdit,readAnnualProjectParameterEdit,initialPvInstallation, parameterInput, storageQuantityCommand, prepareProjectParameterValue, type ProjectParameterTarget} from './projectParameterEdit';
import {storageQuantityLabel, wholeStorageCapacity} from './couplingSizing';

const target = (key: string, label: string, model?: 'PV'|'STORAGE'): ProjectParameterTarget => ({
  key, label, model, names: [label], display: '4%',
  read: value => value, apply: () => {},
});

describe('project parameter edits', () => {
  it('does not turn negation, deferral or quoted past instructions into edits',()=>{
    const tilt={...target('tilt','安装倾角','PV'),names:['安装倾角','倾角'],field:{key:'tiltDeg',label:'安装倾角',unit:'°',kind:'amount' as const},read:(text:string)=>parameterInput({key:'tiltDeg',label:'安装倾角',unit:'°',kind:'amount'},text)};
    for(const message of ['光伏安装倾角不改为20度','先不把光伏倾角改为20度','暂时不修改光伏安装倾角为20度','光伏安装倾角改为20度，但先不执行','他说“光伏安装倾角改为20度”','之前说光伏安装倾角改为20度']){
      expect(readProjectParameterEdit(message,[tilt]),message).toBeNull();
    }
  });
  it('preserves conjunctions, punctuation and calculation words inside a text value',()=>{
    const field={key:'projectName',label:'项目名称',unit:'',kind:'text' as const};
    const name={...target('name','项目名称'),field,read:(value:string)=>parameterInput(field,value)};
    for(const value of ['光伏和储能方案','源和储方案','设计及服务方案','工厂一期、二期','光储测算方案'])expect(readProjectParameterEdit('项目名称改为'+value,[name])).toMatchObject({change:{value,after:value}});
  });
  it('rejects multiple independent fields before choosing a longest name or last value',()=>{
    const angle=(key:string,label:string)=>({...target(key,label,'PV'),field:{key,label,unit:'°',kind:'signed' as const},read:(text:string)=>parameterInput({key,label,unit:'°',kind:'signed'},text)});
    const targets=[angle('tilt','安装倾角'),angle('azimuth','方位角')];
    for(const message of ['光伏安装倾角改为20度、方位角改为30度','光伏安装倾角改为20度和方位角改为30度','光伏安装倾角改为20度及方位角改为30度','光伏安装倾角改为20度方位角改为30度','光伏安装倾角改为20度、风机叶片角改为30度','修改光伏安装倾角为20度、风机叶片角改为30度'])expect(readProjectParameterEdit(message,targets),message).toHaveProperty('message');
  });
  it('previews explicitly named annual years using the same editor fields without an implicit write',()=>{
    const annual={...target('annual.PV','光伏逐年调整','PV'),field:{key:'annualAdjustments',label:'逐年调整',kind:'text' as const,unit:''},annual:{model:'PV' as const,profile:{income:{settlementMode:'FIXED_PRICE',fixedPriceCnyPerKwh:'0.5'}},years:10,fields:[{key:'fixedPriceCnyPerKwh' as const,label:'合同结算单价',unit:'元/kWh'}]}};
    expect(readAnnualProjectParameterEdit('光伏第3至5年的合同价改为0.8元/kWh',[annual])).toMatchObject({question:{key:'annual.PV',annual:{fromYear:3,toYear:5,selectedKey:'fixedPriceCnyPerKwh',input:'0.8'}}});
    expect(readAnnualProjectParameterEdit('光伏第3年的合同价改为0.8元/kWh',[annual])).toMatchObject({question:{annual:{fromYear:3,toYear:3}}});
    expect(readAnnualProjectParameterEdit('如果光伏第3年改为0.8元/kWh会怎样？',[annual])).toBeNull();
  });
  it('offers the real editor options when the requested product value is missing',()=>{
    const field={key:'moduleId',label:'光伏组件',unit:'',kind:'enum' as const,options:[{value:'module-a',label:'合成组件 A650'},{value:'module-b',label:'合成组件 B700'}]};
    const module={...target('physical.PV.moduleId','光伏组件','PV'),field,display:'合成组件 A650',read:(value:string)=>parameterInput(field,value)};
    expect(readProjectParameterEdit('修改光伏组件',[module])).toMatchObject({question:{key:module.key,label:'光伏组件',current:'合成组件 A650',field}});
    expect(readProjectParameterEdit('光伏组件改为B700',[module])).toMatchObject({change:{value:'module-b',after:'合成组件 B700'}});
  });
  it('uses the same target reader for a typed card and rejects an unexposed target without writing',()=>{
    let writes=0;
    const field={key:'tiltDeg',label:'安装倾角',unit:'°',kind:'amount' as const,min:'0',max:'180'};
    const tilt={...target('physical.PV.tiltDeg','安装倾角','PV'),field,display:'20 °',format:(v:unknown)=>String(v)+' °',read:(value:string)=>parameterInput(field,value),apply:()=>{writes++;}};
    expect(parameterInput(field,'0度')).toBe('0');
    expect(prepareProjectParameterValue([tilt],tilt.key,'0度')).toMatchObject({change:{value:'0',before:'20 °',after:'0 °',inputText:'0度'}});
    expect(prepareProjectParameterValue([tilt],tilt.key,'181度')).toHaveProperty('message');
    expect(prepareProjectParameterValue([tilt],'unknown','0')).toHaveProperty('message');
    expect(writes).toBe(0);
  });
  it('recognizes a target value instead of treating a discount-rate change as a lookup', () => {
    const discount = {...target('discount', '折现率'),
      read: (value: string) => parameterInput({...target('discount', '折现率'), kind: 'ratio', unit: '%'}, value)};
    for (const message of ['折现率，改为6%', '把折现率从4%调到6％', '将折现率设为 6% 后重新测算']) {
      expect(readProjectParameterEdit(message, [discount])).toMatchObject({change: {before: '4%', after: '6%', value: '0.06'}});
    }
    expect(readProjectParameterEdit('折现率是多少？', [discount])).toBeNull();
    expect(readProjectParameterEdit('先不要把折现率改为6%', [discount])).toBeNull();
    expect(readProjectParameterEdit('如果把折现率改为6%会怎样', [discount])).toBeNull();
    expect(readProjectParameterEdit('折现率改到6%？', [discount])).toBeNull();
    expect(readProjectParameterEdit('折现率改到6%可以吗', [discount])).toBeNull();
    expect(readProjectParameterEdit('别把折现率改到6%', [discount])).toBeNull();
    expect(readProjectParameterEdit('折现率改为6%，或者8%', [discount])).toHaveProperty('message');
    expect(readProjectParameterEdit('折现率改为106%', [discount])).toHaveProperty('message');
    expect(readProjectParameterEdit('折现率改为6%，运营年限改为20年', [discount,target('years','运营年限')]))
      .toHaveProperty('message');
    expect(readProjectParameterEdit('折现率改为6%，运营年限20年', [discount,target('years','运营年限')]))
      .toHaveProperty('message');
  });

  it('preserves scope and converts an explicit custom capacity to the editor unit', () => {
    const pv = target('pv', '容量', 'PV');
    const storage = {...target('storage', '容量', 'STORAGE'),
      read: (value: string) => parameterInput({key:'capacityKwh', label:'容量', kind:'amount', unit:'kWh', min:'0.0001'}, value)};
    expect(readProjectParameterEdit('容量改为0.3兆瓦时', [pv, storage])).toHaveProperty('message');
    expect(readProjectParameterEdit('储能容量就用0.3兆瓦时', [pv, storage])).toMatchObject({change:{key:'storage',value:'300'}});
    expect(readProjectParameterEdit('储能容量调到300 kW', [pv, storage])).toHaveProperty('message');
  });

  it('shows fractional storage quantities and translates whole-unit requests to the product rating', () => {
    const facts = {ratedStorageKwh:'233'};
    expect(storageQuantityLabel('246.23', facts)).toBe('约 1.1 台');
    expect(storageQuantityLabel('466', facts)).toBe('2.0 台');
    expect(storageQuantityLabel('244.64', facts)).toBe('约 1.0 台');
    expect(wholeStorageCapacity('2 台', facts)).toBe('466');
    expect(wholeStorageCapacity('两台', facts)).toBe('466');
    expect(wholeStorageCapacity('1.5 台', facts)).toBeNull();
    expect(wholeStorageCapacity('0 台', facts)).toBeNull();
    expect(wholeStorageCapacity('2 台', {})).toBeNull();
    expect(storageQuantityCommand('就用两台', true)).toBe('储能台数改为两台');
    expect(storageQuantityCommand('按2台储能测算', false)).toBe('储能台数改为2台');
    expect(storageQuantityCommand('储能改为2台', false)).toBe('储能台数改为2台');
    expect(storageQuantityCommand('风机改为2台', true)).toBeNull();
    expect(storageQuantityCommand('如果按2台储能测算会怎样', true)).toBeNull();
  });
});

it('R11 keeps explicit initial zero with a recommended-value exclusion, never with a cancelled action',()=>{
 expect(initialPvInstallation('新建光储项目，倾角0度，不要用推荐倾角')).toMatchObject({tiltDeg:'0'});
 for(const text of ['假设倾角0度，不要用推荐倾角','倾角0度，不用执行','倾角0度，但先不执行'])expect(initialPvInstallation(text)).toEqual({});
});
