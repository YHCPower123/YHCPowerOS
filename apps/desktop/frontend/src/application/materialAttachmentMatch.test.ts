import {expect,it} from 'vitest';
import {matchCurrentAttachment} from './materialAttachmentMatch';
import type {ExcelContentCandidate} from './excelWorkbookContent';
import type {BillZipReviewData} from './billZipIntake';
const candidate=():ExcelContentCandidate=>({id:'c',kind:'PRICE',source:{fileName:'任意文件.xlsx',sheet:'价格',headerRow:1,startRow:2,endRow:2,headers:[]},identity:{projectNames:['合成南城项目'],customerNames:[],meterNumbers:['METER-123456'],customerCodes:[]},issues:[],samples:[],rows:[{month:'2026-01',totalKwh:null,bandKwh:[null,null,null,null,null],bandPrices:[null,'0',null,null,null],cost:null,row:2}],overlaps:[]});
const data=():BillZipReviewData=>({meters:[],pdfFiles:0,duplicates:0,unreadablePdfs:0,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}});
const target={name:'合成南城项目',points:[{workspaceId:'point',number:'METER-123456'}]};
it('automatically assigns only an exact project name and full meter match to the current project',()=>{
 expect(matchCurrentAttachment({excelContent:{candidates:[candidate()]},data:data()},target)).toEqual({kind:'CURRENT',meterScopes:['point']});
});
it.each(['合成南城集团','合成南城项目分公司','南城项目'])('does not use group, subsidiary or shortened names as an exact match: %s',name=>{
 const c=candidate();c.identity.projectNames=[name];expect(matchCurrentAttachment({excelContent:{candidates:[c]},data:data()},target).kind).toBe('ASK');
});
it('does not infer identity from a filename, customer account, suffix or missing name',()=>{
 for(const change of [{projectNames:[]},{meterNumbers:['3456']},{meterNumbers:[],customerCodes:['METER-123456']}]){
  const c=candidate();Object.assign(c.identity,change);c.source.fileName='合成南城项目-METER-123456.xlsx';expect(matchCurrentAttachment({excelContent:{candidates:[c]},data:data()},target).kind).toBe('ASK');
 }
});
it('keeps ambiguous scope, unknown content and duplicate target IDs for explicit review',()=>{
 for(const c of [{...candidate(),scope:'FACTORY_AGGREGATE' as const},{...candidate(),kind:'UNKNOWN' as const}])expect(matchCurrentAttachment({excelContent:{candidates:[c]},data:data()},target).kind).toBe('ASK');
 expect(matchCurrentAttachment({excelContent:{candidates:[candidate()]},data:data()},{...target,points:[...target.points,{workspaceId:'other',number:'METER-123456'}]}).kind).toBe('ASK');
});
it('also uses the local bill reader identity and refuses uncertain OCR or suffix-only bills',()=>{
 const d=data();d.meters=[{key:'x',customerName:'合成南城项目',number:'METER-123456',suffix:'3456',months:[{month:'2026-01',totalKwh:'0',bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null],sources:[]}]}];
 expect(matchCurrentAttachment({data:d},target).kind).toBe('CURRENT');
 d.needsReview=[{file:'invoice.pdf',page:1}];expect(matchCurrentAttachment({data:d},target).kind).toBe('ASK');
 delete d.needsReview;d.meters[0]!.number='3456';expect(matchCurrentAttachment({data:d},target).kind).toBe('ASK');
});
it('asks for empty, overlapping, partially unknown meters and mixed workbook identities',()=>{
 for(const c of [{...candidate(),rows:[]},{...candidate(),overlaps:['other']},{...candidate(),identity:{...candidate().identity,meterNumbers:['METER-123456','UNKNOWN']}}])expect(matchCurrentAttachment({data:data(),excelContent:{candidates:[c]}},target).kind).toBe('ASK');
 const c=candidate(),other=candidate();other.source.sheet='其他项目';other.identity.projectNames=['其他企业'];
 const d=data();d.meters=[{key:'x',number:'METER-123456',suffix:'3456',customerName:target.name,months:[]}];
 expect(matchCurrentAttachment({data:d},target).kind).toBe('ASK');
 expect(matchCurrentAttachment({data:data(),excelContent:{candidates:[c,other],billDocuments:[{fileName:c.source.fileName,pages:['...']}]}},target).kind).toBe('ASK');
});

it('requires the requested meter and the complete attachment identity to agree before current adoption',()=>{
 const preview={excelContent:{candidates:[candidate()]},data:data()};
 expect(matchCurrentAttachment(preview,target,'给当前项目补充计量点 METER-123456').kind).toBe('CURRENT');
 for(const q of ['补充计量点 METER-123457','这份是另一家厂的，单独做个光储项目，不改当前项目','只整理导出，不建项目、不测算','只查知识库']){
  expect(matchCurrentAttachment(preview,target,q).kind).toBe('ASK');
 }
});

it('pins a named point ordinal to its full number, even when no editor is open at TOTAL',()=>{
 const preview={excelContent:{candidates:[candidate()]},data:data()};
 const current={...target,points:[...target.points,{workspaceId:'other',number:'METER-999999'}]};
 expect(matchCurrentAttachment(preview,current,'补充到当前项目计量点2').kind).toBe('ASK');
 expect(matchCurrentAttachment(preview,current,'补充到当前项目计量点1')).toEqual({kind:'CURRENT',meterScopes:['point']});
});

it('blocks negated intake and unresolved or different meter ordinals before storing originals',()=>{
 const preview={excelContent:{candidates:[candidate()]},data:data()};
 const current={...target,points:[...target.points,{workspaceId:'other',number:'METER-999999'}]};
 for(const text of ['不要把这份账单补充到当前项目','别导入本项目','不要补录计量点1','补充到当前项目第2个计量点','补充到当前项目第二个计量点','补充到当前项目计量点二','补充到当前项目计量点甲'])
   expect(matchCurrentAttachment(preview,current,text).kind,text).toBe('ASK');
 expect(matchCurrentAttachment(preview,current,'补充到当前项目第1个计量点').kind).toBe('CURRENT');
});
