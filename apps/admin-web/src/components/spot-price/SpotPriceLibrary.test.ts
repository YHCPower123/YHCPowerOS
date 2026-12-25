import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import SpotPriceLibrary from './SpotPriceLibrary.vue';

const region = (regionObjectId: string, level: string, parentRegionObjectId: string | null = null) => ({ regionObjectId, level, parentRegionObjectId, regionCode: regionObjectId, displayName: regionObjectId });
const options = (regions: object[]) => ({ countryCode: 'CN', countries: [], regions, priceAreas: [] });

it('reads the cities of a province when that province is looked at', async () => {
  const port = {
    geo: vi.fn(), provinces: vi.fn(async () => options([region('甲省', 'PROVINCE'), region('乙省', 'PROVINCE')])),
    province: vi.fn(async (_country: string, id: string) => options([region(id, 'PROVINCE'), region(`${id}的市`, 'CITY', id)])),
    nodes: vi.fn(async () => []), year: vi.fn(async () => []), month: vi.fn(async () => null),
  };
  const view = mount(SpotPriceLibrary, { props: { countryCode: 'CN', actorId: 'a', port: port as never } });
  await flushPromises();
  expect(view.text()).toContain('甲省的市');
  expect(view.text()).not.toContain('乙省的市');
  const choose = async (name: string) => { await view.findAll('button').find(button => button.text() === name)!.trigger('click'); await flushPromises(); };
  await choose('乙省');
  expect(view.text()).toContain('乙省的市');
  await choose('甲省');
  expect(port.province.mock.calls.map(call => call[1])).toEqual(['甲省', '乙省']);
  expect(port.geo).not.toHaveBeenCalled();
  view.unmount();
});
