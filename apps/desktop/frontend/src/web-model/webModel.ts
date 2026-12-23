import { previewPlan, statisticsParameters } from './loadRequest';
import type { ModelAnswer, ModelJob, ModelProgram } from './model.worker';

// The browser counterpart of the desktop's resident host (coupled_resident.rs):
// one worker for the physical run and one for finance, each running the same
// packaged model. It keeps session order and cancels work; it calculates nothing.

type Data = Record<string, any>;
export interface ModelWorker {
  postMessage(job: ModelJob): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<ModelAnswer>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}
const cancelled = () => Error('FORMAL_CANCELLED');
const invalid = () => Error('COUPLED_RESIDENT_REQUEST_INVALID');

/** `VITE_WEB_MODEL` is set by the web build to the folder of this model version. */
export const modelBase = () => new URL(import.meta.env.VITE_WEB_MODEL || '/model/missing/', location.href).href;
const spawnWorker = (): ModelWorker => new Worker(new URL('./model.worker.ts', import.meta.url), { type: 'module', name: 'yhc-model' });

class Runner {
  private worker: ModelWorker | null = null;
  private next = 0;
  private readonly waiting = new Map<number, { resolve(text: string): void; reject(error: Error): void }>();
  private starts = 0;
  constructor(private readonly spawn: () => ModelWorker, private readonly base: () => string) {}
  /** Names the running worker, 0 without one. What an earlier worker prepared must be prepared again. */
  get life() { return this.worker ? this.starts : 0; }
  get busy() { return this.waiting.size > 0; }
  private start() {
    if (this.worker) return this.worker;
    const worker = this.worker = this.spawn();
    this.starts++;
    worker.onmessage = ({ data }) => {
      // Not signed in yet or offline: the next request starts over in a new worker.
      if (data.error === 'WEB_MODEL_UNAVAILABLE') return this.stop(Error(data.error));
      const job = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error !== undefined) job?.reject(Error(data.error));
      else job?.resolve(data.text ?? '');
    };
    worker.onerror = () => this.stop(Error('WEB_MODEL_UNAVAILABLE'));
    return worker;
  }
  /** A worker cannot be interrupted while it calculates, so cancelling ends it. */
  stop(reason = cancelled()) {
    this.worker?.terminate();
    this.worker = null;
    const jobs = [...this.waiting.values()];
    this.waiting.clear();
    for (const job of jobs) job.reject(reason);
  }
  private send(job: { kind: 'load' } | { kind: 'resident'; frame: string } | { kind: 'program'; name: ModelProgram; input: string }) {
    const worker = this.start(), id = ++this.next;
    return new Promise<string>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      worker.postMessage({ ...job, id, base: this.base() });
    });
  }
  async load() { await this.send({ kind: 'load' }); }
  private async answer(text: Promise<string>) {
    const value = JSON.parse(await text) as { result?: unknown; error?: string };
    if (value.error !== undefined) throw Error(value.error);
    return value.result as Data;
  }
  resident(role: 'physical' | 'finance', generation: number, operation: string, payload: Data) {
    return this.answer(this.send({ kind: 'resident', frame: JSON.stringify({ role, operation, generation, payload }) }));
  }
  program(name: ModelProgram, input: unknown) {
    return this.answer(this.send({ kind: 'program', name, input: JSON.stringify(input) }));
  }
}

interface Session {
  id: string; request: Data; adoption: string; life: number;
  physical: number; finance: number;
  /** The last run, so that a restarted worker can take over before the next one. */
  ready: Data | null;
  baselines: Map<string, { parent: number; generation: number; ready: Data; finance?: number }>;
}

export function createWebModel(spawn: () => ModelWorker = spawnWorker, base: () => string = modelBase) {
  const physical = new Runner(spawn, base), finance = new Runner(spawn, base);
  let session: Session | null = null;
  let financeReady = 0;
  const open = (id: unknown) => {
    if (!session || session.id !== id) throw Error('COUPLED_RESIDENT_CLOSED');
    return session;
  };
  const check = (current: Session, valid: boolean) => { if (session !== current || !valid) throw cancelled(); };
  const prepared = async (current: Session) => {
    if (current.life && current.life === physical.life) return;
    const reply = physical.resident('physical', 1, 'prepare', { raw: current.request, adoptionSha256: current.adoption });
    current.life = physical.life;
    try { await reply; } catch (error) { current.life = 0; throw error; }
  };
  const close = () => {
    const old = session;
    session = null;
    if (!old) return;
    if (physical.busy) physical.stop();
    else if (old.life && old.life === physical.life) void physical.resident('physical', 1, 'dispose', {}).catch(() => {});
  };
  const sameRun = (request: Data, ready: Data | null) => ready
    && request.runIdentity?.runId === ready.requestId && request.runIdentity?.inputSha256 === ready.inputSha256;

  const actions: Record<string, (p: Data) => Promise<unknown>> = {
    async prepare({ request, adoptionSha256 }) {
      close();
      const current: Session = session = { id: crypto.randomUUID(), request, adoption: adoptionSha256, life: 0, physical: 1, finance: 1, ready: null, baselines: new Map() };
      // The finance worker starts alongside, as it does on the desktop.
      void finance.load().catch(() => {});
      try { await prepared(current); } catch (error) { if (session === current) session = null; throw error; }
      check(current, true);
      return { sessionId: current.id, ready: true };
    },
    async delta({ sessionId, generation, requestId, delta }) {
      const current = open(sessionId);
      if (generation <= current.physical) throw cancelled();
      if (physical.busy) physical.stop();
      current.physical = generation;
      current.finance = Math.max(current.finance, generation);
      current.ready = null;
      current.baselines.clear();
      await prepared(current);
      check(current, current.physical === generation);
      const value = await physical.resident('physical', generation, 'delta', { delta, requestId });
      check(current, current.physical === generation);
      if (value.publicIdentity?.requestId !== requestId || value.publicIdentity.generation !== generation) throw Error('COUPLED_RESIDENT_IDENTITY_INVALID');
      current.ready = value.publicIdentity;
      return value;
    },
    async baseline({ sessionId, parentGeneration, generation, modelCode, requestId }) {
      const current = open(sessionId), valid = () => current.physical === parentGeneration;
      check(current, valid());
      if (!current.ready) throw Error('COUPLED_RESIDENT_PHYSICAL_REQUIRED');
      const value = await physical.resident('physical', parentGeneration, 'baseline', { modelCode, parentGeneration, generation, requestId });
      check(current, valid());
      current.baselines.set(modelCode, { parent: parentGeneration, generation, ready: value.publicIdentity });
      return value;
    },
    async finance({ sessionId, generation, request, resultScope }) {
      const current = open(sessionId), code = String(resultScope ?? 'COMBINED').replace(/^BASELINE_/, '');
      const baseline = code === 'COMBINED' ? null : current.baselines.get(code);
      if (baseline === undefined) throw Error('COUPLED_RESIDENT_BASELINE_REQUIRED');
      if (!sameRun(request, baseline ? baseline.ready : current.ready)) throw Error('COUPLED_RESIDENT_IDENTITY_INVALID');
      if (generation <= current.finance) throw cancelled();
      current.finance = generation;
      if (!finance.life || financeReady !== finance.life) {
        const reply = finance.resident('finance', 1, 'prepare', {}), life = finance.life;
        await reply;
        financeReady = life;
      }
      check(current, current.finance === generation);
      const value = await finance.resident('finance', generation, 'finance', { raw: request, ...(baseline ? { resultScope } : {}) });
      check(current, current.finance === generation);
      if (baseline) baseline.finance = generation;
      return value;
    },
    async readFull({ sessionId, generation, role, resultScope }) {
      const current = open(sessionId), scoped = resultScope && resultScope !== 'COMBINED';
      const payload = { resultScope: resultScope ?? 'COMBINED', generation };
      if (role === 'finance') {
        const value = await finance.resident('finance', Math.max(current.finance, generation), 'readFull', payload);
        check(current, true);
        return value;
      }
      const parent = current.physical;
      if (!scoped && parent !== generation) throw cancelled();
      const value = await physical.resident('physical', parent, 'readFull', payload);
      check(current, current.physical === parent);
      return value.result;
    },
    async cancel({ sessionId, generation, scope }) {
      const current = open(sessionId);
      if (scope !== 'FINANCE') {
        current.physical = Math.max(current.physical, generation);
        current.ready = null;
        if (physical.busy) physical.stop();
      }
      // A finance run is short: its answer is dropped instead of ending the worker.
      if (scope !== 'PHYSICAL') current.finance = Math.max(current.finance, generation);
      return { cancelled: true };
    },
    async dispose({ sessionId }) {
      if (session?.id === sessionId) close();
      return { closed: true };
    },
  };
  return {
    /** Download and start the model before it is needed. */
    warm: () => Promise.all([physical.load(), finance.load()]).then(() => {}),
    resident(action: string, payload: Data): Promise<unknown> {
      const run = Object.hasOwn(actions, action) ? actions[action] : undefined;
      return run ? run(payload) : Promise.reject(invalid());
    },
    /** One request to a program of the model, the same text the desktop sends to its process. */
    async formal(request: Data): Promise<unknown> {
      const { financialBinding: _binding, ...numerical } = request;
      const runner = request.operation === 'MODEL_FINANCIAL_STATEMENTS_V1' ? finance : physical;
      const response = await runner.program('formal', numerical);
      if (response.requestId !== request.requestId || response.operation !== request.operation) throw Error('FORMAL_RESPONSE_INVALID');
      if (!response.ok) throw Error(String(response.errorCode));
      return response.result;
    },
    /** The load curve or the calendar statistics of one load configuration. */
    async load(request: Data): Promise<unknown> {
      const run = async (operation: string, parameters: Data) => {
        const response = await finance.program('load', { operation, parameters });
        if (response.operation !== operation) throw Error('LOAD_RESPONSE_INVALID');
        return response.result;
      };
      if (request.statistics) return run('SCHEDULE_STATISTICS', statisticsParameters(request));
      const plan = previewPlan(request), percentages = await finance.program('load', plan.percentages);
      return run('CONFIGURATION_PREVIEW', plan.parameters(percentages, crypto.randomUUID()));
    },
    preview: (name: Exclude<ModelProgram, 'load' | 'formal'>, request: unknown) => finance.program(name, request),
    cancelFormal() { if (physical.busy) physical.stop(); },
    stop() { session = null; physical.stop(); finance.stop(); },
  };
}
export type WebModel = ReturnType<typeof createWebModel>;
