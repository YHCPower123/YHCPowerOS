// Projects of the signed-in browser user. This browser saves every edit at once and
// keeps the last result; the input also goes to the cloud, where another browser and
// the desktop find it. It answers the same commands as the desktop's project store.
import type { LocalProject } from './desktopBridge';
import type { CloudProjectState, ProjectFile } from './projectFiles';
import type { ProjectCalculationSelection, ProjectCouplingArchive } from '../application/projectCouplingContract';
import type { DraftContentV4 } from '../application/workingDraft';
import { sha256Data } from '../application/projectWorkflow';

type Args = Record<string, any>;
type Table = 'projects' | 'archives';

/** Named storage for one browser. `change` reads and writes in one step, also between two open pages. */
export interface ProjectTables {
  all<T>(table: Table, prefix: string): Promise<T[]>;
  get<T>(table: Table, key: string): Promise<T | undefined>;
  change<T>(table: Table, key: string, next: (value: T | undefined) => T | undefined): Promise<T | undefined>;
}
export interface CloudDraft {
  projectId: string; name: string; source: string; createdAt: string | null; revision: string;
  /** False where the package holds more than a browser may replace. */
  editable: boolean;
  draft: DraftContentV4 | null;
  attachments: { name: string; sha256: string; bytes: number }[];
}
/** The same project with only those parts of the input that the list shows. */
export type CloudSummary = Omit<CloudDraft, 'attachments'>;
export interface ProjectCloud {
  state(): Promise<CloudProjectState>;
  head(projectId: string): Promise<{ revision: string }>;
  summary(projectId: string): Promise<CloudSummary>;
  draft(projectId: string): Promise<CloudDraft>;
  save(input: { projectId: string; name: string; revision?: string; draft: DraftContentV4 }): Promise<{ revision?: string }>;
  remove(projectId: string): Promise<unknown>;
  addFiles(input: { projectId: string; name: string; revision: string; attachments: { name: string; base64: string }[] }): Promise<unknown>;
  file(projectId: string, sha256: string): Promise<ArrayBuffer>;
}
interface Row {
  projectId: string; createdAt: string; savedAt: string; name: string;
  revision: number; content: DraftContentV4; fingerprint: string;
  cloudRevision: string; waiting: boolean; desktopOnly: boolean;
  /** Only what the list shows is here; the input itself is read when the project is opened. */
  listOnly?: boolean;
}

export const unnamedProject = '未命名项目';
export const webProjectFileLimit = { count: 4, bytes: 5 * 1024 * 1024 };
const separator = '|';
const code = (error: unknown) => error instanceof Error ? error.message : String(error);
const cloudName = (content: DraftContentV4) => content.projectName.trim().slice(0, 120) || unnamedProject;
const fingerprintOf = (content: DraftContentV4) => sha256Data(content as unknown as Record<string, unknown>);

/** A new project as the desktop creates it (`empty_workspace` in project_coupling.rs). */
export function emptyProjectContent(countryCode: string, name = '', now = new Date()): DraftContentV4 {
  const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const businessMonth = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
  return { schemaVersion: 4, countryCode, objectiveText: '', projectName: name,
    geoSelection: null, touSelection: null, tariffSelection: null, retailSelection: null,
    couplingWorkspace: {
      schemaVersion: 1,
      input: {
        common: { projectType: 'COMMERCIAL_INDUSTRIAL', businessMonth, provinceObjectId: null, cityObjectId: null, countyObjectId: null,
          energyInputMode: 'ANNUAL_ENERGY', annualEnergyKwh: null, monthlyEnergyKwh: Array(12).fill(null), transformerCapacityKva: null,
          transformerSafetyRatio: '0.9', basicChargeMethod: 'CAPACITY', contractDemandKw: null, gridImportLimitKw: null, gridExportLimitKw: null,
          chargingIncludedInBaseLoad: false },
        models: [], modelInputs: {}, economicProfiles: {}, references: {},
        bill: { tariffScope: { voltageLevel: '', userCategory: '', userType: '', billingMode: '', taxIncluded: '' }, months: [], loadPolicy: null, spotNodeId: null },
        load: null, climate: null, evaluation: { operatingYears: null, discountRate: null }, commonFinance: { enabled: false, values: {} },
      },
      editor: { session: { models: {}, evaluation: [] }, economic: {}, reference: {}, pvManualCapacity: false, billMonths: [] },
      adopted: null,
    } } as unknown as DraftContentV4;
}

function listed(row: Row): LocalProject {
  const head = { projectId: row.projectId, projectKind: 'SINGLE_ENTERPRISE' as const, createdAt: row.createdAt, savedAt: row.savedAt,
    displayName: row.name, workspaceKind: 'COUPLED' as const, countryCode: row.content.countryCode, ...(row.desktopOnly ? { desktopOnly: true as const } : {}) };
  const { input, adopted } = row.content.couplingWorkspace!, { common } = input;
  const regions = adopted?.preparation?.regions ?? [];
  const region = [common.provinceObjectId, common.cityObjectId, common.countyObjectId]
    .flatMap(id => regions.find(item => item.regionObjectId === id)?.displayName ?? []).join(' / ');
  return { ...head, summary: { annualEnergyKwh: common.annualEnergyKwh, transformerKva: common.transformerCapacityKva,
    billing: common.basicChargeMethod === 'DEMAND' ? '需量计费' : '容量计费', region, hasLoad: !!input.load,
    hasBill: input.bill.months.some(month => month.totalKwh !== null), models: [...input.models] } };
}

export function createWebProjectStore({ tables, cloud, owner, uploadAfter = 3_000, uploadEvery = 20_000 }: {
  tables: ProjectTables; cloud: ProjectCloud; owner: () => string | null; uploadAfter?: number; uploadEvery?: number;
}) {
  const runs = new Map<string, { key: string; revision: number; fingerprint: string; records?: ProjectCouplingArchive['calculation']['records'] }>();
  const checked = new Map<string, number>(), uploaded = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>(), uploading = new Map<string, Promise<void>>();
  let missing = false;

  function mine() {
    const user = owner();
    if (!user) throw Error('PROJECT_SIGN_IN_REQUIRED');
    return user + separator;
  }
  const keyOf = (projectId: unknown) => {
    if (typeof projectId !== 'string' || !/^[0-9a-f-]{36}$/.test(projectId)) throw Error('PROJECT_WORKSPACE_REQUEST_INVALID');
    return mine() + projectId;
  };
  const put = async (key: string, row: Row) => { await tables.change<Row>('projects', key, () => row); return row; };
  const forget = async (key: string) => {
    clearTimeout(timers.get(key)); timers.delete(key); checked.delete(key);
    await tables.change('projects', key, () => undefined);
    await tables.change('archives', key, () => undefined);
  };
  async function rowOf(key: string) {
    const row = await tables.get<Row>('projects', key);
    if (!row) throw Error('PROJECT_NOT_FOUND');
    return row.listOnly ? received(key, row) : row;
  }

  async function received(key: string, before?: Row, listOnly = false) {
    const projectId = key.slice(key.indexOf(separator) + 1);
    const item = await (listOnly ? cloud.summary(projectId) : cloud.draft(projectId));
    const content = item.draft ?? emptyProjectContent('CN', item.name === unnamedProject ? '' : item.name);
    const now = new Date().toISOString(), fingerprint = listOnly ? '' : await fingerprintOf(content);
    const same = before && (listOnly || before.listOnly ? before.cloudRevision === item.revision : before.fingerprint === fingerprint);
    checked.set(key, Date.now());
    return put(key, { projectId: item.projectId, createdAt: item.createdAt ?? now, name: content.projectName.trim(), content, fingerprint,
      savedAt: same ? before.savedAt : now, revision: (before?.revision ?? 0) + 1,
      cloudRevision: item.revision, waiting: false, desktopOnly: !item.editable, ...(listOnly ? { listOnly } : {}) });
  }

  /** What another browser saved comes first, unless this browser still holds edits of its own. */
  async function current(key: string) {
    const row = await tables.get<Row>('projects', key);
    if (!row || row.listOnly) return received(key, row);
    if (Date.now() - (checked.get(key) ?? 0) < 60_000) return row;
    try {
      const { revision } = await cloud.head(row.projectId);
      checked.set(key, Date.now());
      if (revision !== row.cloudRevision && !row.waiting) return await received(key, row);
    } catch (error) {
      if (code(error) === 'CLOUD_PROJECT_NOT_FOUND') { await forget(key); throw Error('PROJECT_NOT_FOUND'); }
      // Without a connection the copy in this browser is what there is.
    }
    return row;
  }

  async function send(key: string) {
    if (!key.startsWith(mine())) throw Error('ACCOUNT_STALE_OPERATION');
    const row = await tables.get<Row>('projects', key);
    if (!row?.waiting) return;
    const save = (revision: string) => cloud.save({ projectId: row.projectId, name: cloudName(row.content), revision, draft: row.content });
    let answer: { revision?: string };
    try { answer = await save(row.cloudRevision); }
    catch (error) {
      if (code(error) !== 'CLOUD_PROJECT_VERSION_CHANGED') throw error;
      // Saved elsewhere meanwhile: the edits made here are the newer ones.
      answer = await save((await cloud.head(row.projectId)).revision);
    }
    const revision = answer.revision ?? (await cloud.head(row.projectId)).revision;
    uploaded.set(key, Date.now()); checked.set(key, Date.now());
    await tables.change<Row>('projects', key, now => now && { ...now, cloudRevision: revision, waiting: now.revision !== row.revision });
  }
  function upload(key: string): Promise<void> {
    clearTimeout(timers.get(key)); timers.delete(key);
    const task = (uploading.get(key) ?? Promise.resolve()).catch(() => {}).then(() => send(key));
    uploading.set(key, task);
    void task.catch(() => {}).finally(() => { if (uploading.get(key) === task) uploading.delete(key); });
    return task;
  }
  function uploadSoon(key: string, wait = Math.max(uploadAfter, (uploaded.get(key) ?? 0) + uploadEvery - Date.now())) {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      if (!key.startsWith((owner() ?? '') + separator)) { timers.delete(key); return; }
      void upload(key).catch(error => {
        if (!['CLOUD_PROJECT_NOT_FOUND', 'ACCOUNT_SESSION_REQUIRED', 'ACCOUNT_STALE_OPERATION'].includes(code(error))) uploadSoon(key, 60_000);
      });
    }, wait));
  }

  async function write(key: string, expected: number, content: DraftContentV4) {
    if (content?.schemaVersion !== 4 || !content.couplingWorkspace) throw Error('PROJECT_WORKSPACE_REQUIRED');
    // The page freezes what it saves; storage and upload need a plain copy.
    const copy = JSON.parse(JSON.stringify(content)) as DraftContentV4, fingerprint = await fingerprintOf(copy), savedAt = new Date().toISOString();
    let refused = 'PROJECT_NOT_FOUND';
    const row = await tables.change<Row>('projects', key, now => {
      refused = !now ? 'PROJECT_NOT_FOUND' : now.desktopOnly ? 'WEB_DESKTOP_ONLY' : now.revision !== expected ? 'DRAFT_REVISION_CONFLICT' : '';
      if (refused || !now) return now;
      return { ...now, content: copy, fingerprint, savedAt, name: copy.projectName.trim(), revision: expected + 1,
        waiting: now.waiting || now.fingerprint !== fingerprint };
    });
    if (refused || !row) throw Error(refused);
    if (row.waiting) uploadSoon(key);
    return row;
  }
  const files = async (key: string) => (await cloud.draft(key.slice(key.indexOf(separator) + 1))).attachments;
  const draftOf = ({ projectId, revision, savedAt, content }: Row) => ({ projectId, revision, savedAt, content });

  const commands: Record<string, (args: Args) => unknown> = {
    async create_local_project({ projectKind, publishedLoad, workspaceKind }) {
      if (projectKind !== 'SINGLE_ENTERPRISE' || workspaceKind !== 'COUPLED' || !publishedLoad) throw Error('WEB_DESKTOP_ONLY');
      // One attempt owns one id, so asking again after a lost answer finds the same project.
      const projectId = String(publishedLoad.operationId).toLowerCase(), key = keyOf(projectId);
      const known = await tables.get<Row>('projects', key);
      if (!known) {
        const content = emptyProjectContent(publishedLoad.countryCode), now = new Date().toISOString();
        const answer = await cloud.save({ projectId, name: cloudName(content), draft: content });
        if (answer.revision) {
          checked.set(key, Date.now());
          await put(key, { projectId, createdAt: now, savedAt: now, name: '', content, fingerprint: await fingerprintOf(content), revision: 1,
            cloudRevision: answer.revision, waiting: false, desktopOnly: false });
        } else await received(key);
      }
      const row = await rowOf(key);
      return { projectId, projectKind, createdAt: row.createdAt };
    },
    async list_local_projects() {
      const prefix = mine(), state = await cloud.state().catch(error => {
        if (code(error).startsWith('ACCOUNT_')) throw error;
        return null;
      });
      const rows = new Map((await tables.all<Row>('projects', prefix)).map(row => [row.projectId, row]));
      missing = !state;
      if (state) {
        const kept = new Set(state.uploadedProjectIds), heads = new Map((state.temporaryProjects ?? []).map(item => [item.projectId, item.sha256]));
        for (const id of [...rows.keys()]) if (!kept.has(id)) { await forget(prefix + id); rows.delete(id); }
        const ask = state.uploadedProjectIds.filter(id => {
          const row = rows.get(id);
          return !row || !row.waiting && heads.has(id) && heads.get(id) !== row.cloudRevision;
        });
        const next = async (): Promise<void> => {
          const id = ask.pop();
          if (!id) return;
          try { rows.set(id, await received(prefix + id, rows.get(id), true)); }
          catch (error) { if (code(error).startsWith('ACCOUNT_')) throw error; if (code(error) !== 'CLOUD_PROJECT_NOT_FOUND') missing = true; }
          return next();
        };
        await Promise.all(Array.from({ length: 6 }, next));
      }
      for (const row of rows.values()) if (row.waiting && !timers.has(prefix + row.projectId)) uploadSoon(prefix + row.projectId);
      return [...rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.projectId.localeCompare(b.projectId)).map(listed);
    },
    open_working_draft: async ({ projectId }) => draftOf(await current(keyOf(projectId))),
    save_working_draft: async ({ projectId, expectedRevision, content }) => draftOf(await write(keyOf(projectId), expectedRevision, content)),
    async open_project_coupling({ projectId, view }) {
      const key = keyOf(projectId), receipt = view === 'RECEIPT';
      if (view !== undefined && !receipt) throw Error('WEB_DESKTOP_ONLY');
      const row = receipt ? await rowOf(key) : await current(key);
      if (row.desktopOnly) throw Error('WEB_DESKTOP_ONLY');
      const saved = await tables.get<{ archive: ProjectCouplingArchive; archiveSha256: string }>('archives', key);
      // A result only counts for exactly the input it was calculated from.
      const result = saved?.archive.inputFingerprint === row.fingerprint ? saved : null;
      if (receipt) return result && { projectVersionId: result.archive.projectVersionId, draftRevision: result.archive.draftRevision,
        archiveSha256: result.archiveSha256, inputFingerprint: result.archive.inputFingerprint };
      return { draft: draftOf(row), archive: result?.archive ?? null, archiveSha256: result?.archiveSha256 ?? null };
    },
    async begin_project_coupling_run({ projectId, expectedRevision, content }) {
      const key = keyOf(projectId), row = await rowOf(key), inputFingerprint = await fingerprintOf(JSON.parse(JSON.stringify(content)));
      if (row.revision !== expectedRevision || row.fingerprint !== inputFingerprint) throw Error('DRAFT_REVISION_CONFLICT');
      for (const [token, run] of runs) if (run.key === key && !run.records) runs.delete(token);
      const token = crypto.randomUUID();
      runs.set(token, { key, revision: expectedRevision, fingerprint: inputFingerprint });
      return { token, inputFingerprint };
    },
    keep_project_run_records({ token, records }) {
      const run = runs.get(token);
      if (!run) throw Error('PROJECT_RUN_STALE');
      run.records = records;
    },
    async save_project_coupling({ projectId, expectedRevision, content, calculationReceipt }) {
      const key = keyOf(projectId);
      const receipt = calculationReceipt as { token: string; inputFingerprint: string; selection: ProjectCalculationSelection } | null;
      const run = receipt && runs.get(receipt.token);
      if (receipt && (!run?.records || run.key !== key || run.fingerprint !== receipt.inputFingerprint
        || await fingerprintOf(JSON.parse(JSON.stringify(content))) !== run.fingerprint)) throw Error('PROJECT_RUN_STALE');
      const row = await write(key, expectedRevision, content);
      const answer = { projectId, draftRevision: row.revision, projectVersionId: null as string | null, archiveSha256: null as string | null, savedAt: row.savedAt };
      if (!receipt) return answer;
      const archive = { schemaVersion: 1, projectId, projectVersionId: crypto.randomUUID(), draftRevision: row.revision, content: row.content,
        inputFingerprint: row.fingerprint, calculation: { selection: receipt.selection, records: run!.records }, createdAt: row.savedAt } as ProjectCouplingArchive;
      const archiveSha256 = await sha256Data({ projectVersionId: archive.projectVersionId, inputFingerprint: archive.inputFingerprint });
      // A browser without room for the result still has the input; the result is then calculated again next time.
      await tables.change('archives', key, () => ({ archive, archiveSha256 })).catch(() => {});
      runs.delete(receipt.token);
      return { ...answer, projectVersionId: archive.projectVersionId, archiveSha256 };
    },
    async remove_project_coupling({ projectId, expectedRevision }) {
      const key = keyOf(projectId), row = await rowOf(key);
      if (row.revision !== expectedRevision) throw Error('DRAFT_REVISION_CONFLICT');
      clearTimeout(timers.get(key)); timers.delete(key);
      await uploading.get(key)?.catch(() => {});
      await cloud.remove(projectId).catch(error => { if (code(error) !== 'CLOUD_PROJECT_NOT_FOUND') throw error; });
      await forget(key);
      return { projectId, removedAt: new Date().toISOString() };
    },
    async read_project_library_sources({ projectId, savedAt }) {
      const row = await rowOf(keyOf(projectId)), { input } = row.content.couplingWorkspace!;
      if (row.savedAt !== savedAt) return null;
      return { common: { countryCode: row.content.countryCode, businessMonth: input.common.businessMonth }, bill: input.bill, load: input.load };
    },
    list_project_attachments: ({ projectId }): Promise<ProjectFile[]> => files(keyOf(projectId)),
    async add_project_attachments({ projectId, attachments }) {
      const key = keyOf(projectId);
      if (attachments.length > webProjectFileLimit.count) throw Error(`一次最多添加 ${webProjectFileLimit.count} 个文件。`);
      if (attachments.some((file: { base64: string }) => file.base64.length > webProjectFileLimit.bytes / 3 * 4 + 4)) throw Error('网页端单个文件不超过 5 MiB，更大的资料请在桌面端添加。');
      // Files go into the same package as the input, so an edit that still waits goes first.
      await upload(key);
      const row = await rowOf(key), { revision } = await cloud.head(projectId);
      await cloud.addFiles({ projectId, name: cloudName(row.content), revision, attachments });
      const next = await cloud.head(projectId);
      await tables.change<Row>('projects', key, now => now && { ...now, cloudRevision: next.revision });
      return files(key);
    },
    async read_project_attachment({ projectId, sha256 }) { keyOf(projectId); return cloud.file(projectId, String(sha256)); },
  };
  return {
    commands,
    /** True when the last list could not show every project. */
    get incomplete() { return missing; },
    /** Sends what is not in the cloud yet, for example before the page closes. */
    flush: () => Promise.all([...timers.keys()].map(key => upload(key))),
    /** After signing out nothing of this person stays in a shared browser, except edits that never reached the cloud. */
    async leave() {
      const prefix = mine();
      for (const row of await tables.all<Row>('projects', prefix)) {
        const key = prefix + row.projectId;
        if (row.waiting) try { await upload(key); } catch { continue; }
        await forget(key);
      }
      runs.clear();
    },
  };
}

export function memoryTables(): ProjectTables {
  const values: Record<Table, Map<string, unknown>> = { projects: new Map(), archives: new Map() };
  return {
    all: async <T>(table: Table, prefix: string) => [...values[table]].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value as T),
    get: async <T>(table: Table, key: string) => values[table].get(key) as T | undefined,
    async change<T>(table: Table, key: string, next: (value: T | undefined) => T | undefined) {
      const value = next(values[table].get(key) as T | undefined);
      if (value === undefined) values[table].delete(key); else values[table].set(key, value);
      return value;
    },
  };
}

/** Browser storage. Where it is switched off, projects live in the page and the cloud only. */
export function browserTables(): ProjectTables {
  let opened: Promise<IDBDatabase | null> | undefined;
  const spare = memoryTables();
  const database = () => opened ??= new Promise<IDBDatabase | null>(resolve => {
    try {
      const request = indexedDB.open('yhcpower-web-projects', 1);
      request.onupgradeneeded = () => { for (const table of ['projects', 'archives']) request.result.createObjectStore(table); };
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); opened = undefined; };
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return {
    async all<T>(table: Table, prefix: string) {
      const db = await database();
      if (!db) return spare.all<T>(table, prefix);
      return answer(db.transaction(table).objectStore(table).getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))) as Promise<T[]>;
    },
    async get<T>(table: Table, key: string) {
      const db = await database();
      return db ? answer(db.transaction(table).objectStore(table).get(key)) as Promise<T | undefined> : spare.get<T>(table, key);
    },
    async change<T>(table: Table, key: string, next: (value: T | undefined) => T | undefined) {
      const db = await database();
      if (!db) return spare.change(table, key, next);
      const transaction = db.transaction(table, 'readwrite'), store = transaction.objectStore(table);
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = transaction.onerror = () => reject(transaction.error);
      });
      let value: T | undefined;
      const read = store.get(key);
      read.onsuccess = () => {
        value = next(read.result as T | undefined);
        if (value === undefined) store.delete(key); else if (value !== read.result) store.put(value, key);
      };
      await done;
      return value;
    },
  };
}
