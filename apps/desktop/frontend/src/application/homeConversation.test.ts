import { describe, expect, it } from "vitest";
import { independentConversationWindow,latestConversationTitle, requestsNewEnergyProject,type HomeAiAnswer,type HomeConversationTurn } from "./homeConversation";

describe("workbench conversation", () => {
  const confirmed=(id:number):HomeConversationTurn=>({id,message:'确认项目资料',assistant:{kind:'LOCAL_WORKFLOW',text:'已确认以下信息。',citations:[],confirmationCard:{id:'card-'+id,nodes:[{tag:'h2',children:['这份资料用到哪里？']}]}}});
  it('keeps the real user subject as title after confirmation records arrive',()=>{
    expect(latestConversationTitle([{id:1,message:'每月15万度，想装光伏'},confirmed(2)])).toBe('每月15万度，想装光伏');
  });
  it('retains only this new-intake boundary confirmation without importing old conversation data',()=>{
    const turns:HomeConversationTurn[]=[{id:1,message:'旧资料'},confirmed(2),confirmed(3),{id:4,message:'本批资料'}];
    expect(independentConversationWindow(turns,3,3).map(t=>t.id)).toEqual([3,4]);
    expect(independentConversationWindow(turns,3,2).map(t=>t.id)).toEqual([4]);
    expect(independentConversationWindow(turns,undefined,3)).toEqual([]);
    expect(independentConversationWindow([{id:3,message:'不是确认卡'},{id:4,message:'本批'}],3,3).map(t=>t.id)).toEqual([4]);
  });
  it.each(["帮我新建一个光伏项目。", "我想做一个新能源项目", "请创建风光储充项目", "新建储能项目"])
    ("recognizes an explicit request: %s", text => expect(requestsNewEnergyProject(text)).toBe(true));

  it.each(["怎样新建光伏项目？", "我想了解光伏项目", "不要新建光伏项目", "帮我新建一个项目",
    "我想做一个新能源项目，需要准备什么", "帮我打开已有的光伏项目", "先不要帮我新建光伏项目",
    "帮我新建一个光伏项目的报告", "假如我要新建一个光伏项目", "我想做一个光伏项目吗"])
    ("does not start a project for %s", text => expect(requestsNewEnergyProject(text)).toBe(false));

  it("summarizes the latest turn only and limits its display length", () => {
    expect(latestConversationTitle([])).toBe("暂无对话");
    expect(latestConversationTitle([{ id: 1, message: "早期内容" }, { id: 2, message: "  新能源\n\n 项目  " }])).toBe("新能源 项目");
    expect(latestConversationTitle([{ id: 3, message: "光".repeat(100) }])).toBe("光".repeat(44) + "…");
  });
});

it('does not present a legacy local preview as an active calculation after reopening', async()=>{
 const {homeTrialReplyText, dailyAssistantProposal}=await import('./homeConversation');
 const answer: HomeAiAnswer={kind:'LOCAL_WORKFLOW',text:'已匹配项目地区，正在准备测算。',citations:[]};
 expect(homeTrialReplyText(answer)).toBe('已收到项目资料。此前生成的方案可在对应项目中查看。');
 expect(homeTrialReplyText({...answer,kind:'ANSWER'})).toBe(answer.text);
 expect(dailyAssistantProposal(answer)).toBeUndefined();
 expect(dailyAssistantProposal({...answer,dailyTrialReceipt:{projectId:'p',proposalId:'saved',name:'测试'}})?.proposalId).toBe('saved');
});

it('keeps an explicit unsubmitted capacity review separate from calculation progress',async()=>{
 const {homeTrialReplyText,manualCapacityReviewReply}=await import('./homeConversation');
 expect(homeTrialReplyText({kind:'LOCAL_WORKFLOW',text:manualCapacityReviewReply,citations:[],dailyTrialPending:true})).toBe(manualCapacityReviewReply);
});
