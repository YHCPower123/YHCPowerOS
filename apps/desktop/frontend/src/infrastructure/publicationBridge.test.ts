import { expect, it } from 'vitest';
import { refreshPublishedCopies } from './publicationBridge';

it('reads again only the copies of what was published, and one failure does not stop the rest', async () => {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const invoke = async (command: string, args?: Record<string, unknown>) => {
    calls.push([command, args]);
    if (args?.modelCode === 'WIND') throw new Error('LOOPBACK_SCOPE_REFUSED');
    return null;
  };
  await refreshPublishedCopies(['tou', 'products'], 'CN', 4, invoke);
  expect(calls).toEqual([]);
  await refreshPublishedCopies(['params-models', 'knowledge', 'params-cable'], 'CN', 4, invoke);
  expect(calls.map(([command]) => command)).toEqual([
    ...Array(5).fill('read_simulation_preview_defaults'), 'read_storage_threshold_default',
    ...Array(3).fill('read_simulation_presets'), 'read_platform_knowledge']);
  expect(calls[0]![1]).toEqual({ accountEpoch: 4, countryCode: 'CN', modelCode: 'PV', refresh: true });
  expect(calls[6]![1]).toEqual({ country: 'CN', category: 'CABLE_LOSS_PROFILE', projectType: 'RESIDENTIAL', refresh: true });
});
