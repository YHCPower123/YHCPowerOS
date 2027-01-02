/** How figures are set: the number large, its unit small, numbers under numbers. */
export const splitFigure = (text: string): readonly [before: string, number: string, unit: string] => {
  const found = /^([^\d-]*)(-?\d[\d,]*(?:\.\d+)?)\s*((?:[^\d\s:/-].{0,7})?)$/u.exec(text.trim());
  return found ? [found[1]!.trim(), found[2]!, found[3]!.trim()] : [text, '', ''];
};
export const numeric = (text: string) => /^-?\d[\d,]*(?:\.\d+)?\s*(?:%|[\p{L}/·]{0,8})$/u.test(text.trim());
/** Peak, high, flat, valley and deep valley, in the colours of the calculation pages. */
export { analysisBands as bands } from '../../application/couplingAnalysisProjection';
const two = (value: number) => String(value).padStart(2, '0');
export const clock = (at: string, seconds = false) => { const date = new Date(at); return Number.isNaN(+date) ? '' : `${two(date.getHours())}:${two(date.getMinutes())}${seconds ? `:${two(date.getSeconds())}` : ''}`; };
/** Years until the investment is back, out of the figures of a calculation. */
export const payback = (rows: readonly (readonly [string, string])[]) => { for (const [label, text] of rows) { const years = /回收期/u.test(label) && /(\d+(?:\.\d+)?)\s*年/u.exec(text); if (years) return { label, text, years: Number(years[1]) }; } return null; };
/** Round values for a scale, from at or below the lowest to at or above the highest, always with zero. */
export const axisSteps = (low: number, high: number): number[] => {
  const rough = (high - low || 1) / 4, power = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= rough * .999)!;
  const from = Math.floor(low / step + 1e-9), to = Math.max(from + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
};
