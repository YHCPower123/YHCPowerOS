// @vitest-environment node
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { createWebCatalog } from './webCatalog';

type Data = Record<string, any>;
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const server = (answer: (path: string) => unknown) => {
  const send = vi.fn(async (path: string) => {
    const value = answer(path);
    return new Response(Buffer.isBuffer(value) ? new Uint8Array(value) : JSON.stringify(value));
  });
  return { send, catalog: createWebCatalog(send) };
};

it('keeps what it read for this page and lets a caller change its own copy', async () => {
  const { send, catalog } = server(() => ({ items: [] }));
  const ask = () => catalog.commands.list_load_configurations!({ country: 'CN' }) as Promise<Data>;
  (await ask()).items = 'changed';
  expect((await ask()).items).toEqual([]);
  expect(send).toHaveBeenCalledTimes(1);
  catalog.clear();
  await ask();
  expect(send).toHaveBeenCalledTimes(2);
});

it('asks again after a failed read', async () => {
  let down = true;
  const { catalog } = server(() => { if (down) throw Error('WEB_HTTP_502'); return { ok: 1 }; });
  const ask = () => catalog.commands.read_proxy_tariff_rules!({ countryCode: 'CN' }) as Promise<Data>;
  await expect(ask()).rejects.toThrow('WEB_HTTP_502');
  down = false;
  await expect(ask()).resolves.toEqual({ ok: 1 });
});

it('lists a product category by name across server pages, as the desktop does', async () => {
  const names = ['乙', '甲', 'B', 'a', 'A'];
  const rows = names.map((name, index) => ({ productId: `P${index}`, draft: { name } }));
  const { catalog } = server(path => {
    const offset = Number(new URL(path, 'https://x').searchParams.get('offset'));
    return { items: rows.slice(offset, offset + 2), total: rows.length };
  });
  const page = await catalog.commands.list_products!({ countryCode: 'CN', query: { source: 'PLATFORM', category: 'STORAGE', limit: 3, offset: 1 } }) as Data;
  expect(page.total).toBe(5);
  expect(page.items.map((row: Data) => row.draft.name)).toEqual(['B', 'a', '乙']);
});

it('reads the spot prices of a project region, and refuses a month that changed since the list', async () => {
  const row = (billingPeriod: string, nodeId = 'N') => ({ release: { releaseId: `R-${billingPeriod}` }, data: { nodeId, billingPeriod, regionObjectId: 'province' } });
  const { send, catalog } = server(path => {
    const query = new URL(path, 'https://x').searchParams, month = query.get('businessMonth');
    return !month ? { records: [row('2025-12'), row('2026-01')] }
      : month === '2026-02' ? { status: 'MISSING', record: null } : { status: 'RESOLVED', record: row(month) };
  });
  const read = (request: Data) => catalog.commands.read_spot_library!({ request: {
    source: 'platform', countryCode: 'CN', scope: { scopeType: 'GLOBAL', ownerOemId: null }, regionObjectIds: ['city', 'province'], nodeId: 'N', ...request } }) as Promise<Data>;
  expect(await read({ mode: 'nodes' })).toHaveLength(2);
  expect(send.mock.calls[0]![0]).toBe('/api/v2/catalog/realtime-tariffs/year?countryCode=CN&regionObjectId=city&scopeType=GLOBAL&year=9998&includeNavigation=true');
  expect((await read({ mode: 'year', year: 2026 })).map((item: Data) => item.data.billingPeriod)).toEqual(['2026-01']);
  expect((await read({ mode: 'month', month: '2026-01', expectedReleaseId: 'R-2026-01' })).release.releaseId).toBe('R-2026-01');
  expect(await read({ mode: 'month', month: '2026-02' })).toBeNull();
  await expect(read({ mode: 'month', month: '2026-01', expectedReleaseId: 'older' })).rejects.toThrow('SPOT_VERSION_CONFLICT');
  await expect(read({ mode: 'month', month: '2026-01', regionObjectIds: ['city'] })).rejects.toThrow('SPOT_VERSION_CONFLICT');
  expect(await read({ source: 'personal', mode: 'nodes' })).toEqual([]);
});

function weather(change: (metadata: Data) => void = () => {}) {
  const file = gzipSync(JSON.stringify({
    values: { ghi_w_m2: Array.from({ length: 8784 }, (_, hour) => hour < 744 ? hour : 0) },
    coverage: { ghi_w_m2: [[8784, 1, 1, 1]] }, units: { ghi_w_m2: 'W/m2' },
  }));
  const body: Data = { countryCode: 'CN', regionObjectId: 'r', year: 2024, level: 'CITY', coordinates: [24.8, 113.6], coordinateSource: 's',
    artifactSha256: hash(file), summary: { ghi_w_m2: {} } };
  change(body);
  const text = JSON.stringify(body), version = hash(text);
  const envelope = { metadata: { ...body, resourceVersion: version }, canonicalMetadataJson: text, artifactByteLength: file.length };
  return { envelope, file, version, months: { country: 'CN', region: 'r', year: 2024, version, requests: [{ month: 1, field: 'ghi_w_m2' }] } };
}

it('cuts a month out of the published weather file after checking it', async () => {
  const data = weather();
  const { send, catalog } = server(path => path.includes('/annual?') ? data.file : data.envelope);
  const [first] = await catalog.commands.weather_months!(data.months) as Data[];
  expect(first!.Ok.values).toHaveLength(744);
  expect(first!.Ok.summary).toMatchObject({ validHours: 744, min: 0, max: 743 });
  await catalog.commands.weather_months!({ ...data.months, requests: [{ month: 2, field: 'ghi_w_m2' }] });
  expect(send).toHaveBeenCalledTimes(2);
});

it('refuses a weather file that is not the published one', async () => {
  const data = weather(metadata => { metadata.artifactSha256 = '0'.repeat(64); });
  const { catalog } = server(path => path.includes('/annual?') ? data.file : data.envelope);
  const outcome = await Promise.resolve(catalog.commands.weather_months!(data.months)).catch(error => [{ Err: error.message }]) as Data[];
  expect(outcome[0]!.Err).toBe('WEATHER_HASH_MISMATCH');
});
