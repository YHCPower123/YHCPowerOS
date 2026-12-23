import { afterEach, expect, it, vi } from "vitest";
import { acceptSession, configureAcceptance } from "../lib/acceptanceSession";
import { proposalCatalogApi } from "./proposalCatalog";

const profile = {
  mode: "LOOPBACK_ACCEPTANCE", environment: "local", origin: "http://127.0.0.1:18205",
  clientId: "admin-local-acceptance", credentialId: "accept-20261003-local-admin",
} as const;
const session = {
  mode: profile.mode, environment: profile.environment, clientId: profile.clientId,
  userId: "5d3afe73-f7ef-442c-93f3-05b07a90cb0c", displayName: "SYNTHETIC",
  csrfToken: "a".repeat(64), expiresAt: "2032-06-04T20:00:00Z",
  credentialExpiresAt: "2032-06-11T12:00:00Z",
};
const companyId = "11111111-1111-4111-8111-111111111111";
const company = { name: "SYNTHETIC", introduction: "", address: "", website: "", phone: "", cases: [], contacts: [] };
const save = () => proposalCatalogApi("CN", "companies").save(companyId, 0, company);
const deny = (detail: string) => Response.json({ detail }, { status: 403 });

afterEach(() => {
  configureAcceptance(null);
  vi.unstubAllGlobals();
});

it("reloads the current Admin session and retries the same save after a same-account token change", async () => {
  configureAcceptance(profile);
  acceptSession(session);
  const renewed = { ...session, csrfToken: "b".repeat(64) };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(deny("CSRF_REJECTED"))
    .mockResolvedValueOnce(Response.json(renewed))
    .mockResolvedValueOnce(Response.json({ id: companyId, revision: 1 }));
  vi.stubGlobal("fetch", fetcher);

  await expect(save()).resolves.toMatchObject({ id: companyId, revision: 1 });
  expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
    [`/api/v2/admin/proposal-catalog/companies/${companyId}?countryCode=CN`, "PUT"],
    ["/api/v1/acceptance/session", "GET"],
    [`/api/v2/admin/proposal-catalog/companies/${companyId}?countryCode=CN`, "PUT"],
  ]);
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("X-CSRF-Token")).toBe(session.csrfToken);
  expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get("X-CSRF-Token")).toBe(renewed.csrfToken);
  expect(fetcher.mock.calls[2]?.[1]?.body).toBe(fetcher.mock.calls[0]?.[1]?.body);
});

it.each([
  { ...session, csrfToken: "b".repeat(64), userId: "e364a453-96dc-494d-9af5-981566ea8f45" },
  session,
])("keeps the original save blocked if the refreshed identity changed or the token stayed the same", async (current) => {
  configureAcceptance(profile);
  acceptSession(session);
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(deny("CSRF_REJECTED"))
    .mockResolvedValueOnce(Response.json(current));
  vi.stubGlobal("fetch", fetcher);

  await expect(save()).rejects.toThrow("登录已过期");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("preserves a genuine country denial and does not try another write", async () => {
  configureAcceptance(profile);
  acceptSession(session);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(deny("DENIED_COUNTRY"));
  vi.stubGlobal("fetch", fetcher);

  await expect(save()).rejects.toThrow("当前账号没有该国家的维护权限");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
