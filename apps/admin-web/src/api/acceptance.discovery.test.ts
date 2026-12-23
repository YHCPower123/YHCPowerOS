import { afterEach, expect, it, vi } from 'vitest';
import { discoverAcceptance } from './acceptance';
import { configureAcceptance, acceptanceProfile } from '../lib/acceptanceSession';
const isolated = { mode: 'LOOPBACK_ACCEPTANCE', environment: 'local', origin: 'http://127.0.0.1:18458', clientId: 'admin-local-knowledge-acceptance', credentialId: 'accept-20261003-local-knowledge-admin' };
afterEach(() => { configureAcceptance(null); vi.unstubAllGlobals(); });
it('accepts only the complete fixed knowledge tuple and keeps old local valid', async () => {
  for (const p of [isolated, { ...isolated, origin: 'http://127.0.0.1:18205', clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' }]) {
    vi.stubGlobal('location', { origin: p.origin });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(p)).mockResolvedValueOnce(new Response('{}', { status: 401 })));
    expect(await discoverAcceptance()).toBe('LOOPBACK_ACCEPTANCE');
    expect(acceptanceProfile.value?.clientId).toBe(p.clientId);
  }
});
it('rejects mixed, arbitrary and foreign-origin descriptors before session reads', async () => {
  for (const p of [{ ...isolated, clientId: 'admin-local-acceptance' }, { ...isolated, credentialId: 'accept-20261003-local-admin' }, { ...isolated, origin: 'http://127.0.0.1:18459' }, { ...isolated, environment: 'staging' }]) {
    vi.stubGlobal('location', { origin: p.origin }); const fetcher = vi.fn().mockResolvedValue(Response.json(p)); vi.stubGlobal('fetch', fetcher);
    await expect(discoverAcceptance()).rejects.toThrow(); expect(fetcher).toHaveBeenCalledTimes(1);
  }
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:18205' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(isolated)));
  await expect(discoverAcceptance()).rejects.toThrow();
});
