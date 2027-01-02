/** 用户记忆: what the user told us about the own way of working, and what was agreed for one project. Only ever a suggestion. */
import { ActionFault } from './registry';
import type { DocumentStore } from './store';

export interface Memory {
  id: string; layer: 'USER' | 'PROJECT'; /** The conversation of the project, for PROJECT. */ project: string | null;
  text: string; at: string; /** How it came here. */ how: 'SAID' | 'SUMMARY' | 'REPEATED';
  from: { conversation: string; title: string }; usedAt?: string; /** What it took the place of. */ before?: string;
}
const never = /密码|口令|密钥|身份证|银行卡|银行账户|开户行?|账号|https?:|www\.|\d{1,3}(?:\.\d{1,3}){3}|\d{7,}|@|(?:电话|手机|微信号?|联系方式)\s*(?:是|为|[:：])/iu;
const figure = /(?:电价|单价|电费|电量|发电|用电|收益|收入|投资|利润|回收期|收益率|碳排)[^，。；]{0,12}\d/u;
/** What would change the starting values of a calculation is asked first. */
const calculates = /默认|折现|贷款|利率|年限|衰减|倍率|效率|容量|台数|充放|循环|放电深度|电价|单价|造价|消纳|自用|排班|班次|负荷|[一二两三四]充|品牌|型号|组件|逆变器|电池|电芯|变压器|倾角|资本金|分成|折扣|补贴/u;
export const affectsCalculation = (text: string) => calculates.test(text);
/** Why something is not kept; null when it may be. */
export function unfit(text: string): string | null {
  if (!text.trim() || text.length > 120) return '要记的内容请控制在 120 个字以内。';
  if (never.test(text)) return '密码、账号、地址、证件、银行和联系方式不会记下来。';
  if (figure.test(text)) return '电价、电量、收益这类数字每次都从正式资料里读，不会记下来。';
  return null;
}
const pairs = (text: string) => { const clean = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); return new Set(Array.from({ length: Math.max(0, clean.length - 1) }, (_, i) => clean.slice(i, i + 2))); };
const shared = (one: Set<string>, other: Set<string>) => [...one].filter(item => other.has(item)).length;
export const alike = (one: string, other: string) => { const a = pairs(one), b = pairs(other), same = shared(a, b); return same ? same / (a.size + b.size - same) : 0; };
/** How an answer should look matters for every question. */
const always = /回答|说话|称呼|简短|详细|表格|格式|语气/u;

export class Memories {
  rows: Memory[] = [];
  off = false;
  constructor(private readonly store: DocumentStore, private readonly changed: () => void = () => {}) {}
  async load() {
    const [rows, setting] = await Promise.all([this.store.list<Memory>('memory', ''), this.store.list<{ off: boolean }>('setting', 'memory')]);
    this.rows = rows.sort((a, b) => b.at.localeCompare(a.at)); this.off = setting[0]?.off === true; this.changed();
  }
  async switch(off: boolean) { await this.store.put('setting', 'memory', 'memory', { off }); this.off = off; this.changed(); }
  private similar(text: string, layer: Memory['layer'], project: string | null) {
    return this.rows.find(row => row.layer === layer && row.project === project && alike(row.text, text) >= 0.55);
  }
  /** A newer saying on the same matter takes the place of the older one. */
  async add(row: Omit<Memory, 'id' | 'at'>, at = new Date().toISOString()): Promise<Memory> {
    const wrong = unfit(row.text);
    if (wrong) throw new ActionFault(wrong);
    if (this.off) throw new ActionFault('您关闭了记忆，没有记下。可以在账户的“AI 记忆”里打开。');
    const old = this.similar(row.text, row.layer, row.project);
    const next: Memory = { ...row, text: row.text.trim(), id: old?.id ?? crypto.randomUUID(), at, ...(old && old.text !== row.text.trim() ? { before: old.text } : {}) };
    await this.store.put('memory', '', next.id, next);
    this.rows = [next, ...this.rows.filter(item => item.id !== next.id)]; this.changed();
    return next;
  }
  async edit(id: string, text: string) {
    const wrong = unfit(text), row = this.rows.find(item => item.id === id);
    if (wrong) throw new ActionFault(wrong);
    if (!row) return;
    const next = { ...row, text: text.trim() };
    await this.store.put('memory', '', id, next);
    this.rows = this.rows.map(item => item.id === id ? next : item); this.changed();
  }
  async remove(id: string) { await this.store.remove('memory', '', id); this.rows = this.rows.filter(row => row.id !== id); this.changed(); }
  async clear() { await this.store.clear('memory', ''); this.rows = []; this.changed(); }
  /** Takes back the last change of one entry: gone again, or as it was before. */
  async takeBack(row: Memory) { if (row.before) { const { before, ...rest } = row; await this.store.put('memory', '', row.id, { ...rest, text: before }); await this.load(); } else await this.remove(row.id); }
  /** The few that matter for this question: those of the project first, then the user's. */
  relevant(question: string, project: string | null, most = 5): readonly Memory[] {
    if (this.off) return [];
    const asked = pairs(question);
    return this.rows.filter(row => row.layer === 'USER' || row.project === project && project !== null)
      .map((row, place) => ({ row, place, score: shared(asked, pairs(row.text)) + (row.layer === 'PROJECT' ? 1.5 : 0) + (always.test(row.text) ? 1 : 0) }))
      .filter(({ score }) => score >= 1).sort((a, b) => b.score - a.score || a.place - b.place).slice(0, most).map(({ row }) => row);
  }
}

/** A correction that the user keeps making, in the words used last. */
export interface Correction { text: string; count: number; at: string }
const correcting = /^(?:请|还是|以后|都|这次)*(?:不要|别|不用|改成|改为|换成|用|先|只|少|多|写|按)|简短|详细|用表格|不要表格/u;
/** A question is not a habit, however often it is asked. */
const asking = /[?？]|[吗呢]$|怎么|怎样|什么|多少|哪[些个里一]|为何/u;
/** Counts it; `offer` is true the third time. */
export function countCorrection(known: readonly Correction[], text: string, at: string): { list: Correction[]; offer: boolean } {
  const said = text.trim();
  if (said.length < 3 || said.length > 40 || !correcting.test(said) || asking.test(said) || unfit(said)) return { list: [...known], offer: false };
  const row = known.find(item => alike(item.text, said) >= 0.6);
  const next = { text: said, count: (row?.count ?? 0) + 1, at };
  return { list: [next, ...known.filter(item => item !== row)].slice(0, 30), offer: next.count === 3 };
}
