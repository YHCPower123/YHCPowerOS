import { numbersIn } from './answer';
const units = [1, 1e3, 1e4, 1e6, 1e7, 1e8, 1e-3];
/** Whether this amount stands in what the user wrote, also as 万 or in the next larger unit. */
export function givenBy(value: number, said: readonly string[]): boolean {
  const near = (one: number, other: number) => Math.abs(one - other) <= Math.abs(other) * 1e-9;
  return [...numbersIn(said)].some(text => units.some(unit => near(Number(text) * unit, value)));
}
