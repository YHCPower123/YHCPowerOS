import { beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptanceSession, configureAcceptance, catalogFetch, clearAcceptanceSession, acceptSession } from './acceptanceSession';
import { getOrCreateLocalAuditActor } from './localAuditActor';
import { fetchPublishedGeoOptions, fetchResidentialEffective } from '../api/catalog';

const profile = { mode: 'LOOPBACK_ACCEPTANCE' as const, environment: 'local' as const,
  origin: 'http://127.0.0.1:18205', clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' };
const session = { mode: 'LOOPBACK_ACCEPTANCE' as const, environment: 'local' as const,
  clientId: profile.clientId, userId: 'ec6fca6f-708b-4192-a2d4-a530cb06fca5', displayName: 'SYNTHETIC',
  csrfToken: 'a'.repeat(64), expiresAt: '2032-06-04T20:00:00Z', credentialExpiresAt: '2032-06-11T12:00:00Z' };

beforeEach(() => { vi.restoreAllMocks(); configureAcceptance(null); });

describe('bounded Admin acceptance transport', () => {
  it('wraps explicit fetch injection used by the real country/residential component with AbortSignal', async () => {
    configureAcceptance(profile); acceptSession(session);
    const controller = new AbortController();
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ countryCode: 'CN', status: 'MISSING', countries: [], regions: [], priceAreas: [], record: null }));
    await fetchPublishedGeoOptions('CN', undefined, fetcher, controller.signal);
    await fetchResidentialEffective('CN', 'synthetic-area', '2026-01', 'SYNTHETIC', fetcher, controller.signal);
    for (const [, init] of fetcher.mock.calls) {
      expect(new Headers(init.headers).get('X-YHCPower-Client-Id')).toBe(profile.clientId);
      expect(new Headers(init.headers).get('X-YHCPower-Actor-Id')).toBe(session.userId);
      expect(init.signal).toBe(controller.signal);
    }
  });
  it('uses the authenticated actor, client and CSRF without storing a secret', async () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    configureAcceptance(profile); acceptSession(session);
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    await catalogFetch('/api/v2/catalog/geo-grid/resolve', { method: 'POST', headers: { 'X-YHCPower-Actor-Id': 'browser-random' }, body: '{}' });
    const init = fetcher.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('X-YHCPower-Actor-Id')).toBe(session.userId);
    expect(headers.get('X-YHCPower-Client-Id')).toBe(profile.clientId);
    expect(headers.get('X-CSRF-Token')).toBe(session.csrfToken);
    expect(headers.has('Authorization')).toBe(false);
    expect(init.credentials).toBe('same-origin');
    expect(init.redirect).toBe('error');
    expect(getOrCreateLocalAuditActor()).toBe(session.userId);
    expect(storage).not.toHaveBeenCalled();
  });

  it('rejects foreign destinations, bearer/basic injection and missing sessions before fetch', async () => {
    configureAcceptance(profile);
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    await expect(catalogFetch('/api/v1/admin/catalog/geo-grid')).rejects.toThrow();
    acceptSession(session);
    for (const url of ['http://localhost:18302/api/test', '//attacker.invalid/api/test', 'https://attacker.invalid/']) {
      await expect(catalogFetch(url)).rejects.toThrow();
    }
    await expect(catalogFetch('/api/test', { headers: { Authorization: 'Basic SYNTHETIC' } })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not automatically replay a write after expiry', async () => {
    configureAcceptance(profile); acceptSession(session);
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 401 })); vi.stubGlobal('fetch', fetcher);
    expect((await catalogFetch('/api/test', { method: 'POST' })).status).toBe(401);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(acceptanceSession.value).toBeNull();
    expect(() => getOrCreateLocalAuditActor()).toThrow();
  });

  it('preserves non-profile transport and refuses cross-environment session responses', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', fetcher);
    await catalogFetch('/api/test');
    expect(fetcher).toHaveBeenCalledWith('/api/test', undefined);
    configureAcceptance(profile);
    expect(() => acceptSession({ ...session, environment: 'staging' })).toThrow();
    clearAcceptanceSession();
  });
});
