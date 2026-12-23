import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import ProposalCatalogPanel from "./ProposalCatalogPanel.vue";

const defaultCompany = { id: "6354843f-2e44-4e65-9bf4-8f38a73bf6c7", revision: 1, scope: "PLATFORM",
  status: "PUBLISHED", systemTemplateCount: 2, customTemplateCount: 0,
  current: { name: "源和储", introduction: "默认简介", version: 1 }, draft: null };
const ownerId = "9f51d0db-5da8-4a45-a36d-7723a336c4de";
const variants = [
  { level: "BRIEF", format: "H5" }, { level: "BRIEF", format: "PNG" },
  { level: "DETAILED", format: "EXCEL" },
];
const group = { id: "brief-v1", revision: 1, scope: "PLATFORM", status: "PUBLISHED",
  draft: null, current: { name: "源和储模板组", version: 1, variants } };

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("opens the company editor from a single default row and saves OEM account assignment as a draft only", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/companies")) return Response.json({ items: [defaultCompany] });
    if (url.pathname.endsWith("/product-accounts")) return Response.json({
      items: [{ userId: ownerId, loginName: "oem-sample", displayName: "示例账户", status: "ACTIVE" }], total: 1,
    });
    const body = JSON.parse(String(init?.body));
    return Response.json({ id: url.pathname.split("/").at(-1), revision: 1, ...body,
      status: "DRAFT", current: null, draft: body.content });
  });
  vi.stubGlobal("fetch", fetcher);
  const page = mount(ProposalCatalogPanel, { props: { country: "CN", kind: "companies" } });
  await flushPromises();
  expect(page.findAll("tbody tr")).toHaveLength(1);
  expect(page.text()).toContain("系统模板数量");
  expect(page.text()).toContain("定制模板数量");
  expect(page.find('[name="proposal-name"]').exists()).toBe(false);

  await page.get("[data-proposal-edit]").trigger("click");
  expect(page.get<HTMLTextAreaElement>("textarea").element.value).toBe("默认简介");
  await page.get("[data-proposal-list-back]").trigger("click");
  await page.get("[data-proposal-company-new]").trigger("click");
  await flushPromises();
  await page.get('[name="proposal-name"]').setValue("OEM 企业");
  await page.get('[name="proposal-owner"]').setValue(ownerId);
  await page.get("[data-proposal-save]").trigger("submit");
  await flushPromises();
  expect(JSON.parse(String(fetcher.mock.calls.at(-1)?.[1]?.body))).toMatchObject({
    expectedRevision: 0, scope: "OEM", ownerAccountId: ownerId, content: { name: "OEM 企业" },
  });
  expect(page.get("[data-proposal-publish]").attributes()).toHaveProperty("disabled");
  expect(page.text()).toContain("会员功能开通后可以发布");
  page.unmount();
});

it("filters template groups by a variant and opens the correct illustrative Excel preview", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ items: [group] }));
  const page = mount(ProposalCatalogPanel, { props: { country: "CN", kind: "templates" } });
  await flushPromises();
  expect(page.findAll("tbody tr")).toHaveLength(1);
  await page.get('[name="proposal-format-filter"]').setValue("PPT");
  expect(page.findAll("tbody tr")).toHaveLength(0);
  await page.get('[name="proposal-format-filter"]').setValue("EXCEL");
  expect(page.findAll("tbody tr")).toHaveLength(1);
  await page.get("[data-proposal-edit]").trigger("click");
  await page.get('[name="proposal-preview-level"]').setValue("DETAILED");
  await page.get('[name="proposal-preview-format"]').setValue("EXCEL");
  await flushPromises();
  expect(page.text()).toContain("演示数据");
  expect(page.text()).toContain("参数假设");
  expect(page.text()).toContain("仿真分析");
  expect(page.text()).toContain("财务分析");
  page.unmount();
});
