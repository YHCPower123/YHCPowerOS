import { expect, it } from 'vitest';
import { createWebModel, type ModelWorker } from './webModel';
import type { ModelAnswer, ModelJob } from './model.worker';

type Frame = { role: string; operation: string; generation: number; payload: any };
/** Answers like the Python host; `hold` leaves a run unfinished, as a long calculation does. */
function workers() {
  const made: (ModelWorker & { ended: boolean; frames: Frame[] })[] = [], hold = { delta: false };
  const spawn = () => {
    const worker = { ended: false, frames: [] as Frame[], onmessage: null, onerror: null,
      terminate() { worker.ended = true; },
      postMessage(job: ModelJob) {
        const answer: ModelAnswer = { id: job.id };
        if (job.kind === 'program') {
          const { requestId, operation, financialBinding } = JSON.parse(job.input);
          answer.text = JSON.stringify({ result: operation === 'BAD' ? { requestId, operation, ok: false, errorCode: 'COUPLED_X' } : { requestId, operation, ok: true, result: { bound: financialBinding ?? null } } });
        } else if (job.kind === 'resident') {
          const frame = JSON.parse(job.frame) as Frame, { operation, generation, payload } = frame;
          worker.frames.push(frame);
          if (operation === 'delta' && hold.delta) return;
          const publicIdentity = { requestId: payload.requestId, generation: payload.generation ?? generation, inputSha256: 'sha' };
          answer.text = JSON.stringify({ result: operation === 'readFull' && frame.role === 'physical' ? { result: { generation: payload.generation } }
            : operation === 'finance' ? { finance: generation } : { publicIdentity } });
        }
        queueMicrotask(() => { if (!worker.ended) (worker as ModelWorker).onmessage?.({ data: answer } as MessageEvent<ModelAnswer>); });
      },
    } as ModelWorker & { ended: boolean; frames: Frame[] };
    made.push(worker);
    return worker;
  };
  return { made, hold, model: createWebModel(spawn, () => '/model/x/') };
}
const operations = (frames: Frame[]) => frames.map(frame => frame.operation);
const prepare = async (model: ReturnType<typeof createWebModel>) =>
  (await model.resident('prepare', { request: { models: [1, 2] }, adoptionSha256: 'a' }) as { sessionId: string }).sessionId;

it('runs one session through its results, baselines and finance', async () => {
  const { model, made } = workers(), sessionId = await prepare(model);
  await model.resident('delta', { sessionId, generation: 2, requestId: 'r2', delta: {} });
  expect(await model.resident('readFull', { sessionId, generation: 2, role: 'physical' })).toEqual({ generation: 2 });
  await model.resident('baseline', { sessionId, parentGeneration: 2, generation: 3, modelCode: 'PV', requestId: 'r3' });
  const request = { runIdentity: { runId: 'r2', inputSha256: 'sha' } };
  expect(await model.resident('finance', { sessionId, generation: 4, request })).toEqual({ finance: 4 });
  await expect(model.resident('finance', { sessionId, generation: 5, request, resultScope: 'BASELINE_PV', parentGeneration: 2 })).rejects.toThrow('COUPLED_RESIDENT_IDENTITY_INVALID');
  expect(await model.resident('finance', { sessionId, generation: 5, request: { runIdentity: { runId: 'r3', inputSha256: 'sha' } }, resultScope: 'BASELINE_PV', parentGeneration: 2 })).toEqual({ finance: 5 });
  await expect(model.resident('finance', { sessionId, generation: 6, request, resultScope: 'BASELINE_WIND', parentGeneration: 2 })).rejects.toThrow('COUPLED_RESIDENT_BASELINE_REQUIRED');
  expect(made).toHaveLength(2);
  expect(operations(made.flatMap(worker => worker.frames).filter(frame => frame.role === 'finance'))).toEqual(['prepare', 'finance', 'finance']);
});

it('ends a cancelled calculation and prepares the same session again for the next one', async () => {
  const { model, made, hold } = workers(), sessionId = await prepare(model);
  hold.delta = true;
  const old = model.resident('delta', { sessionId, generation: 2, requestId: 'r2', delta: {} });
  await Promise.resolve(); await Promise.resolve();
  const stopped = expect(old).rejects.toThrow('FORMAL_CANCELLED');
  await model.resident('cancel', { sessionId, generation: 3, scope: 'ALL' });
  await stopped;
  hold.delta = false;
  await expect(model.resident('readFull', { sessionId, generation: 2, role: 'physical' })).rejects.toThrow('FORMAL_CANCELLED');
  await model.resident('delta', { sessionId, generation: 4, requestId: 'r4', delta: {} });
  // The finance worker starts first and stays.
  expect(made.map(worker => worker.ended)).toEqual([false, true, false]);
  expect(operations(made.at(-1)!.frames)).toEqual(['prepare', 'delta']);
});

it('refuses a closed session and an unknown operation', async () => {
  const { model } = workers(), first = await prepare(model);
  await prepare(model);
  await expect(model.resident('delta', { sessionId: first, generation: 2, requestId: 'r', delta: {} })).rejects.toThrow('COUPLED_RESIDENT_CLOSED');
  await expect(model.resident('toString', {})).rejects.toThrow('COUPLED_RESIDENT_REQUEST_INVALID');
});

it('answers one-time requests and keeps the financial binding out of the calculation', async () => {
  const { model } = workers();
  expect(await model.formal({ requestId: 'r', operation: 'MODEL_FINANCIAL_STATEMENTS_V1', financialBinding: {} })).toEqual({ bound: null });
  await expect(model.formal({ requestId: 'r', operation: 'BAD' })).rejects.toThrow('COUPLED_X');
});

it('starts over after the model could not be downloaded', async () => {
  const { model, made } = workers();
  await model.warm();
  made[0]!.onmessage!({ data: { id: 0, error: 'WEB_MODEL_UNAVAILABLE' } } as MessageEvent<ModelAnswer>);
  expect(made[0]!.ended).toBe(true);
  await model.warm();
  expect(made).toHaveLength(3);
});
