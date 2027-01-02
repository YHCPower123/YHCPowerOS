/**
 * The calculation page of a project, open behind the conversation. It fills in, recommends, calculates and saves exactly as the
 * page does for the user: there is no second calculation. One project at a time.
 */
import { shallowRef } from 'vue';
import type { Draft } from '../../application/assistant/material';
import type { Sizes, Sizing } from '../../application/assistant/powers';
import { ActionFault } from '../../application/assistant/registry';
import type { BillZipConfirmation, BillZipMeter } from '../../application/billZipIntake';
import type { ModelCode } from '../../application/couplingTypes';
import type { HourlyImport } from '../../application/couplingImports';
import { firstProposalDefaults } from '../../application/firstProposalDefaults';
import type { ProjectAiSeed, ProjectAiState } from '../../application/projectAi';
import type { StorageDevice } from '../../application/storageAssessment';
import { projectProgressDisplay } from '../../application/projectProgress';

export interface CalculationPage {
  assistantState(): ProjectAiState | null; assistantMeterState(): { points: readonly unknown[] } | null;
  applyAssistantBillSettings(confirmation: BillZipConfirmation, newProject: boolean): Promise<string>;
  applyAssistantBillArchive(meter: BillZipMeter, protectRecorded: boolean, load?: HourlyImport): { error: string };
  applyAssistantMeterLoad(number: string, load: HourlyImport): Promise<unknown>;
  applyAssistantProjectSettings(seed: ProjectAiSeed, meterNumber?: string): Promise<string>;
  applyAssistantStorageInputs(input: { shift?: 'DAY'; device?: StorageDevice }): Promise<string>;
  prepareAssistantRun(): Promise<void>; prepareAssistantRecommendations(): unknown;
  assistantReview(revision: number | null, tiers?: Partial<Record<ModelCode, string>>, manual?: Partial<Record<ModelCode, string>>): boolean;
  cancelProjectWork(): void; canLeave(): Promise<boolean>;
}
export interface HostedProject { projectId: string; createdAt?: string | undefined }
export interface HostPorts { project(id: string): HostedProject | undefined; /** The project is open on a page of its own. */ shown(id: string): boolean; saved(): Promise<unknown>; /** Counts the sign-ins. */ epoch(): number }

type Tell = (text: string) => void;
const names = { PV: '光伏容量', STORAGE: '储能容量', WIND: '风电容量' } as Partial<Record<ModelCode, string>>, units = { PV: 'kW', STORAGE: 'kWh' } as const;
const limit = 15 * 60_000, quiet = 10 * 60_000, step = 150;

export function useCalculationHost(ports: HostPorts) {
  const job = shallowRef<{ project: HostedProject; epoch: number } | null>(null), page = shallowRef<CalculationPage | null>(null);
  let ready: { id: string; sizes: string; tiers: Partial<Record<ModelCode, string>>; revision: number | null; sizing: Sizing } | undefined, rest: ReturnType<typeof setTimeout> | undefined, working = 0;
  const open = (id: string) => ({ to: 'CALCULATION', project: id }) as const;
  // The button that the page names is not in a conversation. Saying "继续" does the same.
  const fault = (id: string, said: string, text = said.replace(/，?请点“更新采用参数”后重试/u, '')) => new ActionFault(`${text}${/[。！？]$/u.test(text) ? '' : '。'}`, open(id));

  function check(id: string, epoch: number, signal: AbortSignal) {
    if (signal.aborted) throw signal.reason;
    if (ports.epoch() !== epoch) throw new ActionFault('登录状态变了，这次没有继续。');
    if (job.value?.project.projectId !== id) throw fault(id, '这个项目已经在测算页面打开，请在那里继续，或者关掉页面再说一次');
  }
  async function until<T>(id: string, signal: AbortSignal, read: (state: ProjectAiState, page: CalculationPage) => T | undefined, tell?: Tell): Promise<T> {
    const epoch = job.value?.epoch ?? -1, end = Date.now() + limit;
    for (let told = ''; Date.now() < end; await new Promise(done => setTimeout(done, step))) {
      check(id, epoch, signal);
      const own = page.value, state = own?.assistantState();
      if (!own || !state) continue;
      const at = state.progress?.at(-1), text = at ? projectProgressDisplay(at).text : '';
      if (text && text !== told) tell?.(told = text);
      const value = read(state, own);
      if (value !== undefined) return value;
    }
    throw fault(id, '等了很久还没有完成。请打开测算页面查看进度');
  }
  const idle = (id: string, signal: AbortSignal, tell?: Tell) => until(id, signal, (state, own) => state.busy ? undefined : { state, own }, tell);

  /** Saves what is there and lets go of the project. */
  async function close() {
    clearTimeout(rest);
    const own = page.value;
    try { await own?.canLeave(); } catch { /* The page itself keeps and shows what it could not save. */ }
    if (page.value === own) { job.value = null; ready = undefined; }
  }
  const later = () => { clearTimeout(rest); rest = setTimeout(() => { if (!working) void close(); }, quiet); };
  async function use<T>(task: () => Promise<T>): Promise<T> { working++; clearTimeout(rest); try { return await task(); } finally { working--; later(); } }
  async function hold(id: string) {
    if (ports.shown(id)) throw fault(id, '这个项目正在测算页面打开，请在那里继续，或者关掉页面再说一次');
    if (job.value?.project.projectId === id && job.value.epoch === ports.epoch()) return;
    if (job.value) await close();
    const project = ports.project(id);
    if (!project) throw new ActionFault('没有找到这个测算项目，可能已经删除。');
    ready = undefined;
    job.value = { project, epoch: ports.epoch() };
  }

  async function fill(id: string, draft: Draft, signal: AbortSignal, tell: Tell) {
    const { material, made: _made, filled: _filled, operation: _operation, record: _record, dayShift, device, ...seed } = draft;
    const taken = (error: string) => { if (error) throw fault(id, error); };
    let { own } = await idle(id, signal, tell);
    if (material?.meter?.months.length) {
      const { meter, load } = material;
      taken(await own.applyAssistantBillSettings({ meter, ordinal: 1, year: material.businessMonth.slice(0, 4), settings: seed }, true));
      ({ own } = await idle(id, signal, tell));
      taken(own.applyAssistantBillArchive(meter, false, load).error);
    } else {
      taken(await own.applyAssistantProjectSettings(seed, material?.number));
      if (material?.load) { ({ own } = await idle(id, signal, tell)); await own.applyAssistantMeterLoad(material.number, material.load); }
    }
    // One after the other: the unit is looked up in what was read for the shift.
    if (dayShift) { ({ own } = await idle(id, signal, tell)); taken(await own.applyAssistantStorageInputs({ shift: 'DAY' })); }
    if (device) { ({ own } = await idle(id, signal, tell)); taken(await own.applyAssistantStorageInputs({ device })); }
    ({ own } = await idle(id, signal, tell));
    if (!await own.canLeave()) throw fault(id, '资料没有保存下来，请打开测算页面核对');
    // The project has its name now.
    await ports.saved();
  }

  const prepare = (id: string, draft: Draft | null, sizes: Sizes, tell: Tell, signal: AbortSignal): Promise<Sizing> => use(async () => {
    await hold(id);
    const key = JSON.stringify(sizes);
    if (!draft && ready?.id === id && ready.sizes === key && page.value?.assistantState()?.revision === ready.revision) return ready.sizing;
    ready = undefined;
    await idle(id, signal, tell);
    if ((page.value!.assistantMeterState()?.points.length ?? 1) > 1) throw fault(id, '这个测算项目有多个计量点，现在还不能在对话里一次算完。请打开测算页面测算');
    // Also when it stops half way, the project has its name by then.
    if (draft) try { await fill(id, draft, signal, tell); } catch (cause) { await Promise.resolve(ports.saved()).catch(() => undefined); throw cause; }
    await page.value!.prepareAssistantRun();
    let { state, own } = await idle(id, signal, tell);
    const sound = () => {
      if (state.failure) throw fault(id, state.failure);
      if (state.issues.length) throw fault(id, `测算还缺资料：${state.issues.join('、')}`);
      if (state.requiredPvTilt) throw fault(id, '测算还缺光伏安装倾角。请打开测算页面填写');
      if (state.requiredWindMechanism) throw fault(id, '测算还缺风电的上网电价资料。请打开测算页面填写');
    };
    sound();
    const manual = Object.fromEntries(Object.entries(sizes).map(([model, value]) => [model, { [model === 'PV' ? 'capacityKw' : 'capacityKwh']: value }]));
    // A project without one of the two has nothing to choose for it.
    const choose = () => firstProposalDefaults(state.capacityGroups ?? [], { ...Object.fromEntries((['PV', 'STORAGE'] as const)
      .filter(model => state.modelCodes && !state.modelCodes.includes(model)).map(model => [model, { capacityTier: null }])), ...manual });
    // Does nothing when every model already has its choices.
    if (!state.recommendation?.busy) void own.prepareAssistantRecommendations();
    // The page itself may be working the recommendations out already.
    ({ state, own } = await until(id, signal, (now, at) => now.busy || now.recommendation?.busy ? undefined : { state: now, own: at }, tell));
    sound();
    const tiers = choose();
    const choices = Object.fromEntries(Object.entries(tiers ?? {}).filter(([model]) => state.capacityGroups?.some(group => group.model === model)));
    if (!tiers || !state.ready) throw fault(id, state.recommendation?.message || state.status || '没有得到推荐容量，请打开测算页面核对资料');
    const groups = (state.capacityGroups ?? []).filter(group => names[group.model]), given = (model: ModelCode) => sizes[model as keyof Sizes];
    const sizing: Sizing = { rows: [
      ...groups.map(group => [names[group.model]!, given(group.model) ? `${Number(given(group.model)).toLocaleString('zh-CN')} ${units[group.model as keyof typeof units]}（您指定的）`
        : `${group.options.find(row => row.value === (choices[group.model] ?? group.selected))?.label ?? '按推荐'}（推荐）`] as const),
      ...state.defaultValues.filter(([label]) => !Object.values(names).some(name => label.includes(name!.slice(0, 2)) && label.includes('容量'))).slice(0, 6).map(([label, text]) => [label, text.replace(/^\d{5,}(?=(?:\.\d+)? kWh$)/u, whole => Number(whole).toLocaleString('zh-CN'))] as const),
    ] };
    ready = { id, sizes: key, tiers: choices, revision: state.revision, sizing };
    return sizing;
  });

  const run = (id: string, sizes: Sizes, tell: Tell, signal: AbortSignal): Promise<void> => use(async () => {
    await prepare(id, null, sizes, tell, signal);
    const { tiers, revision } = ready!, before = page.value!.assistantState()?.result?.version;
    if (!page.value!.assistantReview(revision, tiers, sizes)) throw fault(id, '没有能开始测算：资料刚刚变了，请再说一次');
    ready = undefined;
    const stop = () => page.value?.cancelProjectWork();
    signal.addEventListener('abort', stop, { once: true });
    try {
      let begun = false;
      await until(id, signal, state => {
        begun ||= state.busy || !!state.result && state.result.version !== before;
        if (!state.busy && state.failure) throw fault(id, state.failure);
        return begun && !state.busy && state.result && state.resume?.usesCurrentInput ? true : undefined;
      }, tell);
    } finally { signal.removeEventListener('abort', stop); }
    await close();
    await ports.saved();
  });
  return { job, page, prepare, run, close, owns: (id: string) => job.value?.project.projectId === id };
}
