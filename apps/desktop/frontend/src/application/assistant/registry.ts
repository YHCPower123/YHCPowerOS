/**
 * 功能登记表: the one list of what the program can do for somebody who asks. Every module declares its actions beside each
 * other here; the list offered to the model, the rule about confirming, the record of what was done and the cards are all
 * made from it. A page, the model, a phone and an outside tool reach the same function through the same entry.
 */
import type { ScreenId } from '../../app/screen';
import type { AiCitation } from '../homeConversation';

/** READ and DRAFT run at once. CONFIRM runs after a person clicked. NEVER is not done here at all. */
export type Impact = 'READ' | 'DRAFT' | 'CONFIRM' | 'NEVER';
/** Who asked: typed on this computer, sent from the phone, or called by another AI tool. */
export type Source = 'PC' | 'PHONE' | 'TOOL';
export type Client = 'DESKTOP' | 'BROWSER';
export type CardType = 'PROJECT' | 'LIST' | 'CALCULATION' | 'PROPOSAL' | 'DEVICE' | 'ALARM' | 'BILL' | 'KNOWLEDGE' | 'MEMORY' | 'DRAFT' | 'NOTICE';

/** The part of JSON Schema that the declarations use; it goes to the model as it is. */
export interface Schema {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string; enum?: readonly string[]; properties?: Readonly<Record<string, Schema>>; required?: readonly string[];
  items?: Schema; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; maxItems?: number; minItems?: number;
}

/** A figure that an action found. Only such figures may appear in an answer, and each leads back to its card. */
export class Fact {
  constructor(readonly label: string, readonly text: string, readonly source: string) {}
}
export const fact = (label: string, text: string, source: string) => new Fact(label, text, source);

/** Where a card leads. */
export type Target =
  | { to: 'CONVERSATION'; project: string }
  | { to: 'CALCULATION'; project: string }
  | { to: 'PROPOSAL'; project: string; proposal: string }
  | { to: 'ARTICLE'; citation: AiCitation }
  | { to: 'SCREEN'; screen: ScreenId };
export interface Card {
  type: CardType; title: string; status?: string; tone?: 'GOOD' | 'WARN';
  /** Set apart above the rows; at most four. */ figures?: readonly (readonly [label: string, text: string])[];
  rows?: readonly (readonly [label: string, text: string])[];
  /** Use of electricity by month, in kWh; the parts are 尖、峰、平、谷、深谷. */ bands?: readonly { label: string; total: string; parts: readonly (string | null)[] }[];
  /** What a device last told, with the time of that reading. */ readings?: readonly { device: string; state: string; tone?: 'GOOD' | 'WARN'; values: readonly (readonly [label: string, text: string])[]; at: string | null }[];
  /** The stages of a project, in order; without a day it was not opened yet. */ stages?: readonly { title: string; at?: string }[];
  /** Money gathered by the end of each year, in 元, from year 0. */ years?: readonly { year: number; cny: string }[];
  /** Entries of a list that can be opened one by one. */ items?: readonly { title: string; text: string; open?: Target }[];
  note?: string; source?: string; open?: Target; openLabel?: string;
}
/** What a person is asked to confirm. */
export interface Review {
  title: string; changes: readonly { label: string; from?: string; to: string }[];
  note?: string; cost?: string; /** Who outside receives something. */ receiver?: string; button: string;
}
export interface Outcome {
  cards?: readonly Card[];
  /** For the model. A Fact anywhere in it becomes a numbered figure. */ data: unknown;
  /** The whole answer, ready with its own sources; the model is not asked again. */ answer?: { text: string; until?: number };
  /** After a confirmed action: what to tell the user. */ said?: string;
  /** The conversation that the work goes on in. */ goTo?: string;
  /** For undo; stays on this computer. */ before?: unknown;
}

/** What an action may use. The page supplies it; nothing here knows how. */
export interface Ground {
  /** It is a step of a flow: the actions that the flow goes through. */ flow?: readonly string[];
  client: Client; source: Source;
  /** The project of the conversation, null in the main one. */ project: string | null;
  conversation: string;
  /** What the user wrote in this conversation, newest last: no figure may be entered that the user did not give. */ said: readonly string[];
  files: readonly Attachment[];
  tell(progress: string): void;
  signal: AbortSignal;
}
/** How far an action is as a step of a flow. ASK: something is missing that only a person can give. */
export type Standing = { state: 'DONE' | 'SKIP' } | { state: 'READY'; input?: Record<string, unknown>; /** The result it is about; told once. */ stamp?: string } | { state: 'ASK'; missing: readonly string[]; /** Another way to give it, offered only when this person has that function. */ also?: { action: string; text: string } };
export interface Attachment { id: string; name: string; size: number; file?: File }

export interface Action<I = Record<string, unknown>> {
  id: string; module: string; title: string;
  /** While it runs, in the words of the user. */ doing: string;
  /** For the model: when to use it. */ when: string;
  input: Schema; output: Schema; impact: Impact; where: readonly Client[];
  /** The page whose access is needed, as in 账户权限; null: everybody who is signed in. */ needs: ScreenId | null;
  /** In words, when it uses points beyond the conversation itself. */ cost: string | null;
  card: CardType;
  /** The routes and commands that it stands for. */ covers: readonly string[];
  /** Shown instead of running, for NEVER. */ page?: { label: string; open: Target; /** Words of the user that mean this, should the model only talk about it. */ words: RegExp; not?: RegExp };
  /** Facts that only this action knows. Who asks for them gets them read, also when the model answers off the top of its head. */
  facts?: { name: string; words: RegExp; not?: RegExp; /** Where else to look, when it cannot be used here. */ elsewhere: string; /** Only asked for together with a project. */ ofProject?: true };
  /** What the program itself calls it with, when the model did not: the project that the user named. */
  named?(said: string): Promise<Partial<I> | undefined>;
  /** An order in plain words for which nothing else is needed: its card is shown, also when the model only talks about it. */
  order?: { words: RegExp; not?: RegExp };
  /** Lets a flow use it. Only looks at the data; changes nothing. */ standing?(ground: Ground): Promise<Standing>;
  /** In a flow the model puts what was read into words. */ explained?: true;
  /** Nice to have: when it fails in a flow, the flow says so and goes on without it. Its standing needs a stamp. */ optional?: true;
  /** Said while its card is being made, when that takes a while. */ preparing?: string;
  /** A single request can need more care than its action usually does, never less. */
  careful?(input: I, ground: Ground): boolean;
  review?(input: I, ground: Ground): Promise<Review>;
  run?(input: I, ground: Ground): Promise<Outcome>;
  /** Takes back what a DRAFT did. */ undo?(input: I, outcome: Outcome, ground: Ground): Promise<void>;
}
/** A module with everything it offers, and why the rest of it is not offered. */
export interface ActionModule {
  module: string; title: string; actions: readonly Action<any>[];
  /** Route or command → the reason, in plain words, why there is no action for it. */ notForAi: Readonly<Record<string, string>>;
}

/** What went wrong in words that the model can pass on. */
export class ActionFault extends Error { constructor(message: string, /** Where the user can go on. */ readonly open?: Target) { super(message); } }

const kinds: Readonly<Record<Schema['type'], (value: unknown) => boolean>> = {
  object: value => !!value && typeof value === 'object' && !Array.isArray(value), string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value), integer: value => Number.isSafeInteger(value),
  boolean: value => typeof value === 'boolean', array: Array.isArray,
};
/** The first thing that does not fit, or null. Names that are not declared do not fit either. */
export function misfit(schema: Schema, value: unknown, name = '输入'): string | null {
  if (!kinds[schema.type](value)) return `${name}的类型不对`;
  if (schema.enum && !schema.enum.includes(value as string)) return `${name}只能是：${schema.enum.join('、')}`;
  if (typeof value === 'string' && (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? 2000) || value.includes('\0'))) return `${name}太长或没有填写`;
  if (typeof value === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) return `${name}超出范围`;
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? 50)) return `${name}的数量不对`;
    for (const item of value) { const wrong = schema.items && misfit(schema.items, item, name); if (wrong) return wrong; }
  } else if (schema.type === 'object') {
    const given = value as Record<string, unknown>, known = schema.properties ?? {};
    for (const key of schema.required ?? []) if (given[key] === undefined) return `缺少${known[key]?.description ?? key}`;
    for (const [key, item] of Object.entries(given)) {
      if (!known[key]) return `没有“${key}”这一项`;
      const wrong = misfit(known[key], item, known[key].description ?? key);
      if (wrong) return wrong;
    }
  }
  return null;
}

export const actionId = /^[a-z][a-z0-9_]{2,47}$/;
export class Registry {
  private readonly actions = new Map<string, Action>();
  constructor(readonly modules: readonly ActionModule[]) {
    for (const action of modules.flatMap(module => module.actions)) {
      if (!actionId.test(action.id) || this.actions.has(action.id)) throw Error(`ACTION_ID_${action.id}`);
      if (action.impact === 'NEVER' ? !action.page || !!action.run : !action.run || ((action.impact === 'CONFIRM' || !!action.careful) && !action.review)) throw Error(`ACTION_INCOMPLETE_${action.id}`);
      this.actions.set(action.id, action);
    }
  }
  get(id: string): Action | undefined { return this.actions.get(id); }
  all(): readonly Action[] { return [...this.actions.values()]; }
  /** The list for the model, and later for an outside tool. */
  /** What the program itself points to when the model only talked about something that it must never do. */
  pointer(said: string, client: Client, allowed: (action: Action) => boolean): Action | undefined {
    return this.all().find(action => action.page?.words.test(said) && !action.page.not?.test(said) && action.where.includes(client) && allowed(action));
  }
  /** The action whose facts the user asks for, also when it cannot be used here. */
  factsFor(said: string): Action | undefined { return this.all().find(action => action.facts?.words.test(said) && !action.facts.not?.test(said)); }
  ordered(said: string, client: Client, allowed: (action: Action) => boolean): Action | undefined {
    return this.all().find(action => action.order?.words.test(said) && !action.order.not?.test(said) && action.where.includes(client) && allowed(action));
  }
  tools(client: Client, allowed: (action: Action) => boolean) {
    return this.all().filter(action => action.where.includes(client) && allowed(action)).map(action => ({
      name: action.id, parameters: action.input,
      description: `${action.title}。${action.when}${action.impact === 'CONFIRM' ? '（需要用户确认后才会执行）' : action.impact === 'NEVER' ? '（不能代办，只告诉用户在哪里做）' : ''}`,
    }));
  }
}
