import {restoreProjectInput,type ProjectWorkspaceAdoption}from './projectCouplingContract';
import type {ProjectCouplingPort}from './projectCouplingWorkflow';
import type {CouplingWorkspaceInput,CouplingWorkspacePorts}from './couplingCatalog';
import {cloneAnalysis,type AnalysisPreparation}from './couplingOptimization';
import {restoreSavedFinancialPartition}from './couplingWorkflow';
import type {FinancialMetric}from './couplingTypes';
export interface OptimizationSourceChoice{projectId:string;sourceId:string;kind:'PROJECT_DRAFT'|'SAVED_SCHEME';label:string;revision?:number}
export interface OptimizationSource{choice:OptimizationSourceChoice;input:CouplingWorkspaceInput;adopted:ProjectWorkspaceAdoption|null;marketBaseline?:{irr?:FinancialMetric|undefined;payback?:FinancialMetric|undefined}|undefined;baseline:{irr?:FinancialMetric|undefined;payback?:FinancialMetric|undefined;consumption?:string|null|undefined;cycles?:string|null|undefined}}
/** Future saved scheme providers implement the same read-only port. */
export interface OptimizationSourcePort{choices(projectId:string):Promise<OptimizationSourceChoice[]>;read(choice:OptimizationSourceChoice,country:string):Promise<OptimizationSource>;dispose():Promise<void>}
export function createOptimizationSourcePort(reader:ProjectCouplingPort):OptimizationSourcePort{return {
 async choices(projectId){return [{projectId,sourceId:'draft',kind:'PROJECT_DRAFT',label:'项目草稿'}];},
 async read(choice,country){if(choice.kind!=='PROJECT_DRAFT'||choice.sourceId!=='draft'||!reader.openSummary)throw Error('所选方案尚未接入。');const opened=await reader.openSummary(choice.projectId);try{const d=opened.draft,c=d.content;if(d.projectId!==choice.projectId||c.schemaVersion!==4||c.countryCode!==country||!c.couplingWorkspace)throw Error('项目所在国家与当前国家不同。');const saved=opened.saved?.matchesInput?opened.saved.result:null;let marketBaseline:OptimizationSource['marketBaseline'];if(saved&&reader.readPage&&opened.saved){const page=await reader.readPage(choice.projectId,opened.saved,'FINANCE',d),m=restoreSavedFinancialPartition(page).actual.cashViews?.find(v=>v.scopeCode==='COMBINED')?.metrics;marketBaseline={irr:m?.projectIrr,payback:m?.projectPayback};}
 return {choice:{...choice,revision:d.revision},input:restoreProjectInput(c.couplingWorkspace,c.projectName,country),adopted:c.couplingWorkspace.adopted,marketBaseline,baseline:{irr:saved?.metrics.projectIrr,payback:saved?.metrics.projectDynamicPayback,consumption:saved?.keyMetrics?.values.pvConsumptionRatio.value,cycles:saved?.keyMetrics?.values.dailyCycles.value}};
 }finally{if(opened.saved)await reader.releaseSaved?.(choice.projectId,opened.saved.readToken);}},async dispose(){await reader.disposeInput?.();}};}
export function prepareOptimizationSource(source:OptimizationSource,ports:CouplingWorkspacePorts):(input:CouplingWorkspaceInput)=>Promise<AnalysisPreparation>{
 const adopted=source.adopted?cloneAnalysis(source.adopted):null;if(adopted?.sources)ports.restoreSources?.(adopted.preparation,adopted.sources,source.input.common);
 return async input=>{if(!adopted?.sources||!adopted.preparation.readyToRun)throw Error('项目资料还不完整，请在项目中补齐并保存。');const a=await ports.assemble(input,adopted.preparation,adopted.catalog),{operatingYears,discountRate}=input.evaluation;if(operatingYears===null||discountRate===null)throw Error('请补齐运营年限与折现率。');return {request:a.request,adoptions:a.adoptions,options:{...a.financeOptions,requestId:crypto.randomUUID(),evaluation:{operatingYears,discountRate},physicalRequest:a.request}};};
}
