import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App.vue";
import { desktopModules } from "../../../packages/ui-components/src/desktopModules";
import { adminMenu } from "./lib/adminMenu";
import VersionStatusView from "./views/VersionStatusView.vue";

// A page that only reports unsaved changes.
vi.mock("./views/LogsView.vue", () => ({ __esModule: true, default: { emits: ["guard"], template: '<button data-test-guard @click="$emit(\'guard\', true)">edit</button>' } }));

const VERSION = {
  contractVersion: "1.0.0",
  applicationVersion: "0.1.0",
  environment: "staging",
  gitCommit: "0123456789abcdef0123456789abcdef01234567",
  buildId: "build-20260921-001",
  artifactSha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  builtAt: "2026-09-21T10:00:00Z",
  schemaVersion: "0001",
} as const;

const READY = {
  status: "ready",
  service: "platform-api",
  environment: "staging",
  database: "ready",
} as const;

const NOT_READY = {
  status: "not_ready",
  service: "platform-api",
  environment: "staging",
  database: "unavailable",
} as const;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockApiStatus(readiness = jsonResponse(READY)) {
  return vi.fn(async (url: string) => {
    if (url === "/version") return jsonResponse(VERSION);
    if (url === "/health/ready") return readiness.clone();
    return jsonResponse({}, 404);
  });
}

async function renderWithFetch(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  const wrapper = mount(App);
  await flushPromises();
  return wrapper;
}

async function renderVersion(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  const wrapper = mount(VersionStatusView);
  await flushPromises();
  return wrapper;
}

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "#/home");
});

const OWNER = { displayName: "负责人", owner: true, roles: [] };
const STAFF = { displayName: "业务甲", owner: false, roles: ["RULES"] };
function admin(profile: object, extra: (path: string) => unknown = () => undefined) {
  const paths: string[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://synthetic").pathname;
    paths.push(path);
    if (path === "/api/v2/admin/me") return jsonResponse(profile);
    if (path === "/api/v2/admin/overview") return jsonResponse({ drafts: [], latestMonths: [], recent: [] });
    const body = extra(path);
    return body === undefined ? jsonResponse({}, 404) : jsonResponse(body);
  });
  return { paths, mock };
}
const groupButton = (wrapper: VueWrapper, key: string) => wrapper.find(`[data-menu-group="${key}"]`);
async function openPage(wrapper: VueWrapper, group: string, page: string) {
  await groupButton(wrapper, group).trigger("click");
  await wrapper.get(`[data-group-cards] [data-page="${page}"]`).trigger("click");
}

describe("Admin menu", () => {
  it("shows only the groups in the menu and every page of a group as a card", async () => {
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    expect(wrapper.findAll("nav button").map(button => button.text())).toEqual(adminMenu.map(group => group.title));
    for (const group of adminMenu.filter(row => row.pages.length > 1)) {
      await groupButton(wrapper, group.key).trigger("click");
      expect(wrapper.findAll("[data-group-cards] [data-page]").map(card => card.attributes("data-page")), group.title).toEqual(group.pages.map(page => page.key));
    }
    const titles = adminMenu.flatMap(group => group.pages.map(page => page.title));
    expect(new Set(titles).size).toBe(titles.length);
    wrapper.unmount();
  });

  it("has a card for every desktop tool", () => {
    const linked = new Set(adminMenu.flatMap(group => group.pages.flatMap(page => page.tools ?? [])));
    expect(desktopModules.filter(tool => !linked.has(tool.id)).map(tool => tool.title)).toEqual([]);
  });

  it("still opens the old address of a page that moved into another one", async () => {
    history.replaceState(null, "", "#/settings");
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    await flushPromises();
    expect(wrapper.get("h1").text()).toBe("系统配置");
    wrapper.unmount();
    history.replaceState(null, "", "#/");
  });

  it("opens a page from its card, shows its title and leads back to the cards", async () => {
    const { mock, paths } = admin(OWNER, path => path.endsWith("/system/software-update-settings") ? { revision: 1, startupDelayMinutes: 10, checkMode: "EVERY_STARTUP", intervalDays: null } : undefined);
    const wrapper = await renderWithFetch(mock);
    await openPage(wrapper, "system", "site-config");
    await flushPromises();
    expect(wrapper.findAll("nav button[aria-current=page]").map(button => button.text())).toEqual(["系统管理"]);
    expect(wrapper.get("h1").text()).toBe("系统配置");
    expect(paths.filter(path => path.endsWith("/storage-threshold-settings"))).toEqual([]);
    await wrapper.get("[data-back]").trigger("click");
    expect(wrapper.find('[data-group-cards] [data-page="staff"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("opens one item of a page from its card, keeps it in the address and leads back to the page's cards", async () => {
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    await openPage(wrapper, "messages", "notices");
    await vi.waitFor(() => expect(wrapper.find("[data-page-cards]").exists()).toBe(true));
    await wrapper.get('[data-part="login"]').trigger("click");
    expect(location.hash).toBe("#/notices/login");
    expect([wrapper.get("h1").text(), wrapper.get("[data-back]").text()]).toEqual(["登录公告", "‹ 首页与公告"]);
    wrapper.unmount();

    const again = await renderWithFetch(admin(OWNER).mock);
    await vi.waitFor(() => expect(again.get("h1").text()).toBe("登录公告"));
    await again.get("[data-back]").trigger("click");
    expect([location.hash, again.get("h1").text(), again.find("[data-page-cards]").exists()]).toEqual(["#/notices", "首页与公告", true]);
    history.replaceState(null, "", "#/notices/unknown");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await flushPromises();
    expect([again.get("h1").text(), again.find("[data-page-cards]").exists()]).toEqual(["首页与公告", true]);
    again.unmount();
  });

  it("offers the table import on the price page before a province is chosen", async () => {
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    await openPage(wrapper, "data", "proxy-tariffs");
    await wrapper.get("[data-open-import]").trigger("click");
    expect(wrapper.get("h1").text()).toBe("表格导入");
    expect(wrapper.find("[data-open-import]").exists()).toBe(false);
    wrapper.unmount();
  });

  it("shows staff only what they maintain", async () => {
    const wrapper = await renderWithFetch(admin(STAFF).mock);
    expect(wrapper.findAll("nav button").map(button => button.text())).toEqual(["首页", "能力包与插件", "系统管理"]);
    await groupButton(wrapper, "plugins").trigger("click");
    const cards = wrapper.findAll("[data-group-cards] [data-page]").map(card => card.attributes("data-page"));
    expect(cards).toContain("params-pv");
    expect(cards).toContain("rule-capacity");
    expect(cards).not.toContain("companies");
    await groupButton(wrapper, "system").trigger("click");
    expect(wrapper.get("h1").text()).toBe("发布与同步");
    wrapper.unmount();
  });

  it("opens the old address of the calculation rules at the capability packages", async () => {
    history.replaceState(null, "", "#/all-rules");
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    expect(wrapper.get("h1").text()).toBe("能力包与插件");
    expect(wrapper.findAll("[data-group-cards] h2").map(title => title.text())).toEqual(["模拟测算", "收益分析", "测算规则", "方案、识别与 AI"]);
    wrapper.unmount();
  });

  it("holds the menu while a page has unsaved changes", async () => {
    const wrapper = await renderWithFetch(admin(OWNER).mock);
    await openPage(wrapper, "system", "logs");
    await vi.waitFor(() => expect(wrapper.find("[data-test-guard]").exists()).toBe(true));
    await wrapper.get("[data-test-guard]").trigger("click");
    await groupButton(wrapper, "home").trigger("click");
    expect(wrapper.get("h1").text()).toBe("操作与登录日志");
    wrapper.unmount();
  });
});

describe("Admin version page", () => {
  it("shows the desktop release and recent history alongside the API build", async () => {
    const releases = ["0.1.18", "0.1.17", "0.1.16", "0.1.15"].map(version => ({
      version,
      applicationSha256: "a".repeat(64),
      resourceManifestSha256: "b".repeat(64),
    }));
    const wrapper = await renderVersion(vi.fn(async (url: string) => {
      if (url === "/version") return jsonResponse(VERSION);
      if (url === "/health/ready") return jsonResponse(READY);
      if (url === "/desktop-release-status.json") {
        return jsonResponse({ environment: "staging", currentVersion: "0.1.18", releases });
      }
      return jsonResponse({}, 404);
    }));

    const desktop = wrapper.get('[aria-label="桌面端发布版本"]');
    expect(desktop.text()).toContain("当前发布版本 0.1.18，测试服");
    expect(desktop.findAll("tbody th").map(row => row.text())).toEqual(["0.1.18", "0.1.17", "0.1.16"]);
    expect(desktop.text()).toContain("aaaaaaaaaaaa");
    expect(wrapper.text()).toContain("API 就绪");
    wrapper.unmount();
  });

  it("shows a verified version and ready API only for matching successful responses", async () => {
    const wrapper = await renderVersion(mockApiStatus());

    const text = wrapper.text();
    expect(text).toContain("staging");
    expect(text).toContain("0.1.0");
    expect(text).toContain("0123456");
    expect(text).toContain("build-20260921-001");
    expect(text).toContain("abcdef012345");
    expect(text).toContain("API 就绪");
    expect(text).toContain("暂时没有桌面端发布记录");
    expect(text).not.toContain("后台版本暂时读不到");
  });

  it("keeps the verified version visible while a 503 readiness response is not ready", async () => {
    const wrapper = await renderVersion(mockApiStatus(jsonResponse(NOT_READY, 503)));

    const text = wrapper.text();
    expect(text).toContain("0.1.0");
    expect(text).toContain("build-20260921-001");
    expect(text).toContain("API 未就绪");
    expect(text).not.toContain("API 就绪");
  });

  it("does not report ready when the 200 response body contradicts readiness", async () => {
    const wrapper = await renderVersion(mockApiStatus(jsonResponse(NOT_READY)));

    expect(wrapper.text()).toContain("API 未就绪");
    expect(wrapper.text()).not.toContain("API 就绪");
  });

  it.each([
    ["network failure", () => Promise.reject(new TypeError("offline"))],
    ["non-2xx response", () => Promise.resolve(jsonResponse({ detail: "unavailable" }, 503))],
    ["invalid JSON", () => Promise.resolve(new Response("{broken", { status: 200 }))],
    [
      "contract validation failure",
      () => Promise.resolve(jsonResponse({ ...VERSION, artifactSha256: "not-a-digest" })),
    ],
  ])("shows no fabricated identity after %s", async (_name, versionRequest) => {
    const wrapper = await renderVersion(vi.fn(async (url: string) =>
      url === "/version" ? versionRequest() : jsonResponse({}, 404)));

    const text = wrapper.text();
    expect(text).toContain("后台版本暂时读不到");
    expect(text).not.toContain("0.1.0");
    expect(text).not.toContain("staging");
    expect(text).not.toContain("build-20260921-001");
    expect(text).not.toContain("0123456");
    expect(text).not.toContain("abcdef012345");
    expect(text).not.toContain("API 就绪");
  });
});
