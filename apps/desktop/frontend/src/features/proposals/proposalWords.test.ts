import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import StorageOfficialProposal from './StorageOfficialProposal.vue';
import { proposalPort } from './proposalModels';
import { keepProposalWords, readProposalWords, writeProposalWords } from './proposalWords';

vi.mock('../../infrastructure/projectVisuals', () => ({ visualScope: (account: string | null, project: string) => `${account ?? '-'}:${project}`,
  readProposalVisualSnapshot: async () => ({ investor: { name: '合成企业', introduction: '', cases: [] } }), pinProposalVisualSnapshot: vi.fn() }));
vi.mock('./storageProposalMedia', () => ({ readStorageProposalMedia: async () => ({}) }));
vi.mock('./storageOfficialProposal', () => ({ defaultStorageProposalOrder: [], storageProposalModules: [], validStorageProposalOrder: () => true,
  makeStorageSnapshotV1: () => ({ projectName: '合成项目', values: { transformerKva: { status: 'ESTIMATED' } } }),
  storageProposalDocument: () => ({ title: '合成项目', versionLabel: '原结果', branding: { name: '合成企业' }, sections: [] }), storageProposalWorkbook: vi.fn() }));
vi.mock('./proposalEquipment', () => ({ loadProposalEquipmentImages: async (value: unknown) => value }));
vi.mock('./proposalDocx', () => ({ renderProposalDocx: vi.fn() }));
vi.mock('../../application/aiPresentationPreference', async () => {
  const { ref } = await import('vue');
  return { usePresentationPreference: () => ({ active: ref(null), temporary: ref(null), available: ref(false), state: ref(''), suggestion: ref(null), key: ref('local'), recordAdoption: vi.fn() }) };
});

const saved = { proposalId: 'saved', archiveSha256: 'abc', number: 1 }, opened = { proposal: saved, archive: { projectId: 'p1' } } as never;
const result = { actual: { models: [{ modelCode: 'PV' }] } } as never, copy = { introduction: '本方案介绍光伏项目。', highlights: ['investment'] as const } as never;
beforeEach(() => localStorage.clear());

it('asks with the models only, and keeps the words to the account and the saved proposal', async () => {
  const arrange = vi.spyOn(proposalPort, 'arrange').mockResolvedValue(copy);
  await writeProposalWords('me', opened, result);
  expect(arrange).toHaveBeenCalledWith('p1', ['PV'], true);
  expect(readProposalWords('me', 'p1', saved)).toEqual(copy);
  expect(readProposalWords('you', 'p1', saved)).toBeUndefined(); expect(readProposalWords('me', 'p1', { ...saved, archiveSha256: 'later' })).toBeUndefined();
  keepProposalWords('me', 'p1', saved, undefined); expect(readProposalWords('me', 'p1', saved)).toBeUndefined();
  arrange.mockRestore();
});
it('shows on the page what the conversation wrote, and takes it away again', async () => {
  keepProposalWords('me', 'p1', saved, copy);
  const page = mount(StorageOfficialProposal, { props: { opened, result, accountId: 'me', issuerLoading: false, verifyIssuer: async () => undefined, projectCompany: { owner: '', introduction: '' } } as never });
  const drop = () => page.findAll('button').find(button => button.text() === '去掉 AI 导语');
  await flushPromises(); await drop()!.trigger('click'); await flushPromises();
  expect(readProposalWords('me', 'p1', saved)).toBeUndefined(); expect(drop()).toBeUndefined(); expect(page.text()).toContain('恢复模板原来的开头');
  page.unmount();
});
