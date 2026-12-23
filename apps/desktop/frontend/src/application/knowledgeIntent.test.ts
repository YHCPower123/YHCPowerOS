import {expect,it} from 'vitest';
import {knowledgeOnlyAnswer,requestsKnowledgeAnswer} from './homeConversation';
it.each(['只按知识库回答：工厂用电100 MWh，光伏40 MWh，厂内用30 MWh，分别是多少？','仅根据知识库回答：假设每月15万度，想装光伏。','请按现有知识库解释储能容量推荐'])('recognizes an explicit read-only knowledge request: %s',question=>expect(requestsKnowledgeAnswer(question)).toBe(true));
it.each(['每月15万度，想装光伏','当前项目的光伏容量改为100 kW','新建一个项目，稍后按知识库回答'])('retains the normal project route: %s',question=>expect(requestsKnowledgeAnswer(question)).toBe(false));

it.each(['CREATE_PROJECT','CLARIFY','ANSWER'] as const)('does not let a model response override knowledge-only intent: %s',kind=>{
 const answer=knowledgeOnlyAnswer({kind,text:'合成错误动作',citations:[],ruleVersion:7});
 expect(answer).toEqual({kind:'INSUFFICIENT',text:'当前知识库没有足够依据回答这个问题。',citations:[],ruleVersion:7});
});
