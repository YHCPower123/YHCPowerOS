// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import CloudProjectAllowanceCard from './CloudProjectAllowanceCard.vue';

const pack = { projects: 100, startsAt: '2026-12-01T00:00:00+08:00', expiresAt: '2100-12-01T00:00:00+08:00', renewed: false };
const add = { sku: 'PROJECTS-100', kind: 'PROJECT_PACK' as const, amountFen: 9900, points: 0 };
const renew = { ...add, sku: 'PROJECTS-100-RENEW' };

it('shows what is used and bought, and offers another year or more projects', async () => {
  const wrapper = mount(CloudProjectAllowanceCard, { props: { canPay: true, offers: [add, renew],
    allowance: { limit: 200, added: 100, used: 137, keepDays: null, packs: [pack] } } });
  expect(wrapper.text()).toContain('已保存 137 / 200 个');
  expect(wrapper.text()).toContain('其中加购 100 个');
  expect(wrapper.text()).toMatch(/加购 100 个，2100年12月1日到期/);
  await wrapper.get('[data-add-projects]').trigger('click');
  await wrapper.get('[data-renew-projects]').trigger('click');
  expect(wrapper.emitted('buy')).toEqual([[add], [renew]]);
  expect(wrapper.get('[data-add-projects]').text()).toBe('加购 100 个 ¥99／年');
});

it('sells nothing to a free account', () => {
  const wrapper = mount(CloudProjectAllowanceCard, { props: { canPay: true, offers: [],
    allowance: { limit: 10, added: 0, used: 2, keepDays: 15, packs: [] } } });
  expect(wrapper.text()).toContain('临时保存，每个 15 天');
  expect(wrapper.find('button').exists()).toBe(false);
});
