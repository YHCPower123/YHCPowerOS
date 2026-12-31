import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ProductAccountWorkflow, type ProductAccountPort } from "../../application/productAccount";
import { accountEditions, oemPersonalBonus } from "./accountEditionGuide";
import ProductAccountPage from "./ProductAccountPage.vue";
import type { AccountSection } from "./accountSections";

const { invoke, listCompanies } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listCompanies: vi.fn().mockResolvedValue([]),
}));
vi.mock("../proposals/personalCompanies", async (importOriginal) => ({
  ...await importOriginal<typeof import("../proposals/personalCompanies")>(),
  personalCompanyPort: { list: listCompanies },
}));
vi.mock("../../infrastructure/desktopBridge", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../infrastructure/desktopBridge")>(),
  invokeDesktopCommand: invoke,
}));

function openAccount(productHttps = false, localWechat = false) {
  let status = { epoch: 1, user: { userId: "private-user-id", loginName: "wx-official-internal", displayName: "源和储用户" }, connected: true };
  const port = {
    status: vi.fn(async () => status),
    refreshProfile: vi.fn(async (_epoch: number) => status),
    rename: vi.fn(async (_epoch: number, displayName: string) => {
      status = { ...status, user: { ...status.user, displayName } };
      return status;
    }),
    login: vi.fn(async () => status),
    logout: vi.fn(async () => ({ epoch: 2, user: null, connected: false })),
    sync: vi.fn(async () => ({ uploaded: 0, pending: 0, conflicts: 0 })),
    unbound: async () => ({ items: [], total: 0 }),
    conflicts: async () => ({ items: [] }),
    join: async () => { throw new Error("Unexpected join"); },
    resolve: async () => undefined,
  } satisfies ProductAccountPort;
  const wrapper = mount(ProductAccountPage, {
    props: { workflow: new ProductAccountWorkflow(port), countryCode: "CN", section: "overview", productHttps, localWechat },
    slots: { "directory-access": "<span>本机目录已连接</span>" },
  });
  const select = (section: AccountSection) => wrapper.setProps({ section });
  return { wrapper, port, select };
}

describe("ProductAccountPage", () => {
  it("shows the project export wallet on the local account overview", async () => {
    const prototype = HTMLDialogElement.prototype;
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperty(prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
    invoke.mockImplementation(async (command) => {
      if (command === "product_account_payment") return { enabled: false, balance: 3000, offers: [], orders: [], grants: [] };
      return { userId: "private-user-id", balances: { personal: 0 }, grants: [], orders: [] };
    });
    const { wrapper } = openAccount(false, true);
    try {
      await flushPromises();
      expect(wrapper.get("[data-account-points] dd").text()).toBe("3000");
      expect(wrapper.get("[data-account-points]").text()).not.toContain("模拟余额");
    } finally {
      wrapper.unmount();
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("shows saved company details, account actions and separate fund categories", async () => {
    listCompanies.mockResolvedValueOnce([{
      id: "company-1", name: "衡阳企业", logo: "data:image/png;base64,fixture",
      introduction: "储能项目服务",
    }]);
    const { wrapper } = openAccount();
    try {
      await flushPromises();
      expect(listCompanies).toHaveBeenCalledWith("CN", 1);
      const details = wrapper.get('[aria-labelledby="account-preferences"]');
      expect(details.text()).toContain("衡阳企业");
      expect(details.text()).toContain("储能项目服务");
      expect(details.get("img").attributes("src")).toBe("data:image/png;base64,fixture");
      const actions = wrapper.get(".account-heading-actions");
      expect(actions.text()).toContain("已登录");
      expect(actions.text()).toContain("数据迁移");
      expect(actions.text()).toContain("退出账号");
      expect(wrapper.get("[data-account-identity] button").text()).toBe("修改");
      expect(wrapper.text()).not.toContain("产品账号与同步");
      const funds = wrapper.get("[data-account-funds]");
      expect(funds.text()).toContain("推广收益");
      expect(funds.text()).toContain("充值金额");
      await funds.get("button").trigger("click");
      const recharge = wrapper.get('dialog[aria-labelledby="account-funds-title"]');
      expect(recharge.text()).toContain("¥50");
      expect(recharge.text()).toContain("¥100");
      expect(recharge.text()).toContain("¥200");
      expect(recharge.text()).toContain("自定义");
      expect(recharge.get('button[type="submit"]').attributes("disabled")).toBeDefined();
    } finally {
      wrapper.unmount();
    }
  });

  it("opens the same three paid editions from the overview and locked brand controls", async () => {
    const { wrapper, select } = openAccount();
    try {
      await flushPromises();
      await wrapper.get("[data-open-editions]").trigger("click");
      let selector = wrapper.get('dialog[aria-labelledby="account-editions-title"]');
      expect(selector.text()).toContain("¥9.90");
      expect(selector.text()).toContain("¥980");
      expect(selector.text()).toContain("¥2,980");
      expect(selector.findAll("article")).toHaveLength(3);
      expect(selector.get(".edition-option-personal").text()).toContain("个人OEM 买断版");
      expect(selector.get(".edition-option-personal").text()).toContain("云端同步 100 个项目");
      expect(selector.get(".edition-option-team").text()).toContain("团队知识库，只有本团队看得到");
      await selector.get(".edition-option-team button").trigger("click");
      expect(wrapper.get('dialog[aria-labelledby="team-plan-title"]').text()).toContain("选配预付款");
      await select("version");
      expect(wrapper.find(".brand-panel").exists()).toBe(false);
      expect(wrapper.get("[data-locked-oem]").text()).toContain("专属版本生成");
      await wrapper.get("[data-locked-oem] button").trigger("click");
      selector = wrapper.get('dialog[aria-labelledby="account-editions-title"]');
      expect(selector.text()).toContain("个人OEM 月付版");
    } finally {
      wrapper.unmount();
    }
  });

  it("validates custom money in cents and sends it through the existing checkout", async () => {
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    invoke.mockImplementation(async (_command, args) => args.sku
      ? { id: "cash-order", sku: args.sku, kind: "CASH_TOPUP", amountFen: 5012, points: 0, state: "WAITING",
          channel: "WECHAT", qrImage: "data:image/png;base64,fixture", expiresAt: new Date(Date.now() + 60_000).toISOString() }
      : { enabled: true, funds: { prepaidFen: 0, rechargeEnabled: true }, balance: 400, offers: [], orders: [], grants: [] });
    const { wrapper } = openAccount(true);
    try {
      await flushPromises();
      await wrapper.get("[data-account-funds] button").trigger("click");
      const form = wrapper.get('dialog[aria-labelledby="account-funds-title"] form');
      await form.findAll("button").find(button => button.text() === "自定义")!.trigger("click");
      await form.get("input").setValue("3000.01");
      expect(form.get('button[type="submit"]').attributes("disabled")).toBeDefined();
      await form.get("input").setValue("50.12");
      await form.trigger("submit");
      const checkout = wrapper.get('dialog[aria-labelledby="desktop-checkout-title"]');
      expect(checkout.text()).toContain("¥50.12");
      expect(checkout.find('[data-payment-channel="BALANCE"]').exists()).toBe(false);
      expect(checkout.find('[data-payment-channel="ALIPAY"]').exists()).toBe(false);
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", {
        accountEpoch: 1, sku: "CASH-5012", channel: "WECHAT",
      });
      expect(checkout.get("img").attributes("alt")).toBe("微信支付二维码");
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("opens the three live recharge offers and automatically shows the matching order's settlement", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const offers = [
      { sku: "POINTS-TIER_1", kind: "POINTS", amountFen: 990, points: 10_000 },
      { sku: "POINTS-TIER_2", kind: "POINTS", amountFen: 1990, points: 30_000 },
      { sku: "POINTS-TIER_3", kind: "POINTS", amountFen: 2990, points: 50_000 },
      { sku: "PERSONAL", kind: "PERSONAL", amountFen: 98_000, points: 0 },
    ];
    let created = false;
    let paid = false;
    const waiting = { ...offers[1]!, id: "order-1", state: "WAITING", qrImage: "data:image/png;base64,fixture",
      expiresAt: new Date(Date.now() + 60_000).toISOString() };
    invoke.mockImplementation(async (command, args) => {
      expect(command).toBe("product_account_payment");
      if (args.sku) {
        created = true;
        return waiting;
      }
      const order = paid ? { ...waiting, state: "FULFILLED", qrImage: null } : waiting;
      if (args.orderId) return order;
      return { enabled: true, balance: paid ? 32_000 : 2000, grants: [], orders: created ? [order] : [], offers };
    });
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const { wrapper } = openAccount(true);
    try {
      await flushPromises();
      const purchase = wrapper.get("[data-account-points] button");
      expect(purchase.text()).toBe("购买");
      await purchase.trigger("click");
      await flushPromises();
      const dialog = wrapper.get('dialog[open][aria-labelledby="desktop-recharge-title"]');
      const options = dialog.findAll('.recharge-options button');
      expect(options.map(option => [option.get('strong').text(), option.get('span').text(), option.get('small').text()])).toEqual([
        ["¥9.90", "到账 10,000 点", "9.9 折"], ["¥19.90", "到账 30,000 点", "6.63 折"], ["¥29.90", "到账 50,000 点", "5.98 折"],
      ]);
      await options[1]!.trigger("click");
      await flushPromises();
      expect(wrapper.find('dialog[open][aria-labelledby="desktop-recharge-title"]').exists()).toBe(false);
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(invoke.mock.calls.some(([, args]) => args.sku)).toBe(false);
      expect(checkout.text()).toContain("到账 30,000 源力点");
      expect(checkout.get<HTMLButtonElement>('[data-payment-channel="ALIPAY"]').element.disabled).toBe(true);
      expect(checkout.text()).toContain("支付宝暂未开通");
      await checkout.get('[data-payment-channel="WECHAT"]').trigger("click");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, sku: "POINTS-TIER_2", channel: "WECHAT" });
      expect(checkout.find('img[alt="微信支付二维码"]').exists()).toBe(true);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(checkout.text()).toContain("待支付");
      paid = true;
      await vi.advanceTimersByTimeAsync(3_000);
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, orderId: "order-1" });
      expect(checkout.text()).toContain("充值成功");
      expect(checkout.find("img").exists()).toBe(false);
      expect(wrapper.get(".account-metrics").text()).toContain("32000");
      const checks = invoke.mock.calls.filter(([, args]) => args.orderId).length;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(invoke.mock.calls.filter(([, args]) => args.orderId)).toHaveLength(checks);
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
      vi.useRealTimers();
    }
  });

  it("refreshes and edits the display name while keeping the internal identity hidden", async () => {
    const { wrapper, port } = openAccount();
    await flushPromises();
    expect(wrapper.text()).toContain("已登录");
    expect(wrapper.text()).not.toContain("wx-official-internal");
    expect(wrapper.text()).not.toContain("private-user-id");
    expect(port.refreshProfile).toHaveBeenCalledWith(1);
    await wrapper.get('[aria-label="修改用户名"]').trigger("click");
    await wrapper.get('input[name="account-display-name"]').setValue("  衡阳用户  ");
    port.rename.mockRejectedValueOnce(new Error("offline"));
    await wrapper.get('form[data-account-name-form]').trigger("submit");
    await flushPromises();
    expect(wrapper.text()).toContain("暂时无法保存用户名");
    expect(wrapper.get<HTMLInputElement>('input[name="account-display-name"]').element.value).toBe("  衡阳用户  ");
    await wrapper.get('form[data-account-name-form]').trigger("submit");
    await flushPromises();
    expect(port.rename).toHaveBeenLastCalledWith(1, "衡阳用户");
    expect(wrapper.text()).toContain("衡阳用户");
    expect(wrapper.find('input[name="account-display-name"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("opens the computer migration guide and only syncs personal products on request", async () => {
    const { wrapper, port } = openAccount();
    try {
      await flushPromises();
      const entry = wrapper.get('.account-heading-actions [aria-haspopup="dialog"]');
      expect(entry.text()).toBe("数据迁移");

      const dialog = wrapper.get<HTMLDialogElement>('dialog[aria-labelledby="account-migration-title"]');
      dialog.element.showModal = () => { dialog.element.open = true; };
      dialog.element.close = () => { dialog.element.open = false; };

      await entry.trigger("click");
      expect(dialog.element.open).toBe(true);
      expect(port.sync).not.toHaveBeenCalled();
      expect(dialog.text()).toContain("上传云端");

      const projects = dialog.findAll("button").find(button => button.text() === "打开项目库")!;
      await projects.trigger("click");
      expect(dialog.element.open).toBe(false);
      expect(wrapper.emitted("projects")).toHaveLength(1);
      expect(port.sync).not.toHaveBeenCalled();

      await entry.trigger("click");
      await dialog.findAll("button").find(button => button.text() === "同步我的产品")!.trigger("click");
      await flushPromises();
      expect(port.sync).toHaveBeenCalledWith(1);
      expect(dialog.element.open).toBe(false);
      expect(wrapper.get('[role="status"]').text()).toContain("同步完成");
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["overview", "version"] as const)("opens channel selection directly from the %s one-time OEM card", async section => {
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    invoke.mockReset();
    invoke.mockResolvedValue({
      enabled: true, channels: { WECHAT: true, ALIPAY: false }, balance: 0, grants: [], orders: [],
      offers: [{ sku: "PERSONAL", kind: "PERSONAL", amountFen: 98_000, points: 50_000 }],
    });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select(section);
      if (section === "overview") await wrapper.get("[data-open-editions]").trigger("click");
      const card = wrapper.get(section === "overview" ? ".edition-option-personal" : ".edition-personal");
      const cta = card.get("button");
      expect(cta.text()).toBe("支付980元开通");
      await cta.trigger("click");
      await flushPromises();
      expect(wrapper.find('dialog[open][aria-labelledby="account-editions-title"]').exists()).toBe(false);
      expect(wrapper.find('dialog[aria-labelledby="team-plan-title"]').exists()).toBe(false);
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(checkout.text()).toContain("¥980.00");
      expect(checkout.get<HTMLButtonElement>('[data-payment-channel="WECHAT"]').element.disabled).toBe(false);
      expect(checkout.get<HTMLButtonElement>('[data-payment-channel="ALIPAY"]').element.disabled).toBe(true);
      expect(invoke.mock.calls.some(([, args]) => args.sku)).toBe(false);
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("quotes team options without adding their prepayment to the base checkout", async () => {
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const teamOffer = { sku: "TEAM", kind: "TEAM", amountFen: 298_000, points: 50_000, teamPoints: 0 };
    let amountFen = 398_000;
    invoke.mockReset();
    invoke.mockImplementation(async (_command, args) => args.sku
      ? { ...teamOffer, id: "team-order", state: "WAITING", qrImage: null, expiresAt: "" }
      : { enabled: true, offers: [{ ...teamOffer, amountFen }], balance: 0, orders: [], grants: [] });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select("version");
      expect(wrapper.text()).toContain("¥980");
      expect(wrapper.text()).toContain("云端同步 10 个项目");
      expect(wrapper.text()).toContain("云端同步 100 个项目");
      expect(wrapper.text()).not.toContain("¥3,980");
      await wrapper.findAll("button").find(button => button.text().includes("选择服务"))!.trigger("click");
      let dialog = wrapper.get('dialog[aria-labelledby="team-plan-title"]');
      expect(dialog.text()).toContain("当前无法按此报价在线开通");
      await dialog.get(".team-plan-back").trigger("click");
      await wrapper.setProps({ productHttps: false });
      amountFen = 298_000;
      await wrapper.setProps({ productHttps: true });
      await flushPromises();
      await wrapper.findAll("button").find(button => button.text().includes("选择服务"))!.trigger("click");
      dialog = wrapper.get('dialog[aria-labelledby="team-plan-title"]');
      // The amount is set in the admin: without one nothing is promised.
      expect(dialog.text()).not.toMatch(/另含|待接通|接通后/);
      teamOffer.teamPoints = 1_234;
      await wrapper.setProps({ productHttps: false });
      await wrapper.setProps({ productHttps: true });
      await flushPromises();
      expect(wrapper.text()).toContain("另含 1,234 团队源力点，进入团队钱包");
      if (!wrapper.find('dialog[aria-labelledby="team-plan-title"]').exists()) await wrapper.findAll("button").find(button => button.text().includes("选择服务"))!.trigger("click");
      dialog = wrapper.get('dialog[aria-labelledby="team-plan-title"]');
      await dialog.get('input[value="wechat"]').setValue(true);
      await dialog.get('input[value="template"]').setValue(true);
      await dialog.get('input[value="custom"]').setValue(true);
      expect(dialog.text()).toContain("¥1,200");
      expect(dialog.text()).toContain("¥4,180");
      expect(dialog.text()).toContain("分档位，按合同报价");
      expect(dialog.text()).toContain("需要报价的服务暂未计入试算");
      await dialog.get(".team-purchase").trigger("click");
      await flushPromises();
      expect(wrapper.find('dialog[aria-labelledby="team-plan-title"]').exists()).toBe(false);
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(checkout.text()).toContain("¥2,980.00");
      await checkout.get('[data-payment-channel="WECHAT"]').trigger("click");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, sku: "TEAM", channel: "WECHAT" });
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("keeps the current team quote and waits for the previous differently priced order to close", async () => {
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const current = { sku: "TEAM", kind: "TEAM", amountFen: 298_000, points: 50_000 };
    const previous = { ...current, id: "previous-team-order", channel: "WECHAT", amountFen: 398_000,
      state: "WAITING", qrImage: "data:image/png;base64,previous", expiresAt: new Date(Date.now() + 60_000).toISOString() };
    let closed = false;
    invoke.mockReset();
    invoke.mockImplementation(async (_command, args) => {
      if (args.orderId === previous.id) return closed ? { ...previous, state: "CLOSED", qrImage: null } : previous;
      if (args.sku) return { ...previous, ...current, id: "current-team-order", channel: args.channel, qrImage: null };
      return { enabled: true, channels: { WECHAT: true, ALIPAY: true }, offers: [current], balance: 0, grants: [],
        orders: [{ ...previous, state: closed ? "CLOSED" : previous.state, qrImage: null }] };
    });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select("version");
      await wrapper.get(".edition-team button").trigger("click");
      await wrapper.get(".team-purchase").trigger("click");
      await flushPromises();
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(checkout.get(".checkout-summary").text()).toContain("¥2,980.00");
      expect(checkout.text()).toContain("原订单 ¥3,980.00");
      expect(checkout.find("img").exists()).toBe(false);
      expect(checkout.get<HTMLButtonElement>('[data-payment-channel="ALIPAY"]').element.disabled).toBe(true);
      expect(invoke.mock.calls.some(([, args]) => args.sku)).toBe(false);
      closed = true;
      await checkout.findAll("button").find(button => button.text() === "查询支付结果")!.trigger("click");
      await flushPromises();
      expect(checkout.text()).not.toContain("¥3,980.00");
      await checkout.get('[data-payment-channel="ALIPAY"]').trigger("click");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, sku: "TEAM", channel: "ALIPAY" });
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("shows monthly expiry, allows early renewal and refreshes brand access after payment", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const offer = { sku: "PERSONAL_MONTHLY", kind: "PERSONAL_MONTHLY", amountFen: 1_234, points: 8_765 };
    const order = { ...offer, id: "monthly-order", state: "WAITING", qrImage: "data:image/png;base64,fixture",
      expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const firstExpiry = Date.now() + 10_000;
    let paid = false;
    invoke.mockReset();
    invoke.mockImplementation(async (command, args) => {
      if (command === "product_oem_brand") return { displayName: "衡阳验收", logoBase64: "iVBORw0KGgo=" };
      expect(command).toBe("product_account_payment");
      if (args.sku) return order;
      if (args.orderId) return { ...order, state: "FULFILLED", qrImage: null };
      const expiry = paid ? firstExpiry + 30 * 86_400_000 : firstExpiry;
      return { enabled: true, offers: [offer], balance: 0, orders: [], grants: [{
        edition: "PERSONAL_MONTHLY", organizationId: "oem-monthly", active: expiry > Date.now(), expiresAt: new Date(expiry).toISOString(),
      }] };
    });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      expect(wrapper.get(".account-metrics").text()).toContain("个人OEM 月付版");
      await select("version");
      await flushPromises();
      const monthly = wrapper.get(".edition-monthly");
      const renewal = () => monthly.findAll("button").find(button => button.text() === "支付 ¥12.34 续费")!;
      expect(monthly.get(".edition-price").text()).toBe("¥12.34／月");
      expect(monthly.text()).toContain("8,765 源力点");
      expect(monthly.get("time").attributes("datetime")).toBe(new Date(firstExpiry).toISOString());
      expect(monthly.text()).toContain("手动续费，不会自动扣款");
      expect(wrapper.text()).toContain("部署专属品牌");
      await renewal().trigger("click");
      await flushPromises();
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(checkout.text()).toContain("个人OEM 月付版");
      expect(checkout.text()).toContain("赠送 8,765 源力点");
      await checkout.get('[data-payment-channel="WECHAT"]').trigger("click");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, sku: "PERSONAL_MONTHLY", channel: "WECHAT" });
      expect(checkout.get("time").attributes("datetime")).toBe(order.expiresAt);
      paid = true;
      await checkout.findAll("button").find(button => button.text() === "查询支付结果")!.trigger("click");
      await flushPromises();
      expect(monthly.get("time").attributes("datetime")).toBe(new Date(firstExpiry + 30 * 86_400_000).toISOString());
      expect(wrapper.emitted("oem-brand-changed")).toHaveLength(1);
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
      vi.useRealTimers();
    }
  });

  it.each(["pending", "fulfilled", "replaced", "repriced"] as const)("uses the server outcome when a pending order switch is %s", async outcome => {
    const prototype = HTMLDialogElement.prototype;
    const originalModal = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperties(prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const offer = { sku: "PERSONAL_MONTHLY", kind: "PERSONAL_MONTHLY", amountFen: 990, points: 8_000 };
    const waiting = { ...offer, id: "old-order", channel: "WECHAT", state: "WAITING",
      qrImage: "data:image/png;base64,wechat", expiresAt: new Date(Date.now() + 60_000).toISOString(),
      points: outcome === "fulfilled" ? 0 : offer.points };
    invoke.mockImplementation(async (_command, args) => {
      if (args.orderId === "old-order") return waiting;
      if (args.channel === "ALIPAY") {
        if (outcome === "pending") throw "PAYMENT_SWITCH_PENDING";
        if (outcome === "fulfilled") return { ...waiting, state: "FULFILLED", qrImage: null };
        return { ...waiting, id: "new-order", channel: "ALIPAY", qrImage: null, checkoutReady: true,
          ...(outcome === "repriced" ? { amountFen: 1_290, points: 9_000 } : {}) };
      }
      return { enabled: true, channels: { WECHAT: true, ALIPAY: true }, offers: [offer], balance: 0,
        orders: [{ ...waiting, qrImage: null }], grants: [] };
    });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select("version");
      await wrapper.get(".edition-monthly button").trigger("click");
      await flushPromises();
      const checkout = wrapper.get('dialog[open][aria-labelledby="desktop-checkout-title"]');
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, orderId: "old-order" });
      expect(checkout.get('img[alt="微信支付二维码"]').attributes("src")).toBe(waiting.qrImage);
      await checkout.get('[data-payment-channel="ALIPAY"]').trigger("click");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_account_payment", { accountEpoch: 1, sku: offer.sku,
        channel: "ALIPAY", replaceOrderId: "old-order" });
      if (outcome === "pending") {
        expect(checkout.findAll("img")).toHaveLength(1);
        expect(checkout.get('img[alt="微信支付二维码"]').attributes("src")).toBe(waiting.qrImage);
        expect(checkout.text()).toContain("仍在确认");
      } else if (outcome === "fulfilled") {
        expect(checkout.find("img").exists()).toBe(false);
        expect(checkout.text()).toContain("支付成功");
        expect(checkout.text()).toContain("支付渠道 微信支付");
        expect(checkout.text()).toContain("赠送 0 源力点");
        expect(wrapper.emitted("oem-brand-changed")).toHaveLength(1);
      } else if (outcome === "replaced") {
        expect(checkout.find("img").exists()).toBe(false);
        await checkout.get('[data-open-alipay-checkout]').trigger("click");
        await flushPromises();
        expect(invoke).toHaveBeenCalledWith("open_product_alipay_checkout", { accountEpoch: 1, orderId: "new-order" });
      } else {
        expect(checkout.text()).toContain("¥12.90");
        expect(checkout.text()).toContain("赠送 9,000 源力点");
        expect(checkout.find("img").exists()).toBe(false);
        expect(checkout.find('[data-open-alipay-checkout]').exists()).toBe(false);
        const confirm = checkout.findAll("button").find(button => button.text() === "确认新报价");
        expect(confirm).toBeDefined();
        await confirm!.trigger("click");
        expect(checkout.get('[data-open-alipay-checkout]').text()).toBe("前往支付宝");
        expect(invoke.mock.calls.filter(([, args]) => args.sku)).toHaveLength(1);
      }
    } finally {
      wrapper.unmount();
      if (originalModal) Object.defineProperty(prototype, "showModal", originalModal);
      else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
    }
  });

  it("shows when an edition given for some months ends and lets it be bought for good", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const prototype = HTMLDialogElement.prototype;
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperty(prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
    const team = { edition: "TEAM", organizationId: "team", active: true, expiresAt: new Date(Date.now() + 5_000).toISOString() };
    invoke.mockReset();
    invoke.mockImplementation(async (command) => command === "product_oem_brand" ? null
      : { enabled: true, offers: [{ sku: "TEAM", kind: "TEAM", amountFen: accountEditions.team.amountFen, points: oemPersonalBonus }], balance: 0, orders: [], grants: [team] });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      expect(wrapper.get(".account-metrics").text()).toMatch(/团队 OEM\s*有效至/);
      expect(wrapper.text()).not.toContain("已享有长期 OEM 权益");
      const payment = wrapper.findComponent({ name: "ProductPayment" }).vm as unknown as { permanentOemStatus(edition: "team"): string };
      expect(payment.permanentOemStatus("team")).toBe("available");
      await select("version");
      expect(wrapper.get(".edition-monthly").text()).toContain("到期后再订购月付版");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(wrapper.find(".brand-panel").exists()).toBe(false);
      await select("overview");
      expect(wrapper.get(".account-metrics").text()).toContain("免费版");
    } finally {
      wrapper.unmount();
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
      vi.useRealTimers();
    }
  });

  it("drops expired monthly access in an open account page and preserves historical paid grants", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const prototype = HTMLDialogElement.prototype;
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    Object.defineProperty(prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
    const expiry = Date.now() + 5_000;
    const monthly = { edition: "PERSONAL_MONTHLY", organizationId: "month", active: true, expiresAt: new Date(expiry).toISOString() };
    const personal = { edition: "PERSONAL", organizationId: "permanent" };
    let grants: Array<typeof monthly | typeof personal> = [monthly];
    invoke.mockReset();
    invoke.mockImplementation(async (command) => command === "product_oem_brand" ? null
      : { enabled: true, offers: [], balance: 0, orders: [], grants });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select("version");
      await flushPromises();
      expect(wrapper.find(".brand-panel").exists()).toBe(true);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(wrapper.find(".brand-panel").exists()).toBe(false);
      expect(wrapper.get(".edition-monthly").text()).toContain("已到期");
      await select("overview");
      expect(wrapper.get(".account-metrics").text()).toContain("免费版");
      grants = [monthly, personal];
      window.dispatchEvent(new Event("focus"));
      await flushPromises();
      expect(wrapper.get(".account-metrics").text()).toContain("个人OEM 买断版");
      await select("version");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("product_oem_brand", { accountEpoch: 1, organizationId: "permanent" });
    } finally {
      wrapper.unmount();
      if (originalClose) Object.defineProperty(prototype, "close", originalClose);
      else Reflect.deleteProperty(prototype, "close");
      invoke.mockReset();
      vi.useRealTimers();
    }
  });

  it("shows the configured mini program QR before phone verification and hides it when absent", async () => {
    const dialog = HTMLDialogElement.prototype;
    const originalClose = Object.getOwnPropertyDescriptor(dialog, "close");
    Object.defineProperty(dialog, "close", { configurable: true, value() {} });
    let qr: string | null = "data:image/png;base64,AAAA";
    invoke.mockImplementation(async (command) => command === "read_platform_contact"
      ? { revision: 1, phone: "", groupQrCode: null, customerServiceQrCode: null, miniProgramQrCode: qr }
      : { enabled: true, balance: 0, offers: [], orders: [], grants: [],
          funds: { inviteEnabled: true, promotionEnabled: false, phoneVerified: false, inviteRewardPoints: 2000 } });
    const { wrapper, select } = openAccount(true);
    try {
      await flushPromises();
      await select("promotion");
      await flushPromises();
      expect(invoke).toHaveBeenCalledWith("read_platform_contact", { countryCode: "CN" });
      expect(wrapper.get('img[alt="源和储小程序二维码"]').attributes("src")).toBe(qr);
      expect(wrapper.text()).toContain("完成手机号验证");
      qr = null;
      await select("overview");
      await select("promotion");
      await flushPromises();
      expect(wrapper.find(".promotion-qr").exists()).toBe(false);
    } finally {
      wrapper.unmount();
      if (originalClose) Object.defineProperty(dialog, "close", originalClose);
      else Reflect.deleteProperty(dialog, "close");
      invoke.mockReset();
    }
  });

  it("keeps unconnected financial data distinct from zero and allows a real font preference change", async () => {
    const { wrapper, select } = openAccount();
    await flushPromises();
    await select("promotion");
    expect(wrapper.text()).toContain("推广收益和提现暂未开放");
    expect(wrapper.text()).not.toContain("¥0");
    invoke.mockRejectedValueOnce(new Error("offline"));
    await select("consumption");
    await flushPromises();
    expect(wrapper.text()).toContain("暂时无法读取消费记录");
    expect(wrapper.text()).not.toContain("¥0");
    invoke.mockResolvedValueOnce({ items: [{
      id: "1", at: "2026-11-11T01:00:00Z", operation: "chat", estimatedPoints: 24,
      totalAmountCny: "0.024", deductedPoints: 0, deductedAmountCny: "0.000",
    }, {
      id: "2", at: "2026-11-11T02:00:00Z", operation: "bill-archive-review", estimatedPoints: 75,
      totalAmountCny: "0.075", deductedPoints: 75, deductedAmountCny: "0.075", settlementStatus: "SIMULATED_DEBIT",
    }], hasMore: false });
    await wrapper.findAll("button").find(button => button.text() === "重新读取")!.trigger("click");
    await flushPromises();
    expect(invoke).toHaveBeenLastCalledWith("read_account_consumption", { accountEpoch: 1, offset: 0 });
    const rows = wrapper.findAll("tbody tr").map(row => row.findAll("td").map(cell => cell.text()));
    expect(rows.map(row => row.slice(1))).toEqual([
      ["AI 对话", "24 点", "¥0.024", "试算，未扣点"],
      ["账单复核", "75 点", "¥0.075", "模拟已扣"],
    ]);
    expect(wrapper.text()).not.toContain("平台数据服务");
    await select("settings");
    await wrapper.get('select[aria-label="界面字体"]').setValue("large");
    expect(wrapper.emitted("font-change")).toEqual([["large"]]);
  });
});
