import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import RegionFilter from './RegionFilter.vue';

const props = { countries: [{ countryCode: 'CN', displayName: '中国' }, { countryCode: 'VN', displayName: '越南' }], country: 'CN',
  provinces: [{ value: 'he', label: '河北省' }], province: '', cities: [{ value: 'zjk', label: '张家口市' }], city: '' };

it('offers the same region choices on every page, with the page rows below them', async () => {
  const wrapper = mount(RegionFilter, { props, slots: { default: '<div data-own-row />' } });
  expect(wrapper.findAll('label').map(label => label.text().slice(0, 2))).toEqual(['国家', '省份', '城市', '区县']);
  expect(wrapper.find('[data-own-row]').exists()).toBe(true);
  await wrapper.get('[data-country-select]').setValue('VN');
  await wrapper.get('[data-value="he"]').trigger('click');
  expect(wrapper.emitted('country')).toEqual([['VN']]);
  expect(wrapper.emitted('province')).toEqual([['he']]);
  await wrapper.setProps({ province: 'he' });
  await wrapper.findAll('[data-region-cascade] select')[1]!.setValue('zjk');
  expect(wrapper.emitted('city')).toEqual([['zjk']]);
});

it('stops at the level that the data has', () => {
  expect(mount(RegionFilter, { props: { ...props, depth: 'province' } }).findAll('[data-region-cascade] select')).toHaveLength(1);
});
