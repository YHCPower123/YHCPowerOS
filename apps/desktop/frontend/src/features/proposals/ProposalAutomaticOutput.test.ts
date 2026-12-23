import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProposalOutputPage from "./ProposalOutputPage.vue";
import { proposalPort, type OpenProposal } from "./proposalModels";
import { buildProposalPreview } from "./proposalPreview";
import { makeProposalWorkbook } from "./proposalWorkbook";
import { makeProposalDocument, proposalFinancialSummary } from "./proposalDocument";
import {projectProposalData} from './proposalDocument';
import {defineComponent} from 'vue';
import { renderProposalPptx } from "./proposalPptx";
import { renderProposalDocx } from "./proposalDocx";

it('selects the authorized format variant without a visible brief/detailed selector', async () => {
  vi.mocked(proposalPort.catalog).mockResolvedValue({ companies: [], templates: [], templateGroups: [{
    id: 'unified', name: '共享方案', version: 1, variants: [{ level: 'BRIEF', format: 'H5' }, { level: 'DETAILED', format: 'PPT' }],
  }] });
  const wrapper = mount(ProposalOutputPage, { props: base });
  try {
    await previewTick();
    expect(wrapper.findAll('label').some(label => label.text().startsWith('档位'))).toBe(false);
    expect(wrapper.get('[data-proposal-format]').findAll('option').map(option => option.attributes('value'))).toEqual(['H5', 'PPT']);
    await wrapper.get('[data-proposal-format]').setValue('PPT');
    await previewTick();
    expect(wrapper.find('[data-proposal-export="PPT"]').exists()).toBe(true);
    expect(vi.mocked(makeProposalDocument).mock.calls.at(-1)?.[3]?.level).toBe('DETAILED');
  } finally { wrapper.unmount(); }
});

vi.mock("./personalCompanies", () => ({ getAccountState: async () => ({ user: null }), personalCompanyPort: {} }));
vi.mock("./proposalPreview", () => ({ buildProposalPreview: vi.fn(async (_doc, format) => ({ kind: "HTML", html: format })) }));
vi.mock("./proposalRender", () => ({
  renderProposalHtml: vi.fn(() => "<!doctype html><p>方案</p>"),
  renderProposalPng: vi.fn(async () => new Blob()),
  renderProposalPdf: vi.fn(async () => new Blob()),
}));
vi.mock("./proposalPptx", () => ({ renderProposalPptx: vi.fn(async () => new Blob()) }));
vi.mock("./proposalDocx", () => ({ renderProposalDocx: vi.fn(async () => new Blob()) }));
vi.mock("./proposalWorkbook", () => ({
  makeProposalWorkbook: vi.fn(() => []),
  formatProposalWorkbookPreview: vi.fn(sheets => sheets),
  renderProposalWorkbook: vi.fn(async () => new Blob()),
}));
vi.mock("./proposalDocument", () => ({
  projectProposalData: vi.fn(() => ({ actual: { projection: { operatingYears: 20 } }, finance: {} })),
  proposalFinanceView: vi.fn((_result, basis) => ({ scopeCode: basis })),
  proposalFinancialSummary: vi.fn((_result, basis) => ({ irr: basis === "MARKET" ? "8.20 %" : "10.10 %", payback: "8 年" })),
  makeProposalDocument: vi.fn((_open, _result, _settings, _template, _company, _contact, basis) => ({ title: basis })),
}));

const opened = {
  proposal: { basis: "INVESTOR", number: 1, projectVersionId: "saved", archiveSha256: "1".repeat(64) },
  archive: { content: { couplingWorkspace: { input: { common: {}, bill: { months: [] } } } } },
  settings: { owner: "冻结企业", selectedMonth: 7, introduction: "", photos: [] },
} as unknown as OpenProposal;
const candidate = { expectedDraftRevision: 1, projectVersionId: "saved", archiveSha256: "1".repeat(64) };
const base = { projectId: "test", countryCode: "CN", projectName: "示例项目", draftMonths: [],
  candidate, opened, history: true, pending: false, basis: "INVESTOR" as const,
  adopt: vi.fn(), edit: vi.fn(), backToDraft: vi.fn() };
const settings = { revision: 1, content: opened.settings as never };

async function previewTick() {
  await flushPromises();
  await vi.advanceTimersByTimeAsync(250);
  await flushPromises();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(proposalPort, "catalog").mockResolvedValue({ companies: [], templates: [],
    templateGroups: [{ id:"brief-v1", version: 1, name: "简版", variants: [
      { level: "BRIEF", format: "H5" }, { level: "BRIEF", format: "EXCEL" },
    ] }] });
  vi.spyOn(proposalPort, "settings").mockResolvedValue(settings);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('routes AI saved-project H5 to the complete report consumer instead of the brief template',async()=>{
 const original=vi.mocked(projectProposalData).getMockImplementation();
 vi.mocked(projectProposalData).mockReturnValue({actual:{models:[{modelCode:'STORAGE'}],projection:{operatingYears:25}},finance:{}} as never);
 const saveH5=vi.fn(async()=>{}),saveFormat=vi.fn(async()=>{}),retryAssistantH5=vi.fn(async()=>{});
 const full={...opened,archive:{...opened.archive,projectId:'test',projectVersionId:'saved',calculation:{selection:{},records:{}}}} as unknown as OpenProposal;
 const fullReport=defineComponent({setup(_,{expose}){expose({assistantH5State:()=>({html:'FULL-FROZEN-REPORT',error:'',message:'',canExport:true}),saveH5,saveFormat,retryAssistantH5});return()=>null;}});
 const w=mount(ProposalOutputPage,{props:{...base,opened:full,assistantH5:true},global:{stubs:{StorageOfficialProposal:fullReport}}});
 try{
  await previewTick();expect(w.vm.assistantH5State()).toMatchObject({html:'FULL-FROZEN-REPORT',canExport:true});
  expect(makeProposalDocument).not.toHaveBeenCalled();await w.vm.exportFile();expect(saveH5).toHaveBeenCalledOnce();
  await w.vm.retryAssistantH5();expect(retryAssistantH5).toHaveBeenCalledOnce();
  for(const format of ['WORD','PDF','PPT','EXCEL'] as const)await w.vm.exportAssistantFormat(format);
  expect(saveFormat.mock.calls).toEqual([['WORD'],['PDF'],['PPT'],['EXCEL']]);
  await w.setProps({opened:null,assistantComplete:true});await previewTick();
  expect(w.vm.assistantH5State()).toMatchObject({html:'',canExport:false});
  await w.vm.exportAssistantFormat('WORD');expect(saveFormat).toHaveBeenCalledTimes(4);
 }finally{w.unmount();vi.mocked(projectProposalData).mockImplementation(original!);}
});

it("automatically renders the current saved selection and uses the chosen algorithm for charts and workbook", async () => {
  const wrapper = mount(ProposalOutputPage, { props: base });
  await previewTick();
  expect(wrapper.find('button').text()).not.toBe("生成方案预览");
  expect(wrapper.get("iframe").attributes("srcdoc")).toBe("H5");
  expect(makeProposalDocument).toHaveBeenLastCalledWith(opened, expect.anything(), opened.settings, expect.anything(), undefined, undefined, "INVESTOR");
  await wrapper.get("[data-proposal-basis]").setValue("MARKET");
  await wrapper.get("[data-proposal-format]").setValue("EXCEL");
  await previewTick();
  expect(proposalFinancialSummary).toHaveBeenLastCalledWith(expect.anything(), "MARKET");
  expect(makeProposalWorkbook).toHaveBeenLastCalledWith(opened, expect.anything(), "MARKET");
  expect(wrapper.get("iframe").attributes("srcdoc")).toBe("EXCEL");
  expect(buildProposalPreview).toHaveBeenCalledTimes(2);
  expect(opened.proposal.basis).toBe("INVESTOR");
  wrapper.unmount();
});

it("takes the user's chosen algorithm when first adopting and loads the platform QR only when requested", async () => {
  const adopt = vi.fn().mockResolvedValue(undefined);
  const wrapper = mount(ProposalOutputPage, { props: { ...base, opened: null, history: false, adopt } });
  await previewTick();
  await wrapper.get("[data-proposal-basis]").setValue("MARKET");
  await wrapper.get("[data-adopt-current-simulation]").trigger("click");
  await flushPromises();
  expect(adopt).toHaveBeenCalledWith(candidate, "MARKET");
  const contact = vi.spyOn(proposalPort, "platformContact").mockResolvedValue({
    revision: 1, phone: "", groupQrCode: null, customerServiceQrCode: null,
  });
  await wrapper.get("[data-proposal-contact]").trigger("click");
  await flushPromises();
  expect(contact).toHaveBeenCalledWith("CN");
  expect(wrapper.text()).toContain("请扫码添加客服微信");
  expect(wrapper.text()).toContain("平台尚未配置客服微信二维码");
  wrapper.unmount();
});

it("uses the current archive and a brief PNG when AI explicitly opens output", async () => {
  const platform = {id:'6354843f-2e44-4e65-9bf4-8f38a73bf6c7',version:1,name:'源和储',introduction:'',address:'',website:'',phone:'',cases:[],contacts:[]};
  vi.mocked(proposalPort.catalog).mockResolvedValue({companies:[platform],templates:[],templateGroups:[
    {id:'detail',version:1,name:'详细版',variants:[{level:'DETAILED',format:'PDF'}]},
    {id:'brief',version:1,name:'简版',variants:[{level:'BRIEF',format:'H5'},{level:'BRIEF',format:'PNG'}]},
  ]});
  const adopt = vi.fn().mockResolvedValue(undefined);
  const wrapper = mount(ProposalOutputPage,{props:{...base,opened:null,history:false,adopt}});
  try {
    await previewTick();
    expect(adopt).not.toHaveBeenCalled();
    await wrapper.setProps({assistantPng:true});
    await previewTick();
    expect(adopt).toHaveBeenCalledExactlyOnceWith(candidate,'INVESTOR');
    await wrapper.setProps({opened});
    await previewTick();
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe('PNG');
    expect(wrapper.find('[data-proposal-export="PNG"]').exists()).toBe(true);
  } finally { wrapper.unmount(); }
});

it("generates the brief H5 from the saved AI result without opening the proposal page", async () => {
  const platform = {id:'6354843f-2e44-4e65-9bf4-8f38a73bf6c7',version:1,name:'源和储',introduction:'',address:'',website:'',phone:'',cases:[],contacts:[]};
  vi.mocked(proposalPort.catalog).mockResolvedValue({companies:[platform],templates:[],templateGroups:[
    {id:'detail',version:1,name:'详细版',variants:[{level:'DETAILED',format:'PDF'}]},
    {id:'brief',version:1,name:'简版',variants:[{level:'BRIEF',format:'H5'},{level:'BRIEF',format:'PNG'}]},
  ]});
  const adopt = vi.fn().mockResolvedValue(undefined);
  const wrapper = mount(ProposalOutputPage,{props:{...base,opened:null,history:false,assistantH5:true,adopt}});
  try {
    await previewTick();
    expect(adopt).toHaveBeenCalledExactlyOnceWith(candidate,'INVESTOR');
    expect(wrapper.find('.proposal-page').exists()).toBe(false);
    await wrapper.setProps({opened});
    await previewTick();
    expect(buildProposalPreview).toHaveBeenLastCalledWith(expect.anything(),'H5',undefined);
    expect(wrapper.vm.assistantH5State()).toMatchObject({html:'H5',error:'',canExport:true});
  } finally { wrapper.unmount(); }
});


it("discards an earlier render when the selected algorithm changes during preview", async () => {
  let complete!: (result: Awaited<ReturnType<typeof buildProposalPreview>>) => void;
  vi.mocked(buildProposalPreview).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const wrapper = mount(ProposalOutputPage, { props: base });
  await previewTick();
  await wrapper.get("[data-proposal-basis]").setValue("MARKET");
  await wrapper.get("[data-proposal-format]").setValue("EXCEL");
  await previewTick();
  expect(wrapper.get("iframe").attributes("srcdoc")).toBe("EXCEL");
  complete({ kind: "HTML", html: "obsolete" });
  await flushPromises();
  expect(wrapper.get("iframe").attributes("srcdoc")).toBe("EXCEL");
  wrapper.unmount();
});

it.each([
  ["H5", "BRIEF", "html"],
  ["PNG", "BRIEF", "png"],
  ["PDF", "DETAILED", "pdf"],
  ["PPT", "DETAILED", "pptx"],
  ["WORD", "DETAILED", "docx"],
  ["EXCEL", "BRIEF", "xlsx"],
] as const)("prompts for a save location for %s and reports the actual path", async (format, level, extension) => {
  const save = vi.spyOn(proposalPort, "saveExport").mockResolvedValue("E:/方案/交付." + extension);
  vi.mocked(proposalPort.catalog).mockResolvedValue({ companies: [], templates: [],
    templateGroups: [{ id: "template", version: 1, name: "方案", variants: [{ level, format }] }] });
  const wrapper = mount(ProposalOutputPage, { props: base });
  try {
    await previewTick();
    await wrapper.get("[data-proposal-basis]").setValue("MARKET");
    await previewTick();
    await wrapper.get('[data-proposal-export="' + format + '"]').trigger("click");
    await flushPromises();
    const suffix = format === "EXCEL" || format === "PPT" || format === "WORD" ? "-市场算法" : "";
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith("示例项目-方案 1" + suffix + "." + extension, expect.any(Blob));
    expect(wrapper.text()).toContain("E:/方案/交付." + extension);
    if (format === "EXCEL") expect(makeProposalWorkbook).toHaveBeenLastCalledWith(opened, expect.anything(), "MARKET");
    if (format === "PPT") {
      expect(renderProposalPptx).toHaveBeenCalledWith({ title: "MARKET" });
      expect(base.adopt).not.toHaveBeenCalled();
    }
    if (format === "WORD") {
      expect(renderProposalDocx).toHaveBeenCalledWith({ title: "MARKET" });
      expect(base.adopt).not.toHaveBeenCalled();
    }
  } finally {
    wrapper.unmount();
  }
});

it("treats cancelling the save dialog as cancellation and allows export again", async () => {
  const save = vi.spyOn(proposalPort, "saveExport").mockResolvedValue(null);
  const wrapper = mount(ProposalOutputPage, { props: base });
  try {
    await previewTick();
    const button = wrapper.get('[data-proposal-export="H5"]');
    await button.trigger("click");
    await flushPromises();
    expect(save).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain("已取消保存");
    expect(wrapper.text()).not.toContain("已保存至");
    expect(button.attributes("disabled")).toBeUndefined();
  } finally {
    wrapper.unmount();
  }
});
