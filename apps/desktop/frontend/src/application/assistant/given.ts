import { readPvAssessmentEnergy } from '../consumptionIntake';
import { Exact } from '../economicDecimal';
import { numbersIn } from './answer';
const units = [1, 1e3, 1e4, 1e6, 1e7, 1e8, 1e-3];
/** Whether this amount stands in what the user wrote, also as 万 or in the next larger unit. */
export function givenBy(value: number, said: readonly string[]): boolean {
  const near = (one: number, other: number) => Math.abs(one - other) <= Math.abs(other) * 1e-9;
  return [...numbersIn(said)].some(text => units.some(unit => near(Number(text) * unit, value)));
}
/** The use of one month that the user last spoke of, as long as no use of a year came after it. */
export function monthGiven(said: readonly string[]): string | null {
  for (const text of [...said].reverse()) {
    const energy = readPvAssessmentEnergy(text.replace(/每?个月/gu, '每月'));
    if (energy?.period) return energy.period === 'MONTHLY' ? energy.kwh : null;
  }
  return null;
}
/** Whether this is that month, or what comes out when somebody takes it twelve times. */
export const ofMonth = (value: number, month: string) => [month, Exact.of(month).mul('12').text()].some(text => Number(text) === value);
/** One question that says by itself what it is about: then the library is asked in the user's own words, as a rewording loses what matters (“我们公司”). */
export const standsAlone = (text: string) => text.length >= 6 && text.length <= 80 && !/^(?:那|它|这|还有|继续|接着|为什么)|它|这个|那个|这种|那种|这些|刚才|上面|前面|上次|顺便|另外|然后/u.test(text);
/** What a name has in common with the user's own words: a name that only the model brought up does not count. */
export function spokenOf(name: string, said: readonly string[]): boolean {
  const size = Math.min(3, name.length);
  return Array.from({ length: name.length - size + 1 }, (_, i) => name.slice(i, i + size)).some(part => said.some(text => text.includes(part)));
}
