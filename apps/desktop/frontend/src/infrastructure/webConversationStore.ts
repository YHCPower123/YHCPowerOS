// The conversations of the open page. They answer the commands of the desktop's
// saved conversations, live in memory only and end with the page or the sign-in.
import type { HomeAiAnswer, HomeConversationTurn } from '../application/homeConversation';

type Args = Record<string, any>;
type Ask = <T>(body: Record<string, unknown>) => Promise<T>;

const historyLength = 60_000;

/** The newest turns that fit into one request, oldest first. */
function recentHistory(turns: readonly HomeConversationTurn[]) {
  const history: { question: string; answer: string | null }[] = [];
  let room = historyLength;
  for (const { message, assistant } of [...turns].reverse()) {
    const answer = assistant?.kind === 'ANSWER' ? assistant.text : null;
    room -= message.length + (answer?.length ?? 0);
    if (room < 0) break;
    history.unshift({ question: message, answer });
  }
  return history;
}

export function createWebConversations(ask: Ask) {
  const conversations = new Map<string, HomeConversationTurn[]>();
  let last = 0;
  const turnsOf = ({ projectId }: Args) => conversations.get(projectId ?? '') ?? [];
  const keep = ({ projectId }: Args, turns: HomeConversationTurn[]) => { conversations.set(projectId ?? '', turns); return turns; };
  function change(args: Args, next: (answer: HomeAiAnswer) => HomeAiAnswer): HomeAiAnswer {
    const turns = turnsOf(args), answer = turns.find(turn => turn.id === args.turnId)?.assistant;
    if (!answer) throw Error('AI_STALE_TURN');
    const assistant = next(answer);
    keep(args, turns.map(turn => turn.id === args.turnId ? { ...turn, assistant } : turn));
    return assistant;
  }

  const commands: Record<string, (args: Args) => unknown> = {
    read_home_conversation: turnsOf,
    append_home_conversation(args) {
      const { message, localAnswer, localCard, localRelated, ruleVersion, localTariff, localConfirmation, localTrialProposal, localStorageRequest } = args;
      const turns = turnsOf(args), previous = turns.at(-1);
      const assistant: HomeAiAnswer | undefined = localAnswer ? { kind: 'LOCAL_WORKFLOW', text: localAnswer, citations: [],
        ...(localCard ? { projectCard: localCard } : {}), ...(localRelated?.length ? { relatedQuestions: localRelated } : {}),
        ...(ruleVersion === undefined ? {} : { ruleVersion }), ...(localTariff ? { tariffDetail: localTariff } : {}),
        ...(localConfirmation ? { confirmationCard: localConfirmation } : {}),
        ...(localTrialProposal ? { dailyTrialPending: true as const } : {}), ...(localStorageRequest ? { dailyStorageRequest: localStorageRequest } : {}) } : undefined;
      // Sending an unanswered question again continues it.
      const repeats = previous && !previous.assistant && previous.message === message;
      const turn = { id: repeats ? previous.id : ++last, message, ...(assistant ? { assistant } : {}) };
      return keep(args, [...repeats ? turns.slice(0, -1) : turns, turn]);
    },
    async ask_home_ai(args) {
      const { turnId, questionOnly, storageAssessment, answerDetail, ruleVersion, projectId } = args;
      const turns = turnsOf(args), turn = turns.at(-1);
      if (!turn || turn.id !== turnId || turn.assistant) throw Error('AI_STALE_TURN');
      const earlier = questionOnly ? [] : turns.slice(0, -1), before = earlier.at(-1);
      const assessment = storageAssessment && !projectId;
      const answer = await ask<HomeAiAnswer>({ message: turn.message, history: recentHistory(earlier),
        ...(before?.assistant?.kind === 'KNOWLEDGE' ? { relatedQuestion: before.message } : {}),
        ...(ruleVersion === undefined ? {} : { ruleVersion }),
        ...(assessment ? { task: 'STORAGE_ASSESSMENT' } : answerDetail ? { answerDetail } : {}) });
      const assistant = { ...answer, citations: answer.citations ?? [] };
      keep(args, turnsOf(args).map(item => item.id === turnId ? { ...item, assistant } : item));
      return assistant;
    },
    async interpret_assistant_input({ source, message }) {
      const { intent } = await ask<{ intent?: { version: unknown; source: unknown; action: unknown } }>({ task: 'YHC_INTENT_V1', source, message });
      if (intent?.version !== 'YHC_INTENT_V1' || intent.source !== source || intent.action !== null) throw Error('AI_PROVIDER_RESPONSE_INVALID');
      return intent;
    },
    // Text that was not sent stays in the input box of the open page.
    desktop_conversation_draft: () => '',
    acknowledge_intake_modification: args => change(args, answer => answer),
  };
  return { commands, clear: () => conversations.clear() };
}
