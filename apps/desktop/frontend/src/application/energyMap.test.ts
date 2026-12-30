import { expect, it, vi } from 'vitest';
import { accessTo, type AccountAccess } from './accountAccess';
import { mapFault, openEnergyMap, partOf, readProvince, track, voltageColour } from './energyMap';

it('has no entry until the website opens the map', () => {
  expect(accessTo(null, 'energy-map').level).toBe('HIDE');
  expect(accessTo({ modules: {} } as unknown as AccountAccess, 'energy-map').level).toBe('HIDE');
  expect(accessTo(null, 'price-library').level).toBe('USE');
});
it('reads lines as a first point and steps', () => {
  expect(track([117000, 36500, 10, -20, -1000, 0])).toEqual([[117, 36.5], [117.01, 36.48], [116.01, 36.48]]);
  const found = readProvince({ lines: [[7, 500, 117000, 36500, 10, 0]] }, { places: [[9, 117120, 36650, 'WIND', 220, '示例风电场', '370100', 1]], figures: {} });
  expect(found.lines.features[0]!.properties).toEqual({ id: '7', colour: voltageColour(500) });
  expect(found.places[0]).toEqual({ no: 9, at: [117.12, 36.65], kind: 'WIND', kv: 220, name: '示例风电场', region: '370100', exact: true });
});
it('has one colour for each step of voltage', () => {
  expect(voltageColour(1000)).toBe(voltageColour(800));
  expect(new Set([1000, 750, 330, 220, 110].map(voltageColour)).size).toBe(5);
  expect(voltageColour(35)).toBe(voltageColour(110));
  expect(partOf('STATION', 750)).toBe(partOf('STATION', 500));
  expect(partOf('STATION', 500)).not.toBe(partOf('LINE', 500));
  expect(partOf('WIND', 220)).toBe('WIND');
});
it('asks only for files that are open, once, and again after a failure', async () => {
  const invoke = vi.fn(async (_: string, { tail }: { tail: string }) => tail === '' ? { version: 1, view: 'FULL', need: null, files: { 'lines-370000': 'a' }, provinces: [] } : { lines: [] });
  const map = openEnergyMap(4, invoke as never);
  await map.overview();
  expect(await map.province('440000')).toBeNull();
  await Promise.all([map.province('370000'), map.province('370000')]);
  expect(invoke.mock.calls.map(([, sent]) => sent)).toEqual([{ accountEpoch: 4, tail: '' }, { accountEpoch: 4, tail: '/files/lines-370000' }]);
  const broken = openEnergyMap(null, vi.fn().mockResolvedValueOnce({ files: { totals: 'a' } }).mockRejectedValueOnce(new Error('NETWORK')).mockResolvedValueOnce({ provinces: { 1: {} } }) as never);
  await broken.overview();
  await expect(broken.totals()).rejects.toThrow();
  expect(await broken.totals()).toEqual({ 1: {} });
});
it('says faults in plain words', () => { expect(mapFault(new Error('ENERGY_MAP_LIMIT_REACHED'))).toContain('明天'); expect(mapFault('X')).toContain('重试'); });
