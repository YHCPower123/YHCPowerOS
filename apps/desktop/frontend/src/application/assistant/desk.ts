/** The conversations: one main conversation and one for every project, what was said in them, and the turn that is running. */
import { reactive } from 'vue';
import { answerText, mendDues, numbersIn } from './answer';
import { Executor, type Figures, type Step } from './executor';
import { begun, goesOn, placeOf, type Flow, type FlowRun } from './flows';
import { Memories, affectsCalculation, countCorrection, unfit, type Correction } from './memory';
import type { Action, Attachment, Card, Client, Ground, Registry, Schema, Source } from './registry';
import type { DocumentStore } from './store';

export const mainId = 'main';
export const conversationOf = (project: string) => `p:${project}`;
export interface Conversation {
  id: string; title: string; project: string | null; createdAt: string; updatedAt: string; unread: number; last: string;
  /** The own calculation project that belongs to it, chosen by the user or made from here. */ calculation?: string;
  /** How many messages of the user were already looked through for habits. */ looked: number;
  /** The flow that is being worked through here. */ flow?: FlowRun;
  /** What the program already reported here; not told again after the conversation was cleared. */ told?: string[];
}
interface Base { id: string; at: string }
export interface UserEntry extends Base { kind: 'USER'; text: string; source: Source; files?: readonly { id: string; name: string; size: number }[] }
export interface AnswerEntry extends Base {
  kind: 'ANSWER'; text: string; state: 'RUNNING' | 'DONE' | 'STOPPED' | 'FAILED'; fault?: string; retry?: boolean; ended?: string;
  steps: Step[]; figures: Figures; /** Numbers in the text that the user or an action gave. */ known: string[];
  habits: Record<string, { id: string; text: string; at: string }>; until?: number;
}
export interface EventEntry extends Base { kind: 'EVENT'; key: string; card: Card }
export type Entry = UserEntry | AnswerEntry | EventEntry;

export interface StepMessage { role: 'user' | 'assistant' | 'tool'; content?: string; calls?: readonly { id: string; name: string; arguments: string }[]; callId?: string }
export interface StepRequest { context: Record<string, unknown>; messages: readonly StepMessage[]; tools: readonly { name: string; description: string; parameters: Schema }[] }
export interface StepReply { text: string; calls: readonly { id: string; name: string; arguments: string }[]; sourcePointsLow?: boolean }
export interface ModelPort {
  ask(request: StepRequest, heard: (text: string) => void, signal: AbortSignal): Promise<StepReply>;
  /** Free of charge for the user; finds habits in what the user said. */
  remember(request: { said: readonly string[]; known: readonly string[]; project: boolean }): Promise<readonly { layer: 'USER' | 'PROJECT'; text: string }[]>;
}
export interface DeskOptions {
  store: DocumentStore; registry: Registry; model: ModelPort; client: Client; memories: Memories;
  allowed(action: Action): boolean; fault(reason: unknown): string;
  /** What the model is told about the project of a conversation. */ about(project: string): Promise<Record<string, unknown> | null>;
  /** 办事流程 in force; read each time, as the admin may change them. */ flows?(): readonly Flow[];
  now?(): string;
}
export interface ProjectEvent { project: string; title: string; key: string; at: string; card: Card }

const pleaseCheck = '请核对下面的内容。您点确认以后才会执行。';
const goOnWords = '说“继续”就从这里接着办。';
const mostSteps = 6, historyTurns = 8, historyLetters = 16_000;
/** The model says itself that it has no such data. */
const cannotSee = /查不到|看不到|读不到|无法|不能|没有.{0,12}(?:数据|功能|显示)/u;
/** Speaks of a card that waits for the user's click. */
const speaksOfCard = /确认卡片|(?:核对|确认)(?:后|以后|之后).{0,12}(?:开始|执行|生成|新建|保存)|请.{0,4}(?:核对|点).{0,8}确认/u;
/** Amounts of energy and power, as people write them. */
const amounts = /\d[\d,.]*\s*[十百千万亿]*\s*(?:度|千瓦|兆瓦|千伏安|kwh|mwh|kw|mw|kva|mva)/iu;
const takeFirst = '用户这句话里说了新的数量，还没有记下来，这一步没有执行。请先用对应的功能，把用户说的数量填进去。';
const notTaken = '您说的数量还没有用到测算里，所以没有往下办。请再说一次是什么改成多少，例如“年用电量改成 110 万度”。';

export class Desk {
  readonly view = reactive({
    conversations: [] as Conversation[], open: mainId, entries: [] as Entry[], ready: false, busy: false, fault: '', pointsLow: false,
  });
  readonly executor: Executor;
  private running: AbortController | null = null;
  private readonly figures = new Map<string, Figures>();
  private readonly entries = new Map<string, Entry[]>();
  private readonly grounds = new Map<string, AnswerEntry>();
  private alive = true;
  private going: Promise<unknown> = Promise.resolve();
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DeskOptions) {
    this.executor = new Executor(options.registry, {
      allowed: options.allowed, fault: options.fault, now: () => this.now(),
      figures: id => this.figures.get(id) ?? this.figures.set(id, {}).get(id)!,
      changed: (step, ground) => this.stepped(step, ground.conversation),
    });
  }
  private now() { return this.options.now?.() ?? new Date().toISOString(); }
  get memories() { return this.options.memories; }
  current() { return this.view.conversations.find(row => row.id === this.view.open)!; }
  conversation(id: string) { return this.view.conversations.find(row => row.id === id); }
  /** Writes go one after the other, so that a later state is never overtaken by an earlier one. */
  private write(task: () => Promise<void>) {
    const own = this.writing.then(() => this.alive ? task() : undefined).catch(() => { this.view.fault = '这台电脑没有存下最新的对话，请检查磁盘空间。'; });
    this.writing = own; return own;
  }
  settled() { return this.writing; }
  private keep(entry: Entry, conversation: string) { const copy = JSON.parse(JSON.stringify(entry)) as Entry; return this.write(() => this.options.store.put('entry', conversation, entry.id, copy)); }
  private async change(id: string, next: Partial<Conversation>) {
    const row = this.conversation(id);
    if (!row) return;
    Object.assign(row, next);
    const copy = { ...row };
    await this.write(() => this.options.store.put('conversation', '', id, copy));
  }
  async link(id: string, calculation: string | undefined) {
    const row = this.conversation(id);
    if (!row) return;
    if (calculation) await this.change(id, { calculation }); else { delete row.calculation; await this.change(id, {}); }
  }

  async start() {
    const [rows] = await Promise.all([this.options.store.list<Conversation>('conversation', ''), this.memories.load()]);
    if (!this.alive) return;
    this.view.conversations = rows.some(row => row.id === mainId) ? rows : [{ id: mainId, title: '主对话', project: null, createdAt: this.now(), updatedAt: this.now(), unread: 0, last: '', looked: 0 }, ...rows];
    await this.select(mainId);
    this.view.ready = true;
  }
  private async load(id: string): Promise<Entry[]> {
    const known = this.entries.get(id);
    if (known) return known;
    const rows = await this.options.store.list<Entry>('entry', id);
    const again = this.entries.get(id);
    if (again) return again;
    for (const row of rows) if (row.kind === 'ANSWER') {
      // The program was closed in between. What had not run does not run later by itself.
      if (row.state === 'RUNNING') Object.assign(row, { state: 'STOPPED', ended: row.at });
      for (const step of row.steps) if (step.state === 'RUNNING' || step.state === 'WAITING') Object.assign(step, { state: 'CANCELLED', text: '程序关闭过，没有执行。需要时请再说一次。' });
      if (row.until && row.until * 1000 < Date.now()) Object.assign(row, { text: '这篇会员资料的阅读时间已过，请重新提问查看。', steps: row.steps.map(step => ({ ...step, cards: [] })), until: undefined }), void this.keep(row, id);
    }
    const live = reactive(rows) as Entry[];
    this.figures.set(id, Object.assign({}, ...rows.flatMap(row => row.kind === 'ANSWER' ? [row.figures] : [])));
    this.entries.set(id, live);
    return live;
  }
  async select(id: string) {
    if (id !== this.view.open) void this.pause(this.view.open);
    if (!this.conversation(id)) return;
    this.view.open = id;
    const rows = await this.load(id);
    if (this.view.open !== id) return;
    this.view.entries = rows;
    if (this.conversation(id)!.unread) await this.change(id, { unread: 0 });
  }
  /** The conversation of a project; made when it is opened or something happens in the project. */
  async ofProject(project: string, title: string): Promise<Conversation> {
    const id = conversationOf(project), known = this.conversation(id);
    if (known) { if (known.title !== title) await this.change(id, { title }); return known; }
    this.view.conversations.push({ id, title, project, createdAt: this.now(), updatedAt: this.now(), unread: 0, last: '', looked: 0 });
    await this.change(id, {});
    return this.conversation(id)!;
  }
  private async add(entry: Entry, conversation: string, last: string) {
    const rows = await this.load(conversation);
    rows.push(entry);
    void this.keep(entry, conversation);
    await this.change(conversation, { updatedAt: entry.at, last: last.slice(0, 60), ...(conversation === this.view.open ? {} : { unread: this.conversation(conversation)!.unread + 1 }) });
    return rows.at(-1)!;
  }

  private stepped(step: Step, conversation: string) {
    const entry = this.grounds.get(step.id) ?? this.entries.get(conversation)?.slice().reverse().find((row): row is AnswerEntry => row.kind === 'ANSWER' && (row.state === 'RUNNING' || row.steps.some(item => item.id === step.id)));
    if (!entry) return;
    this.grounds.set(step.id, entry);
    // The sentence that asked for the click has done its work.
    if (entry.text.endsWith(pleaseCheck) && step.review && step.state !== 'WAITING' && step.state !== 'RUNNING') entry.text = `${entry.text.slice(0, -pleaseCheck.length)}${step.state === 'DONE' ? `已完成：${step.review.title}。` : ''}`.trim();
    if (step.review && step.state !== 'WAITING' && step.state !== 'RUNNING' && this.conversation(conversation)?.last === pleaseCheck) {
      void this.change(conversation, { last: step.state === 'DONE' ? `已完成：${step.review.title}` : `没有执行：${step.review.title}` });
    }
    const copy = { ...step }, at = entry.steps.findIndex(row => row.id === step.id);
    if (at < 0) entry.steps.push(copy); else entry.steps[at] = copy;
    const all = this.figures.get(conversation) ?? {};
    for (const [id, row] of Object.entries(all)) if (row.step === step.id) entry.figures[id] = row;
    void this.keep(entry, conversation);
  }
  private blank(): AnswerEntry { return { kind: 'ANSWER', id: crypto.randomUUID(), at: this.now(), text: '', state: 'RUNNING', steps: [], figures: {}, known: [], habits: {} }; }
  private ground(conversation: Conversation, source: Source, files: readonly Attachment[], signal: AbortSignal): Ground {
    const flow = conversation.flow?.state === 'ON' ? this.flowOf(conversation)?.flow.steps.map(step => step.action) : undefined;
    return { ...(flow ? { flow } : {}), client: this.options.client, source, project: conversation.project, conversation: conversation.id, files, signal, tell: () => {},
      said: (this.entries.get(conversation.id) ?? []).flatMap(row => row.kind === 'USER' ? [row.text] : []) };
  }

  /** One turn, whoever asks. The same way for the keyboard, the phone and an outside tool. */
  async send(text: string, files: readonly Attachment[] = [], source: Source = 'PC', id = this.view.open): Promise<void> {
    const said = text.trim() || (files.length ? '请识别这些电费单。' : ''), conversation = this.conversation(id);
    if (!said || this.view.busy || !conversation) return;
    this.view.busy = true; this.view.fault = '';
    const own = this.running = new AbortController();
    try {
      await this.add({ kind: 'USER', id: crypto.randomUUID(), at: this.now(), text: said, source, ...(files.length ? { files: files.map(({ id: key, name, size }) => ({ id: key, name, size })) } : {}) }, id, said);
      const flows = this.flows(), run = conversation.flow, flow = flows.find(row => row.key === run?.key);
      if (flow && run!.state !== 'ENDED' && goesOn(said) && !files.length) await this.proceed(conversation, source, own);
      else {
        const first = begun(flows, said);
        if (first) await this.mark(conversation, { key: first.key, state: 'ON', at: 0 });
        await this.turn(conversation, said, files, source, own);
      }
      await this.repeated(said, conversation);
    } finally { if (this.running === own) { this.running = null; this.view.busy = false; } }
  }
  /** Asks the last question again; the failed answer goes. Files are not kept, so a question with files is sent anew. */
  async retry() {
    const conversation = this.current(), rows = this.view.entries, last = rows.at(-1), asked = rows.at(-2);
    if (this.view.busy || last?.kind !== 'ANSWER' || !last.retry || asked?.kind !== 'USER') return;
    this.view.busy = true;
    const own = this.running = new AbortController();
    try {
      rows.pop();
      void this.write(() => this.options.store.remove('entry', conversation.id, last.id));
      await this.turn(conversation, asked.text, [], asked.source, own);
    } finally { if (this.running === own) { this.running = null; this.view.busy = false; } }
  }
  private flows() { return this.options.flows?.() ?? []; }
  /** The flow of a conversation, as it is offered now. */
  flowOf(conversation: Conversation | undefined): { flow: Flow; run: FlowRun } | undefined {
    const run = conversation?.flow, flow = this.flows().find(row => row.key === run?.key);
    return run && flow ? { flow, run } : undefined;
  }
  private async mark(conversation: Conversation, flow: FlowRun) { await this.change(conversation.id, { flow }); }
  async stopFlow(id = this.view.open) {
    const run = this.conversation(id)?.flow;
    if (run?.state !== 'ON') return;
    await this.mark(this.conversation(id)!, { ...run, state: 'STOPPED', note: `您停下了。${goOnWords}` });
    if (id === this.view.open) this.stop();
  }
  /** Goes on with the flow without asking the model what was meant. */
  private async proceed(conversation: Conversation, source: Source, control: AbortController) {
    const entry = await this.add(this.blank(), conversation.id, '') as AnswerEntry;
    await this.mark(conversation, { ...conversation.flow!, state: 'ON' });
    try {
      const { text, told } = await this.advance(conversation, entry, source, [], control.signal);
      Object.assign(entry, { state: 'DONE', text, known: [...numbersIn([text])].filter(value => numbersIn(told).has(value)) });
    } catch (reason) { Object.assign(entry, control.signal.aborted ? { state: 'STOPPED' } : { state: 'FAILED', text: '', fault: this.options.fault(reason) }); }
    entry.ended = this.now();
    await this.keep(entry, conversation.id);
    await this.change(conversation.id, { last: (answerText(entry.text, entry.figures).split('\n')[0] || entry.steps.at(-1)?.text || '').slice(0, 60) });
  }
  /**
   * Does what the flow can do now, step by step, until a person is needed: a click, something only they know, or a fault.
   * Where it stands comes from the data, so nothing is done twice and a change is taken up at the right place.
   */
  private async advance(conversation: Conversation, entry: AnswerEntry, source: Source, files: readonly Attachment[], signal: AbortSignal, lead = ''): Promise<{ text: string; told: string[] }> {
    const texts = lead ? [lead] : [], told: string[] = [], tried = new Set<string>();
    const answer = () => ({ text: texts.filter(Boolean).join('\n\n'), told });
    for (;;) {
      if (signal.aborted) throw signal.reason;
      const found = this.flowOf(conversation);
      if (!found || found.run.state !== 'ON') return answer();
      const { flow } = found, ground = this.ground(conversation, source, files, signal);
      let where: Awaited<ReturnType<typeof placeOf>>;
      try { where = await placeOf(flow, found.run, this.options.registry, ground); }
      // What was already done and said stays, whatever became of the next step.
      catch (reason) { if (signal.aborted || !texts.some(Boolean)) throw reason; texts.push(`下一步没有办成：${this.options.fault(reason)}${goOnWords}`); return answer(); }
      const { place, skipped } = where;
      const { missing: _missing, note: _note, ...rest } = conversation.flow!, did = (row: Step) => row.state === 'DONE' || row.state === 'UNDONE';
      // What was done here is done, also when its material went on into the next step.
      const done = new Set((this.entries.get(conversation.id) ?? []).flatMap(row => row.kind === 'ANSWER' ? row.steps.filter(did).map(item => item.action) : [])), run: FlowRun = { ...rest, skipped: skipped.filter(at => !done.has(flow.steps[at]!.action) && (rest.skipped?.includes(at) ?? true)) };
      if (!place) { await this.mark(conversation, { ...run, state: 'ENDED', at: flow.steps.length }); if (!texts.length) texts.push(`“${flow.name}”已经办完。`); return answer(); }
      const { at, step, action, standing } = place, stay = async (text: string, more: Partial<FlowRun>) => { await this.mark(conversation, { ...run, at, ...more }); texts.push(text); return answer(); };
      if (!action.where.includes(ground.client) || !this.options.allowed(action)) return stay(`下一步是“${step.title}”。${action.where.includes(ground.client) ? '您的账号还没有开通这项功能。' : '这一步要在电脑版里做。'}`, { note: '现在不能办这一步' });
      if (standing.state === 'ASK') return stay([(step.ask || `下一步是“${step.title}”，还缺下面的资料。`) + this.also(standing.also, ground), '', ...standing.missing.map(row => `- ${row}`)].join('\n'), { missing: standing.missing });
      const input = standing.state === 'READY' ? standing.input ?? {} : {}, once = `${action.id}:${JSON.stringify(input)}`;
      // Done, and still to be done: something does not fit. It is not tried for ever.
      if (tried.has(once)) return stay(`“${step.title}”做过以后还是没有完成。${goOnWords}`, { note: '这一步没有完成' });
      tried.add(once);
      await this.mark(conversation, { ...run, at });
      // A card that was shown before for the same step gives way to the new one.
      for (const row of this.entries.get(conversation.id) ?? []) if (row.kind === 'ANSWER') for (const old of row.steps) if (old.action === action.id && old.state === 'WAITING') this.withdraw(old.id, '已换成下面新的卡片');
      entry.text = texts.join('\n\n');
      const result = await this.executor.request(action.id, input, ground);
      told.push(result.told);
      if (signal.aborted) throw signal.reason;
      if (result.step.state === 'WAITING') return stay(pleaseCheck, {});
      if (result.step.state !== 'DONE' && action.optional && standing.state === 'READY' && standing.stamp) {
        texts.push(`“${step.title}”这次没有完成：${result.step.text}${/[。！？]$/u.test(result.step.text) ? '' : '。'}不影响其他内容，以后可以再让我做。`);
        await this.mark(conversation, { ...conversation.flow!, told: { ...conversation.flow!.told, [action.id]: standing.stamp } });
        continue;
      }
      if (result.step.state !== 'DONE') return stay(`${result.step.text}${/[。！？]$/u.test(result.step.text) ? '' : '。'}处理好以后，${goOnWords}`, { note: '这一步没有完成' });
      if (action.explained && standing.state === 'READY' && standing.stamp) {
        texts.push(await this.explain(conversation, entry, flow, step, result.told, signal, texts.join('\n\n')));
        await this.mark(conversation, { ...conversation.flow!, told: { ...conversation.flow!.told, [action.id]: standing.stamp } });
      }
    }
  }
  /** The model says in words what the program has read. Without it the card still stands, so a fault here stops nothing. */
  private async explain(conversation: Conversation, entry: AnswerEntry, flow: Flow, step: Flow['steps'][number], read: string, signal: AbortSignal, before: string): Promise<string> {
    const call = { id: 'flow_read', name: step.action, arguments: '{}' }, lead = before ? `${before}\n\n` : '';
    try {
      const reply = await this.options.model.ask({ context: { 今天: this.today(), 对话: conversation.project ? '项目对话' : '主对话', 流程: { 名称: flow.name, 这一步: step.title, 要求: step.ask } }, tools: [],
        messages: [{ role: 'user', content: `“${flow.name}”办到了“${step.title}”。请按流程里的要求，只用读到的资料来写。` }, { role: 'assistant', calls: [call] }, { role: 'tool', callId: call.id, content: read }] },
      part => { if (!signal.aborted) { if (!entry.text.startsWith(lead)) entry.text = lead; entry.text += part; } }, signal);
      if (reply.sourcePointsLow) this.view.pointsLow = true;
      const lost = [...reply.text.matchAll(/\{\{(a\d+)\}\}/gu)].some(found => !entry.figures[found[1]!]);
      if (reply.text.trim() && !reply.calls.length && !lost) return mendDues(reply.text, entry.figures).text;
    } catch (reason) { if (signal.aborted) throw reason; }
    return '结果已经读出，见上面的卡片。这次没有写出文字说明，您可以直接问我。';
  }
  private today() { return new Date(+new Date(this.now()) + 8 * 3_600_000).toISOString().slice(0, 10); }
  /** For those who wait until nothing goes on any more. */
  async rested() { for (let last; last !== this.going;) { last = this.going; await last; } await this.settled(); }
  stop() { this.running?.abort(new DOMException('stopped', 'AbortError')); }

  private history(conversation: string): { messages: StepMessage[]; figures: string[]; texts: string[] } {
    const rows = (this.entries.get(conversation) ?? []).filter(row => row.kind !== 'EVENT').slice(0, -2), messages: StepMessage[] = [], figures: string[] = [], texts: string[] = [];
    let room = historyLetters;
    for (const row of rows.slice(-historyTurns * 2).reverse()) {
      const notes = row.kind === 'ANSWER' ? row.steps.filter(step => step.review).map(step => `（确认卡片“${step.title}”：${step.state === 'DONE' ? '用户已确认，已完成' : step.text}）`) : [];
      // With the numbers still in it, the model copies an earlier answer, and nothing stands behind them any more.
      const content = [row.kind === 'ANSWER' ? answerText(row.text, row.figures) : row.text, ...notes].join('\n').trim();
      if (!content) continue;
      room -= content.length;
      if (room < 0) break;
      messages.unshift({ role: row.kind === 'USER' ? 'user' : 'assistant', content });
      if (row.kind === 'ANSWER') { for (const [id, item] of Object.entries(row.figures)) if (row.text.includes(`{{${id}}}`)) figures.push(item.text); texts.push(...row.known); } else texts.push(row.text);
    }
    while (messages[0]?.role === 'assistant') messages.shift();
    return { messages, figures, texts };
  }

  private onlySpoke(text: string, entry: AnswerEntry) { return speaksOfCard.test(text) && !entry.steps.some(step => step.review); }
  /** An answer out of memory: the figures may have changed since, or were never read. It is sent back once. */
  private unread(text: string, entry: AnswerEntry, before: readonly string[], said: string, files: readonly Attachment[]): string {
    if (files.length && !entry.steps.length) return '用户这次添加了附件，还没有读取。请先用对应的功能读取附件，再回答。';
    if (this.onlySpoke(text, entry)) return '现在没有确认卡片，因为没有调用功能。用户要办的事有对应的功能时，请直接调用，程序会显示卡片；没有就说明不能代办。';
    const lost = [...text.matchAll(/\{\{(a\d+)\}\}/gu)].some(found => !entry.figures[found[1]!]);
    const old = !entry.steps.length && before.some(value => /\d/u.test(value) && text.includes(value) && !said.includes(value));
    return lost || old ? '回答里的数字这次没有读取。请先用功能重新读取，再用新的编号写回答；读不到就直接说没有。' : '';
  }

  /** Facts that the user asks for and that were not read in this turn. What the library explained needs no reading. */
  private async unasked(said: string, entry: AnswerEntry, project: string | null): Promise<Action | undefined> {
    const { registry } = this.options, action = registry.factsFor(said);
    if (!action || entry.steps.some(step => step.action === 'knowledge_ask' || registry.get(step.action)?.module === action.module)) return undefined;
    return !action.facts!.ofProject || project || await action.named?.(said) ? action : undefined;
  }

  private async turn(conversation: Conversation, said: string, files: readonly Attachment[], source: Source, control: AbortController) {
    const { signal } = control, { id } = conversation, entry = await this.add(this.blank(), id, said) as AnswerEntry;
    const habits = this.memories.relevant(said, conversation.project);
    habits.forEach((row, i) => { entry.habits[`m${i + 1}`] = { id: row.id, text: row.text, at: row.at }; });
    /** Whether this turn has to do with the flow: it began it, or one of its steps was done in it. */
    const began = conversation.flow?.state === 'ON' && !!begun(this.flows(), said);
    const inFlow = (step: Step) => !!this.flowOf(conversation)?.flow.steps.some(row => row.action === step.action);
    /** An amount that the user gives for the calculation has to be taken up before anything goes on: never with the old one. */
    const amount = () => conversation.flow?.state === 'ON' && !taken && !/[?？]/u.test(said) && amounts.test(said);
    let taken = false, pressed = false;
    const before = this.history(id), messages: StepMessage[] = [...before.messages, { role: 'user', content: said }];
    const finish = async (change: Partial<AnswerEntry>, known: readonly string[] = [], wrong: readonly string[] = []) => {
      const have = numbersIn([...before.texts, ...before.figures, said, ...known]);
      if (change.state === 'DONE' && amount()) change = { ...change, text: [change.text, notTaken].filter(Boolean).join('\n\n') };
      else if (change.state === 'DONE' && conversation.flow?.state === 'ON' && (began || entry.steps.some(step => inFlow(step) && (step.state === 'DONE' || step.state === 'WAITING')))) {
        const waiting = entry.steps.find(step => step.state === 'WAITING');
        if (waiting) { const at = this.flowOf(conversation)?.flow.steps.findIndex(row => row.action === waiting.action) ?? -1; if (at >= 0) await this.mark(conversation, { ...conversation.flow, at }); }
        else {
          // What the model said about the flow itself, the program says better: it knows what is missing.
          const aside = !began && /[?？]/u.test(said) || entry.steps.some(step => !inFlow(step)), lead = aside ? change.text ?? '' : '';
          const next = await this.advance(conversation, entry, source, files, signal, lead);
          change = { ...change, text: next.text || change.text || '' }; known = [...known, ...next.told];
        }
      }
      Object.assign(entry, change, { ended: this.now() });
      entry.known = [...numbersIn([entry.text])].filter(value => have.has(value) && !wrong.includes(value));
      await this.keep(entry, id);
      await this.change(id, { last: (answerText(entry.text, entry.figures).split('\n').find(row => row.trim()) ?? entry.steps.at(-1)?.text ?? said).replace(/[#*]/gu, '').slice(0, 60) });
    };
    const told: string[] = [];
    try {
      const about = conversation.project ? await this.options.about(conversation.project) : null;
      const going = this.flowOf(conversation), draft = going?.run.state === 'ON' ? going : undefined;
      const context = { 今天: this.today(), 对话: conversation.project ? '项目对话' : '主对话',
        ...(about ? { 项目: about } : {}), ...(draft ? { 流程: { 名称: draft.flow.name, 办到: draft.flow.steps[draft.run.at]?.title ?? '刚开始', ...(draft.run.missing ? { 还缺: [...draft.run.missing] } : {}), 说明: '用户说出流程需要的资料时，先用功能填写；下一步由程序接着办，不要催促，也不要重复列出还缺什么' } } : {}), ...(files.length ? { 附件: files.map(({ id: key, name }) => ({ 编号: key, 名称: name })) } : {}),
        ...(habits.length ? { 习惯: habits.map((row, i) => ({ 编号: `m${i + 1}`, 内容: row.text, 记于: row.at.slice(0, 10) })) } : {}) };
      told.push(JSON.stringify(about ?? {}), context.今天);
      let reminded = false;
      // What the program does itself: told to call the function, the model may make it up once more.
      const own = async (action: Action) => {
        entry.text = '';
        // The model may have found the project and stopped there: the program goes on with the one that the user named.
        const input = await action.named?.(said) ?? {}, call = { id: `own_${messages.length}`, name: action.id, arguments: JSON.stringify(input) }, result = await this.executor.request(action.id, input, this.ground(conversation, source, files, signal));
        messages.push({ role: 'assistant', calls: [call] }, { role: 'tool', callId: call.id, content: result.told });
        told.push(result.told);
      };
      for (let n = 0; ; n++) {
        if (signal.aborted) throw signal.reason;
        entry.text = '';
        // The last time nothing may be called any more, so that there is an answer.
        const reply = await this.options.model.ask({ context, messages, tools: n < mostSteps ? this.options.registry.tools(this.options.client, this.options.allowed) : [] },
          part => { if (!signal.aborted) entry.text += part; }, signal);
        if (signal.aborted) throw signal.reason;
        if (reply.sourcePointsLow) this.view.pointsLow = true;
        entry.text = reply.text;
        if (!reply.calls.length) {
          const facts = n < mostSteps ? await this.unasked(said, entry, conversation.project) : undefined;
          if (facts && facts.where.includes(this.options.client) && this.options.allowed(facts)) {
            await own(facts);
            continue;
          }
          if (facts && !cannotSee.test(reply.text)) return await finish({ state: 'DONE', text: `这里查不到${facts.facts!.name}。${facts.facts!.elsewhere}` }, told);
          const { registry } = this.options, order = n < mostSteps ? registry.ordered(said, this.options.client, this.options.allowed) : undefined;
          if (order && entry.steps.every(step => !step.review && step.action !== order.id && registry.get(step.action)?.module === order.module)) { await own(order); if (entry.steps.at(-1)!.state === 'WAITING') return await finish({ state: 'DONE', text: pleaseCheck }, told); continue; }
          const unread = reminded || began || n >= mostSteps ? '' : this.unread(reply.text, entry, before.figures, said, files);
          if (unread) {
            reminded = true;
            messages.push({ role: 'assistant', content: reply.text || '（没有内容）' }, { role: 'user', content: `（程序检查，不是用户说的话）${unread}` });
            continue;
          }
          if (reminded && this.onlySpoke(reply.text, entry)) return await finish({ state: 'DONE', text: '这件事还没有办，也没有要确认的卡片。请换一种说法再说一次，写清楚要办什么、是哪个项目。' }, told);
          if (amount() && !pressed && n < mostSteps) {
            pressed = true;
            messages.push({ role: 'assistant', content: reply.text || '（没有内容）' }, { role: 'user', content: `（程序检查，不是用户说的话）${takeFirst}` });
            continue;
          }
          const mended = mendDues(reply.text, entry.figures);
          const pointer = entry.steps.some(step => !['project_list', 'project_read'].includes(step.action)) ? undefined : this.options.registry.pointer(said, this.options.client, this.options.allowed);
          if (pointer) await this.executor.request(pointer.id, {}, this.ground(conversation, source, files, signal));
          return await finish({ state: 'DONE', text: mended.text }, told, mended.wrong);
        }
        messages.push({ role: 'assistant', ...(reply.text ? { content: reply.text } : {}), calls: reply.calls });
        const ground = this.ground(conversation, source, files, signal);
        let waiting = false, whole: { text: string; until?: number } | undefined;
        for (const call of reply.calls) {
          if (signal.aborted) throw signal.reason;
          let input: unknown = null;
          try { input = JSON.parse(call.arguments || '{}'); } catch { /* Refused below as not fitting. */ }
          const given = !!input && typeof input === 'object' && Object.keys(input).length > 0, action = this.options.registry.get(call.name), forFlow = action?.impact !== 'READ' && !!this.flowOf(conversation)?.flow.steps.some(row => row.action === call.name);
          if (forFlow && !given && amount()) { pressed = true; messages.push({ role: 'tool', callId: call.id, content: takeFirst }); continue; }
          const result = await this.executor.request(call.name, input, ground);
          taken ||= forFlow && given && ['DONE', 'WAITING'].includes(result.step.state);
          messages.push({ role: 'tool', callId: call.id, content: result.told });
          told.push(result.told);
          waiting ||= result.step.state === 'WAITING';
          if (reply.calls.length === 1) whole = result.outcome?.answer;
        }
        if (signal.aborted) throw signal.reason;
        // An answer that came with its own sources stands as it is, and a card that waits needs no further words.
        if (whole) return await finish({ state: 'DONE', text: whole.text, ...(whole.until ? { until: whole.until } : {}) }, told);
        if (waiting) return await finish({ state: 'DONE', text: pleaseCheck }, told);
        // Everything the flow needs was said: the program goes on without asking the model for more words.
        const flowing = conversation.flow?.state === 'ON' ? this.flowOf(conversation) : undefined, round = entry.steps.slice(-reply.calls.length);
        if (flowing && round.every(step => inFlow(step) && step.state === 'DONE') && round.some(step => this.options.registry.get(step.action)?.impact === 'DRAFT')
          && (await placeOf(flowing.flow, flowing.run, this.options.registry, this.ground(conversation, source, files, signal))).place?.standing.state !== 'ASK') return await finish({ state: 'DONE', text: '' }, told);
      }
    } catch (reason) {
      if (signal.aborted) return finish({ state: 'STOPPED' }, told);
      return finish({ state: 'FAILED', text: '', fault: this.options.fault(reason), retry: !files.length });
    }
  }

  private also(hint: { action: string; text: string } | undefined, ground: Ground) {
    const action = hint && this.options.registry.get(hint.action);
    return action && action.where.includes(ground.client) && this.options.allowed(action) ? hint!.text : '';
  }
  private find(stepId: string): { entry: AnswerEntry; step: Step; conversation: string } | null {
    for (const [conversation, rows] of this.entries) for (const entry of rows) if (entry.kind === 'ANSWER') {
      const step = entry.steps.find(row => row.id === stepId);
      if (step) return { entry, step, conversation };
    }
    return null;
  }
  /** The click on a confirmation card. Returns the conversation in which the work goes on, if it is another one. */
  async confirm(stepId: string): Promise<string | undefined> {
    const found = this.find(stepId);
    if (!found || found.step.state !== 'WAITING') return;
    const from = this.conversation(found.conversation), flowing = from?.flow?.state === 'ON' && this.flowOf(from)?.flow.steps.some(row => row.action === found.step.action) && !this.view.busy;
    // A step of a flow can take minutes and is followed by the next one: 停止 must reach it.
    const own = flowing ? this.running = new AbortController() : undefined, rest = () => { if (own && this.running === own) { this.running = null; this.view.busy = false; } };
    if (own) this.view.busy = true;
    let handed = false;
    try {
      const step = { ...found.step }, result = await this.executor.confirm(stepId, step, own?.signal);
      if (!result) { this.stepped(step, found.conversation); return; }
      const said = result.outcome?.answer?.text, goTo = result.outcome?.goTo;
      if (said) { found.entry.text = said; await this.keep(found.entry, found.conversation); }
      if (own && from && result.step.state === 'DONE') {
        const to = goTo ? this.conversation(goTo) : from;
        if (to && to !== from) { const { missing: _missing, ...run } = from.flow!; await this.mark(to, run); await this.mark(from, { ...run, state: 'ENDED', note: `已转到“${to.title}”的对话里继续` }); await this.load(to.id); }
        if (to) { handed = true; this.going = this.proceed(to, 'PC', own).finally(rest); }
      } else if (own && from && result.step.state === 'CANCELLED') await this.mark(from, { ...from.flow!, state: 'STOPPED', note: `您停止了。${goOnWords}` });
      else if (own && from && result.step.state === 'FAILED') await this.mark(from, { ...from.flow!, note: '这一步没有完成' });
      return goTo;
    } finally { if (!handed) rest(); }
  }
  private withdraw(stepId: string, text: string) { const found = this.find(stepId); if (found?.step.state === 'WAITING') { const step = { ...found.step }; this.executor.cancel(stepId, step, text); this.stepped(step, found.conversation); } }
  cancel(stepId: string) { const found = this.find(stepId); if (found?.step.state === 'WAITING') { const step = { ...found.step }; this.executor.cancel(stepId, step); this.stepped(step, found.conversation);
    const from = this.conversation(found.conversation), flow = this.flowOf(from);
    if (from && flow?.run.state === 'ON' && flow.flow.steps.some(row => row.action === step.action)) void this.mark(from, { ...flow.run, state: 'STOPPED', note: `您取消了“${step.review?.title ?? step.title}”。${goOnWords}` }); } }
  async undo(stepId: string) { const found = this.find(stepId); if (found) await this.executor.undo(stepId, { ...found.step }); }

  /** What the program itself reports: no model, no points. Each thing once. */
  async report(events: readonly ProjectEvent[]) {
    for (const event of events) {
      if (!this.alive) return;
      const conversation = await this.ofProject(event.project, event.title), told = conversation.told ?? [];
      if (told.includes(event.key)) continue;
      conversation.told = [...told, event.key].slice(-300);
      await this.add({ kind: 'EVENT', id: crypto.randomUUID(), at: event.at, key: event.key, card: event.card }, conversation.id, event.card.title);
    }
  }

  /** A card of the program about a habit, without the model. */
  private async propose(conversation: Conversation, input: Record<string, unknown>, lead: string) {
    const entry = await this.add(this.blank(), conversation.id, lead) as AnswerEntry;
    const ground = this.ground(conversation, 'PC', [], new AbortController().signal);
    const { step } = await this.executor.request('memory_save', input, ground);
    Object.assign(entry, { state: 'DONE', text: step.state === 'WAITING' ? lead : '', ended: this.now() });
    await this.keep(entry, conversation.id);
  }
  private async repeated(said: string, conversation: Conversation) {
    if (this.memories.off) return;
    const [known] = await this.options.store.list<{ rows: Correction[] }>('setting', 'corrections');
    const next = countCorrection(known?.rows ?? [], said, this.now());
    await this.write(() => this.options.store.put('setting', 'corrections', 'corrections', { rows: next.list }));
    if (next.offer && !this.memories.rows.some(row => row.text === said)) await this.propose(conversation, { text: said, scope: 'USER', how: 'REPEATED' }, '您已经几次这样说了。以后都这样吗？');
  }
  /** A conversation rests: what the user said in it is looked through once for habits. Never while an answer is written. */
  async pause(id: string, least = 3) {
    const conversation = this.conversation(id);
    if (!conversation || this.view.busy || this.memories.off) return;
    const said = (await this.load(id)).flatMap(row => row.kind === 'USER' ? [row.text] : []), fresh = said.slice(conversation.looked);
    if (fresh.length < least) return;
    await this.change(id, { looked: said.length });
    try {
      const found = await this.options.model.remember({ said: fresh.slice(-12).map(text => text.slice(0, 600)), project: conversation.project !== null,
        known: this.memories.rows.filter(row => row.layer === 'USER' || row.project === conversation.project).slice(0, 40).map(row => row.text) });
      for (const row of found) if (this.alive && !unfit(row.text) && !this.memories.off) {
        await this.propose(conversation, { text: row.text, scope: row.layer, how: 'SUMMARY' }, affectsCalculation(row.text) ? '这条会影响以后测算的初始值，要记下吗？' : '');
      }
    } catch { /* Looking for habits is an extra; the conversation is complete without it. */ }
  }
  async clearConversation(id: string) {
    if (this.view.busy) return;
    await this.write(() => this.options.store.clear('entry', id));
    this.entries.delete(id); this.figures.delete(id); delete this.conversation(id)?.flow;
    await this.change(id, { unread: 0, last: '', looked: 0 });
    if (this.view.open === id) this.view.entries = await this.load(id);
  }
  /** Another account or the page is gone. */
  close() { this.stop(); this.alive = false; this.executor.clear(); }
}
