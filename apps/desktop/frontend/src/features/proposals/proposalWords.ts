/**
 * The opening words of a saved proposal and what it stresses, written by AI on request. Kept on this computer beside the
 * proposal, so that the page and the conversation show and export the same ones. No figure of the proposal is touched.
 */
import { visualScope } from '../../infrastructure/projectVisuals';
import { projectProposalData } from './proposalDocument';
import { proposalPort, type OpenProposal, type ProposalCopy } from './proposalModels';
import { makeStorageSnapshotV1 } from './storageOfficialProposal';

export const stressNames: Readonly<Record<ProposalCopy['highlights'][number], string>> = { investment: '关键投资指标', operations: '首年运行', cooperation: '合作模式与双方收益' };
type Saved = Pick<OpenProposal['proposal'], 'proposalId' | 'archiveSha256'>;
const keyOf = (account: string | null | undefined, project: string, saved: Saved) => `yhcpower.proposal.words.${visualScope(account, project)}:${saved.proposalId}:${saved.archiveSha256}`;

export function readProposalWords(account: string | null | undefined, project: string, saved: Saved): ProposalCopy | undefined {
  try {
    const copy = JSON.parse(localStorage.getItem(keyOf(account, project, saved)) ?? 'null') as ProposalCopy | null;
    return copy && typeof copy.introduction === 'string' && copy.introduction && Array.isArray(copy.highlights) ? { introduction: copy.introduction, highlights: copy.highlights.filter(key => key in stressNames) } : undefined;
  } catch { return undefined; }
}
export function keepProposalWords(account: string | null | undefined, project: string, saved: Saved, copy: ProposalCopy | undefined): void {
  const key = keyOf(account, project, saved);
  if (copy) localStorage.setItem(key, JSON.stringify(copy)); else localStorage.removeItem(key);
}
/** Asks for them. What goes out is which models there are and whether the transformer was estimated, nothing else. */
export async function writeProposalWords(account: string | null | undefined, opened: OpenProposal, result = projectProposalData(opened)): Promise<ProposalCopy> {
  const project = opened.archive.projectId, copy = await proposalPort.arrange(project, result.actual.models.map(model => model.modelCode),
    makeStorageSnapshotV1(opened, result).values.transformerKva.status === 'ESTIMATED');
  keepProposalWords(account, project, opened.proposal, copy);
  return copy;
}
