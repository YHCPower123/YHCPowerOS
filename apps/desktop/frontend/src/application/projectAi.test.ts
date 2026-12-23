import {describe, expect, it} from 'vitest';
import {projectAiIntent, projectAiSeed, projectAiAnswer, projectAiMetrics, projectAiCards, projectAiLookup, projectResumeCard, requestsProjectResume, projectAiExecutionState, type ProjectAiState} from './projectAi';
import type {CoupledKeyMetrics} from './couplingTypes';
import {projectAiEconomicFacts} from './projectAiFacts';
import {coupledEconomicFields} from './modelEconomicDefaults';

describe('project AI entry', () => {
  const project: ProjectAiState = {
    name:'测试项目', projectType:'工商业', regions:['山西省'], models:['光伏','储能'], transformerKva:'1000',
    businessMonth:'2026-11', loadOrigin:'GENERATED', billMonths:[], defaultValues:[],
    busy:false, issues:[], ready:true, status:'', revision:8, result:null,
    details:{
      models:['PV','STORAGE'],
      tariffs:[{month:'2025-11', peak:'0.9231', valley:'0.3283', peakSource:'平台数据', valleySource:'用户数据', rows:[]},
        {month:'2026-10', peak:'0.9000', valley:null, peakSource:'平台数据', valleySource:'', rows:[]}],
      tiers:{PV:{selected:'80%消纳 · 346.45 kW', installed:'350.35 kW', options:['80%消纳 · 346.45 kW','可用面积 · 暂不可用']}},
      facts:[{page:'ASSUMPTIONS', model:'PV', label:'逆变器数量', value:'4 台'}],
    },
  };

  it('does not call a verified saved run uncalculated while its cards are being restored',()=>{
    const resume={draftSaved:true,latestCalculation:'saved-meter',currentProposal:null,latestProposal:null,proposalsLoaded:true,usesCurrentInput:true};
    const statuses=(state:ProjectAiState)=>projectAiCards(state).filter(c=>['ANALYSIS','FINANCE','PROPOSAL'].includes(c.page)).map(c=>c.status);
    expect(statuses({...project,resume,busy:true})).toEqual(Array(3).fill('正在打开已保存结果'));
    expect(statuses({...project,resume,failure:'无法打开'})).toEqual(Array(3).fill('已保存，暂无法打开'));
    expect(statuses({...project,resume:{...resume,usesCurrentInput:false}}).slice(0,2)).toEqual(Array(2).fill('暂无已保存结果'));
  });

  it('shares original readiness, missing fields and phase codes without leaking mutable arrays',()=>{
    const source={...project,busy:true,ready:false,issues:['补录光伏可用面积'],progress:[{phase:'PREPARE_DATA' as const}],failure:'LOCAL_SOURCE_UNAVAILABLE',
      result:{version:'old-version',metrics:[['首年发电量','0.00 kWh']] as [string,string][]},
      resume:{draftSaved:false,latestCalculation:'old-version',usesCurrentInput:false,currentProposal:null,latestProposal:null,proposalsLoaded:true}};
    const state=projectAiExecutionState(source);
    expect(state).toEqual({busy:true,ready:false,issues:['补录光伏可用面积'],phases:['PREPARE_DATA'],failed:true,currentVersion:'old-version',usesCurrentInput:false});
    state.issues.push('consumer-only');state.phases.push('SAVE_RESULT');
    expect(source.issues).toEqual(['补录光伏可用面积']);expect(source.progress).toEqual([{phase:'PREPARE_DATA'}]);
    expect(source.result.metrics).toEqual([['首年发电量','0.00 kWh']]);
  });

  it('does not invent readiness or a saved version when no project is open',()=>{
    expect(projectAiExecutionState(null)).toEqual({busy:false,ready:false,issues:[],phases:[],failed:false,currentVersion:null,usesCurrentInput:false});
    expect(projectAiExecutionState({...project,result:{version:'current',metrics:[]},resume:{draftSaved:true,latestCalculation:'current',usesCurrentInput:true,currentProposal:null,latestProposal:null,proposalsLoaded:true}}))
      .toMatchObject({busy:false,ready:true,currentVersion:'current',usesCurrentInput:true});
  });

  it('uses current saved project data when resuming and keeps historical runs labeled', () => {
    const state = { ...project, transformerKva: '2000', issues: ['补录负荷数据'],
      resume: { draftSaved: true, latestCalculation: 'saved-version-a', usesCurrentInput: false,
        currentProposal: null, latestProposal: 2, proposalsLoaded: true } };
    expect(requestsProjectResume('继续做这个项目，还有哪些待补资料？')).toBe(true);
    expect(projectResumeCard(state).rows).toContainEqual(['变压器', '2000 kVA']);
    expect(projectResumeCard(state).rows).toContainEqual(['待办', '补录负荷数据']);
    expect(projectResumeCard(state).rows).toContainEqual(['最近测算', '修改参数前的历史结果']);
    expect(JSON.stringify(projectResumeCard(null))).not.toContain('saved-version-a');
    const other = projectResumeCard({ ...state, name: '同名项目', transformerKva: '630',
      resume: { ...state.resume, latestCalculation: 'saved-version-b', usesCurrentInput: true, currentProposal: 3 } });
    expect(other.rows).toContainEqual(['当前方案', '方案 3']);
    expect(other.rows).toContainEqual(['变压器', '630 kVA']);
    expect(JSON.stringify(other)).not.toMatch(/2000|saved-version-a/);
  });

  it('answers project sizing and expert fields without guessing model or month', () => {
    const now = '2026-11';
    expect(projectAiLookup('推荐档位有哪些？',project,now).card?.rows).toEqual(expect.arrayContaining([
      ['当前项目装机','350.35 kW'],['所选档位 · 推荐值','80%消纳 · 346.45 kW']
    ]));
    expect(projectAiLookup('光伏逆变器数量是多少？',project,now).card?.rows).toContainEqual(['逆变器数量','4 台']);
    expect(projectAiLookup('储能推荐容量是多少？',project,now).card?.status).toContain('暂无');
    expect(projectAiLookup('峰谷价差多少',project,now).card?.status).toContain('需要补充');
    expect(projectAiLookup('2025年11月峰谷价差',project,now).card?.rows).toContainEqual(['峰谷价差','0.5948 元/kWh']);
    expect(projectAiLookup('2026年11月峰谷价差',project,now).card?.status).toContain('暂无');
    expect(projectAiLookup('上个月峰谷价差',project,now).card?.rows).toContainEqual(['月份','2026-10']);
    expect(projectAiLookup('2026年10月峰谷价差',project,now).card?.rows).not.toContainEqual(['峰谷价差','0.9000 元/kWh']);
  });
  it('selects the saved finance basis and sim period without borrowing a different scope',()=>{
    const state={...project,defaultValues:[['年用电量','300 kWh']] as [string,string][],
      result:{version:'saved-8',metrics:[['首年发电量','150 kWh']] as [string,string][]},details:{...project.details!,facts:[
      {page:'FINANCE',label:'全投资收益率',value:'11.00 %',basis:'MARKET'},
      {page:'FINANCE',label:'全投资动态收益率',value:'7.00 %',basis:'INVESTOR'},
      {page:'ANALYSIS',label:'发电量',model:'PV',period:'Y2',value:'123.00 kWh'},
      {page:'ANALYSIS',label:'发电量',model:'PV',period:'Y2',value:'321.00 kWh',scope:'INDEPENDENT'},
      {page:'PROPOSAL',label:'方案 1',value:'光伏 50 kW · 资方算法'},
    ]} satisfies ProjectAiState['details']};
    const query=(text:string)=>projectAiLookup(text,state,'2026-11').card?.rows;
    expect(query('市场算法 IRR')).toEqual([['全投资收益率','11.00 %']]);
    expect(query('资方算法 IRR')).toEqual([['全投资动态收益率','7.00 %']]);
    expect(projectAiLookup('IRR是多少',state,'2026-11').card?.status).toContain('需要补充');
    expect(projectAiLookup('市场口径 NPV',state,'2026-11').card?.status).toContain('暂无');
    expect(query('第2年光伏发电量')).toEqual([['第 2 年 · 发电量','123.00 kWh']]);
    expect(query('第2年光伏独立运行发电量')).toEqual([['第 2 年 · 发电量','321.00 kWh']]);
    expect(query('第3年光伏发电量')).toBeUndefined();
    expect(query('当前项目首年发电量是多少？')).toEqual([['首年发电量','150 kWh']]);
    expect(query('方案1的装机是什么')).toEqual([['方案 1','光伏 50 kW · 资方算法']]);
  });

  it('answers owner sharing from the current model parameters and keeps it separate from saved owner income', () => {
    const state = {...project, result:{version:'saved-8',metrics:[]}, details: {...project.details!, models: ['PV','WIND','STORAGE'] as const, facts: [
      ...projectAiEconomicFacts('PV', coupledEconomicFields, {income: {settlementMode:'EMC', emcOwnerRatio:'0.125'}}),
      ...projectAiEconomicFacts('WIND', coupledEconomicFields, {income: {settlementMode:'EMC', emcOwnerRatio:'0'}}),
      ...projectAiEconomicFacts('STORAGE', coupledEconomicFields, {income: {storageCooperationMode:'RENEWABLE_PAIRING', emcOwnerRatio:'0.4'}}),
      {page:'FINANCE', label:'首年业主收益', value:'800 元', basis:'INVESTOR'},
    ]} satisfies ProjectAiState['details']};
    const query = (text:string) => projectAiLookup(text, state, '2026-11').card;

    expect(query('业主的分成是多少？')).toMatchObject({page:'ASSUMPTIONS', rows:[
      ['光伏', '12.5%'], ['风电', '0%'], ['储能', '新能源配套 · EMC 比例不适用'],
    ]});
    expect(query('光伏和风电分别给业主分多少？')?.rows).toEqual([['光伏', '12.5%'], ['风电', '0%']]);
    expect(query('风电 EMC 业主比例')?.rows).toEqual([['风电', '0%']]);
    expect(query('首年业主收益是多少？')?.status).toContain('需要补充');
    expect(query('资方口径首年业主收益是多少？')).toMatchObject({page:'FINANCE',rows:[['首年业主收益','800 元']]});
  });

  it('uses actual load and model-specific installed values with clear sources', () => {
    const state={...project, details:{...project.details!, facts:[
      {page:'BASICS',label:'最大负荷',period:'2026-10',value:'0.00 kW'},
      {page:'BASICS',label:'最大需量',period:'2026-10',value:'88.00 kW'},
      {page:'ASSUMPTIONS',label:'光伏装机容量',model:'PV',parameterKey:'capacityKw',value:'350.35 kW'},
      {page:'ASSUMPTIONS',label:'储能容量',model:'STORAGE',parameterKey:'capacityKwh',value:'233 kWh'},
      {page:'ASSUMPTIONS',label:'单台放电功率',model:'STORAGE',parameterKey:'dischargePowerKw',value:'105 kW'},
    ]} satisfies ProjectAiState['details']};
    const lookup=(text:string)=>projectAiLookup(text,state,'2026-11').card;
    expect(lookup('装机是多少？')?.status).toContain('需要补充');
    expect(lookup('储能装机是多少？')?.rows).toContainEqual(['储能容量','233 kWh']);
    expect(lookup('储能放电功率是多少？')?.rows).toEqual([['单台放电功率','105 kW']]);
    expect(lookup('2026年10月最大负荷')).toMatchObject({status:expect.stringContaining('模拟负荷'),rows:[['2026-10 · 最大负荷','0.00 kW']]});
    expect(lookup('2026年10月最大需量')?.rows).toEqual([['2026-10 · 最大需量','88.00 kW']]);
    expect(lookup('2026年11月最大负荷')?.status).toContain('暂无');
  });

  it('handles a known but unavailable owner ratio locally without borrowing from another model or time period', () => {
    const state = {...project, details: {...project.details!, facts: [
      ...projectAiEconomicFacts('PV', coupledEconomicFields, {income: {settlementMode:'EMC', emcOwnerRatio:null}}),
      ...projectAiEconomicFacts('STORAGE', coupledEconomicFields, {income: {storageCooperationMode:'EMC', emcOwnerRatio:'0.25'}}),
    ]}};
    const query = (text:string) => projectAiLookup(text, state, '2026-11').card;
    expect(query('光伏业主分成是多少？')?.rows).toEqual([['光伏','未填写']]);
    expect(query('风电业主分成是多少？')?.status).toContain('未采用风电');
    expect(query('第2年储能业主分成是多少？')?.rows.flat()).not.toContain('25%');
    expect(query('方案1的储能业主分成是多少？')?.rows.flat()).not.toContain('25%');
    expect(projectAiLookup('业主的分成是多少？', null, '2026-11').card?.status).toContain('正在读取');
  });

  it('shows the adopted fixed price instead of an inactive stored owner ratio', () => {
    const facts = projectAiEconomicFacts('PV', coupledEconomicFields, {
      income:{settlementMode:'FIXED_PRICE', fixedPriceCnyPerKwh:'0.4', emcOwnerRatio:'0.2'},
    });
    const state = {...project, details:{...project.details!, models:['PV'] as const, facts}};
    expect(projectAiLookup('业主分成是多少？',state,'2026-11').card?.rows)
      .toEqual([['光伏','固定电价结算 · 0.4 元/kWh · EMC 比例不适用']]);
  });
  it('starts guided intake only for explicit requests and carries the stated inputs', () => {
    expect(projectAiIntent('怎样新建广州工商业光储项目？', false)).toBeNull();
    const message = '请帮我在广东省广州市新建一个工商业光储项目，项目名称：广州联调，2026年12月，变压器100 kVA';
    expect(projectAiIntent(message, false)).toEqual({kind:'CREATE'});
    expect(projectAiSeed(message)).toMatchObject({name:'广州联调', models:['PV','STORAGE'], businessMonth:'2026-12', transformerKva:'100'});
  });

  it('keeps reads, export and capacity edits separate and converts explicit MW to kW', () => {
    expect(projectAiIntent('当前项目上次测算结果是多少？', true)).toEqual({kind:'RESULT'});
    expect(projectAiIntent('导出一页图片方案', true)).toEqual({kind:'EXPORT'});
    expect(projectAiIntent('请解释方案里的输出格式', true)).toBeNull();
    expect(projectAiIntent('请不要新建广州项目', false)).toBeNull();
    expect(projectAiIntent('把光伏容量改成 0.05 MW', true)).toEqual({kind:'CAPACITY', capacityKw:'50'});
    expect(projectAiIntent('把光伏容量改成 50', true)).toEqual({kind:'CAPACITY_UNIT'});
  });

  it('offers review for natural-language project details while keeping sizing questions conversational', () => {
    expect(projectAiIntent('光伏项目要如何做', false)).toBeNull();
    expect(projectAiIntent('年用电量150万，能装多大光伏，投资收益怎么样', false)).toBeNull();
    expect(projectAiIntent('广州市，年用电量150万，变压器500，光伏项目', false)).toEqual({kind:'CREATE'});
    expect(projectAiIntent('例如广州市，年用电量150万，变压器500，光伏项目', false)).toBeNull();
    expect(projectAiIntent('广州市，年用电量150万，变压器500，光伏项目', true)).toBeNull();
    expect(projectAiSeed('广州市，年用电量150万，变压器500，光伏项目'))
      .toMatchObject({locationText:'广州市，年用电量150万，变压器500，光伏项目', annualKwh:'1500000', transformerKva:'500', models:['PV']});
    expect(projectAiSeed('年用电量 1.5 MWh，变压器 0.5 MVA')).toMatchObject({annualKwh:'1500', transformerKva:'500'});
    expect(projectAiSeed('年用电量 20 MW，变压器 250 kW')).not.toHaveProperty('transformerKva');
  });

  it('reports unavailable values honestly and binds answers to the saved version', () => {
    const metrics = projectAiMetrics({values:{projectIrr:{value:'-0.042',status:'COMPLETE'},
      projectDynamicPayback:{value:null,status:'NOT_RECOVERED_WITHIN_HORIZON'}}} as unknown as CoupledKeyMetrics);
    const state={name:'广州联调', projectType:'工商业', regions:['广东省','广州市'], models:['光伏','储能'],
      transformerKva:'100', businessMonth:'2026-12', loadOrigin:null, billMonths:[], defaultValues:[],
      busy:false, issues:[], ready:false, status:'', revision:2, result:null};
    expect(projectAiAnswer({kind:'RESULT'},state)).toContain('没有保存过');
    const answer = projectAiAnswer({kind:'RESULT'},{...state,result:{version:'abc', metrics}});
    expect(answer).toContain('−4.20%');
    expect(answer).toContain('期内未回收');
    expect(answer).not.toContain('abc');
    expect(projectAiAnswer({kind:'PARAMETERS'},state)).toContain('100 kVA');
  });

  it('lists the same eight key metrics as the expert view for storage-only results', () => {
    const metrics={values:{
      firstGenerationKwh:{value:'0',status:'COMPLETE'},
      storageChargeKwh:{value:'291626.04',status:'COMPLETE'},
      projectNpv:{value:'917766.64',status:'COMPLETE'},
    }} as unknown as CoupledKeyMetrics;
    const storage=projectAiMetrics(metrics,['STORAGE']);
    expect(storage.map(([label])=>label)).toEqual([
      '总投资','日均充放次数','首年充电量','首年放电量','全投资动态收益率','资本金动态收益率','全投资净现值','全投资动态回收期',
    ]);
    expect(storage).toContainEqual(['首年充电量','29.16 万kWh']);
    expect(storage).toContainEqual(['全投资净现值','91.78 万元']);
    expect(projectAiMetrics(metrics,['PV','STORAGE']).map(([label])=>label)).toContain('首年发电量');
  });
});
