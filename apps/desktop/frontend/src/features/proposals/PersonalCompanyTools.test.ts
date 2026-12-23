import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PersonalCompanyTools from "./PersonalCompanyTools.vue";
import { getAccountState, personalCompanyPort, type PersonalCompany } from "./personalCompanies";

vi.mock("./personalCompanies", () => ({
  getAccountState: vi.fn(),
  personalCompanyPort: { list: vi.fn(), save: vi.fn(), remove: vi.fn() },
}));
const account = vi.mocked(getAccountState);
const list = vi.mocked(personalCompanyPort.list);
const remove = vi.mocked(personalCompanyPort.remove);
const alice = {epoch: 4, connected: true, user: {userId: "alice", loginName: "alice", displayName: "甲账号"}};
const bob = {epoch: 5, connected: true, user: {userId: "bob", loginName: "bob", displayName: "乙账号"}};
const company: PersonalCompany = {
  id: "57255c9b-07d2-4cb5-ac1e-185289603397", name: "甲账号私有企业", revision: 3, version: 3,
  introduction: "", address: "", website: "", phone: "", cases: [], contacts: [],
};

describe("personal company editor", () => {
  beforeEach(() => vi.resetAllMocks());

  it("requires explicit confirmation before deleting the selected revision", async () => {
    account.mockResolvedValue(alice);
    list.mockResolvedValueOnce([company]).mockResolvedValueOnce([]);
    const wrapper = mount(PersonalCompanyTools, {props: {countryCode: "CN"}});
    await flushPromises();
    const button = (label: string) => wrapper.findAll("button").find(row => row.text() === label)!;
    await wrapper.get(".company-row").trigger("click");
    await button("删除企业").trigger("click");
    expect(remove).not.toHaveBeenCalled();
    await button("确认删除").trigger("click");
    await flushPromises();
    expect(remove).toHaveBeenCalledExactlyOnceWith("CN", 4, company.id, 3);
    expect(wrapper.text()).toContain("已删除企业资料。");
    expect(wrapper.text()).not.toContain(company.name);
    wrapper.unmount();
  });

  it("discards a list result received across an account switch", async () => {
    account.mockResolvedValueOnce(alice).mockResolvedValueOnce(bob);
    list.mockResolvedValue([company]);
    const wrapper = mount(PersonalCompanyTools, {props: {countryCode: "CN"}});
    await flushPromises();
    expect(wrapper.text()).toContain("账号已切换");
    expect(wrapper.text()).not.toContain(company.name);
    expect(wrapper.text()).not.toContain("甲账号");
    wrapper.unmount();
  });

  it("clears the earlier account identity and controls when account status cannot be verified", async () => {
    account.mockResolvedValue(alice);
    list.mockResolvedValue([company]);
    const wrapper = mount(PersonalCompanyTools, {props: {countryCode: "CN"}});
    await flushPromises();
    expect(wrapper.text()).toContain(company.name);
    account.mockRejectedValue(new Error("ACCOUNT_LOCAL_READ_FAILED"));
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(wrapper.text()).not.toContain("甲账号");
    expect(wrapper.text()).not.toContain("新增企业");
    wrapper.unmount();
  });
});
