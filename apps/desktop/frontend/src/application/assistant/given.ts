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
// What may stand around a name in a sentence. Inside a longer name ("二号仓库" in front of "号仓库") it is another name.
const around = '项目|方案|测算|结果|收益|投资|回本|回收|光伏|储能|充电桩|风电|柴油';
const leads = new RegExp(`(?:^|[\\s，,。、；：:“"《（(把将给看查找问请帮我的在和跟]|${around}|一下|打开|导出|生成|关于)$`, 'u'), follows = new RegExp(`^(?:$|[\\s，,。、；：:？?！!”"》）)的在有能要是呢这那和跟]|${around}|多久|什么时候|几年)`, 'u');
/**
 * The project that the user names in the sentence: a whole name, or a part of one of three letters and more that stands by itself.
 * It is given back in the user's own words; whether only one project is meant, the action judges that is called with it.
 */
export function namedIn(said: string, names: readonly string[]): string | undefined {
  const whole = [...new Set(names)].filter(name => name.length > 1 && said.includes(name)).sort((a, b) => b.length - a.length);
  // Two different ones in a sentence are not for the program to choose from.
  if (whole.length) return whole.slice(1).every(name => whole[0]!.includes(name)) ? whole[0] : undefined;
  const parts = new Set<string>();
  for (const name of names) for (let size = name.length - 1; size >= 3; size--) for (let at = 0; at + size <= name.length; at++) {
    const part = name.slice(at, at + size), from = said.indexOf(part);
    if (from >= 0 && !new RegExp(`^(?:${around})+$`, 'u').test(part) && leads.test(said.slice(0, from)) && follows.test(said.slice(from + size))) parts.add(part);
  }
  const rows = [...parts].sort((a, b) => b.length - a.length);
  return rows.slice(1).every(part => rows[0]!.includes(part)) ? rows[0] : undefined;
}
/** What a name has in common with the user's own words: a name that only the model brought up does not count. */
export function spokenOf(name: string, said: readonly string[]): boolean {
  const size = Math.min(3, name.length);
  return Array.from({ length: name.length - size + 1 }, (_, i) => name.slice(i, i + size)).some(part => said.some(text => text.includes(part)));
}
