/** Runs what was asked for, by the one set of rules, and keeps the record of it. */
import { ActionFault, Fact, misfit, type Action, type Card, type Ground, type Outcome, type Registry, type Review, type Source, type Target } from './registry';

export type StepState = 'RUNNING' | 'DONE' | 'FAILED' | 'WAITING' | 'CANCELLED' | 'REFUSED' | 'UNDONE';
/** One line of the record: who asked for what, when, and what came of it. */
export interface Step {
  id: string; action: string; title: string; source: Source; input: Record<string, unknown>;
  state: StepState; at: string; ended?: string;
  /** What is happening, or why it did not happen. */ text: string;
  cards: readonly Card[]; review?: Review; undoable?: boolean; cost?: string; open?: Target;
  /** When the person clicked. */ confirmedAt?: string;
}
/** Figures by their number, for the whole conversation. */
export type Figures = Record<string, { label: string; text: string; source: string; step: string }>;
export interface Result { step: Step; /** For the model. */ told: string; outcome?: Outcome }

const said = (data: unknown) => JSON.stringify(data) ?? '{}';
export const toldLimit = 12_000;

export class Executor {
  private readonly waiting = new Map<string, { action: Action; input: Record<string, unknown>; ground: Ground; seen: string }>();
  private readonly done = new Map<string, { action: Action; input: Record<string, unknown>; ground: Ground; outcome: Outcome }>();
  constructor(private readonly registry: Registry, private readonly rules: {
    /** Asked again before every run. */ allowed(action: Action): boolean;
    /** The step changed; it is kept with the conversation. */ changed(step: Step, ground: Ground): void;
    figures(conversation: string): Figures;
    /** The sentence for a fault that an action did not explain itself. */ fault(reason: unknown): string;
    now?(): string;
  }) {}

  private now() { return this.rules.now?.() ?? new Date().toISOString(); }
  private save(step: Step, ground: Ground, change: Partial<Step>): Step {
    Object.assign(step, change);
    this.rules.changed(step, ground);
    return step;
  }
  /** Gives every figure a number and writes it as the model is to repeat it. */
  private number(data: unknown, step: Step, ground: Ground): unknown {
    if (data instanceof Fact) {
      const figures = this.rules.figures(ground.conversation);
      const known = Object.entries(figures).find(([, row]) => row.step === step.id && row.label === data.label && row.text === data.text)?.[0];
      const id = known ?? `a${Object.keys(figures).length + 1}`;
      figures[id] = { label: data.label, text: data.text, source: data.source, step: step.id };
      return `${data.label} ${data.text}，写作 {{${id}}}`;
    }
    if (Array.isArray(data)) return data.map(item => this.number(item, step, ground));
    if (data && typeof data === 'object') return Object.fromEntries(Object.entries(data).map(([key, item]) => [key, this.number(item, step, ground)]));
    return data;
  }

  async request(id: string, given: unknown, ground: Ground): Promise<Result> {
    const action = this.registry.get(id);
    const input = given && typeof given === 'object' && !Array.isArray(given) ? given as Record<string, unknown> : {};
    const step: Step = { id: crypto.randomUUID(), action: id, title: action?.title ?? '没有这项功能', source: ground.source, input, state: 'RUNNING',
      at: this.now(), text: action?.doing ?? '', cards: [], ...(action?.cost ? { cost: action.cost } : {}) };
    const refuse = (text: string, told = text, more: Partial<Step> = {}): Result =>
      ({ step: this.save(step, ground, { state: 'REFUSED', text, ended: this.now(), ...more }), told });
    if (!action) return refuse('现在还不能代办这件事。', '没有这项功能。请告诉用户现在还不能代办。');
    if (!action.where.includes(ground.client)) return refuse('这件事要在电脑版里做。');
    if (!this.rules.allowed(action)) return refuse('您的账号还没有开通这项功能。');
    if (action.impact === 'NEVER') return refuse(`这件事需要您自己操作。${action.page!.label}`, `不能代办。请告诉用户：${action.page!.label}`, { open: action.page!.open });
    const wrong = misfit(action.input, given);
    if (wrong) return refuse('资料还不完整。', `${wrong}。请改正后再调用，或者向用户问清楚。`);
    if (action.impact === 'CONFIRM' || action.careful?.(input, ground)) {
      try {
        if (action.preparing) this.save(step, ground, { text: action.preparing });
        const review = await action.review!(input, this.telling(step, ground));
        this.waiting.set(step.id, { action, input, ground, seen: said(review) });
        return { step: this.save(step, ground, { state: 'WAITING', text: '等您确认', review }), told: '已显示确认卡片，用户还没有确认。' };
      } catch (reason) { return this.failed(step, ground, reason); }
    }
    return this.run(action, input, ground, step);
  }

  private telling(step: Step, ground: Ground): Ground { return { ...ground, tell: text => { if (step.state === 'RUNNING' && text) this.save(step, ground, { text }); } }; }
  private failed(step: Step, ground: Ground, reason: unknown): Result {
    if (ground.signal.aborted) return { step: this.save(step, ground, { state: 'CANCELLED', text: '已停止', ended: this.now() }), told: '用户停止了。' };
    const text = reason instanceof ActionFault ? reason.message : this.rules.fault(reason);
    return { step: this.save(step, ground, { state: 'FAILED', text, ended: this.now(), ...(reason instanceof ActionFault && reason.open ? { open: reason.open } : {}) }), told: `没有成功：${text}` };
  }
  private async run(action: Action, input: Record<string, unknown>, ground: Ground, step: Step): Promise<Result> {
    this.save(step, ground, { state: 'RUNNING', text: action.doing });
    try {
      const outcome = await action.run!(input, this.telling(step, ground));
      if (ground.signal.aborted && action.impact === 'READ') throw ground.signal.reason;
      if (action.undo) this.done.set(step.id, { action, input, ground, outcome });
      const told = said(this.number(outcome.data, step, ground));
      this.save(step, ground, { state: 'DONE', text: action.title, ended: this.now(), cards: outcome.cards ?? [], ...(action.undo ? { undoable: true } : {}) });
      return { step, outcome, told: told.length > toldLimit ? `${told.slice(0, toldLimit)}…（内容太多，只给出前面部分，请告诉用户缩小范围）` : told };
    } catch (reason) { return this.failed(step, ground, reason); }
  }

  /** Only the click of a person leads here. What is confirmed is what was shown; otherwise it is shown again. */
  async confirm(id: string, step: Step, signal = new AbortController().signal): Promise<Result | null> {
    const held = this.waiting.get(id);
    if (!held) { Object.assign(step, { state: 'CANCELLED', text: '这张卡片已经过期，请重新说一次要做的事。' }); return null; }
    this.waiting.delete(id);
    const { action, input } = held, ground: Ground = { ...held.ground, signal };
    if (!this.rules.allowed(action)) return { step: this.save(step, ground, { state: 'REFUSED', text: '您的账号现在没有这项功能的权限。', ended: this.now() }), told: '' };
    try {
      const review = await action.review!(input, ground);
      if (said(review) !== held.seen) {
        this.waiting.set(id, { ...held, seen: said(review) });
        return { step: this.save(step, ground, { review, text: '内容刚刚有变化，请重新核对' }), told: '' };
      }
    } catch (reason) { return this.failed(step, ground, reason); }
    this.save(step, ground, { confirmedAt: this.now() });
    return this.run(action, input, ground, step);
  }
  cancel(id: string, step: Step, text = '您取消了，没有执行') {
    const held = this.waiting.get(id);
    this.waiting.delete(id);
    Object.assign(step, { state: 'CANCELLED', text, ended: this.now() });
    if (held) this.rules.changed(step, held.ground);
  }
  holds(id: string) { return this.waiting.has(id); }
  canUndo(id: string) { return this.done.has(id); }
  async undo(id: string, step: Step): Promise<void> {
    const held = this.done.get(id);
    if (!held) throw new ActionFault('已经不能撤回了。');
    await held.action.undo!(held.input, held.outcome, held.ground);
    this.done.delete(id);
    this.save(step, held.ground, { state: 'UNDONE', text: '已撤回', undoable: false, cards: [] });
  }
  /** Another account, or the page is closed: nothing of it may still be confirmed. */
  clear() { this.waiting.clear(); this.done.clear(); }
}
