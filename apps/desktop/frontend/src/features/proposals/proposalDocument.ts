import { proposalClimateSection } from "./proposalClimate";
import { proposalEquipmentSection } from './proposalEquipment';
import { proposalBillEnergy } from './proposalBillEnergy';
import { proposalCompleteYear } from '../../../../../../packages/ui-components/src/proposal-preview/proposalEditorial';
import { Exact } from "../../application/economicDecimal";
import { createSavedCouplingReader } from "../../application/couplingWorkflow";
import { proposalProjectFacts } from './proposalProjectFacts';
import { billTouPeriods, billTouTiers } from "../../application/couplingBillPeriods";
import { financialSummary } from "../../application/financialSummary";
import { financialNumber, installationItems, ownerRows } from "../../application/financialOperatingReport";
import type { FinancialPerspective, FinancialRequest } from "../../application/financialTypes";
import type { CoupledProjectionMonth, CoupledRequest, Rational } from "../../application/couplingTypes";
import type { OpenProposal, ProposalCompany, ProposalSettings, ProposalTemplate } from "./proposalModels";
import { proposalBasisLabel, proposalName, proposalValue } from "./proposalModels";
import type { ProposalDocument, ProposalSection } from "./proposalRender";

const modelLabels = {PV:"光伏",WIND:"风电",STORAGE:"储能",CHARGING:"充电桩",DIESEL:"柴油发电"};
const bands = ["尖","峰","平","谷","深谷"];
const minuteLabel = (minute: number) => String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
export const format = (value: string | null | undefined, places=2) => value == null ? "待补" : Exact.of(value).n === 0n ? "0" : financialNumber(value,places);
function exactSum(values: readonly (string|null|undefined)[]): string | null {
  if (!values.length || values.some(value=>value==null)) return null;
  return values.reduce<Exact>((sum,value)=>sum.add(value!),Exact.of("0")).text();
}
function monthlyValue(months: readonly CoupledProjectionMonth[], select: (m: CoupledProjectionMonth)=>Rational|undefined): string|null {
  if (!months.length) return null;
  let total=Exact.of("0");
  for(const month of months){
    const value=select(month);
    if(!value)return null;
    total=total.add(Exact.ratio(value));
  }
  return total.text();
}
const chartNumber = (value:string|null|undefined) => value==null||!Number.isFinite(Number(value)) ? null : Number(value);
const annualValue = (months: readonly CoupledProjectionMonth[], select: (m: CoupledProjectionMonth)=>Rational|undefined) =>
  proposalCompleteYear(months.map(month=>month.month)) ? monthlyValue(months, select) : null;

function savedYearMonths(period: ProposalResult['actual']['period'] | undefined): string[] | undefined {
  if (!period || period.start.slice(7) !== period.endExclusive.slice(7)) return;
  const start = /^(\d{4})-(\d{2})/.exec(period.start), end = /^(\d{4})-(\d{2})/.exec(period.endExclusive);
  if (!start || !end || Number(end[1])*12+Number(end[2])-Number(start[1])*12-Number(start[2]) !== 12) return;
  const labels = Array.from({length:12},(_,i)=>{ const value=Number(start[1])*12+Number(start[2])-1+i;
    return `${Math.floor(value/12)}-${String(value%12+1).padStart(2,'0')}`; });
  return proposalCompleteYear(labels) ? labels : undefined;
}

export function projectProposalData(opened: OpenProposal) {
  const reader=createSavedCouplingReader(opened.archive.calculation);
  try { return reader.actual(); } finally { reader.dispose(); }
}
type ProposalResult=ReturnType<typeof projectProposalData>;

export function proposalFinanceView(result: ProposalResult, basis: FinancialPerspective) {
  const views = basis === "MARKET" ? result.finance.cashViews : result.finance.views;
  return views?.find(view => view.scopeCode === "COMBINED");
}

export function proposalFinancialSummary(result: ProposalResult, basis: FinancialPerspective) {
  const financeView = proposalFinanceView(result, basis);
  const summary = financialSummary(financeView, result.finance.evaluation, undefined, false, basis === "MARKET");
  const summaryItem = (key: string) => {
    const item = summary.find(row => row.key === key);
    return item ? [item.value, item.unit].filter(Boolean).join(" ") : "待补";
  };
  return { irr: summaryItem("projectIrr"), payback: summaryItem("projectDynamicPayback"), revenue: summaryItem("firstRevenue") };
}

export function makeProposalDocument(opened:OpenProposal, result:ProposalResult, settings:ProposalSettings,
  template:ProposalTemplate, company?:ProposalCompany, contact?:ProposalCompany["contacts"][number],
  basis:FinancialPerspective = opened.proposal.basis):ProposalDocument {
  const workspace=opened.archive.content.couplingWorkspace;
  if(!workspace)throw Error("PROPOSAL_SNAPSHOT_INVALID");
  const {input}=workspace;
  const common=input.common;
  const market=basis==="MARKET";
  const financeView=proposalFinanceView(result,basis);
  const summary=proposalFinancialSummary(result,basis);
  const financialRecord=opened.archive.calculation.records[opened.archive.calculation.selection.actual.financeRequestId];
  const accounts=result.finance.operatingAccounts??[];
  const ledger=(financialRecord?.request.payload as FinancialRequest|undefined)?.ledger;
  const investments=Object.fromEntries((ledger?.accounts??[]).map(a=>[a.scopeCode,a.investment.grossCny]));
  const prices=installationItems(accounts,"COMBINED",investments);
  const installedPrices=Object.fromEntries(prices.map(item=>[item.model,item.price!=="待补"?item.price+" "+item.priceUnit:"待补"]));
  const years=result.actual.projection.years;
  const first=years[0];
  const rows = [
    {code:"PV",label:"光伏发电",read:(m:CoupledProjectionMonth)=>m.generationKwh.PV},
    {code:"WIND",label:"风电发电",read:(m:CoupledProjectionMonth)=>m.generationKwh.WIND},
    {code:"STORAGE",label:"储能充电",read:(m:CoupledProjectionMonth)=>m.totals.storageChargeKwh},
    {code:"STORAGE",label:"储能放电",read:(m:CoupledProjectionMonth)=>m.totals.storageDischargeKwh},
    {code:"CHARGING",label:"充电桩充电",read:(m:CoupledProjectionMonth)=>m.totals.chargingDeliveredKwh},
    {code:"DIESEL",label:"柴油发电",read:(m:CoupledProjectionMonth)=>m.generationKwh.DIESEL},
  ].filter(r=>result.actual.models.some(m=>m.modelCode===r.code));
  const owners=ownerRows(accounts,"COMBINED",false);
  const ownerBenefit=exactSum(owners.map(r=>r.amountCny));
  const selected=input.bill.months.find(m=>Number(m.month.slice(5,7))===settings.selectedMonth);
  const energyBands=selected?proposalBillEnergy(workspace,selected,result.actual):[];
  const peak=selected?.bandPrices[1],valley=selected?.bandPrices[3];
  const spread=peak!=null&&valley!=null?Exact.of(peak).sub(valley).text():null;
  const periods=selected&&input.bill.touPlan?billTouPeriods(input.bill.touPlan,selected.month):[];
  const totalInvestment=result.finance.views.find(v=>v.scopeCode==="COMBINED")?.tables
    .flatMap(t=>t.rows).find(r=>r.lineId==="project_cf.total_outflow")?.cells[0];
  const facts=proposalProjectFacts(opened.archive);
  const energy=facts.annualKwh.value;
  const metrics=[
    {label:facts.annualKwh.status==="ESTIMATED"?"模拟年用电量":"年用电量",value:format(energy)+" kWh"},
    {label:facts.capacityWording.name,value:format(facts.transformerKva.value)+" "+facts.capacityWording.unit
      +(facts.transformerKva.status==="ESTIMATED"?" · 系统预估，待核实":"")},
    {label:"总投资",value:proposalValue(totalInvestment?.value,"元")},
    {label:"全投资 IRR",value:summary.irr},
    {label:"全投资回收期",value:summary.payback},
    {label:"首年收入及节省电费",value:summary.revenue},
    {label:"首年业主收益",value:format(ownerBenefit)+" 元"},
  ];
  const sections: ProposalSection[]=[
    {title:"项目概况",paragraphs:[settings.owner?"业主："+settings.owner:"业主：待补",settings.introduction].filter(Boolean),
     metrics,photos:settings.photos.map(p=>({src:p.dataUrl,caption:p.name}))},
    {title:"典型月份分时用电",paragraphs:[selected?Number(selected.month.slice(5,7))+"月 · 峰谷价差 "+format(spread,4)+" 元/kWh":"典型月份待选择"],
     ...(selected?{table:{columns:["分档","分时时段","用电量 kWh","单价 元/kWh"],rows:bands.map((band,i)=>[
       band,periods.filter(p=>p.tierCode===billTouTiers[i]).map(p=>minuteLabel(p.startMinute)+"–"+minuteLabel(p.endMinute)).join("、")||"—",
       energyBands[i]==null?"—":energyBands[i]==="0"?"0.00":format(energyBands[i]),format(selected.bandPrices[i],4)])}}:{})},
    proposalEquipmentSection(opened.archive.content, result.actual.models, installedPrices),
    {title:"首年运营",...(!proposalCompleteYear((first?.months??[]).map(month=>month.month))?{paragraphs:['已存月度期间不完整，全年电量待补；不以部分月份小计代替全年结果。']}:{}),metrics:rows.map(r=>({label:r.label,value:format(annualValue(first?.months??[],r.read))+" kWh"}))},
  ];
  {
    const monthly=first?.months??[];
    const periodMonths=savedYearMonths(result.actual.period);
    const yearLabel=years.map(y=>String(y.year));
    const lineId=market?"cash.income":"pl.operating_revenue_tax_inclusive";
    const revenue=financeView?.tables.flatMap(t=>t.rows).find(r=>r.lineId===lineId)?.cells.slice(1);
    const ownerByYear=years.map(y=>exactSum(accounts.flatMap(a=>{const row=a.years.find(p=>p.year===y.year)?.ownerBenefit;return row?[row.amountCny]:[];})));
    sections.push(
      {title:"首年月度运营",table:{columns:["月份",...rows.map(r=>r.label+" kWh")],
        ...(periodMonths?{periodMonths}:{}),
        rows:monthly.map(m=>[m.month,...rows.map(r=>format(monthlyValue([m],r.read)))])},
       charts:[{title:"首年月度电量",unit:"kWh",labels:monthly.map(m=>m.month),
        series:rows.map(r=>({name:r.label,values:monthly.map(m=>chartNumber(monthlyValue([m],r.read)))}))}]},
      {title:years.length+" 年运营及收益",table:{columns:["年度",...rows.map(r=>r.label+" kWh"),"收入及节省电费 元","业主收益 元"],
        rows:years.map((y,i)=>[String(y.year),...rows.map(r=>format(annualValue(y.months,r.read))),format(revenue?.[i]?.value),format(ownerByYear[i])])},
       charts:[{title:"运营期年度电量",unit:"kWh",labels:yearLabel,series:rows.map(r=>({name:r.label,values:years.map(y=>chartNumber(annualValue(y.months,r.read)))}))},
        {title:"运营期收入与业主收益",unit:"元",labels:yearLabel,series:[{name:"收入及节省电费",values:years.map((_,i)=>chartNumber(revenue?.[i]?.value))},{name:"业主收益",values:ownerByYear.map(chartNumber)}]}]}
    );
  }
  const climate = proposalClimateSection(opened.archive.calculation.records[opened.archive.calculation.selection.actual.physicalRequestId]?.boundRequest?.payload as Partial<CoupledRequest> | undefined);
  if (climate) sections.splice(2, 0, climate);
  appendProposalIssuer(sections,false,company,contact);
  return {title:opened.archive.content.projectName+" · "+"项目方案",
    subtitle:settings.owner||"项目测算与运营概况",
    versionLabel:proposalName(opened.proposal)+" · "+proposalBasisLabel(basis)+" · "+years.length+" 年",
    ...(company ? { branding: { name: company.name, ...(company.logo ? { logo: company.logo } : {}) } } : {}),
    sections,footer:[template.name,company?.name].filter(Boolean).join(" · ")};
}

export function appendProposalIssuer(sections:ProposalSection[],_brief:boolean,company?:ProposalCompany,contact?:ProposalCompany["contacts"][number]) {
    if(company){
      sections.push({title:"公司介绍",paragraphs:[company.name,company.introduction,[company.address,company.website,company.phone].filter(Boolean).join(" · ")].filter(Boolean),
        ...(company.logo?{photos:[{src:company.logo,caption:company.name}]}:{})});
      if(company.cases.length)sections.push({title:"项目案例",paragraphs:company.cases.map(c=>c.name+" · "+c.description)});
    }
  if(company||contact){
    sections.push({title:"方案出具方",paragraphs:[company?.name,[contact?.name,contact?.phone].filter(Boolean).join(" · ")].filter((s):s is string=>!!s),
      ...(company?.qrCode?{photos:[{src:company.qrCode,caption:"联系二维码"}]}:{})});
  }
}
