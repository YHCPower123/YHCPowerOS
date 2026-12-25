import { expect, it } from 'vitest';
import { entitlementLabel } from './accountManagement';

it('names every edition that can be paid for', () => {
  expect(entitlementLabel(['PERSONAL_MONTHLY'])).toBe('个人 OEM（按月）');
  expect(entitlementLabel(['TEAM', 'PERSONAL'])).toBe('团队 OEM、个人 OEM');
  expect([entitlementLabel([]), entitlementLabel(null), entitlementLabel(undefined)]).toEqual(['免费版', '—', '—']);
});
