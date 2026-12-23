import {createHash} from 'node:crypto';
import {describe, expect, it} from 'vitest';
import {indexedProjectQuestion, projectRelatedQuestions, verifyAiRuleRelease, type ProjectAiRule} from './aiRules';
import {projectAiLookup, type ProjectAiState} from './projectAi';

const tariff:ProjectAiRule={id:'project-tariff',page:'BASICS',label:'月度分时电价',aliases:['冷热档之差'],related:[
  {question:'冷热档之差？'},
  {question:'全投资 IRR？',requires:'SAVED_RESULT'},
  {question:'打开现有方案？',requires:'PROPOSAL'},
  {question:'本项目变压器多大？'},
]};
const state:ProjectAiState={name:'样本',projectType:'工商业',regions:[],models:[],transformerKva:null,businessMonth:'2026-10',
  loadOrigin:null,billMonths:[],defaultValues:[],revision:4,busy:false,issues:[],ready:false,status:'',result:null,proposalCount:0,
  details:{models:[],tiers:{},facts:[],tariffs:[{month:'2026-10',peak:'0.74132575',valley:'0.33861275',peakSource:'平台数据',valleySource:'平台数据',rows:[]}]}};

describe('published AI rules',()=>{
  it('binds a new alias to the existing reader without substituting another business month',()=>{
    const query=(question:string)=>projectAiLookup(indexedProjectQuestion(question,[tariff]),state,'2026-10');
    expect(query('2026年10月冷热档之差？').card?.rows).toContainEqual(['峰谷价差','0.4027 元/kWh']);
    expect(query('2026年11月冷热档之差？').card).toMatchObject({
      status:expect.stringContaining('暂无对应数据'), rows:expect.arrayContaining([['月份','2026-11']]),
    });
    const card=query('2026年10月冷热档之差？').card;
    expect(projectRelatedQuestions(card,state,[tariff],'冷热档之差')).toEqual(['本项目变压器多大？']);
    expect(projectRelatedQuestions(card,{...state,result:{version:'8',metrics:[]},proposalCount:1},[tariff],'冷热档之差'))
      .toEqual(['全投资 IRR？','打开现有方案？','本项目变压器多大？']);
  });

  it('accepts a hashed projection, rejects changed or unsupported rules',async()=>{
    const config={name:'应用规则',notes:'',project:[tariff]};
    const canonical='{"name":"应用规则","notes":"","project":[{"aliases":["冷热档之差"],"id":"project-tariff","label":"月度分时电价","page":"BASICS","related":[{"question":"冷热档之差？"},{"question":"全投资 IRR？","requires":"SAVED_RESULT"},{"question":"打开现有方案？","requires":"PROPOSAL"},{"question":"本项目变压器多大？"}]}]}';
    const release={version:1,releaseId:'32ad13df-bce6-4c9b-af05-ecdecbad2f52',
      contentSha256:createHash('sha256').update(canonical).digest('hex'),config};
    await expect(verifyAiRuleRelease(release)).resolves.toEqual(release);
    await expect(verifyAiRuleRelease({...release,config:{...config,notes:'内容已被修改'}})).rejects.toThrow('AI_RULE_RELEASE_INVALID');
    await expect(verifyAiRuleRelease({...release,config:{...config,project:[{...tariff,page:'FINANCE'}]}})).rejects.toThrow('AI_RULE_RELEASE_INVALID');
  });
});
