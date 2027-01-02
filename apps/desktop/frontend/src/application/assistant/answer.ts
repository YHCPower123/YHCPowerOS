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
      // “{{a1}} 个” after a figure that already says “2 个”.
      const unit = /\d\s*(\p{L}{1,4})$/u.exec(figure?.text ?? '')?.[1], again = unit && /^\s*(\p{L}{1,4}?)(?=[\s，。；、：）,.;)]|$|(?<=[个项张件台])(?!别))/u.exec(inner.slice(at));
      if (again && again[1] === unit) at += again[0].length;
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

const due = /(?:(?:还有|还剩|剩余|剩下|只剩|已经过去|已经过期|已过去|已过期|已经过|已过|过期|逾期|超期)(?:了)?\s*)?(\d{1,4})\s*天(?:后|以后|之后)?|(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?|(\d{1,2})\s*月\s*(\d{1,2})\s*日/gu;
const before = /(?:还有|还剩|剩余|剩下|只剩|已经过去|已经过期|已过去|已过期|已经过|已过)(?:了)?\s*$/u;
/**
 * Days and dates that the model wrote itself or put to the wrong matter. A line is held against the matters it names:
 * with one matter the program writes what was found, with several it only marks what fits none of them.
 */
export function mendDues(text: string, figures: Figures): { text: string; wrong: string[] } {
  const found = Object.entries(figures).flatMap(([id, row]) => {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(row.text), days = /(\d+)\s*天/u.exec(row.text);
    if (!date && !days && row.text !== '今天到期') return [];
    return [{ id, date: !!date, value: date ? [Number(date[1]), Number(date[2]), Number(date[3])].join('-') : days?.[1] ?? '0', short: date ? [Number(date[2]), Number(date[3])].join('-') : '',
      names: row.label.replace(/到期日$/u, '').split('：').map(name => name.replaceAll(' ', '')).filter(name => name.length > 1) }];
  });
  if (!found.length) return { text, wrong: [] };
  const wrong: string[] = [];
  const rows = text.split('\n').map(line => {
    const bare = line.replaceAll(' ', ''), named = found.filter(row => row.names.some(name => bare.includes(name)));
    if (!named.length) return line;
    const only = (date: boolean) => { const rows = named.filter(row => row.date === date); return new Set(rows.map(row => row.value)).size === 1 ? rows[0]! : null; };
    let out = '', at = 0;
    // A number that stands for another matter than the line speaks of.
    const marked = line.replace(mark, (all, id: string) => { const own = found.find(row => row.id === id); return !own || named.includes(own) ? all : only(own.date) ? `{{${only(own.date)!.id}}}` : all; });
    for (const hit of marked.matchAll(due)) {
      const date = !hit[1], value = hit[1] ? String(Number(hit[1])) : hit[2] ? [hit[2], hit[3], hit[4]].map(Number).join('-') : [hit[5], hit[6]].map(Number).join('-');
      const rows = named.filter(row => row.date === date), right = rows.find(row => (hit[5] ? row.short : row.value) === value) ?? only(date);
      out += marked.slice(at, hit.index);
      if (right) out += `{{${right.id}}}`; else { out += hit[0]; if (rows.length) wrong.push(...hit[0].match(numbers)!.map(plain)); }
      at = hit.index + hit[0].length;
    }
    out += marked.slice(at);
    // “还剩 还有 18 天” would say it twice.
    return out.split(/(\{\{a\d+\}\})/u).map((part, i, all) => i + 1 < all.length && i % 2 === 0 && found.some(row => !row.date && `{{${row.id}}}` === all[i + 1]) ? part.replace(before, '') : part).join('');
  });
  return { text: rows.join('\n'), wrong };
}
