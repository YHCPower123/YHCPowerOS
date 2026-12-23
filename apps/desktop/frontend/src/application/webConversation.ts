import type { HomeAiAnswer, HomeConversationTurn } from './homeConversation';
import { assistantBoundary } from './assistantIntent';

export type AskWebAi = <T>(body: Record<string, unknown>) => Promise<T>;
export interface WebReply { answer: HomeAiAnswer; desktopOnly?: true }

const local = (text: string): HomeAiAnswer => ({ kind: 'LOCAL_WORKFLOW', text, citations: [] });
const handoff = (): WebReply => ({ desktopOnly: true,
  answer: local('建项和出方案请在桌面端处理，光伏、储能等测算可以到“工具库”里直接做。本次没有执行这些操作，也未扣点。这里可以继续查询电价、知识和产品。') });

/** Admission rules of the browser chat. The server still decides access and billing. */
export async function answerOnWeb(message: string, turns: readonly HomeConversationTurn[], ask: AskWebAi): Promise<WebReply> {
  const boundary = assistantBoundary(message, 'WEB');
  if (boundary.exportOnly || boundary.goal === 'CREATE' || boundary.goal === 'PROPOSAL') return handoff();
  if (boundary.interpret) {
    const { intent } = await ask<{ intent?: { version: unknown; source: string; action: unknown; supported: boolean; goal: string } }>(
      { task: boundary.version, message, source: 'WEB' });
    if (intent?.version !== boundary.version || intent.source !== 'WEB' || intent.action !== null) throw Error('AI_PROVIDER_RESPONSE_INVALID');
    if (!intent.supported || !(boundary.allowed as readonly string[]).includes(intent.goal)) return handoff();
  }
  const recent = boundary.knowledge ? [] : turns.flatMap(turn => turn.assistant?.kind === 'ANSWER'
    ? [{ question: turn.message, answer: turn.assistant.text }] : []).slice(-3);
  const answer = await ask<HomeAiAnswer>({ message, recent });
  if (boundary.knowledge && (answer.kind !== 'KNOWLEDGE' || !answer.citations?.length)) return { answer: local('当前知识库没有足够依据回答这个问题。') };
  if (answer.kind === 'CREATE_PROJECT') return handoff();
  return { answer: { ...answer, citations: answer.citations ?? [] } };
}
