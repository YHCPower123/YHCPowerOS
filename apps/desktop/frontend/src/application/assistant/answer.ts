/** Reads an answer: the conclusion first, then its parts, with every figure leading to where it came from. */
import type { Figures } from './executor';

export type Piece = { text: string; strong?: true } | { figure: string; label: string; text: string; source: string; step: string } | { doubt: string };
export type Block = { kind: 'TEXT'; lines: readonly Piece[][] } | { kind: 'LIST'; ordered: boolean; items: readonly Piece[][] } | { kind: 'TABLE'; head: readonly Piece[][]; rows: readonly (readonly Piece[][])[] };
export interface Answer {
  lead: readonly Piece[]; figures: readonly Extract<Piece, { figure: string }>[];
  parts: readonly { title: string; blocks: readonly Block[] }[];
  next: readonly string[]; /** Numbers of the habits that were used. */ habits: readonly string[];
  /** How many numbers have no source. */ doubts: number;
}
const mark = /\{\{\s*([am]\d{1,5})\s*\}\}/gu, numbers = /\d+(?:,\d{3})*(?:\.\d+)?/gu;
const plain = (value: string) => value.replaceAll(',', '').replace(/(\.\d*?)0+$/u, '$1').replace(/\.$/u, '').replace(/^0+(?=\d)/u, '');
/** Every number that stands in something the user said or an action found. */
export const numbersIn = (texts: readonly string[]) => new Set(texts.flatMap(text => text.match(numbers) ?? []).map(plain));

/** `known`: numbers that may be repeated, see numbersIn. `open`: the answer is still being written. */
export function readAnswer(text: string, figures: Figures, known: ReadonlySet<string>, open = false): Answer {
  let doubts = 0;
  const bare = (value: string, strong: boolean): Piece[] => {
    const pieces: Piece[] = [];
    let at = 0;
    const put = (part: string) => { if (part) pieces.push(strong ? { text: part, strong } : { text: part }); };
    for (const found of value.matchAll(numbers)) {
      // Whether a number is known is only decided once the answer is complete.
      if (open || known.has(plain(found[0]))) continue;
      put(value.slice(at, found.index));
      pieces.push({ doubt: found[0] }); doubts++;
      at = found.index + found[0].length;
    }
    put(value.slice(at));
    return pieces;
  };
  const words = (value: string): Piece[] => value.split(/(\*\*[^*]+\*\*)/u).flatMap(part => {
    const strong = part.startsWith('**') && part.endsWith('**') && part.length > 4, inner = (strong ? part.slice(2, -2) : part).replaceAll('**', '').replaceAll('`', '');
    const pieces: Piece[] = [];
    let at = 0;
    for (const found of inner.matchAll(mark)) {
      pieces.push(...bare(inner.slice(at, found.index), strong));
      const figure = figures[found[1]!];
      if (figure) pieces.push({ figure: found[1]!, ...figure });
      else if (found[1]!.startsWith('a')) { pieces.push({ doubt: '（没有找到这个数字）' }); doubts++; }
      at = found.index + found[0].length;
    }
    return [...pieces, ...bare(inner.slice(at), strong)];
  });
  const lines = (open ? text.replace(/\{\{?[^}]*\}?$/u, '') : text).replaceAll('\r', '').split('\n').map(row => row.trim());
  const answer = { lead: [] as Piece[], figures: [] as Answer['figures'][number][], parts: [] as { title: string; blocks: Block[] }[], next: [] as string[], habits: [] as string[] };
  let asking = false;
  const part = () => answer.parts.at(-1) ?? (answer.parts.push({ title: '', blocks: [] }), answer.parts.at(-1)!);
  for (const [i, row] of lines.entries()) {
    if (!row || /^-{3,}$/u.test(row)) continue;
    const keys = /^\**关键数字\**\s*[：:]\s*(.*)$/u.exec(row), habit = /^\**用到的习惯\**\s*[：:]\s*(.*)$/u.exec(row);
    if (habit) { answer.habits.push(...[...habit[1]!.matchAll(mark)].map(found => found[1]!)); continue; }
    if (keys) {
      const found = words(keys[1]!).filter((piece): piece is Answer['figures'][number] => 'figure' in piece).slice(0, 4);
      answer.figures.push(...found);
      if (found.length || !keys[1]!.trim()) continue;
    }
    if (/^(?:#{1,4}\s*)?\**接下来\**\s*[：:]?\**$/u.test(row)) { asking = true; continue; }
    const title = /^#{1,4}\s+(.+)$/u.exec(row);
    if (title) { asking = false; answer.parts.push({ title: title[1]!.replaceAll('**', ''), blocks: [] }); continue; }
    const item = /^(?:([-*•])|(\d{1,2})[.、)])\s+(.+)$/u.exec(row);
    if (asking && item) { if (answer.next.length < 3) answer.next.push(item[3]!.replace(mark, (_all, id: string) => figures[id]?.text ?? '').replaceAll('**', '')); continue; }
    asking = false;
    if (!answer.lead.length && !item && !row.startsWith('|')) { answer.lead = words(row); continue; }
    const blocks = part().blocks, last = blocks.at(-1);
    if (item) {
      if (last?.kind === 'LIST' && last.ordered === !!item[2]) (last.items as Piece[][]).push(words(item[3]!));
      else blocks.push({ kind: 'LIST', ordered: !!item[2], items: [words(item[3]!)] });
    } else if (row.startsWith('|') && row.endsWith('|')) {
      const cells = row.slice(1, -1).split('|').map(cell => cell.trim());
      if (cells.every(cell => /^:?-+:?$/u.test(cell))) continue;
      if (last?.kind === 'TABLE' && lines[i - 1]!.startsWith('|')) (last.rows as Piece[][][]).push(last.head.map((_cell, n) => words(cells[n] ?? '')));
      else blocks.push({ kind: 'TABLE', head: cells.map(words), rows: [] });
    } else if (last?.kind === 'TEXT' && lines[i - 1]) (last.lines as Piece[][]).push(words(row));
    else blocks.push({ kind: 'TEXT', lines: [words(row)] });
  }
  return { ...answer, parts: answer.parts.filter(row => row.title || row.blocks.length), doubts };
}
/** The answer as plain words, for the clipboard and for what the model is reminded of. */
export const answerText = (text: string, figures: Figures) => text.replace(mark, (_all, id: string) => figures[id]?.text ?? '');
