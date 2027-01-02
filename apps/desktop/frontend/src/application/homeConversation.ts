import {conversationAccessCode} from './conversationAccess';
import {assistantBoundary} from './assistantIntent';
import type { KnowledgeSource, KnowledgeVisualReference } from '../../../../../packages/domain/src/platformKnowledge';
import type {ProjectAiCard} from './projectAi';
import {validConfirmation} from './aiConfirmationPresentation';

export interface AiCitation {
  articleId: string;
  title: string;
  version: number;
  sourceVersion: string | null;
  layerId?: string | null;
  sourceSha256?: string;
  memberOnly?: boolean;
  excerptId: string;
  section: string;
  text: string;
  sources: Pick<KnowledgeSource, 'id' | 'title' | 'locator'>[];
}

export interface DailyAssistantProposal {projectId:string;proposalId:string;name:string}

export interface HomeAiAnswer {
  kind: 'ANSWER' | 'KNOWLEDGE' | 'CREATE_PROJECT' | 'CLARIFY' | 'INSUFFICIENT' | 'LOCAL_WORKFLOW';
  text: string;
  citations: AiCitation[];
  validUntilEpochSeconds?: number;
  visualReferences?: KnowledgeVisualReference[];
  knowledgeMedia?: Array<Pick<AiCitation, 'articleId' | 'version' | 'excerptId'> & { thumbnail: string; image: string }>;
  projectCard?: ProjectAiCard;
  confirmationCard?: import('./aiConfirmationPresentation').ConfirmationSnapshot;
  tariffDetail?:import('./platformTariffQuestion').TariffDetail;
  relatedQuestions?: string[];
  ruleVersion?: number;
  sourcePointsLow?: boolean;
  archivePlanReceipt?: {projectId:string;proposals?:{ordinal:number;proposalId:string}[]};
  dailyStorageRequest?: string;
  dailyStorageReceipt?: DailyAssistantProposal;
  dailyTrialPending?: true;
  projectResultPending?: {workspaceId:string;baseRevision:number;parameterKey?:string};
  modificationLink?: import('./projectModification').ProjectModificationLink;
  projectResultReceipt?: import('./projectResultHistory').ProjectResultReceipt;
  dailyTrialReceipt?: DailyAssistantProposal;
  storageAssessment?: import('./storageAssessment').StorageAssessmentReply;
}

// Only typed saved references become actionable. Old local progress text has no binding.
export function dailyAssistantProposal(answer?:HomeAiAnswer){
 return answer?.dailyTrialReceipt??answer?.dailyStorageReceipt;
}
// A deliberate review action is pending authorization, not an active calculation.
export const manualCapacityReviewReply='已打开推荐容量核对。确认前不会创建项目或测算。';
export function homeTrialReplyText(answer:HomeAiAnswer){
 if(answer.dailyTrialPending&&answer.text===manualCapacityReviewReply)return answer.text;
 if(answer.kind==='LOCAL_WORKFLOW'&&!dailyAssistantProposal(answer)&&
   (answer.dailyTrialPending||answer.text==='已匹配项目地区，正在准备测算。')){
  return '已收到项目资料。此前生成的方案可在对应项目中查看。';
 }
 return answer.text;
}

// An explicit knowledge-only question is read-only, even when it contains energy figures.
export function requestsKnowledgeAnswer(message: string): boolean {
  return assistantBoundary(message).knowledge;
}

export function knowledgeOnlyAnswer(answer: HomeAiAnswer): HomeAiAnswer {
  if (answer.kind === 'INSUFFICIENT' || answer.kind === 'KNOWLEDGE' && answer.citations.length) return answer;
  return {kind:'INSUFFICIENT',text:'当前知识库没有足够依据回答这个问题。',citations:[],
    ...(answer.ruleVersion === undefined ? {} : {ruleVersion:answer.ruleVersion})};
}

export function requestsSiteDesign(message: string): boolean {
  const text = message.trim();
  return /(?:制作|生成|设计|绘制|帮我做|建模|做成|识图|打开).{0,36}(?:效果图|3D|三维|场地设计|光伏布置)/iu.test(text)
    || /(?:平面图|底图|厂房图).{0,24}(?:建模|识别成场地)/u.test(text);
}

export interface DesktopAiStatus { chat: boolean; image: boolean; pdf: boolean; bill?: boolean; /** The new conversations are switched on in the admin. */ assistant?: boolean; directoryEpoch: number; accountEpoch: number }

export function aiFailure(reason: unknown): string {
  const code = String(reason);
  if (code.includes('ACCOUNT_SESSION_REQUIRED')) return '请先在账户中心登录产品账号，再使用 AI。';
  if (code.includes('SOURCE_POINTS_INSUFFICIENT')) return '源力点余额不足，请充值后重试。本次未扣点。';
  if (code.includes('BILLING_UNAVAILABLE')) return '暂时无法确认计费结果，请先核对消费记录，再重试。';
  if (/CREDENTIAL_REQUIRED|HTTP_401|HTTP_403/.test(code)) return '请登录并联网后重试。';
  if (/DISABLED|NOT_CONFIGURED|SETTINGS_UNAVAILABLE/.test(code)) return 'AI 服务还没有开通，请联系客服。';
  if (code.includes('AI_PROVIDER_CREDENTIAL')) return 'AI 服务暂时无法连接，请联系客服。';
  if (code.includes('AI_SETTINGS_CHANGED')) return 'AI 设置刚刚更新，请重试。';
  if (code.includes('AI_RULES_CHANGED')) return 'AI 规则有更新，请在工具库的「AI 问答规则」中更新后重试。';
  if (code.includes('STALE_OPERATION')) return '当前账号或连接已变化，请重新操作。';
  if (/AI_PROVIDER_LIMIT|AI_BUSY/.test(code)) return '模型服务繁忙或额度受限，请稍后重试。';
  if (code.includes('AI_BILL_FORMAT')) return '电费单文件无法打开，请换一份清晰、完整的文件。';
  if (code.includes('AI_BILL_TOO_LARGE')) return '电费单图片太大，请分几次识别。';
  if (code.includes('AI_PROVIDER_RESPONSE_INVALID')) return '模型没有返回可用结果，请重试。';
  return 'AI 请求未完成，请检查连接后重试。';
}

// Interpretation happens before the first turn is saved. Never claim that a
// message, a charge or a project exists when this step did not return a usable result.
export function interpretationFailure(reason:unknown):string {
  const code=String(reason);
  if(code.includes('BILLING_UNAVAILABLE'))return aiFailure(reason);
  if(conversationAccessCode(reason))return '请稍后重试，项目没有改动。';
  if(/AI_(CONFLICT|QUOTE|QUANTITY|FIELD)/u.test(code))
    return '请核对内容、数值和单位。项目没有改动。';
  if(code.includes('AI_PROVIDER_RESPONSE_INVALID'))
    return '没有完全识别出来，项目没有改动。请核对目标、数值和单位后重试。';
  if(/AI_(PROVIDER_|NETWORK|REQUEST_FAILED|CHAT_DISABLED|BUSY)|LOOPBACK_HTTP_/u.test(code))
    return '识别暂时不可用，请稍后重试。项目没有改动。';
  return '尚未确认这次操作的目标和范围，原输入已保留，可直接重试。';
}

export function conversationAnswerFailure(reason: unknown): string {
  const code = String(reason);
  if (code.includes('BILLING_UNAVAILABLE')) return '这次未能确认计费结果。请先核对消费记录，再重试。';
  if (/AI_PROVIDER_LIMIT|AI_BUSY/.test(code)) return 'AI 正忙。问题已保存，请稍后重试。';
  if (/DISABLED|NOT_CONFIGURED|SETTINGS_UNAVAILABLE|AI_PROVIDER_CREDENTIAL/.test(code))
    return 'AI 服务暂时不可用。问题已保存，请稍后重试。';
  return 'AI 未能返回回答。问题已保存，可以直接重试。';
}

export interface HomeConversationTurn {
  id: number;
  message: string;
  assistant?: HomeAiAnswer;
  pending?: boolean;
}

export function latestConversationTitle(turns: readonly HomeConversationTurn[]): string {
  const latest = [...turns].reverse().find(turn=>!isConfirmationTurn(turn))?.message.replace(/\s+/gu, " ").trim();
  if (!latest) return "暂无对话";
  const characters = Array.from(latest);
  return characters.length > 44 ? characters.slice(0, 44).join("") + "…" : latest;
}
export function isConfirmationTurn(turn:HomeConversationTurn):boolean {
 return turn.assistant?.kind==='LOCAL_WORKFLOW'&&validConfirmation(turn.assistant.confirmationCard);
}
export function independentConversationWindow(turns:HomeConversationTurn[],from:number|undefined,confirmationTurnId?:number):HomeConversationTurn[]{
 if(from===undefined)return [];
 return turns.filter(turn=>turn.id>from||turn.id===from&&confirmationTurnId===from&&isConfirmationTurn(turn));
}

// A standalone, explicit request may enter the existing new-project workflow.
export function requestsNewEnergyProject(message: string): boolean {
  return /^(?:(?:请\s*(?:帮我\s*)?|帮我\s*|我(?:想|要|需要|准备|计划)\s*))?(?:新建|创建|建一个|做一个|建设)\s*(?:一个|一套)?\s*(?:新能源|综合能源|光伏|风电|储能|充电桩|柴油发电|[风光储充]{2,5})(?:\s*(?:[+＋和、/]\s*)?(?:光伏|风电|储能|充电桩|柴油发电))*\s*项目[。！!]?$/u.test(message.trim());
}
