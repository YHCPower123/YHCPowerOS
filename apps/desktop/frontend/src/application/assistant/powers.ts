/** The functions of the program that the actions call: the very ones that the pages use. */
import type { BillZipReviewData } from '../billZipIntake';
import type { HomeAiAnswer } from '../homeConversation';
import type { ProjectAiSeed } from '../projectAi';
import type { ProjectRecord, RecordsPort } from '../projectRecords';
import type { Memories } from './memory';
import type { Attachment } from './registry';

export interface CalculationFile { id: string; name: string; savedAt: string | null }
/** Saved results of one calculation project, ready to be shown. */
export interface CalculationReading { metrics: readonly (readonly [string, string])[]; models: readonly string[]; /** The inputs were changed afterwards. */ outdated: boolean }
export interface Powers {
  records(): RecordsPort | null;
  calculations: {
    list(): readonly CalculationFile[];
    read(id: string): Promise<CalculationReading | null>;
    /** Makes the calculation project on this computer and leaves it ready for the user's choice of sizes. */
    create(seed: ProjectAiSeed): Promise<string>;
  };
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
