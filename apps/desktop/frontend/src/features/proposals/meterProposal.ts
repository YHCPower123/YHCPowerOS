import { proposalEquipmentSection } from './proposalEquipment';
import { financialSummary } from "../../application/financialSummary";
import { mergeMeterFinance, historicalMeterCashMetrics, frozenMeterMetrics, type MeterTotalMetrics,
  meterOperatingTotals, sameMeterSetting, sumMeterValues, type MeterRead } from "../../application/projectMeterTotals";
import type { CoupledResult } from "../../application/couplingTypes";
import type { FinancialPerspective, FinancialResult } from "../../application/financialTypes";
import type { DraftContentV4 } from "../../application/workingDraft";
import { invokeDesktopCommand } from "../../infrastructure/desktopBridge";
import { decodeProjectContentWire } from "../../infrastructure/projectCouplingBridge";
import { appendProposalIssuer, format } from "./proposalDocument";
import { proposalBasisLabel, proposalName, type ProposalCompany, type ProposalSummary, type ProposalTemplate,
  type SavedProposalSettings } from "./proposalModels";
import type { ProposalPreviewSheet } from "./proposalPreview";
import type { ProposalDocument, ProposalSection } from "./proposalRender";
import { proposalAssumptions, proposalFinanceSheet } from "./proposalWorkbook";

export interface MeterProposalSource {
  workspaceId: string;
  projectVersionId: string;
  draftRevision: number;
  archiveSha256: string;
}
interface MeterProposalRecord {
  proposalId: string;
  number: number;
  adoptedAt: string;
  basis: FinancialPerspective;
  sources: MeterProposalSource[];
  display: { totalMetrics?: MeterTotalMetrics; label: string; capacities: NonNullable<ProposalSummary["capacities"]>; cashflow: (string | null)[]; discountRate: string | null }[];
}
interface MeterProposalSnapshot {
  content: DraftContentV4;
  physical: Pick<CoupledResult, "projection"> & { models: Pick<CoupledResult["models"][number], "modelCode" | "physical">[] };
  finance: FinancialResult;
}
export interface MeterProposalOpen {
  summary: MeterProposalRecord;
  settings: SavedProposalSettings;
  snapshots: MeterProposalSnapshot[];
}
export const meterProposalPort = {
  preview: (projectId: string, sources: MeterProposalSource[], scopeConfirmed: boolean) =>
    invokeDesktopCommand<MeterTotalMetrics>("preview_project_meter_metrics", { projectId, sources, scopeConfirmed }),
  list: (projectId: string) => invokeDesktopCommand<MeterProposalRecord[]>("list_project_meter_proposals", { projectId }),
  adopt: (projectId: string, sources: MeterProposalSource[], basis: FinancialPerspective, scopeConfirmed: boolean) =>
    invokeDesktopCommand<MeterProposalRecord>("adopt_project_meter_proposal", { projectId, sources, basis, scopeConfirmed }),
  async read(projectId: string, proposalId: string) {
    return await decodeProjectContentWire(await invokeDesktopCommand("read_project_meter_proposal", { projectId, proposalId }),
      "PROJECT_PARTITION_WIRE_V1") as MeterProposalOpen;
  },
};

export function sameMeterSources(a: readonly MeterProposalSource[], b: readonly MeterProposalSource[]) {
  return a.length === b.length && a.every((source, i) => {
    const other = b[i]!;
    return source.workspaceId === other.workspaceId && source.projectVersionId === other.projectVersionId &&
      source.draftRevision === other.draftRevision && source.archiveSha256 === other.archiveSha256;
  });
}

export function meterProposalSummary(record: MeterProposalRecord): ProposalSummary {
  const flows = record.display[0]?.cashflow ?? [];
  const discount = sameMeterSetting(record.display.map(member => member.discountRate === null ? null : Number(member.discountRate)));
  const receipt = record.display[0]?.totalMetrics;
  const frozen = receipt && frozenMeterMetrics(receipt, record.basis === "MARKET");
  const legacy = receipt ? null : historicalMeterCashMetrics(flows.map((_, i) => sumMeterValues(record.display.map(member => member.cashflow[i]))), discount);
  const { proposalId, number, adoptedAt, basis } = record;
  const root = record.sources[0]!;
  return { proposalId, number, adoptedAt, basis, projectVersionId: root.projectVersionId, draftRevision: root.draftRevision,
    archiveSha256: root.archiveSha256, irr: frozen?.projectIrr.value ?? legacy?.irr.value ?? null,
    payback: basis === "MARKET" ? (frozen?.projectPayback.value ?? legacy?.payback.value ?? null)
      : (frozen?.projectDynamicPayback.value ?? legacy?.dynamicPayback.value ?? null) };
}

export function meterProposalData(opened: MeterProposalOpen, basis: FinancialPerspective) {
  const points: MeterRead[] = opened.snapshots.map(({content, finance}) => {
    const workspace = content.couplingWorkspace;
    if (!workspace) throw Error("PROPOSAL_SNAPSHOT_INVALID");
    const {input, adopted} = workspace;
    return { projectName:content.projectName, revision:0, common:input.common, models:input.models, finance,
      bill:input.bill, adoptedBill:adopted?.preparation?.bill ?? null,
      load:input.load ?? adopted?.preparation?.load ?? null, hasInputLoad:!!input.load,
      billEnergyEntered:input.bill.userEnergyEntered === true };
  });
  const finance = mergeMeterFinance(points, basis === "MARKET", opened.summary.display[0]?.totalMetrics ?? 'HISTORICAL');
  if (!finance) return null;
  const summary = financialSummary({scopeCode:"COMBINED",status:"COMPLETE",...finance}, undefined, undefined, false, basis === "MARKET");
  const value = (key:string) => summary.filter(row=>row.key===key).map(row=>[row.value,row.unit].filter(Boolean).join(" "))[0] ?? "待补";
  const businessMonth = points[0]!.common.businessMonth;
  const operatingYears = finance.evaluation.operatingYears;
  const revenueLine = basis === "MARKET" ? "cash.income" : "pl.operating_revenue_tax_inclusive";
  const investmentLine = basis === "MARKET" ? "cash.total_investment" : "project_cf.total_outflow";
  const tableLine = (id:string) => finance.tables.flatMap(table=>table.rows).find(row=>row.lineId===id)?.cells;
  const owners = meterOperatingTotals(points,true,operatingYears)?.rows.find(row=>row.label==="业主收益合计")?.cells;
  return { finance, businessMonth, operatingYears, summary:{irr:value("projectIrr"),payback:value("projectDynamicPayback"),revenue:value("firstRevenue")},
    investment:tableLine(investmentLine)?.[0]?.value, revenue:tableLine(revenueLine), owners };
}

type MeterProposalData = NonNullable<ReturnType<typeof meterProposalData>>;
const number = (value:string|null|undefined) => value==null?null:Number(value);

export function makeMeterProposalDocument(opened:MeterProposalOpen, data:MeterProposalData, template:ProposalTemplate,
  basis:FinancialPerspective, company?:ProposalCompany, contact?:ProposalCompany["contacts"][number]):ProposalDocument {
  const {owner,introduction,photos}=opened.settings.content;
  const projectName=opened.snapshots[0]!.content.projectName;
  const summary=meterProposalSummary(opened.summary);
  const years=Array.from({length:data.operatingYears},(_,index)=>index+1);
  const sections:ProposalSection[]=[
    {title:"项目概况",paragraphs:[owner?"业主："+owner:"",introduction,
      `财务汇总引用 ${opened.snapshots.length} 个计量点独立保存的结果。仿真请查看对应计量点。`].filter(Boolean),
      photos:photos.map(photo=>({src:photo.dataUrl,caption:photo.name})),
      metrics:[{label:"总投资",value:format(data.investment)+" 元"},{label:"全投资 IRR",value:data.summary.irr},
        {label:"全投资回收期",value:data.summary.payback},{label:"首年收入及节省电费",value:data.summary.revenue},
        {label:"首年业主收益",value:format(data.owners?.[0])+" 元"}]},
    {title:"各计量点设备与配置",equipment:opened.snapshots.flatMap((snapshot,index)=>
       proposalEquipmentSection(snapshot.content,snapshot.physical.models,{},opened.summary.display[index]?.label??'计量点 '+(index+1)).equipment??[]),
       table:{columns:["计量点","各自装机规模"],rows:opened.summary.display.map(member=>[
       member.label,member.capacities.map(item=>item.label+" "+format(item.value)+" "+item.unit).join(" · ")])}},
    {title:"运营期财务汇总",table:{columns:["运营年","收入及节省电费（元）","业主收益（元）"],
        rows:years.map(year=>[String(year),format(data.revenue?.[year]?.value),format(data.owners?.[year-1])])},
      charts:[{title:"运营期收入与业主收益",unit:"元",labels:years.map(String),series:[
        {name:"收入及节省电费",values:years.map(year=>number(data.revenue?.[year]?.value))},
        {name:"业主收益",values:years.map(year=>number(data.owners?.[year-1]))}]}]},
  ];
  appendProposalIssuer(sections,false,company,contact);
  return { title:projectName+" · 计量点合计方案",subtitle:owner||"项目测算与运营概况",
    ...(company ? { branding: { name: company.name, ...(company.logo ? { logo: company.logo } : {}) } } : {}),
    versionLabel:proposalName(summary)+" · "+proposalBasisLabel(basis)+" · "+data.operatingYears+" 年",
    sections,footer:template.name+" v"+template.version+" · "+opened.snapshots.length+" 个计量点的已保存结果"+
      (opened.summary.display[0]?.totalMetrics ? " · 合计财务测算 "+opened.summary.display[0].totalMetrics.kernelSha256.slice(0,12) : "") };
}

export function makeMeterProposalWorkbook(opened:MeterProposalOpen,data:MeterProposalData,basis:FinancialPerspective):ProposalPreviewSheet[] {
  return [
    {name:"各计量点参数假设",columns:["类别","参数","单位","保存值"],rows:
      opened.snapshots.flatMap((snapshot,i)=>proposalAssumptions(snapshot.content,data.operatingYears)
        .map(([category,...row])=>[opened.summary.display[i]!.label+" · "+category,...row]))},
    proposalFinanceSheet(data.finance.tables,basis),
  ];
}
