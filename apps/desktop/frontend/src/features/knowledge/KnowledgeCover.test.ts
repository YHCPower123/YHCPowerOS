import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KnowledgeCover from './KnowledgeCover.vue';
import type { KnowledgeCard } from '../../../../../../packages/domain/src/platformKnowledge';
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
const card = { id: 'BF-ARTICLE-01', title: '基础知识', categoryId: 'CH-01', version: 1,
  kind: 'KNOWLEDGE', visibility: 'LOGIN', canRead: false,
  reader: { thumbnail: '/knowledge-v2/assets/thumbs/basics-01-landscape.jpg' },
} as KnowledgeCard;
const create = vi.fn(() => 'blob:native-home-thumbnail'), revoke = vi.fn();
beforeEach(() => {
  const Original = URL;
  vi.stubGlobal('URL', class extends Original { static createObjectURL = create; static revokeObjectURL = revoke; });
  create.mockClear(); revoke.mockClear(); invoke.mockReset();
});
afterEach(() => vi.unstubAllGlobals());
it('recovers the homepage thumbnail through the existing native image gate for a guest', async () => {
  invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);
  const w = mount(KnowledgeCover, { props: { card, brandName: '源和储', available: true, connected: false } });
  try {
    await w.get('img').trigger('error'); await flushPromises();
    expect(w.get('img').attributes('src')).toBe('blob:native-home-thumbnail');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('read_knowledge_image', { articleId: card.id, articleVersion: 1, size: 'thumbs' });
    expect(w.find('svg').exists()).toBe(false);
  } finally { w.unmount(); }
  expect(revoke).toHaveBeenCalledWith('blob:native-home-thumbnail');
});
it('uses the theme placeholder only after native thumbnail access actually fails', async () => {
  invoke.mockRejectedValue(Error('KNOWLEDGE_AUTHORIZATION_REQUIRED'));
  const w = mount(KnowledgeCover, { props: { card, brandName: '源和储', available: true, connected: false } });
  try {
    await w.get('img').trigger('error'); await flushPromises();
    expect(w.find('svg').exists()).toBe(true);
    expect(w.find('img').exists()).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  } finally { w.unmount(); }
});
it('discards a stale homepage image when the knowledge article version changes', async () => {
  let complete!: (data: ArrayBuffer) => void;
  invoke.mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const w = mount(KnowledgeCover, { props: { card, brandName: '源和储', available: true, connected: false } });
  try {
    const first = w.get('img').element;
    await w.get('img').trigger('error');
    await w.setProps({ card: { ...card, version: 2 } });
    expect(w.get('img').element).not.toBe(first);
    invoke.mockResolvedValue(new Uint8Array([255,216,255,224,255,217]).buffer);
    await w.get('img').trigger('error'); await flushPromises();
    expect(invoke).toHaveBeenLastCalledWith('read_knowledge_image', { articleId: card.id, articleVersion: 2, size: 'thumbs' });
    expect(w.get('img').attributes('src')).toBe('blob:native-home-thumbnail');
    complete(new Uint8Array([255,216,255,224,255,217]).buffer); await flushPromises();
    expect(w.get('img').attributes('src')).toBe('blob:native-home-thumbnail');
    expect(create).toHaveBeenCalledTimes(1);
  } finally { w.unmount(); }
});
