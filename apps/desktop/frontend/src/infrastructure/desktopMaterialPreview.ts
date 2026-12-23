import {billFileProblem,readBillFiles,readBillZipFile,type BillZipReviewData} from '../application/billZipIntake';
import type {AttachmentPreview} from '../application/materialAttachmentMatch';
import {inspectDesktopExcelContent,inspectDesktopBillArchiveLoad} from './desktopLoadArchive';
import {invokeDesktopCommand} from './desktopBridge';
import {usesDistinctMeterSources} from '../application/singleMeterArchiveLoad';

export interface DesktopMaterialPreview extends AttachmentPreview {billFiles:File[];billProblem:string}
function emptyBills():BillZipReviewData{return {pdfFiles:0,duplicates:0,unreadablePdfs:0,meters:[],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};}
/** Read-only local parsing; the same immutable result is retained through destination selection. */
export async function prepareDesktopMaterial(files:readonly File[]):Promise<DesktopMaterialPreview>{
 const excelContent=await inspectDesktopExcelContent(files);
 const billFiles=files.filter((file,index)=>!/\.xlsx?$/i.test(file.name)&&!excelContent?.workbookOnlyAttachments?.includes(index));
 const billProblem=billFiles.length?billFileProblem(billFiles):'';
 const tagged=files.length===1&&/\.xlsx?$/i.test(files[0]!.name)?excelContent?.billDocuments?.find(d=>d.attachmentIndex===0):undefined;
 const input=billProblem?null:billFiles.length?await readBillFiles(billFiles):tagged?{archives:[],document:{name:files[0]!.name,data:await readBillZipFile(files[0]!),pages:tagged.pages}}:null;
 const data=input?await invokeDesktopCommand<BillZipReviewData>('inspect_desktop_bill_archives',input):emptyBills();
 if(excelContent)data.excelContent=excelContent;
 if(data.attachmentMembers?.workbooks&&!usesDistinctMeterSources(data)){
  try{const hourlyLoad=await inspectDesktopBillArchiveLoad(billFiles,data);if(hourlyLoad)data.hourlyLoad=hourlyLoad;}
  catch{data.hourlyLoadIssue='逐时用电资料还需核对，请检查计量点、日期和单位。';}
 }
 return {data,billFiles,billProblem,...(excelContent?{excelContent}:{})};
}
