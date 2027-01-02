import { vi } from 'vitest';
import type { ProjectRecords } from '../projectRecords';
import { Memories } from './memory';
import type { AlarmReading, Powers, ProposalReading } from './powers';
import type { DocumentStore } from './store';

const proposal: ProposalReading = { id: 'f3', title: '方案 3', savedAt: '2026-12-30T02:00:00.000Z', basis: '资方算法', figures: [['光伏容量', '1,000.00 kW'], ['全投资收益率', '11.20 %'], ['全投资回收期', '7.30 年']] };
const alarm: AlarmReading = { id: 1, title: '2 号逆变器：设备离线', level: '重要', text: '连续 3 次通信失败', point: '有功功率', state: '告警中', stage: '待确认', started: '2027-01-02T02:10:00.000Z', ended: null };
export const row = (id: string, name: string, more = {}) => ({ id, code: `P-${id}`, name, kind: 'CI' as const, place: '广东省东莞市某路 1 号', regionCode: '441900', longitude: null, latitude: null, pvKw: 1000, windKw: 0, storageKwh: 0,
  shared: false, mine: true, canChange: true, stages: [{ stage: 'RUN' as const, openedAt: '2026-01-01', late: false }], createdAt: '2026-01-01', ...more });
export const due = { id: 'd1', project: 'one', kind: 'FILING' as const, title: '备案证', dueOn: '2027-01-20', days: 18 };

export function powersFor(store: DocumentStore, more: Partial<Powers> = {}) {
  const all = { team: null, stages: [], projects: [row('one', '一号厂房'), row('two', '二号厂房')], dues: [due] } as ProjectRecords;
  const port = vi.fn(async (method: string, _tail?: string, body?: Record<string, unknown>) => { if (method === 'POST') all.projects = [...all.projects, row('new', String(body!.name), { pvKw: body!.pvKw })]; return structuredClone(all); });
  const drafts = new Map<string, any>(), readings = new Map<string, any>(), links = new Map<string, string>();
  const powers: Powers = { records: () => port as any, calculations: { list: () => [{ id: 'c1', name: '一号厂房', savedAt: null }], create: vi.fn(async () => 'c9'), prepare: vi.fn(async () => ({ rows: [['光伏容量', '1,200 kW（推荐）'] as const] })), run: vi.fn(async () => {}),
    read: async () => ({ metrics: [['总投资', '320.00 万元'], ['全投资动态收益率', '11.2%'], ['置信出力', '未计算']], models: ['光伏'], outdated: false }) },
    proposals: { list: async () => [proposal], make: vi.fn(async () => proposal), write: vi.fn(async () => ({ words: '本方案介绍光伏项目。', stress: ['关键投资指标'], before: null })), rewrite: vi.fn(async () => {}) }, recheck: vi.fn(async () => true),
    sites: async () => [{ id: 's1', name: '一号厂区', record: 'one', state: '正在采集', good: true, devices: [{ name: '进线总表', state: '接收中', tone: 'GOOD', at: '2027-01-02T03:59:50.000Z', values: [['电网购电', '820.5 kW'], ['光伏发电', '356.2 kW']] }, { name: '2 号逆变器', state: '等待读数', at: null, values: [] }] }],
    alarms: async open => [alarm, ...(open ? [] : [{ ...alarm, id: 2, title: '进线总表：采集中断', state: '已恢复', stage: '已处理', ended: '2027-01-01T05:00:00.000Z' }])],
    linked: id => links.get(id), link: async (id, to) => { links.set(id, to); }, knowledge: async () => ({ kind: 'KNOWLEDGE', text: '知识库资料\n\n温度升高时发电会减少 10% 左右。', citations: [{ articleId: 'A', title: '温度和发电', version: 1, excerptId: 'e', section: '影响', sourceVersion: null, text: '', sources: [] }] }),
    bills: async () => ({ pdfFiles: 1, duplicates: 0, unreadablePdfs: 0, usage: {} as any, meters: [{ key: 'k', number: '1234', suffix: '1234', months: [{ month: '2026-11', totalKwh: '1000.5' }, { month: '2026-12', totalKwh: '2000' }] } as any] }),
    memories: new Memories(store), opened: async record => `p:${record.id}`, titleOf: () => '一号厂房', draft: async id => drafts.get(id), keepDraft: async (id, seed) => { drafts.set(id, seed); },
    reading: async id => readings.get(id), keepReading: async (id, reading) => { readings.set(id, reading); },
    region: async () => ({ code: '441900', name: '广东省东莞市' }), ...more };
  return { powers, port, drafts, links, readings };
}
