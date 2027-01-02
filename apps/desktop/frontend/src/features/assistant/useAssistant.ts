/** Joins the assistant to the functions of the program. One desk for each sign-in; it lives on while other pages are open. */
import { computed, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue';
import { loadRegions, below, country } from '../../../../../../packages/ui-components/src/map/regions';
import { aiFailure } from '../../application/homeConversation';
import { accessTo, type AccountAccess } from '../../application/accountAccess';
import { resolveProjectAiRegion, type ProjectAiSeed } from '../../application/projectAi';
import { recordFault, stageTitles, type Due, type ProjectRecord, type RecordsPort } from '../../application/projectRecords';
import { Desk, conversationOf, mainId, type Conversation, type ProjectEvent } from '../../application/assistant/desk';
import { Memories } from '../../application/assistant/memory';
import { draftState } from '../../application/assistant/modules/calculation';
import { createRegistry } from '../../application/assistant/modules';
import { dueCard } from '../../application/assistant/modules/projects';
import { ActionFault } from '../../application/assistant/registry';
import type { Powers } from '../../application/assistant/powers';
import type { BillZipMonth } from '../../application/billZipIntake';
import { isWebEdition } from '../../application/webEdition';
import { flowsFrom, ownFlows, type Flow } from '../../application/assistant/flows';
import type { Draft, Reading } from '../../application/assistant/material';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { assistantFlows, assistantModel, assistantStore, askLibrary } from '../../infrastructure/assistantBridge';
import { proposalBasisLabel, proposalIrr, proposalName, proposalPayback, proposalPort, proposalValue, type ProposalCopy, type ProposalSummary } from '../proposals/proposalModels';
import { alarmReadings, localAlarms } from './localAlarms';
import { localSites } from './localDevices';
import { calculationPort, readCalculation } from './savedCalculation';

const proposalReading = (row: ProposalSummary, words?: string) => ({ id: row.proposalId, version: row.projectVersionId, title: proposalName(row), savedAt: row.adoptedAt, basis: proposalBasisLabel(row.basis), ...(words ? { words } : {}),
  figures: [...(row.capacities ?? []).map(item => [`${item.label}${item.unit === 'kWh' ? '电量' : '容量'}`, proposalValue(item.value, item.unit)] as const), ...(row.irr ? [['全投资收益率', proposalIrr(row)] as const] : []), ...(row.payback ? [['全投资回收期', proposalPayback(row)] as const] : [])] });
/** The same call as the button on the proposal page, for the result that is saved now. */
async function makeProposal(id: string) {
  const port = calculationPort(), opened = await port.openSummary!(id);
  try {
    const saved = opened.saved;
    if (!saved?.matchesInput) throw new ActionFault('没有和现在的资料对应的测算结果，请先重新测算。');
    const have = (await proposalPort.list(id)).find(row => row.projectVersionId === saved.projectVersionId && row.archiveSha256 === saved.archiveSha256 && row.basis === 'INVESTOR');
    return proposalReading(have ?? await proposalPort.adopt(id, { expectedDraftRevision: saved.draftRevision, projectVersionId: saved.projectVersionId, archiveSha256: saved.archiveSha256 }, 'INVESTOR'));
  } finally {
    if (opened.saved) await port.releaseSaved?.(id, opened.saved.readToken);
    await port.disposeInput?.();
  }
}
/** One project's yearly months at a time, as the server takes them; only amounts go out. */
async function recheckBills(months: readonly BillZipMonth[]) {
  const status = await invokeDesktopCommand<{ directoryEpoch: number; accountEpoch: number }>('read_desktop_ai_status'), years = [...new Set(months.map(row => row.month.slice(0, 4)))];
  for (const year of years) {
    const rows = months.filter(row => row.month.startsWith(year)).map(row => ({ month: row.month, totalKwh: row.totalKwh, bandKwh: Array.from({ length: 5 }, (_, i) => row.bandKwh?.[i] ?? null), maxDemandKw: row.maxDemandKw ?? null }));
    const { outcome } = await invokeDesktopCommand<{ outcome: string }>('review_desktop_bill_archive', { directoryEpoch: status.directoryEpoch, accountEpoch: status.accountEpoch, review: { runId: crypto.randomUUID(), months: rows } });
    if (outcome !== 'MATCHED') return false;
  }
  return true;
}
/** The place by its code, as long as the words leave no doubt. */
async function region(text: string) {
  await loadRegions();
  const provinces = below(country), cities = provinces.flatMap(row => below(row.code)), rows = [...provinces, ...cities, ...cities.flatMap(row => below(row.code))];
  const levels = { province: 'PROVINCE', city: 'CITY', county: 'COUNTY' } as const;
  const found = resolveProjectAiRegion(text, rows.map(row => ({ regionObjectId: row.code, parentRegionObjectId: row.parent, displayName: row.name, level: levels[row.level as keyof typeof levels] })) as never);
  const code = found?.countyObjectId ?? found?.cityObjectId ?? found?.provinceObjectId;
  if (!code) return null;
  const name = [found!.provinceObjectId, found!.cityObjectId, found!.countyObjectId].flatMap(id => rows.find(row => row.code === id)?.name ?? []).join('');
  return { code, name };
}

export interface AssistantHost {
  /** The sign-in that may use it, null otherwise. */ epoch: Ref<number | null>;
  access: Ref<AccountAccess | null>; /** Whose proposals they are. */ account: Ref<string | null>; records: Ref<RecordsPort | null>;
  calculations: Ref<readonly { id: string; name: string; savedAt: string | null }[]>;
  createCalculation(seed: ProjectAiSeed): Promise<string>;
  prepareCalculation: Powers['calculations']['prepare']; runCalculation: Powers['calculations']['run']; country(): string;
}
export function useAssistant(host: AssistantHost) {
  const desk = shallowRef<Desk | null>(null), known = ref<readonly ProjectRecord[]>([]), dues = ref<readonly Due[]>([]), revision = ref(0), fault = ref('');
  const may = (screen: Parameters<typeof accessTo>[1]) => accessTo(host.access.value, screen).level === 'USE';
  const explain = (reason: unknown) => reason instanceof ActionFault ? reason.message
    : /PROJECT|STAGE|TRANSFER|RECORD/u.test(String(reason)) && !/AI_/u.test(String(reason)) ? recordFault(reason) : aiFailure(reason).replace(/^AI 请求未完成，请检查连接后重试。$/u, '这一步没有完成，请检查网络后重试。');
  let timer: ReturnType<typeof setInterval> | undefined, rest: ReturnType<typeof setTimeout> | undefined;

  /** Projects, and what is due in them. Asks the server only, never a model. */
  async function refresh(own = desk.value) {
    const port = host.records.value;
    if (!own || !port || !may('library')) return;
    try {
      const all = await port('GET'), events: ProjectEvent[] = [], at = new Date().toISOString();
      if (desk.value !== own) return;
      known.value = all.projects; dues.value = all.dues ?? [];
      const active = all.projects.filter(row => !row.retiredOn);
      for (const due of all.dues ?? []) { const row = active.find(item => item.id === due.project); if (row) events.push({ project: row.id, title: row.name, key: `due:${due.id}:${due.dueOn}`, at, card: dueCard(due) }); }
      if (!isWebEdition()) for (const { record, ...event } of await localAlarms()) { const row = active.find(item => item.id === record); if (row) events.push({ ...event, project: row.id, title: row.name }); }
      await own.report(events);
      for (const row of active) { const open = own.conversation(conversationOf(row.id)); if (open && open.title !== row.name) await own.ofProject(row.id, row.name); }
    } catch { /* The list stays as it was; an action that needs the records explains itself. */ }
  }

  watch(() => host.epoch.value, epoch => {
    desk.value?.close(); desk.value = null; known.value = []; dues.value = []; clearInterval(timer); fault.value = '';
    if (epoch === null) return;
    const store = assistantStore(epoch), memories = new Memories(store, () => { revision.value++; });
    const powers: Powers = {
      records: () => host.records.value, memories, region, knowledge: (question, signal) => askLibrary(epoch, question, signal),
      calculations: { list: () => host.calculations.value, read: readCalculation, create: host.createCalculation, prepare: host.prepareCalculation, run: host.runCalculation },
      proposals: { list: async id => { const rows = await proposalPort.list(id), { readProposalWords } = await import('../proposals/proposalWords'); return rows.map(row => proposalReading(row, readProposalWords(host.account.value, id, row)?.introduction)); }, make: makeProposal,
        write: async (id, proposal) => { const { readProposalWords, stressNames, writeProposalWords } = await import('../proposals/proposalWords'), opened = await proposalPort.read(id, proposal), before = readProposalWords(host.account.value, id, opened.proposal), copy = await writeProposalWords(host.account.value, opened);
          return { words: copy.introduction, stress: copy.highlights.map(key => stressNames[key]), before: before ?? null }; },
        rewrite: async (id, proposal, before) => { const row = (await proposalPort.list(id)).find(item => item.proposalId === proposal); if (row) (await import('../proposals/proposalWords')).keepProposalWords(host.account.value, id, row, (before ?? undefined) as ProposalCopy | undefined); } },
      recheck: recheckBills, sites: localSites, alarms: alarmReadings,
      linked: id => own.conversation(id)?.calculation, link: (id, calculation) => own.link(id, calculation),
      // The same reading as on the calculation page: bills, and the hourly tables that came with them.
      bills: async (file, tell) => { const { billProblem, data } = await (await import('../../infrastructure/desktopMaterialPreview')).prepareDesktopMaterial([file.file!], tell); if (billProblem) throw new ActionFault(billProblem); return data; },
      opened: async record => { known.value = [...known.value.filter(row => row.id !== record.id), record]; return (await own.ofProject(record.id, record.name)).id; },
      titleOf: id => own.conversation(id)?.title === '主对话' ? '新能源项目' : own.conversation(id)?.title ?? '新能源项目',
      draft: async id => (await store.list<{ seed?: Draft }>('setting', `draft:${id}`))[0]?.seed,
      keepDraft: (id, seed) => seed ? store.put('setting', `draft:${id}`, 'draft', { seed }) : store.clear('setting', `draft:${id}`),
      reading: async id => (await store.list<{ reading?: Reading }>('setting', `reading:${id}`))[0]?.reading,
      keepReading: (id, reading) => reading ? store.put('setting', `reading:${id}`, 'reading', { reading }) : store.clear('setting', `reading:${id}`),
    };
    const registry = createRegistry(powers);
    let flows: readonly Flow[] = ownFlows;
    const adopt = () => assistantFlows(epoch, host.country()).then(answer => { flows = flowsFrom(answer, registry); }, () => { /* An older server, or no connection: the ones of this program. */ });
    const own: Desk = new Desk({
      store, memories, registry, flows: () => flows, model: assistantModel(epoch), client: isWebEdition() ? 'BROWSER' : 'DESKTOP', fault: explain,
      allowed: action => !action.needs || may(action.needs),
      about: async project => { const row = known.value.find(item => item.id === project); return row ? { 名称: row.name, 编号: row.code, 地址: row.place, 已开通阶段: row.stages.map(item => stageTitles.find(stage => stage.key === item.stage)?.title ?? item.stage), 已保存的测算结果: '要用功能查看', 新测算的草稿: draftState(await powers.draft(conversationOf(project))) } : null; },
    });
    desk.value = own;
    own.start().then(() => refresh(own)).catch(() => { if (desk.value === own) fault.value = '没有读到保存的对话，请重新打开软件。'; });
    void adopt();
    timer = setInterval(() => { void refresh(own); void adopt(); }, 10 * 60_000);
  }, { immediate: true });
  watch(() => host.records.value, () => void refresh());
  // A conversation that nobody continued for ten minutes is at rest.
  watch(() => desk.value?.view.busy, busy => { clearTimeout(rest); const own = desk.value; if (busy === false && own) { const id = own.view.open; rest = setTimeout(() => void own.pause(id), 10 * 60_000); } });
  onUnmounted(() => { clearInterval(timer); clearTimeout(rest); desk.value?.close(); });

  /** Every project has its conversation in the list, also before anything was said in it. */
  const conversations = computed<Conversation[]>(() => {
    const rows = desk.value?.view.conversations ?? [], have = new Set(rows.map(row => row.project));
    return [...rows, ...known.value.filter(row => !row.retiredOn && !have.has(row.id)).map(row => ({ id: conversationOf(row.id), title: row.name, project: row.id, createdAt: row.createdAt, updatedAt: row.createdAt, unread: 0, last: '', looked: 0 }))];
  });
  async function select(id: string) {
    const own = desk.value;
    if (!own) return;
    const row = conversations.value.find(item => item.id === id);
    if (row?.project && !own.conversation(id)) await own.ofProject(row.project, row.title);
    await own.select(own.conversation(id) ? id : mainId);
  }
  const stage = computed(() => { const row = known.value.find(item => item.id === desk.value?.current()?.project); return row ? row.retiredOn ? '已退役' : stageTitles.find(item => item.key === row.stages.at(-1)?.stage)?.title : undefined; });
  const projectName = (id: string) => known.value.find(row => row.id === id)?.name ?? conversations.value.find(row => row.project === id)?.title ?? '已不在档案里的项目';
  return { desk, known, dues, bills: computed(() => may('data-recognition')), conversations, select, stage, projectName, revision, refresh, fault };
}
