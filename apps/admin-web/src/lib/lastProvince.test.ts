import { afterEach, expect, it } from 'vitest';
import { openingProvince, rememberProvince } from './lastProvince';

afterEach(() => localStorage.clear());
const provinces = [{ regionCode: 'CN_P_11' }, { regionCode: 'CN_P_33' }];

it('opens on the province last looked at, and on the first one otherwise', () => {
  expect(openingProvince(provinces)).toBe(provinces[0]);
  rememberProvince('CN_P_33');
  expect(openingProvince(provinces)).toBe(provinces[1]);
  rememberProvince(undefined);
  expect(openingProvince(provinces)).toBe(provinces[1]);
  expect(openingProvince([provinces[0]!])).toBe(provinces[0]);
  expect(openingProvince([])).toBeUndefined();
});
