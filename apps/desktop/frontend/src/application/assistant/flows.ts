/**
 * 办事流程: registered actions in an order, with the words to ask in. It is only a list: what an action needs, whether it is
 * done and whether a person must confirm it, the action says itself. So a flow can be stopped, something changed, and it goes
 * on from where the data is. The admin publishes the list (AI 办事流程); without a publication the one below is used.
 */
import builtIn from '../../../../../../contracts/assistant-flow/v1/default.json';
import type { Action, Ground, Registry, Standing } from './registry';

export interface FlowStep { action: string; title: string; ask: string }
export interface Flow { key: string; name: string; enabled: boolean; begins: readonly string[]; steps: readonly FlowStep[] }
/** Of one conversation. Kept with it; where the flow stands is worked out from the data each time. */
export interface FlowRun { key: string; state: 'ON' | 'STOPPED' | 'ENDED'; /** For the strip: the step that waits and why. */ at: number; missing?: readonly string[]; note?: string;
  /** Steps that had nothing to do, as no file was added. */ skipped?: number[];
  /** Results that were explained already, by action. */ told?: Record<string, string> }

export const ownFlows: readonly Flow[] = builtIn.flows;
/** What the platform published, as far as this program can do it. Words of an unknown kind never lead to an action. */
export function flowsFrom(answer: unknown, registry: Registry): readonly Flow[] {
  const given = answer as { status?: string; flows?: readonly Flow[]; complete?: readonly Flow[] } | null;
  if (given?.status === 'STOPPED' || given?.status === 'REMOVED') return [];
  if (given?.status !== 'PUBLISHED' || !Array.isArray(given.flows)) return ownFlows;
  // A step that came with a later edition of the program is left out here, the rest of the flow stays.
  const all: readonly Flow[] = Array.isArray(given.complete) ? given.complete : given.flows, rows = all.map(flow => ({ ...flow, steps: flow.steps.filter(step => registry.get(step.action)) }));
  return rows.filter(flow => flow.enabled && flow.steps.length > 0 && flow.steps.every(step => registry.get(step.action)?.standing));
}
const plain = (text: string) => text.replace(/\s/gu, '');
/** A question about it is no order: 测算一下要多久？ */
const aQuestion = /[?？吗]|怎么|如何|怎样|什么|多久|哪些|为什么/u;
export const begun = (flows: readonly Flow[], said: string) => aQuestion.test(said) ? undefined : flows.find(flow => flow.begins.some(words => plain(said).includes(plain(words))));
export const goesOn = (said: string) => /^(?:请)?(?:继续|接着|下一步|往下)(?:办|做|走|吧|来|测算|一下)*[。！!.]?$/u.test(plain(said));

export interface Place { at: number; step: FlowStep; action: Action; standing: Standing }
/** The first step that is not done; none when everything is. */
export async function placeOf(flow: Flow, run: FlowRun, registry: Registry, ground: Ground): Promise<{ place?: Place; skipped: number[] }> {
  const skipped: number[] = [];
  for (const [at, step] of flow.steps.entries()) {
    const action = registry.get(step.action)!;
    let standing: Standing;
    try { standing = await action.standing!(ground); }
    // What this edition does not have cannot tell where it stands either; whoever goes on says so.
    catch (reason) { if (action.where.includes(ground.client)) throw reason; standing = { state: 'READY' }; }
    if (standing.state === 'SKIP' && !run.told?.[action.id]) skipped.push(at);
    if (standing.state === 'DONE' || standing.state === 'SKIP' || standing.state === 'READY' && standing.stamp && run.told?.[action.id] === standing.stamp) continue;
    return { place: { at, step, action, standing }, skipped };
  }
  return { skipped };
}
