import { expect, it, vi } from 'vitest';
import type { HomeConversationTurn } from '../application/homeConversation';
import { createWebConversations } from './webConversationStore';

function open(answer: unknown = { kind: 'ANSWER', text: '答' }) {
  const ask = vi.fn(async () => answer) as any, store = createWebConversations(ask);
  const run = <T = HomeConversationTurn[]>(command: string, args = {}) => store.commands[command]!(args) as T;
  return { ask, store, run };
}

it('keeps each conversation for itself and ends with the sign-in', () => {
  const { run, store } = open();
  run('append_home_conversation', { message: '日常', localAnswer: '本地', localTrialProposal: true });
  run('append_home_conversation', { projectId: 'p', message: '项目' });
  expect(run('read_home_conversation')).toMatchObject([{ message: '日常', assistant: { kind: 'LOCAL_WORKFLOW', text: '本地', dailyTrialPending: true } }]);
  expect(run('read_home_conversation', { projectId: 'p' })).toHaveLength(1);
  store.clear();
  expect(run('read_home_conversation')).toEqual([]);
});

it('answers the open question with the earlier ones, and only once', async () => {
  const { run, ask } = open();
  run('append_home_conversation', { message: '你好', localAnswer: '本地' });
  const [, turn] = run('append_home_conversation', { message: '电价？' });
  expect(await run<Promise<unknown>>('ask_home_ai', { turnId: turn!.id })).toEqual({ kind: 'ANSWER', text: '答', citations: [] });
  expect(ask).toHaveBeenCalledWith({ message: '电价？', history: [{ question: '你好', answer: null }] });
  await expect(run<Promise<unknown>>('ask_home_ai', { turnId: turn!.id })).rejects.toThrow('AI_STALE_TURN');
});

it('sends a failed question again without a second turn', async () => {
  const { run, ask } = open();
  const [turn] = run('append_home_conversation', { message: '电价？' });
  ask.mockRejectedValueOnce(Error('AI_PROVIDER_LIMIT'));
  await expect(run<Promise<unknown>>('ask_home_ai', { turnId: turn!.id })).rejects.toThrow('AI_PROVIDER_LIMIT');
  expect(run('append_home_conversation', { message: '电价？' })).toEqual([turn]);
});

it('takes an interpretation only as a proposal', async () => {
  const intent = { version: 'YHC_INTENT_V1', source: 'DAILY', action: null, goal: 'CREATE' };
  expect(await open({ intent }).run('interpret_assistant_input', { source: 'DAILY', message: 'm' })).toEqual(intent);
  await expect(open({ intent: { ...intent, action: 'RUN' } }).run<Promise<unknown>>('interpret_assistant_input', { source: 'DAILY', message: 'm' })).rejects.toThrow('AI_PROVIDER_RESPONSE_INVALID');
});
