import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProposalCatalogTools from "./ProposalCatalogTools.vue";
import ProposalOutputPage from "./ProposalOutputPage.vue";
import { proposalPort, type ProposalSettings, type ProposalSummary } from "./proposalModels";

vi.mock("./personalCompanies", () => ({ getAccountState: async () => ({ user: null }), personalCompanyPort: {} }));

const group = { id: "detail-v1", name: "详细方案", version: 1, variants: [{ level: "DETAILED", format: "PDF" }] } as const;
const proposals = [{ proposalId: "saved-id", number: 1, draftRevision: 1, projectVersionId: "frozen", basis: "INVESTOR" }] as ProposalSummary[];
const projects = [{ projectId: "hunan", projectKind: "SINGLE_ENTERPRISE", createdAt: "", displayName: "湖南样本", workspaceKind: "COUPLED", countryCode: "CN" }] as const;
const empty: ProposalSettings = { owner: "", selectedMonth: null, introduction: "", photos: [] };

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(proposalPort, "catalog").mockResolvedValue({
    companies: [], templates: [],
    templateGroups: [{ ...group, variants: [{ ...group.variants[0] }] }],
  });
  vi.spyOn(proposalPort, "list").mockResolvedValue(proposals);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('keeps an ambiguous parent/subsidiary lookup out of the report and accepts explicit manual company copy',async()=>{
  vi.spyOn(proposalPort,'settings').mockResolvedValue({revision:0,content:empty});
  const lookup=vi.spyOn(proposalPort,'lookupCompany').mockResolvedValue({status:'AMBIGUOUS'});
  const view=mount(ProposalOutputPage,{props:{projectId:'synthetic-project',projectName:'合成项目',countryCode:'CN',draftMonths:[] as never,candidate:null,opened:null,history:false,pending:false,basis:'INVESTOR',adopt:vi.fn(),edit:vi.fn(),backToDraft:vi.fn()}});
  try{
    await flushPromises();await view.get('[data-proposal-owner]').setValue('合成星源（海城市）');await view.get('[data-proposal-ai]').trigger('click');await flushPromises();
    expect(lookup).toHaveBeenCalledWith('synthetic-project','合成星源（海城市）');
    expect(view.get<HTMLTextAreaElement>('textarea').element.value).toBe('');expect(view.text()).toContain('多条可能匹配');
    await view.get('[data-proposal-owner]').setValue('合成星源设备制造有限公司');
    await view.get('textarea').setValue('用电方为独立制造企业，非集团出具方。\n资料来源：用户手工确认（合成测试）。');
    expect(view.get<HTMLTextAreaElement>('textarea').element.value).toContain('用户手工确认');
    expect(lookup).toHaveBeenCalledTimes(1);
  }finally{view.unmount()}
});

it("opens the exact saved proposal with the chosen template and remembers the default per account", async () => {
  const props = { kind: "templates" as const, countryCode: "CN", accountId: "account-a", projects };
  const view = mount(ProposalCatalogTools, { props });
  await flushPromises();
  await view.get("[data-proposal-default]").trigger("click");
  expect(view.get("[data-proposal-default]").text()).toContain("已设为默认");
  await view.get("[data-proposal-view]").trigger("click");
  await view.get("[data-proposal-project]").setValue("hunan");
  await flushPromises();
  await view.get("[data-proposal-open]").trigger("click");
  expect(view.emitted("openProposal")).toEqual([["hunan", { templateId: "detail-v1", proposalId: "saved-id" }]]);
  await view.get("[data-proposal-use]").trigger("click");
  await view.get("[data-proposal-project]").setValue("hunan");
  await view.get("[data-proposal-open]").trigger("click");
  expect(view.emitted("openProposal")?.[1]).toEqual(["hunan", { templateId: "detail-v1" }]);
  view.unmount();
  const other = mount(ProposalCatalogTools, { props: { ...props, accountId: "account-b" } });
  await flushPromises();
  expect(other.get("[data-proposal-default]").text()).toBe("设为默认");
  other.unmount();
});

it("defaults the previous month, leaves the company blank and fills missing details from the lookup", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 1, 10));
  const read = vi.spyOn(proposalPort, "settings").mockResolvedValueOnce({ revision: 0, content: empty }).mockResolvedValueOnce({
    revision: 2, content: { ...empty, owner: "已保存企业", selectedMonth: 6 },
  });
  const props = { projectId: "project", projectName: "样本项目", countryCode: "CN", draftMonths: ["2026-06", "2026-12"].map(month => ({ month })) as never,
    candidate: null, opened: null, history: false, pending: false, basis: "INVESTOR" as const,
    adopt: vi.fn(), edit: vi.fn(), backToDraft: vi.fn() };
  const fresh = mount(ProposalOutputPage, { props });
  await flushPromises();
  expect(fresh.get<HTMLInputElement>("[data-proposal-owner]").element.value).toBe("");
  expect(fresh.get<HTMLSelectElement>("[data-proposal-month]").element.value).toBe("12");
  expect(fresh.get("[data-proposal-month]").text()).toContain("12 月");
  expect(fresh.get("[data-proposal-month]").text()).not.toContain("2026");
  expect(fresh.get("textarea").attributes("placeholder")).toBe("填写企业简介");
  const lookup = vi.spyOn(proposalPort, "lookupCompany").mockResolvedValue({
    status: "MATCHED", industry: "高速公路运营", introduction: "公开资料中的企业简介。", source: "https://www.cninfo.com.cn/",
  });
  await fresh.get("[data-proposal-owner]").setValue("东莞发展控股股份有限公司");
  await fresh.get("[data-proposal-ai]").trigger("click");
  await flushPromises();
  expect(lookup).toHaveBeenCalledWith("project", "东莞发展控股股份有限公司");
  expect(fresh.get<HTMLInputElement>("[data-proposal-industry]").element.value).toBe("高速公路运营");
  expect(fresh.get<HTMLTextAreaElement>("textarea").element.value).toBe("公开资料中的企业简介。\n资料来源：https://www.cninfo.com.cn/");
  fresh.unmount();
  const saved = mount(ProposalOutputPage, { props });
  await flushPromises();
  expect(saved.get<HTMLInputElement>("[data-proposal-owner]").element.value).toBe("已保存企业");
  expect(saved.get<HTMLSelectElement>("[data-proposal-month]").element.value).toBe("6");
  expect(read).toHaveBeenCalledTimes(2);
  saved.unmount();
});

