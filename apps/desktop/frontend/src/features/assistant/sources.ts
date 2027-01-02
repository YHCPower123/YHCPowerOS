import type { Answer, Piece } from '../../application/assistant/answer';
import type { AnswerEntry } from '../../application/assistant/desk';
/** Where the figures of an answer come from, in the order in which the answer uses them. */
export function sourcesOf(entry: AnswerEntry, answer: Answer): { step: string; source: string; at: string }[] {
  const found = new Map<string, string>(), look = (pieces: readonly Piece[]) => { for (const piece of pieces) if ('figure' in piece && !found.has(piece.step)) found.set(piece.step, piece.source); };
  look(answer.lead); look(answer.figures);
  for (const part of answer.parts) for (const block of part.blocks) {
    if (block.kind === 'TEXT') block.lines.forEach(look); else if (block.kind === 'LIST') block.items.forEach(look); else { block.head.forEach(look); block.rows.forEach(row => row.forEach(look)); }
  }
  return [...found].map(([step, source]) => ({ step, source, at: entry.steps.find(row => row.id === step)?.at ?? entry.at }));
}
