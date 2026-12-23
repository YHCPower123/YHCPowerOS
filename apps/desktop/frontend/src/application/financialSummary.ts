import {financialNumber} from './financialOperatingReport';
import {Exact} from './economicDecimal';
import {businessValue,metricValue} from './couplingProjection';
import type {FinancialCell,FinancialView,FinancialResult} from './financialTypes';
export interface FinancialSummaryItem{key:string;label:string;value:string;unit:string}
type Evaluation=FinancialResult['evaluation'];
/** Read-only projection of the selected, qualified financial view. No recomputation or catalog reads. */
export function financialSummary(view?:FinancialView,evaluation?:Evaluation,metrics?:FinancialView['metrics']|null,pending=false,market=false):FinancialSummaryItem[]{
 const cashLines:Record<string,string>={'financing.construction_investment':'construction_investment','financing.capitalized_interest':'construction_interest','financing.construction_funding_need':'total_investment','financing.equity_funding':'equity_investment','financing.total_loan':'loan_draw','pl.operating_revenue_tax_inclusive':'income','pl.module_opex_tax_inclusive':'operating_expense','pl.net_profit':'operating_net','financing.interest_payment':'loan_interest'};
 const line=(id:string)=>view?.tables.flatMap(t=>t.rows).find(r=>r.lineId===(market?'cash.'+cashLines[id]:id))?.cells;
 const value=(id:string,year:number):FinancialCell|undefined=>line(id)?.[year];
 const total=(id:string):FinancialCell|undefined=>{const cells=line(id)?.slice(1);if(!cells?.length)return; if(cells.some(c=>c.status==='MISSING'))return {value:null,status:'MISSING'};const complete=cells.filter(c=>c.status==='COMPLETE');if(!complete.length)return {value:null,status:'NOT_APPLICABLE'};return {value:complete.reduce((s,c)=>s.add(c.value! ),Exact.of('0')).text(),status:'COMPLETE'};};
 function item(key:string,label:string,cell:FinancialCell|undefined,unit='元'):FinancialSummaryItem{
  if(cell?.status==='NOT_APPLICABLE')return {key,label,value:'-',unit:''};
  if(cell?.status!=='COMPLETE'||cell.value===null)return {key,label,value:pending&&!view?'计算中..':metricValue(cell),unit:''};
  let amount=Exact.of(cell.value),suffix=unit,places=2;
  if(unit==='元'){if((amount.compare('0')<0?amount.mul('-1'):amount).compare('100000000')>=0){amount=amount.div('100000000');suffix='亿元';places=3;}else if((amount.compare('0')<0?amount.mul('-1'):amount).compare('10000')>=0){amount=amount.div('10000');suffix='万元';}}
  if(unit==='%')amount=amount.mul('100');
  return {key,label,value:financialNumber(amount.text(),places),unit:suffix};
 }
 const cashCosts=[value('pl.module_opex_tax_inclusive',1),market?{value:'0',status:'COMPLETE' as const}:value('pl.total_project_cash_fixed_cost',1)];
 const firstCost:FinancialCell=cashCosts.some(c=>!c||c.status==='MISSING')?{value:null,status:'MISSING'}:{value:cashCosts.filter(c=>c?.status==='COMPLETE').reduce((sum,c)=>sum.add(c!.value!),Exact.of('0')).text(),status:'COMPLETE'};
 const m=metrics??view?.metrics;
 return [
  item('constructionInvestment','建设投资',value('financing.construction_investment',0)),item('constructionInterest','建设期资本化利息',value('financing.capitalized_interest',0)),item('constructionFunding','建设期资金需求',value('financing.construction_funding_need',0)),
  item('equityFunding','初始资本金',value('financing.equity_funding',0)),item('loan','贷款总额',value('financing.total_loan',0)),item('firstRevenue','首年收入及节省电费',value('pl.operating_revenue_tax_inclusive',1)),
  item('firstCost','首年运营支出',firstCost),item('firstProfit',market?'首年经营净现金收入':'首年净利润',value('pl.net_profit',1)),item('firstInterest','首年贷款利息',value('financing.interest_payment',1)),
  item('totalRevenue','运营期收入及节省电费',total('pl.operating_revenue_tax_inclusive')),item('totalProfit',market?'运营期经营净现金收入':'运营期净利润合计',total('pl.net_profit')),item('projectNpv',market?'全投资净收入':'全投资净现值',m?.projectNpv),
  item('projectIrr',market?'全投资收益率':'全投资动态收益率',m?.projectIrr,'%'),item('equityIrr',market?'资本金收益率':'资本金动态收益率',m?.equityIrr,'%'),item('projectDynamicPayback',market?'全投资回收期':'全投资动态回收期',market?m?.projectPayback:m?.projectDynamicPayback,'年'),
  item('operatingYears','运营年限',evaluation?{value:String(evaluation.operatingYears),status:'COMPLETE'}:undefined,'年'),item('discount','折现率',evaluation?{value:evaluation.discountRate,status:'COMPLETE'}:undefined,'%'),item('equityDynamicPayback',market?'资本金回收期':'资本金动态回收期',market?m?.equityPayback:m?.equityDynamicPayback,'年')
 ].filter(i=>!market||i.key!=='discount');
}
