import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { pagePartShell } from '../../lib/pageParts';
import CatalogCapabilitiesView from '../../views/CatalogCapabilitiesView.vue';

const rulesPath = '/api/v2/admin/system/ai-rules';
const articleId = '99e7c377-5037-4e88-a0ca-c9c511d0d6be';
const config = {
  name: '平台 AI 应用规则', notes: '初始规则', chat: { role: '能源顾问', style: '先给结论，再列来源。' },
  bill: { guidance: '逐项识别票面字段。' }, knowledge: [], project: [],
};
const firstRelease = { version: 1, releaseId: 'rule-release-1', contentSha256: 'a'.repeat(64), config };

afterEach(() => vi.unstubAllGlobals());

async function openPanel() {
  const writes: { path: string; method: string; body: Record<string, unknown> }[] = [];
  let state = {
    revision: 4, draft: { ...config },
    active: { ...firstRelease, version: 2, releaseId: 'rule-release-2', config: { ...config, notes: '第二次发布' } },
    history: [firstRelease],
  };
  let rejectSave = false;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    const method = init?.method ?? 'GET';
    const response = (body: unknown) => new Response(JSON.stringify(body));
    if (path === '/api/v1/admin/data-capabilities') return response({
      contractVersion: '1.0.0', capabilities: [],
      dataContent: { formalRevision: 1, readyRevision: null, status: 'PENDING', chunks: [] },
    });
    if (path === '/api/v2/admin/knowledge') return response({ categories: [], articles: [{
      id: articleId, revision: 2, publishedVersion: 1, lastVersion: 1, publishedVisibility: 'GUEST',
      draftChanged: false, desktop: true, ai: true,
      draft: { categoryId: 'cat', title: '容量与功率', summary: '', aliases: [], kind: 'KNOWLEDGE',
        sourceVersion: null, layers: [], sources: [], excerpts: [], externalSource: null },
    }] });
    if (path === rulesPath && method === 'GET') return response(state);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    writes.push({ path, method, body });
    if (method === 'PUT') {
      if (rejectSave) return new Response('{}', { status: 409 });
      state = { ...state, revision: 5, draft: body.draft as typeof config };
    } else {
      const next = path.endsWith('/restore') ? firstRelease.config : state.draft;
      const active = { version: 3, releaseId: 'rule-release-3', contentSha256: 'b'.repeat(64), config: next };
      state = { ...state, revision: state.revision + 1, active, history: [state.active, ...state.history] };
    }
    return response(state);
  });
  const part = ref(''), shell = { part, parts: shallowRef([]), open: (key: string) => { part.value = key; } };
  const wrapper = mount(CatalogCapabilitiesView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  await wrapper.get('[data-ai-rules-card]').trigger('click');
  await flushPromises();
  const show = async (key: string) => { part.value = key; await flushPromises(); };
  return { wrapper, writes, show, rejectSave: () => { rejectSave = true; } };
}

describe('AI rule maintenance from the capability card', () => {
  it('previews working edits and publishes only the saved revision', async () => {
    const { wrapper, writes, show } = await openPanel();
    try {
      await show('answers');
      await wrapper.get('[data-ai-rule-role]').setValue('项目顾问');
      await show('bill');
      await wrapper.get('[data-ai-rule-bill]').setValue('保留票面真实零值。');
      await show('knowledge');
      await wrapper.get('[data-ai-rule-add-knowledge]').trigger('click');
      await wrapper.get('[data-ai-rule-article]').setValue(articleId);
      await wrapper.get('[data-ai-rule-preview]').trigger('click');
      expect(wrapper.get('[data-ai-rule-preview-content]').text()).toContain('保留票面真实零值。');
      expect(wrapper.get('[data-ai-rule-preview-content]').text()).toContain('容量与功率');
      expect(wrapper.get('[data-ai-rule-active]').text()).toContain('第二次发布');
      expect(wrapper.get('[data-ai-rule-publish]').attributes('disabled')).toBeDefined();
      expect(writes).toEqual([]);

      await wrapper.get('[data-ai-rule-save]').trigger('click');
      await flushPromises();
      expect(writes).toEqual([{ path: rulesPath, method: 'PUT', body: {
        expectedRevision: 4, draft: { ...config, chat: { ...config.chat, role: '项目顾问' },
          bill: { guidance: '保留票面真实零值。' }, knowledge: [{ articleId, aliases: [], related: [] }] },
      } }]);
      expect(wrapper.get('[data-ai-rule-active]').text()).toContain('第二次发布');
      await wrapper.get('[data-ai-rule-publish]').trigger('click');
      await flushPromises();
      expect(writes.at(-1)).toEqual({ path: `${rulesPath}/publish`, method: 'POST', body: { expectedRevision: 5 } });
      expect(wrapper.get('[data-ai-rule-active]').text()).toContain('当前使用');
    } finally { wrapper.unmount(); }
  });

  it('requires confirmation of the history version before restoring it as a new release', async () => {
    const { wrapper, writes, show } = await openPanel();
    try {
      await show('history');
      await wrapper.get('[data-ai-rule-restore="1"]').trigger('click');
      expect(wrapper.get('[data-ai-rule-restore-confirmation]').text()).toContain('重新发布');
      expect(writes).toEqual([]);
      await wrapper.get('[data-ai-rule-confirm-restore]').trigger('click');
      await flushPromises();
      expect(writes).toEqual([{ path: `${rulesPath}/restore`, method: 'POST', body: { expectedRevision: 4, version: 1 } }]);
      expect(wrapper.get('[data-ai-rule-active]').text()).toContain('当前使用');
      expect(wrapper.get('[data-ai-rule-active]').text()).toContain('初始规则');
    } finally { wrapper.unmount(); }
  });

  it('saves an expert follow-up against a registered node and project condition', async () => {
    const { wrapper, writes, show } = await openPanel();
    await show('project');
    const button = (label: string) => wrapper.findAll('button').find(item => item.text() === label)!;
    try {
      await wrapper.get('label:has(> select option[value="project-tariff"]) > select').setValue('project-tariff');
      await button('添加专家节点').trigger('click');
      await wrapper.get('label:has(> select option[value="saved-irr"]) > select').setValue('saved-irr');
      await button('添加专家节点').trigger('click');
      await button('添加关联问题').trigger('click');
      const rule = wrapper.findAll('fieldset').find(item => item.element.firstElementChild?.textContent?.trim() === '基础信息 · 项目月度电价')!;
      await rule.get('input[maxlength="160"]').setValue('当前已保存的 IRR 是多少？');
      await rule.get('select:has(option[value="SAVED_RESULT"])').setValue('SAVED_RESULT');
      await rule.get('select:has(option[value="saved-irr"])').setValue('saved-irr');
      await wrapper.get('[data-ai-rule-save]').trigger('click');
      await flushPromises();
      expect(writes.at(-1)?.body.draft).toMatchObject({ project: [
        { id: 'project-tariff', page: 'BASICS', related: [
          { question: '当前已保存的 IRR 是多少？', requires: 'SAVED_RESULT', targetId: 'saved-irr' },
        ] },
        { id: 'saved-irr', page: 'FINANCE', related: [] },
      ] });
    } finally { wrapper.unmount(); }
  });

  it('keeps the working edit and prevents publishing after a revision conflict', async () => {
    const { wrapper, writes, show, rejectSave } = await openPanel();
    try {
      rejectSave();
      await show('answers');
      await wrapper.get('[data-ai-rule-role]').setValue('待核对的角色');
      await wrapper.get('[data-ai-rule-preview]').trigger('click');
      await wrapper.get('[data-ai-rule-save]').trigger('click');
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('重新读取');
      expect(wrapper.get('[data-ai-rule-preview-content]').text()).toContain('待核对的角色');
      expect(wrapper.get('[data-ai-rule-publish]').attributes('disabled')).toBeDefined();
      expect(writes).toHaveLength(1);
    } finally { wrapper.unmount(); }
  });
});
