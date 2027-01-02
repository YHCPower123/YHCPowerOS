import { kindNames } from '../../../../../../../packages/ui-components/src/ledger/format';
import { daysText, dueKinds, dueTitle } from '../../buildRecords';
import { sizeText, stageTitles, type Due, type ProjectRecord, type ProjectRecords } from '../../projectRecords';
import type { Powers } from '../powers';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Ground } from '../registry';
import { conversationOf } from '../desk';
import { givenBy, spokenOf } from '../given';

const stageName = (key: string) => stageTitles.find(row => row.key === key)?.title ?? key;
const stages = (row: ProjectRecord) => row.stages.map(item => stageName(item.stage)).join('、') || '还没有';
const dueKind = (due: Due) => due.kind === 'BILL' ? '电费' : dueKinds[due.kind];
export const dueCard = (due: Due): Card => ({ type: due.kind === 'BILL' ? 'BILL' : 'PROJECT', title: dueTitle(dueKind(due), due.title), status: daysText(due.days), tone: 'WARN',
  rows: [['到期日', due.dueOn]], source: '项目档案', open: { to: 'SCREEN', screen: 'library' }, openLabel: '到项目档案处理' });
export async function allRecords(powers: Powers): Promise<ProjectRecords> {
  const port = powers.records();
  if (!port) throw new ActionFault('请先登录，登录后才能查看项目。');
  const all = await port('GET');
  return { ...all, ...(all.dues ? { dues: [...all.dues].sort((a, b) => a.days - b.days) } : {}) };
}
/** Dates and days are figures like any other: the model must not write them by itself. */
const dueData = (due: Due) => { const title = dueTitle(dueKind(due), due.title); return { 事项: title, 到期日: fact(`${title}到期日`, due.dueOn, '项目档案'), 时间: fact(title, daysText(due.days), '项目档案') }; };
export function oneRecord(all: ProjectRecords, given: unknown, ground: Ground): ProjectRecord {
  const text = String(given ?? '').trim(), own = all.projects.find(row => row.id === ground.project);
  // In the conversation of a project it is this one, unless the user spoke of another.
  if (own && !spokenOf(text, ground.said)) return own;
  if (!text) {
    if (own) return own;
    throw new ActionFault('没有说明是哪个项目。');
  }
  const exact = all.projects.filter(row => row.code === text || row.id === text || row.name === text), found = exact.length ? exact : all.projects.filter(row => row.name.includes(text));
  if (found.length === 1) return found[0]!;
  throw new ActionFault(found.length ? `有 ${found.length} 个项目符合“${text}”：${found.slice(0, 5).map(row => `${row.name}（${row.code}）`).join('、')}。请说明是哪一个。` : `没有找到“${text}”这个项目。`);
}
export const projectCard = (row: ProjectRecord, dues: readonly Due[], here = false): Card => ({
  type: 'PROJECT', title: row.name, status: row.retiredOn ? '已退役' : stageName(row.stages.at(-1)?.stage ?? 'PLAN'),
  stages: stageTitles.map(item => { const opened = row.stages.find(open => open.stage === item.key); return { title: item.title, ...(opened ? { at: opened.openedAt.slice(0, 10) } : {}) }; }),
  rows: [['编号', row.code], ['类型', kindNames[row.kind]], ['地址', row.place || '未填写'], ['容量', sizeText(row) || '未填写'],
    ...(row.openOrders ? [['没做完的工单', `${row.openOrders} 张`] as const] : []), ...dues.slice(0, 3).map(due => [dueTitle(dueKind(due), due.title), daysText(due.days)] as const)],
  source: '项目档案', ...(here ? { open: { to: 'SCREEN', screen: 'library' }, openLabel: '打开项目档案' } : { open: { to: 'CONVERSATION', project: row.id }, openLabel: '进入项目对话' }),
});

const sizes = { pvKw: ['光伏容量', 'kW'], windKw: ['风电容量', 'kW'], storageKwh: ['储能容量', 'kWh'] } as const;
export type NewProject = { name: string; kind: keyof typeof kindNames; stage: ProjectRecord['stages'][number]['stage']; place?: string } & { [key in keyof typeof sizes]?: number };
const project = { type: 'string', description: '项目名称或编号；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
const openRecords = { to: 'SCREEN', screen: 'library' } as const;

async function bodyOf(powers: Powers, input: NewProject) {
  const place = input.place?.trim() ?? '', region = place ? await powers.region(place) : null;
  return { region, body: { name: input.name.trim(), kind: input.kind, place, regionCode: region?.code ?? null, longitude: null, latitude: null,
    pvKw: input.pvKw ?? 0, windKw: input.windKw ?? 0, storageKwh: input.storageKwh ?? 0, shared: false, stage: input.stage } };
}
export async function createRecord(powers: Powers, input: NewProject): Promise<ProjectRecord> {
  const port = powers.records();
  if (!port) throw new ActionFault('请先登录。');
  const before = new Set((await port('GET')).projects.map(row => row.id)), after = await port('POST', '', (await bodyOf(powers, input)).body);
  const row = after.projects.find(item => !before.has(item.id) && item.name === input.name.trim());
  if (!row) throw new ActionFault('项目可能已经建立，请到项目档案里核对，不要重复新建。');
  return row;
}
export function projectModule(powers: Powers): ActionModule {
  const body = (input: NewProject) => bodyOf(powers, input);
  const list: Action<{ words?: string; stage?: string; dueOnly?: boolean }> = {
    id: 'project_list', module: 'projects', title: '查看项目', doing: '正在查看项目档案', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'library', cost: null, card: 'LIST',
    when: '用户问有哪些项目、某个阶段有哪些项目、最近有什么要到期或要办时用', covers: ['GET /api/v2/account/projects'],
    input: { type: 'object', properties: { words: { type: 'string', description: '名称、编号或地址里的字', maxLength: 40 }, stage: { type: 'string', description: '阶段：PLAN 规划，BUILD 工程建设，RUN 运维能碳，ASSET 资产化', enum: ['PLAN', 'BUILD', 'RUN', 'ASSET'] },
      dueOnly: { type: 'boolean', description: '只看快到期或要办的' } } },
    output: { type: 'object', properties: { 共有: { type: 'string' }, 项目: { type: 'array' } } },
    async run({ words = '', stage, dueOnly }, ground) {
      // “还有什么没办完” in the conversation of a project means this project.
      if (ground.project && !/所有|全部|其他|其它|别的|各个?项目|哪些项目|几个项目|项目列表/u.test(ground.said.at(-1) ?? '') && !(words && spokenOf(words, ground.said))) return read.run!({}, ground);
      const all = await allRecords(powers), text = words.trim().toLowerCase(), dues = all.dues ?? [];
      const rows = all.projects.filter(row => !row.retiredOn && (!text || [row.name, row.code, row.place].some(value => value.toLowerCase().includes(text))) && (!stage || row.stages.some(item => item.stage === stage)) && (!dueOnly || dues.some(due => due.project === row.id)));
      const todo = dues.filter(due => rows.some(row => row.id === due.project)).sort((a, b) => a.days - b.days);
      if (dueOnly && !all.dues) throw new ActionFault('没有读到要办的事，现在不知道有没有快到期的。请到项目档案里查看。');
      if (!all.projects.length) return { data: { 项目: '项目档案里还没有项目' }, cards: [{ type: 'LIST', title: '项目', status: '还没有项目', note: '说出名称和地点就可以新建。', source: '项目档案', open: openRecords, openLabel: '打开项目档案' }] };
      if (dueOnly) return {
        data: { 要办的事: fact('要办的事', `${todo.length} 项`, '项目档案'), 项目: rows.slice(0, 20).map(row => ({ 名称: row.name, 编号: row.code, 阶段: stages(row), 到期: todo.filter(due => due.project === row.id).slice(0, 5).map(due => dueData(due)) })) },
        cards: [{ type: 'LIST', title: '要办的事', status: `${todo.length} 项`, source: '项目档案', open: openRecords, openLabel: '打开项目档案',
          items: todo.slice(0, 20).map(due => ({ title: dueTitle(dueKind(due), due.title), text: `${rows.find(row => row.id === due.project)?.name}，${due.dueOn}，${daysText(due.days)}`, open: { to: 'CONVERSATION', project: due.project } as const })) }],
      };
      return {
        data: { 共有: fact('项目数量', `${rows.length} 个`, '项目档案'), 项目: rows.slice(0, 20).map(row => ({ 名称: row.name, 编号: row.code, 类型: kindNames[row.kind], 地址: row.place, 阶段: stages(row), 容量: sizeText(row),
          到期: dues.filter(due => due.project === row.id).slice(0, 5).map(due => dueData(due)) })) },
        cards: [{ type: 'LIST', title: '项目', status: `${rows.length} 个`, source: '项目档案', open: openRecords, openLabel: '打开项目档案',
          items: rows.slice(0, 20).map(row => { const due = dues.find(item => item.project === row.id); return { title: row.name, text: due ? `${dueTitle(dueKind(due), due.title)}，${daysText(due.days)}` : [stageName(row.stages.at(-1)?.stage ?? 'PLAN'), row.place].filter(Boolean).join('，'), open: { to: 'CONVERSATION', project: row.id } as const }; }) }],
      };
    },
  };
  const read: Action<{ project?: string }> = {
    id: 'project_read', module: 'projects', title: '查看项目资料', doing: '正在查看这个项目', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'library', cost: null, card: 'PROJECT',
    when: '用户问某个项目的情况、阶段、容量、还有什么要办时用', covers: [], input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 名称: { type: 'string' } } },
    async run({ project: given }, ground) {
      const all = await allRecords(powers), row = oneRecord(all, given, ground), dues = (all.dues ?? []).filter(due => due.project === row.id);
      const size = (key: keyof typeof sizes) => row[key] ? { [sizes[key][0]]: fact(sizes[key][0], `${row[key].toLocaleString('zh-CN', { maximumFractionDigits: 3 })} ${sizes[key][1]}`, '项目档案') } : {};
      return { cards: [projectCard(row, dues, row.id === ground.project)], data: { 名称: row.name, 编号: row.code, 类型: kindNames[row.kind], 地址: row.place || '未填写', 已开通阶段: stages(row), 还没开通: stageTitles.filter(item => !row.stages.some(open => open.stage === item.key)).map(item => item.title),
        ...size('pvKw'), ...size('windKw'), ...size('storageKwh'), 没做完的工单: fact('没做完的工单', `${row.openOrders ?? 0} 张`, '项目档案'),
        到期: all.dues ? dues.map(due => dueData(due)) : '没有读到', 测算: powers.linked(conversationOf(row.id)) ? '已关联测算项目' : '还没有关联测算项目' } };
    },
  };
  const create: Action<NewProject> = {
    id: 'project_create', module: 'projects', title: '新建项目', doing: '正在建立项目档案', impact: 'CONFIRM', where: ['DESKTOP', 'BROWSER'], needs: 'library', cost: null, card: 'PROJECT',
    when: '用户要建立一个新项目时用。名称、类型和阶段要知道；做方案或测算的是 PLAN；没说名称时可以用地点加类型起名', covers: ['POST /api/v2/account/projects'],
    input: { type: 'object', required: ['name', 'kind', 'stage'], properties: { name: { type: 'string', description: '项目名称', minLength: 1, maxLength: 60 },
      kind: { type: 'string', description: `类型：${Object.entries(kindNames).map(([key, title]) => `${key} ${title}`).join('，')}`, enum: Object.keys(kindNames) },
      stage: { type: 'string', description: '现在的阶段：PLAN 规划，BUILD 工程建设，RUN 已投运，ASSET 资产化', enum: ['PLAN', 'BUILD', 'RUN', 'ASSET'] }, place: { type: 'string', description: '地址，写出省市区县', maxLength: 80 },
      pvKw: { type: 'number', description: '光伏容量，单位 kW', minimum: 0, maximum: 9999999 }, windKw: { type: 'number', description: '风电容量，单位 kW', minimum: 0, maximum: 9999999 }, storageKwh: { type: 'number', description: '储能容量，单位 kWh', minimum: 0, maximum: 9999999 } } },
    output: { type: 'object', properties: { 编号: { type: 'string' } } },
    async review(input, ground) {
      for (const key of Object.keys(sizes) as (keyof typeof sizes)[]) if (input[key] && !givenBy(input[key]!, ground.said)) throw new ActionFault(`${sizes[key][0]}没有依据，用户没有说过这个数。请不要填写，或者向用户问清楚。`);
      const { region } = await body(input), same = (await allRecords(powers)).projects.filter(row => row.name === input.name.trim()).length;
      return { title: '新建项目', button: '确认新建', changes: [{ label: '项目名称', to: input.name.trim() }, { label: '类型', to: kindNames[input.kind] }, { label: '阶段', to: stageName(input.stage) },
        { label: '地址', to: input.place?.trim() || '未填写' }, { label: '地区', to: region?.name ?? '没有认出，以后可以在项目档案里选' },
        ...(Object.keys(sizes) as (keyof typeof sizes)[]).filter(key => input[key]).map(key => ({ label: sizes[key][0], to: `${input[key]} ${sizes[key][1]}` }))],
      note: same ? '已经有同名的项目，请确认不是重复建立。' : '只有您自己能看到。要共享给团队，可以以后在项目档案里设置。' };
    },
    async run(input) {
      const row = await createRecord(powers, input);
      return { cards: [projectCard(row, [])], data: { 编号: row.code }, goTo: await powers.opened(row) };
    },
  };
  const never = (id: string, title: string, when: string, label: string, words: RegExp, covers: readonly string[]): Action => ({
    id, module: 'projects', title, doing: '', when, impact: 'NEVER', where: ['DESKTOP', 'BROWSER'], needs: 'library', cost: null, card: 'NOTICE', covers,
    input: { type: 'object', properties: { project } }, output: { type: 'object' }, page: { label, open: openRecords, words, not: /记忆|对话|记录|这句|这条|文件|附件|卡片|草稿|设备|逆变器|储能柜|电表|充电桩/u } });
  return { module: 'projects', title: '项目档案', actions: [list, read, create,
    never('project_transfer', '转让或接收项目', '用户要把项目转给别人、接收别人的项目或撤回转让时用', '请在项目档案里找到这个项目，点“转让”。接收别人的项目，点“接收项目”。', /转让|转给|过户|移交/u,
      ['POST /api/v2/account/projects/{project}/transfer', 'DELETE /api/v2/account/projects/{project}/transfer', 'POST /api/v2/account/projects/transfer/look', 'POST /api/v2/account/projects/transfer/accept']),
    never('project_retire', '项目退役或重新启用', '用户要让项目退役、停用、删除或重新启用时用', '请在项目档案里找到这个项目，点“退役”。', /删除|删掉|删了|退役|停用|不要了/u, ['PUT /api/v2/account/projects/{project}/retired', 'DELETE /api/v2/account/projects/{project}/retired'])],
  notForAi: { 'PUT /api/v2/account/projects/{project}': '修改会整份覆盖档案，第 2 步再接入，现在在项目档案里修改', 'POST /api/v2/account/projects/{project}/stages': '开通阶段和工程、运维页面一起接入，现在在项目档案里开通' } };
}
