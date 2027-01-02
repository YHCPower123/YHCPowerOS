/** The functions of the program that the actions call: the very ones that the pages use. */
import type { BillZipMonth, BillZipReviewData } from '../billZipIntake';
import type { HomeAiAnswer } from '../homeConversation';
import type { ProjectAiSeed } from '../projectAi';
import type { Draft, Reading } from './material';
import type { ProjectRecord, RecordsPort } from '../projectRecords';
import type { Memories } from './memory';
import type { Attachment } from './registry';

export interface CalculationFile { id: string; name: string; savedAt: string | null }
/** Saved results of one calculation project, ready to be shown. */
export interface CalculationReading { metrics: readonly (readonly [string, string])[]; models: readonly string[]; /** Of the saved result. */ version?: string; /** The inputs were changed afterwards. */ outdated: boolean;
  /** 全投资累计净现金流 by year, where the saved result holds the yearly tables. */ years?: readonly { year: number; cny: string }[] }
export interface SiteReading {
  id: string; name: string; /** Its project in 项目档案. */ record: string | null; state: string; good: boolean;
  /** The collection of this computer did not answer: neither the state nor the absence of devices is known. */ unread?: true;
  devices: readonly { name: string; state: string; tone?: 'GOOD' | 'WARN'; /** Of the newest value, as ISO time. */ at: string | null; values: readonly (readonly [label: string, text: string])[] }[];
}
export interface AlarmReading { id: number; title: string; level: string; text: string; point: string; state: string; stage: string; started: string; ended: string | null }
/** Sizes that the calculation page itself recommends for the inputs, or that the user gave. */
export interface Sizing { rows: readonly (readonly [label: string, text: string])[]; note?: string }
export type Sizes = { PV?: string; STORAGE?: string };
type Tell = (text: string) => void;
export interface ProposalReading { id: string; /** Of the result it was made from. */ version?: string; title: string; savedAt: string; basis: string; figures: readonly (readonly [label: string, text: string])[];
  /** The opening words that were written for it. */ words?: string }
export interface Powers {
  records(): RecordsPort | null;
  calculations: {
    list(): readonly CalculationFile[];
    read(id: string): Promise<CalculationReading | null>;
    /** Makes the calculation project on this computer. Asked again with the same draft, it gives the same one. */
    create(seed: ProjectAiSeed): Promise<string>;
    /** Opens it behind the conversation, fills in the draft, and has the sizes worked out by the calculation page. */
    prepare(id: string, draft: Draft | null, sizes: Sizes, tell: Tell, signal: AbortSignal): Promise<Sizing>;
    /** Calculates with the sizes that were prepared, and saves the result like the page does. */
    run(id: string, sizes: Sizes, tell: Tell, signal: AbortSignal): Promise<void>;
  };
  proposals: { list(calculation: string): Promise<readonly ProposalReading[]>; /** From the saved result as it stands; the same one is not made twice. */ make(calculation: string): Promise<ProposalReading>;
    /** Has the opening words written by the same function as the proposal page; they go into the files that are saved from then on. */ write(calculation: string, proposal: string): Promise<{ words: string; stress: readonly string[]; before?: unknown }>;
    /** Puts back what stood there before. */ rewrite(calculation: string, proposal: string, before: unknown): Promise<void> };
  /** The devices connected to this computer, grouped by plant. Only looks; never starts or stops the collecting. */ sites(): Promise<readonly SiteReading[]>;
  /** An alarm does not say which plant it is from. Null: they could not be read, which is not the same as none. */ alarms(open: boolean): Promise<readonly AlarmReading[] | null>;
  linked(conversation: string): string | undefined;
  link(conversation: string, calculation: string): Promise<void>;
  knowledge(question: string, signal: AbortSignal): Promise<HomeAiAnswer>;
  bills(file: Attachment, tell: (text: string) => void): Promise<BillZipReviewData>;
  /** Has the amounts of read bills added up once more, without anything that names the customer. True when they agree. */ recheck(months: readonly BillZipMonth[]): Promise<boolean>;
  memories: Memories;
  /** Lets a new project have its conversation at once. */ opened(record: ProjectRecord): Promise<string>;
  titleOf(conversation: string): string;
  draft(conversation: string): Promise<Draft | undefined>;
  keepDraft(conversation: string, seed: Draft | undefined): Promise<void>;
  /** What was read from files in this conversation and not used yet. */ reading(conversation: string): Promise<Reading | undefined>;
  keepReading(conversation: string, reading: Reading | undefined): Promise<void>;
  /** Names of places with their codes: 省、市、区县. */ region(text: string): Promise<{ code: string; name: string } | null>;
}
