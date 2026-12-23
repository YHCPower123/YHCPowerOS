import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { CFB } from "xlsx";
import ProposalOutputPage from "./ProposalOutputPage.vue";
import { proposalPort } from "./proposalModels";
import * as previews from "./proposalPreview";
import * as renderers from "./proposalRender";
import { makeMeterProposalDocument, makeMeterProposalWorkbook, meterProposalData, meterProposalSummary,
  sameMeterSources, type MeterProposalOpen } from "./meterProposal";
import { renderProposalHtml } from "./proposalRender";
import { renderProposalDocx } from "./proposalDocx";
import { renderProposalPptx } from "./proposalPptx";
import { renderProposalWorkbook } from "./proposalWorkbook";

vi.mock("./personalCompanies", () => ({ getAccountState: async () => ({ user: null }), personalCompanyPort: {} }));

const source = (id: string) => ({workspaceId:id, projectVersionId:id+"-version", draftRevision:1, archiveSha256:id+"-sha"});
const complete = (value:string) => ({status:"COMPLETE",value});
const exact = (numerator:string) => ({numerator,denominator:"1"});
function snapshot(annual:string, transformer:string, generation:string, cashflow:string, price:string) {
  const month = {month:"2026-01",totalKwh:annual,bandKwh:[null,annual,null,null,null],bandPrices:[null,price,null,"0.2",null]};
  const view = {scopeCode:"COMBINED",tables:[{sectionId:"PROJECT",label:"现金流量表",rows:[
    {lineId:"project_cf.net_cashflow",label:"净现金流",unit:"元",cells:[complete("-100"),complete(cashflow)]},
    {lineId:"project_cf.total_outflow",label:"总投资",unit:"元",cells:[complete("100"),complete("0")]},
    {lineId:"pl.operating_revenue_tax_inclusive",label:"收入",unit:"元",cells:[complete("0"),complete(cashflow)]},
  ]}]};
  return {content:{projectName:"双点项目",couplingWorkspace:{input:{models:["PV"],modelInputs:{},references:{},
    evaluation:{discountRate:"0.04",operatingYears:1},common:{businessMonth:"2026-02",annualEnergyKwh:annual,
      energyInputMode:"ANNUAL_ENERGY",transformerCapacityKva:transformer},bill:{months:[month]}}}},
    physical:{models:[{modelCode:"PV"}],projection:{years:[{year:1,months:[{month:"2026-02",
      generationKwh:{PV:exact(generation)},totals:{gridImportKwh:exact("0")},flows:[]}]}]}},
    finance:{views:[view],evaluation:{discountRate:"0.04",operatingYears:1}},
  };
}

const opened = { summary:{proposalId:"proposal",number:1,adoptedAt:"",basis:"INVESTOR",sources:[source("one"),source("two")],
  display:["3.4","4.6"].map((value,i)=>({label:"计量点"+(i+1),capacities:[{label:"光伏",unit:"kW",value}],
    cashflow:["-100",i===0?"90":"160"],discountRate:"0.04"}))},
  settings:{revision:1,content:{owner:"业主",introduction:"",selectedMonth:1,photos:[]}},
  snapshots:[snapshot("1000","200","45","90","0.9"),snapshot("2000","300","55","160","0.7")],
} as unknown as MeterProposalOpen;

it("uses exact ordered snapshots and sums additive facts without using a common rate for different prices", () => {
  expect(sameMeterSources(opened.summary.sources,[source("one"),source("two")])).toBe(true);
  expect(sameMeterSources(opened.summary.sources,[source("two"),source("one")])).toBe(false);
  expect(sameMeterSources(opened.summary.sources,[source("one"),{...source("two"),draftRevision:2}])).toBe(false);
  expect(meterProposalSummary(opened.summary).capacities).toBeUndefined();
  const data = meterProposalData(opened,"INVESTOR")!;
  expect(data.investment).toBe("200");
  expect(data.summary.irr).toBe("25.00 %");
  expect(meterProposalData(opened,"MARKET")).toBeNull();
  const book=makeMeterProposalWorkbook(opened,data,"INVESTOR");
  expect(book[0]?.rows).toContainEqual(["计量点1 · 基础信息","变压器容量","kVA",200]);
  expect(book.some(sheet=>sheet.name==="仿真分析")).toBe(false);
  expect(book[1]?.rows).toContainEqual(["现金流量表","净现金流","元",-200,250]);
  const company = { id: 'synthetic-company', version: 1, name: '合成计量点出具方', introduction: '', address: '', website: '', phone: '', cases: [], contacts: [] };
  const report = makeMeterProposalDocument(opened, data, { id: 'legacy', name: '同一模板', version: 1, level: 'BRIEF' }, 'INVESTOR', company);
  expect(report.branding).toEqual({ name: company.name });
  expect(report.sections).toEqual(makeMeterProposalDocument(opened, data, { id: 'legacy', name: '同一模板', version: 1, level: 'DETAILED' }, 'INVESTOR', company).sections);
});

const fixture = process.env.YHC_METER_PROPOSAL_FIXTURE_WIRE;
it.skipIf(!fixture)("renders both financial perspectives from the native frozen two-meter snapshot", async () => {
  const wire=JSON.parse(readFileSync(fixture!,"utf8"));
  const pack=JSON.parse(wire.body);
  const saved=JSON.parse(inflateRawSync(Buffer.from(pack.data,"base64")).toString("utf8")) as MeterProposalOpen;
  expect(saved.snapshots).toHaveLength(2);
  expect(meterProposalSummary(saved.summary).capacities).toBeUndefined();
  const detail={id:"detail-v1",name:"详版方案",level:"DETAILED",version:1} as const;
  const brief={id:"brief-v1",name:"简版方案",level:"BRIEF",version:1} as const;
  for(const basis of ["INVESTOR","MARKET"] as const){
    const data=meterProposalData(saved,basis)!;
    const document=makeMeterProposalDocument(saved,data,detail,basis);
    const html=renderProposalHtml(makeMeterProposalDocument(saved,data,brief,basis));
    expect(html).toContain("计量点合计方案");
    expect(html).not.toContain("首年月度电量");
    expect(document.sections.some(section=>section.charts?.length)).toBe(true);
    const sheets=makeMeterProposalWorkbook(saved,data,basis);
    const [excel,ppt,word]=await Promise.all([renderProposalWorkbook(sheets),renderProposalPptx(document),renderProposalDocx(document)]);
    expect(excel.size).toBeGreaterThan(5000);
    expect(ppt.size).toBeGreaterThan(5000);
    expect(word.size).toBeGreaterThan(5000);
  }
});

it('reads the frozen total at 100% and preserves the unmarked historical calculation',()=>{
 const original=JSON.parse(JSON.stringify(opened)) as MeterProposalOpen;
 for(const row of original.summary.display)row.cashflow=['-100','200'];
 for(const s of original.snapshots) s.finance.views[0]!.tables[0]!.rows[0]!.cells[1]!.value='200';
 const before=JSON.stringify(original);
 expect(meterProposalSummary(original.summary).irr).toBeNull();
 const fresh=JSON.parse(before);
 const metric=(value:string)=>({value,status:'COMPLETE'});
 fresh.summary.display[0].totalMetrics={method:'yhc_finance.cashflow_metrics/1',kernelSha256:'a'.repeat(64),
  investor:{projectIrr:metric('1'),projectPayback:metric('0.5'),projectDynamicPayback:metric('0.52'),
   equityIrr:metric('1'),equityPayback:metric('0.5'),equityDynamicPayback:metric('0.52'),projectNpv:metric('184.615'),equityNpv:metric('184.615')},
  market:null};
 const frozen=JSON.stringify(fresh);
 expect(meterProposalSummary(fresh.summary)).toMatchObject({irr:'1',payback:'0.52'});
 expect(meterProposalData(fresh,'INVESTOR')?.summary.irr).toBe('100.00 %');
 expect(meterProposalData(fresh,'INVESTOR')?.finance.metrics.projectIrr).toEqual(metric('1'));
 expect(JSON.stringify(fresh)).toBe(frozen);
 expect(JSON.stringify(original)).toBe(before);
 expect(meterProposalSummary(original.summary).irr).toBeNull();
});

async function contents(file: Blob) {
  const bytes = new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  }));
  if (file.type.startsWith("text/html")) return new TextDecoder().decode(bytes);
  const entries: {name:string;content:Uint8Array}[] = CFB.read(bytes, { type: "array" }).FileIndex;
  return entries.filter(entry => entry.name.endsWith(".xml"))
    .map(entry => new TextDecoder().decode(entry.content)).join("\n");
}

it("guards every customer export before rendering or saving a historical total and binds verification to its sources", async () => {
  const saved = JSON.parse(JSON.stringify(opened)) as MeterProposalOpen;
  saved.snapshots = [snapshot("100","200","45","10000","0.9"),snapshot("40","300","55","4000","0.7")] as unknown as MeterProposalOpen["snapshots"];
  saved.summary.display[0]!.cashflow[1] = "10000";
  saved.summary.display[1]!.cashflow[1] = "4000";
  const before = JSON.stringify(saved);
  const formats = ["H5","WORD","EXCEL","PPT","PDF","PNG"] as const;
  // jsdom has no native canvas. Capture the exact PDF/PNG document handed to the renderer.
  const pdf = vi.spyOn(renderers, "renderProposalPdf").mockResolvedValue(new Blob());
  const png = vi.spyOn(renderers, "renderProposalPng").mockResolvedValue(new Blob());
  const save = vi.spyOn(proposalPort, "saveExport").mockResolvedValue(null);
  const preview = vi.spyOn(previews, "buildProposalPreview").mockResolvedValue({kind:"HTML",html:"PREVIEW"});
  vi.spyOn(proposalPort, "catalog").mockResolvedValue({ companies:[], templates:[], templateGroups:[
    {id:"meter",name:"合计",version:1,variants:formats.map(format => ({
      format, level:format==="H5"||format==="PNG"?"BRIEF":"DETAILED",
    }))},
  ]});
  vi.spyOn(proposalPort, "settings").mockResolvedValue(saved.settings);
  const meter = { opened:saved,ready:false,hint:"",adopt:vi.fn() };
  const wrapper = mount(ProposalOutputPage, { props:{
    contextKey:"tenant-a",projectId:"test",countryCode:"CN",projectName:"合成项目",draftMonths:[],
    candidate:null,opened:null,history:true,pending:false,basis:"INVESTOR",backToDraft:vi.fn(),meter,
  }});
  const settle = async () => { await flushPromises(); await new Promise(resolve=>setTimeout(resolve,200)); await flushPromises(); };
  try {
    await settle();
    expect(preview).not.toHaveBeenCalled();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    await wrapper.vm.exportFile();
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.text()).not.toMatch(/14,?000/);
    const wrong={...meter,confirmedSources:[source("one"),{...source("two"),archiveSha256:"other"}]};
    await wrapper.setProps({meter:wrong});
    await settle();
    expect(preview).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("无重叠");
    // Same amounts are additive only in the independent control case.
    await wrapper.get("[data-confirm-archived-meter-scope]").trigger("click");
    await settle();
    expect(preview).toHaveBeenCalled();
    expect(wrapper.get("[data-proposal-format]").findAll("option").map(o=>o.attributes("value")).sort()).toEqual([...formats].sort());
    for (const format of ["H5","WORD","EXCEL","PPT"]) {
      await wrapper.get("[data-proposal-format]").setValue(format);
      await settle();
      expect(wrapper.get("[data-proposal-export]").attributes("data-proposal-export")).toBe(format);
      save.mockClear();
      await wrapper.vm.exportFile();
      expect(save).toHaveBeenCalledOnce();
      const [name,blob] = save.mock.calls[0]!;
      expect(name).toContain("计量点合计");
      expect(await contents(blob),format).toMatch(/14,?000/);
    }
    save.mockClear();
    for (const [format, renderer] of [["PDF",pdf],["PNG",png]] as const) {
      await wrapper.get("[data-proposal-format]").setValue(format);
      await settle();
      save.mockClear();
      await wrapper.vm.exportFile();
      expect(renderer).toHaveBeenCalledOnce();
      expect(JSON.stringify(renderer.mock.calls[0]![0].sections)).toContain("14,000.00");
      expect(save).toHaveBeenCalledOnce();
    }
    save.mockClear();
    const changed = { ...saved, summary:{ ...saved.summary,proposalId:"other-archive" } };
    await wrapper.setProps({meter:{...meter,opened:changed}});
    await settle();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    await wrapper.setProps({meter});
    await settle();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    await wrapper.get("[data-confirm-archived-meter-scope]").trigger("click");
    await settle();
    await wrapper.setProps({contextKey:"tenant-b"});
    await settle();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    await wrapper.vm.exportFile();
    expect(save).not.toHaveBeenCalled();
    const verified={...meter,confirmedSources:saved.summary.sources};
    await wrapper.setProps({meter:verified,history:false});
    await settle();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(true);
    await wrapper.get("[data-proposal-format]").setValue("PNG");
    await settle();
    expect(wrapper.get("[data-proposal-export]").attributes("data-proposal-export")).toBe("PNG");
    let release!: (file:Blob)=>void;
    png.mockImplementationOnce(()=>new Promise<Blob>(resolve=>{release=resolve;}));
    const pending=wrapper.vm.exportFile();
    await vi.waitFor(()=>expect(release).toBeTypeOf("function"));
    await wrapper.setProps({meter:wrong});
    release(new Blob());
    await pending;
    await settle();
    await wrapper.vm.exportFile();
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.find("iframe").exists()).toBe(false);
    const duplicate = { ...saved,summary:{...saved.summary,sources:[source("one"),source("one")]} };
    await wrapper.setProps({meter:{...meter,opened:duplicate,confirmedSources:duplicate.summary.sources},history:true});
    await settle();
    expect(wrapper.find("[data-confirm-archived-meter-scope]").exists()).toBe(false);
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    const periodMismatch = JSON.parse(before) as MeterProposalOpen;
    periodMismatch.snapshots[1]!.content.couplingWorkspace!.input.common.businessMonth="2026-03";
    await wrapper.setProps({meter:{...verified,opened:periodMismatch}});
    await settle();
    expect(wrapper.find("[data-proposal-export]").exists()).toBe(false);
    await wrapper.vm.exportFile();
    expect(save).not.toHaveBeenCalled();
    expect(JSON.stringify(saved)).toBe(before);
  } finally {
    wrapper.unmount();
    vi.restoreAllMocks();
  }
}, 18000);
