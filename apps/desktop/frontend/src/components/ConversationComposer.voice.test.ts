import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import ConversationComposer from './ConversationComposer.vue';
import { waveFile } from '../infrastructure/voiceInput';

const edition = vi.hoisted(() => ({ web: true }));
const voice = vi.hoisted(() => ({ available: true, answer: '查一下广东电价' as string | Error, stop: () => {}, cancelled: 0 }));
vi.mock('../application/webEdition', () => ({ isWebEdition: () => edition.web }));
vi.mock('../infrastructure/voiceInput', async original => ({
  ...await original<typeof import('../infrastructure/voiceInput')>(),
  voiceSupported: () => true,
  voiceAvailable: async () => voice.available,
  startVoice: async (progress: (seconds: number) => void) => {
    progress(0);
    const finished = new Promise<void>(resolve => { voice.stop = resolve; });
    return { finished, stop: () => voice.stop(), cancel: () => { voice.cancelled++; voice.stop(); },
      text: async () => { if (voice.answer instanceof Error) throw voice.answer; return voice.answer; } };
  },
}));
beforeEach(() => { edition.web = true; Object.assign(voice, { available: true, answer: '查一下广东电价', cancelled: 0 }); });

const open = async () => {
  const view = mount(ConversationComposer, { props: { objective: '你好', draftAvailable: true, draftBusy: false, label: '输入', placeholder: '' } });
  await flushPromises();
  return { view, mic: view.get<HTMLButtonElement>('.voice-action') };
};

it('puts recognised speech behind the draft and sends nothing by itself', async () => {
  const { view, mic } = await open();
  await mic.trigger('click'); await flushPromises();
  expect(mic.attributes('aria-label')).toBe('结束录音');
  await mic.trigger('click'); await flushPromises();
  expect(view.emitted('update:objective')).toEqual([['你好 查一下广东电价']]);
  expect(view.emitted('send')).toBeUndefined();
  expect(mic.attributes('aria-label')).toBe('语音输入');
});

it('cancels, and tells a failure in plain words', async () => {
  const { view, mic } = await open();
  await mic.trigger('click'); await flushPromises();
  await view.get('.voice-notice button').trigger('click'); await flushPromises();
  expect(voice.cancelled).toBe(1);
  expect(view.emitted('update:objective')).toBeUndefined();
  voice.answer = Error('登录后可以使用语音输入。');
  await mic.trigger('click'); await flushPromises();
  await mic.trigger('click'); await flushPromises();
  expect(view.text()).toContain('登录后可以使用语音输入。');
  expect(mic.element.disabled).toBe(false);
});

it('stays closed in the desktop application and on a server without recognition', async () => {
  edition.web = false;
  expect((await open()).mic.element.disabled).toBe(true);
  edition.web = true; voice.available = false;
  expect((await open()).mic.element.disabled).toBe(true);
});

it('writes a 16 kHz mono recording', () => {
  const view = new DataView(waveFile(new Float32Array([0, 1, -1])));
  expect(view.byteLength).toBe(50);
  expect([view.getUint32(24, true), view.getUint16(22, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([16000, 1, 32767, -32768]);
});
