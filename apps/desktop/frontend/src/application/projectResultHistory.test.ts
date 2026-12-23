import {expect,it} from 'vitest';
import {savedProjectResultSteps,type ProjectResultReceipt} from './projectResultHistory';
import type {HomeConversationTurn} from './homeConversation';
const receipt=(version:string):ProjectResultReceipt=>({projectId:'same',workspaceId:'meter-two',projectVersionId:version,proposalId:'plan-'+version,archiveSha256:version.repeat(64),draftRevision:2,rows:[['净现值',version+' 元']],installations:[{model:'PV',capacityKw:'0',capacityKwh:null,unitInvestment:'0'}]});
it('preserves exact original turns, frozen identities, zero values and per-meter links',()=>{
 const turns:HomeConversationTurn[]=['a','b','c'].map((v,i)=>({id:i+1,message:'原句'+i,assistant:{kind:'LOCAL_WORKFLOW',text:'已保存',citations:[],projectResultReceipt:receipt(v)}}));
 const steps=savedProjectResultSteps(JSON.parse(JSON.stringify(turns)),'same');
 expect(steps.map(s=>[s.after,s.resultVersion,s.proposal?.proposalId,s.proposal?.workspaceId])).toEqual([[1,'a','plan-a','meter-two'],[2,'b','plan-b','meter-two'],[3,'c','plan-c','meter-two']]);
 expect(steps[0]?.installations?.[0]?.unitInvestment).toBe('0');expect(savedProjectResultSteps(turns,'other')).toEqual([]);
});
it('does not infer links from old text, progress markers, names, order or a current result',()=>{
 const turns:HomeConversationTurn[]=[{id:1,message:'旧项目',assistant:{kind:'LOCAL_WORKFLOW',text:'将按你的要求测算，项目净现值 100',citations:[]}},{id:2,message:'再次调整',assistant:{kind:'LOCAL_WORKFLOW',text:'正在处理',citations:[],projectResultPending:{workspaceId:'same',baseRevision:1}}}];
 expect(savedProjectResultSteps(turns,'same')).toEqual([]);
});
