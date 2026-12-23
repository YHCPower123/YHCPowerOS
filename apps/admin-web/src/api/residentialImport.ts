import { catalogFetch } from '../lib/acceptanceSession';
import { getOrCreateLocalAuditActor } from '../lib/localAuditActor';

const base='/api/v2/admin/catalog/retail-tou-tariffs/imports';
const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export type ImportConfirmation={previewSha256:string;groupIds:string[];updateGroupIds:string[]};
export type ImportIssue={sheet:string;row:number|null;column:string;code:string;message:string};
export type ImportItem={groupId:string;region:string;scheme:string;fromMonth:string;toMonthExclusive:string|null;action:'ADD'|'UPDATE'|'SKIP'|'HOLD';status:string;
 issues:ImportIssue[];changes:{fieldPath:string;before:unknown;after:unknown}[];proposed:Record<string,unknown>|null;current:Record<string,unknown>[];
 rows:number[];fieldOrigins:Record<string,string>;releaseId:string|null;error:{code:string;message:string}|null};
export type ImportSummary={batchId:string;countryCode:string;createdAt:string;fileSha256:string;status:string;counts:Record<'ADD'|'UPDATE'|'SKIP'|'HOLD',number>};
export type ImportReceipt=ImportSummary&{previewSha256:string;items:ImportItem[];confirmation:ImportConfirmation|null};

async function request(country:string,path:string,init:RequestInit={}):Promise<Response>{
 const headers=new Headers(init.headers);headers.set('X-YHCPower-Actor-Id',getOrCreateLocalAuditActor());
 const response=await catalogFetch(`${base}${path}?countryCode=${encodeURIComponent(country)}`,{...init,headers});
 if(!response.ok){
  let code='',reason='';try{const value=await response.json();code=String(value.error?.code??value.detail??value.code??'');reason=String((value.error?.details??value.details)?.[0]?.code??'');}catch{/* Safe generic error for non-JSON edge responses. */}
  const fileErrors:Record<string,string>={IMPORT_ARCHIVE_INVALID:'工作簿文件结构不受支持或已损坏。请另存为.xlsx后重试。',IMPORT_XML_INVALID:'工作簿内部数据无法读取。请另存为.xlsx后重试。',IMPORT_WORKBOOK_UNREADABLE:'无法读取工作簿内容。请另存为.xlsx后重试。',IMPORT_FORMULA_UNSUPPORTED:'工作簿含公式，请将公式转换为实际值后上传。',IMPORT_ACTIVE_CONTENT:'工作簿含不支持的宏或嵌入内容，请另存为不含这些内容的.xlsx。',IMPORT_EXTERNAL_LINK:'工作簿含外部链接，请移除链接后上传。'};
  const labels:Record<string,string>={IMPORT_FILE_INVALID:(Object.hasOwn(fileErrors,reason)?fileErrors[reason]:undefined)??'工作簿无法读取。请确认文件可正常打开并另存为.xlsx后重试。',IMPORT_TEMPLATE_INVALID:'表格格式不对，请下载最新模板后填写。',IMPORT_PREVIEW_STALE:'数据刚刚有变化，请重新上传。',IMPORT_FILE_TOO_LARGE:'Excel文件超过8MiB上限。',IMPORT_XLSX_REQUIRED:'请使用标准.xlsx模板。',IMPORT_BUSY:'该批次正在处理，请稍后读取进度。',IMPORT_COUNTRY_CONFLICT:'该批次不属于当前国家。'};
  throw new Error(labels[code]??(response.status===413?'Excel文件超过8MiB上限。':response.status===401?'会话已结束，请重新登录后读取导入进度。':`导入请求未完成（${response.status}）。请检查模板格式或读取已保存进度。`));
 }
 return response;
}
export async function downloadResidentialTemplate(country:string):Promise<Blob>{return (await request(country,'/template')).blob();}
export async function previewResidentialWorkbook(country:string,file:File):Promise<ImportReceipt>{return (await request(country,'/preview',{method:'POST',headers:{'Content-Type':mime},body:file})).json();}
export async function listResidentialImports(country:string):Promise<ImportSummary[]>{return (await (await request(country,'/batches')).json()).items;}
export async function getResidentialImport(country:string,id:string):Promise<ImportReceipt>{return (await request(country,'/'+encodeURIComponent(id))).json();}
export async function confirmResidentialImport(country:string,id:string,confirmation:ImportConfirmation):Promise<ImportReceipt>{return (await request(country,'/'+encodeURIComponent(id)+'/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(confirmation)})).json();}
