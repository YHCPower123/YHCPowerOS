import { beforeEach, describe, expect, it, vi } from "vitest";
import { invokeDesktopCommand } from "../../infrastructure/desktopBridge";
import { getAccountState, personalCompanyPort, type PersonalCompanyDraft } from "./personalCompanies";

vi.mock("../../infrastructure/desktopBridge", () => ({ invokeDesktopCommand: vi.fn() }));
const invoke = vi.mocked(invokeDesktopCommand);

describe("personal company bridge", () => {
  beforeEach(() => invoke.mockReset());

  it("uses the existing native account status and sends only the epoch when listing", async () => {
    invoke.mockResolvedValueOnce({ epoch: 7, user: null, connected: false }).mockResolvedValueOnce([]);
    expect((await getAccountState()).epoch).toBe(7);
    expect(await personalCompanyPort.list("CN", 7)).toEqual([]);
    expect(invoke.mock.calls).toEqual([
      ["product_account_status"],
      ["list_personal_proposal_companies", { countryCode: "CN", accountEpoch: 7 }],
    ]);
  });

  it("writes only to the native personal-company commands with the selected revision", async () => {
    const content: PersonalCompanyDraft = {
      name: "示例企业", introduction: "", address: "", website: "", phone: "", cases: [], contacts: [],
    };
    await personalCompanyPort.save("CN", 3, "company-id", 2, content);
    await personalCompanyPort.remove("CN", 3, "company-id", 3);
    expect(invoke.mock.calls).toEqual([
      ["save_personal_proposal_company", { countryCode: "CN", accountEpoch: 3, companyId: "company-id", expectedRevision: 2, content }],
      ["delete_personal_proposal_company", { countryCode: "CN", accountEpoch: 3, companyId: "company-id", expectedRevision: 3 }],
    ]);
  });
});
