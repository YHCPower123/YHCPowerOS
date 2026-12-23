import {assistantBoundary} from './assistantIntent';
import type {BillZipReviewData} from './billZipIntake';
import type {ExcelContentReview} from './excelWorkbookContent';

export interface AttachmentPreview {excelContent?:ExcelContentReview;data:BillZipReviewData}
export interface AttachmentCurrentProject {name:string;points:readonly {workspaceId:string;number:string|null;ordinal?:number}[]}
const normalized=(value:string)=>value.normalize('NFKC').replace(/\s/gu,'').toLowerCase();
/** Source identity only. A filename, city, account number or numeric similarity is never a project identity. */
export function matchCurrentAttachment(preview:AttachmentPreview,target:AttachmentCurrentProject,objective=''):{kind:'CURRENT';meterScopes:string[]}|{kind:'ASK'}{
 const ask={kind:'ASK' as const};
 const guard=assistantBoundary(objective,'ATTACHMENT');
 if(guard.readOnly||guard.target==='NEW'||guard.excludeCurrent||guard.exportOnly)return ask;
 const requested:(string|null)[]=[];
 for(const match of objective.normalize('NFKC').matchAll(/(?:第\s*([0-9一二三四五六七八九十两]+)\s*个?\s*)?(?:计量点|表计|表号)(?:资产)?(编号|号)?\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9_-]*|[一二三四五六七八九十两]+)?/gu)){
  const token=match[1]??match[3];
  if(!token||match[1]&&match[3])return ask;
  if(!match[1]&&(match[2]||token.length>=3||/[A-Za-z]/u.test(token))){requested.push(token);continue;}
  const n=/^\d+$/u.test(token)?Number(token):token==='两'?2:'〇一二三四五六七八九十'.indexOf(token);
  const point=target.points.find((p,i)=>(p.ordinal??i+1)===n);
  requested.push(point?.number??null);
 }
 if(requested.includes(null))return ask;
 if(!target.name||!target.points.length||preview.data.unreadablePdfs||preview.data.needsReview?.length)return ask;
 const evidence:{names:string[];numbers:string[];aliases?:boolean}[]=[];
 for(const meter of preview.data.meters){
  if(!meter.customerName||!meter.months.length||meter.months.some(m=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)||m.totalKwh==null)||meter.number===meter.suffix&&!meter.assetNumber)return ask;
  evidence.push({names:[meter.customerName],numbers:[meter.number,...(meter.assetNumber?[meter.assetNumber]:[])],aliases:true});
 }
 for(const c of preview.excelContent?.candidates??[]){
  if(c.duplicateOf)continue;
  // The existing full-package reconciliation may prove an aggregate belongs with its bills,
  // but does not make it a single meter load or authorize distributing its measurements.
  if(preview.data.hourlyLoad?.scope==='FACTORY_AGGREGATE'&&c.kind==='LOAD'&&!c.identity.meterNumbers.length)continue;
  if(c.kind==='UNKNOWN'||c.kind==='COST'||c.scope==='FACTORY_AGGREGATE'||c.identity.meterNumbers.length!==1||c.issues.length||c.overlaps.length)return ask;
  if(c.kind==='LOAD'?!c.load||!c.samples.length:!c.rows.length||c.rows.some(r=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month))||!c.rows.some(r=>r.totalKwh!==null||r.bandKwh.some(v=>v!==null)||r.bandPrices.some(v=>v!==null)))return ask;
  evidence.push({names:c.identity.projectNames?.length?c.identity.projectNames:c.identity.customerNames,numbers:c.identity.meterNumbers});
 }
 if(!evidence.length)return ask;
 const scopes=new Set<string>();
 for(const source of evidence){
  if(!source.names.length||!source.numbers.length)return ask;
  const matches=target.points.filter(p=>!!p.number&&source.numbers.includes(p.number));
  if(matches.length!==1)return ask;
  if(!source.aliases&&source.numbers.some(number=>number!==matches[0]!.number))return ask;
  const number=matches[0]!.number!;
  if(requested.some(m=>m!==number))return ask;
  const names=[target.name];
  const suffix=` · 尾号 ${number.slice(-4)}`;
  if(target.name.endsWith(suffix))names.push(target.name.slice(0,-suffix.length));
  if(!source.names.every(name=>names.some(current=>normalized(current)===normalized(name))))return ask;
  scopes.add(matches[0]!.workspaceId);
 }
 return {kind:'CURRENT',meterScopes:[...scopes]};
}
