import { expect, it, vi } from 'vitest';
import { answerOnWeb } from './webConversation';

it('hands project creation to the desktop without calling the paid service', async () => {
  const ask = vi.fn();
  const reply = await answerOnWeb('帮我新建一个项目', [], ask as never);
  expect(reply.desktopOnly).toBe(true);
  expect(ask).not.toHaveBeenCalled();
});

it('sends an ordinary question with recent answers', async () => {
  const ask = vi.fn(async () => ({ kind: 'ANSWER', text: '可以削峰填谷。' }));
  const turns = [{ message: '你好', assistant: { kind: 'ANSWER', text: '您好', citations: [] } }] as never;
  const reply = await answerOnWeb('储能是什么', turns, ask as never);
  expect(ask).toHaveBeenLastCalledWith({ message: '储能是什么', recent: [{ question: '你好', answer: '您好' }] });
  expect(reply).toEqual({ answer: { kind: 'ANSWER', text: '可以削峰填谷。', citations: [] } });
});
