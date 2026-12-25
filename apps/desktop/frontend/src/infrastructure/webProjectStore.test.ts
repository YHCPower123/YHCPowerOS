import { beforeEach, expect, it, vi } from 'vitest';
import type { DraftContentV4 } from '../application/workingDraft';
import { createWebProjectStore, emptyProjectContent, memoryTables, type ProjectCloud } from './webProjectStore';

const id = '10000000-0000-4000-8000-000000000001';
const start = { projectKind: 'SINGLE_ENTERPRISE', workspaceKind: 'COUPLED', publishedLoad: { operationId: id, countryCode: 'CN' } };

/** A cloud with one revision per save, as the server counts them. */
function cloudOf(limit = 10) {
  const projects = new Map<string, { name: string; revision: string; draft: DraftContentV4 | null; editable: boolean }>();
  let revision = 0;
  const found = (projectId: string) => { const item = projects.get(projectId); if (!item) throw Error('CLOUD_PROJECT_NOT_FOUND'); return item; };
  const cloud = {
    state: vi.fn(async () => ({ limit, used: projects.size, uploadedProjectIds: [...projects.keys()],
      temporaryProjects: [...projects].map(([projectId, item]) => ({ projectId, versionId: '', sha256: item.revision, expiresAt: '', status: 'ACTIVE' as const, visualSha256: null })) })),
    head: vi.fn(async (projectId: string) => ({ revision: found(projectId).revision })),
    summary: vi.fn(async (projectId: string) => ({ projectId, source: 'H5', createdAt: '2026-12-24T00:00:00Z', ...found(projectId) })),
    draft: vi.fn(async (projectId: string) => ({ projectId, source: 'H5', createdAt: '2026-12-24T00:00:00Z', attachments: [], ...found(projectId) })),
    save: vi.fn(async ({ projectId, name, revision: expected, draft }) => {
      const saved = projects.get(projectId);
      if (!saved && projects.size >= limit) throw Error('CLOUD_PROJECT_QUOTA_REACHED');
      if (saved && saved.revision !== expected) throw Error('CLOUD_PROJECT_VERSION_CHANGED');
      projects.set(projectId, { name, draft, editable: true, revision: String(++revision) });
      return { revision: String(revision) };
    }),
    remove: vi.fn(async (projectId: string) => { found(projectId); projects.delete(projectId); }),
    addFiles: vi.fn(), file: vi.fn(),
  } satisfies ProjectCloud;
  return { cloud, projects };
}
let user: string | null, tables = memoryTables();
const browser = (cloud: ProjectCloud, storage = tables) => {
  const store = createWebProjectStore({ tables: storage, cloud, owner: () => user, uploadAfter: 0, uploadEvery: 0 });
  return { ...store, run: async <T = any>(command: string, args = {}) => await store.commands[command]!(args) as T };
};
const named = (projectName: string) => ({ ...emptyProjectContent('CN'), projectName });
beforeEach(() => { user = 'u1'; tables = memoryTables(); });

it('creates one project per attempt, counted by the cloud', async () => {
  const { cloud, projects } = cloudOf(1), { run } = browser(cloud);
  await run('create_local_project', start);
  expect(await run('create_local_project', start)).toMatchObject({ projectId: id });
  expect(cloud.save).toHaveBeenCalledTimes(1);
  expect(projects.get(id)!.name).toBe('未命名项目');
  await expect(run('create_local_project', { ...start, publishedLoad: { operationId: id.replace('1000', '2000'), countryCode: 'CN' } })).rejects.toThrow('CLOUD_PROJECT_QUOTA_REACHED');
  expect(await run('list_local_projects')).toMatchObject([{ projectId: id, displayName: '', workspaceKind: 'COUPLED' }]);
  user = null;
  await expect(run('list_local_projects')).rejects.toThrow('PROJECT_SIGN_IN_REQUIRED');
});

it('saves an edit here at once and shows it in another browser', async () => {
  const { cloud } = cloudOf(), here = browser(cloud);
  await here.run('create_local_project', start);
  await expect(here.run('save_working_draft', { projectId: id, expectedRevision: 9, content: named('x') })).rejects.toThrow('DRAFT_REVISION_CONFLICT');
  expect(await here.run('save_working_draft', { projectId: id, expectedRevision: 1, content: named('惠州项目') })).toMatchObject({ revision: 2 });
  expect(await here.run('open_working_draft', { projectId: id })).toMatchObject({ content: { projectName: '惠州项目' } });
  await here.flush();
  const there = browser(cloud, memoryTables());
  expect(await there.run('list_local_projects')).toMatchObject([{ displayName: '惠州项目' }]);
});

it('reads the input of a project when it is opened, not for the list', async () => {
  const { cloud } = cloudOf(), here = browser(cloud);
  await here.run('create_local_project', start);
  await here.run('save_working_draft', { projectId: id, expectedRevision: 1, content: named('惠州项目') });
  await here.flush();
  const there = browser(cloud, memoryTables()), listed = await there.run('list_local_projects');
  await there.run('list_local_projects');
  expect(cloud.summary).toHaveBeenCalledTimes(1);
  expect(cloud.draft).not.toHaveBeenCalled();
  const { draft } = await there.run('open_project_coupling', { projectId: id });
  expect(draft.content).toEqual(named('惠州项目'));
  expect(cloud.draft).toHaveBeenCalledTimes(1);
  // Opening is not an edit: the list stays as it was, and the first save fits.
  expect(await there.run('list_local_projects')).toEqual(listed);
  await there.run('save_working_draft', { projectId: id, expectedRevision: draft.revision, content: named('改名') });
  await there.flush();
  // Another browser sees the new version in its list and reads it when it is opened again.
  expect(await here.run('list_local_projects')).toMatchObject([{ displayName: '改名' }]);
  expect(await here.run('open_working_draft', { projectId: id })).toMatchObject({ content: { projectName: '改名' } });
  expect(cloud.draft).toHaveBeenCalledTimes(2);
});

it('keeps the edits made here when the cloud has another version', async () => {
  const { cloud, projects } = cloudOf(), here = browser(cloud), there = browser(cloud, memoryTables());
  await here.run('create_local_project', start);
  await there.run('open_working_draft', { projectId: id });
  await there.run('save_working_draft', { projectId: id, expectedRevision: 1, content: named('另一处') });
  await there.flush();
  await here.run('save_working_draft', { projectId: id, expectedRevision: 1, content: named('这里') });
  await here.flush();
  expect(projects.get(id)!.draft!.projectName).toBe('这里');
});

it('drops what the cloud cleared, and everything after signing out', async () => {
  const { cloud, projects } = cloudOf(), { run, leave } = browser(cloud);
  await run('create_local_project', start);
  await run('save_working_draft', { projectId: id, expectedRevision: 1, content: named('未上传') });
  await leave();
  expect(projects.get(id)!.draft!.projectName).toBe('未上传');
  expect(await tables.all('projects', '')).toEqual([]);
  await run('list_local_projects');
  projects.clear();
  expect(await run('list_local_projects')).toEqual([]);
});

it('keeps a result only for exactly the input it was calculated from', async () => {
  const { cloud } = cloudOf(), { run } = browser(cloud), content = named('测算');
  await run('create_local_project', start);
  await run('save_working_draft', { projectId: id, expectedRevision: 1, content });
  const binding = await run('begin_project_coupling_run', { projectId: id, expectedRevision: 2, content });
  const save = () => run('save_project_coupling', { projectId: id, expectedRevision: 2, content, calculationReceipt: { ...binding, selection: { actual: {}, baselines: {} } } });
  await expect(save()).rejects.toThrow('PROJECT_RUN_STALE');
  await run('keep_project_run_records', { token: binding.token, records: { r: 1 } });
  expect(await save()).toMatchObject({ draftRevision: 3, projectVersionId: expect.any(String) });
  const { archive } = await run('open_project_coupling', { projectId: id });
  expect(archive).toMatchObject({ draftRevision: 3, calculation: { records: { r: 1 } } });
  await run('save_working_draft', { projectId: id, expectedRevision: 3, content: named('改名') });
  expect(await run('open_project_coupling', { projectId: id })).toMatchObject({ archive: null, archiveSha256: null });
});

it('removes a project here and in the cloud', async () => {
  const { cloud, projects } = cloudOf(), { run } = browser(cloud);
  await run('create_local_project', start);
  await expect(run('remove_project_coupling', { projectId: id, expectedRevision: 5 })).rejects.toThrow('DRAFT_REVISION_CONFLICT');
  await run('remove_project_coupling', { projectId: id, expectedRevision: 1 });
  expect(projects.size).toBe(0);
  await expect(run('open_working_draft', { projectId: id })).rejects.toThrow('CLOUD_PROJECT_NOT_FOUND');
});
