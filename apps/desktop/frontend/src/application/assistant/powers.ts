/** The functions of the program that the actions call: the very ones that the pages use. */
import type { BillZipReviewData } from '../billZipIntake';
import type { HomeAiAnswer } from '../homeConversation';
import type { ProjectAiSeed } from '../projectAi';
import type { ProjectRecord, RecordsPort } from '../projectRecords';
import type { Memories } from './memory';
import type { Attachment } from './registry';

export interface CalculationFile { id: string; name: string; savedAt: string | null }
/** Saved results of one calculation project, ready to be shown. */
export interface CalculationReading { metrics: readonly (readonly [string, string])[]; models: readonly string[]; /** The inputs were changed afterwards. */ outdated: boolean;
  /** 全投资累计净现金流 by year, where the saved result holds the yearly tables. */ years?: readonly { year: number; cny: string }[] }
export interface SiteReading {
  id: string; name: string; /** Its project in 项目档案. */ record: string | null; state: string; good: boolean;
  devices: readonly { name: string; state: string; tone?: 'GOOD' | 'WARN'; /** Of the newest value, as ISO time. */ at: string | null; values: readonly (readonly [label: string, text: string])[] }[];
}
export interface AlarmReading { id: number; title: string; level: string; text: string; point: string; state: string; stage: string; started: string; ended: string | null }
export interface ProposalReading { id: string; title: string; savedAt: string; basis: string; figures: readonly (readonly [label: string, text: string])[] }
export interface Powers {
  records(): RecordsPort | null;
  calculations: {
    list(): readonly CalculationFile[];
    read(id: string): Promise<CalculationReading | null>;
    /** Makes the calculation project on this computer and leaves it ready for the user's choice of sizes. */
    create(seed: ProjectAiSeed): Promise<string>;
  };
  proposals: { list(calculation: string): Promise<readonly ProposalReading[]>; /** From the saved result as it stands; the same one is not made twice. */ make(calculation: string): Promise<ProposalReading> };
  /** The devices connected to this computer, grouped by plant. Only looks; never starts or stops the collecting. */ sites(): Promise<readonly SiteReading[]>;
  /** An alarm does not say which plant it is from. */ alarms(open: boolean): Promise<readonly AlarmReading[]>;
  linked(conversation: string): string | undefined;
  link(conversation: string, calculation: string): Promise<void>;
  knowledge(question: string, signal: AbortSignal): Promise<HomeAiAnswer>;
  bills(file: Attachment, tell: (text: string) => void): Promise<BillZipReviewData>;
  memories: Memories;
  /** Lets a new project have its conversation at once. */ opened(record: ProjectRecord): Promise<string>;
  titleOf(conversation: string): string;
  draft(conversation: string): Promise<ProjectAiSeed | undefined>;
  keepDraft(conversation: string, seed: ProjectAiSeed | undefined): Promise<void>;
  /** Names of places with their codes: 省、市、区县. */ region(text: string): Promise<{ code: string; name: string } | null>;
}
