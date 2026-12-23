import {expect,it} from 'vitest';
import {verifiedFactoryLoad} from './factoryLoadMaterial';
import type {BillZipReviewData} from './billZipIntake';
import {pvClassificationAxis} from './pvGenerationClassification';
import {couplingPeriods} from './couplingPeriods';
export function factoryFixture(hours=8760):BillZipReviewData{
 const axis=pvClassificationAxis(couplingPeriods('2026-11').history).slice(0,hours);
 const source={fileName:'synthetic-factory.xlsx',sheet:'hourly',headerRow:1,startRow:2,endRow:hours+1,fileSha256:'a'.repeat(64),headers:[]};
 const samples=axis.map((timestamp,i)=>({timestamp,value:String(i===25?0:(i*17)%149+13),row:i+2,column:1}));
 const total=String(samples.reduce((sum,row)=>sum+Number(row.value),0));
 return {pdfFiles:3,duplicates:0,unreadablePdfs:0,meters:['SYN-A','SYN-B','SYN-C'].map(number=>({number,key:number,suffix:number,months:[]})),
 hourlyLoad:{scope:'FACTORY_AGGREGATE',reviewedSources:[{...source}],workbookCount:1,sourceRows:hours,totalKwh:total,firstMonth:axis[0]!.slice(0,7),lastMonth:axis.at(-1)!.slice(0,7),monthCount:12,matchedMonths:12,meterCount:3},
 excelContent:{candidates:[{id:'factory',kind:'LOAD',source,identity:{meterNumbers:[],customerCodes:[],customerNames:[]},scope:'FACTORY_AGGREGATE',issues:[],rows:[],overlaps:[],samples,load:{dataType:'POWER',unit:'kW',minutes:60,multiplier:'1'}}]},
 usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
}
it('retains the complete factory curve for an independent calculation without changing any meter',()=>{
 const input=factoryFixture(),before=JSON.stringify(input),out=verifiedFactoryLoad(input,'2026-11',['SYN-A','SYN-B','SYN-C']);
 expect(out).not.toBeNull();expect(out!.measuredHours).toBe(8760);expect(out!.missingHours).toBe(0);
 expect(out!.load.series.load_kw).toEqual(input.excelContent!.candidates[0]!.samples.map(row=>row.value));
 expect(out!.load.origin).not.toBe('GENERATED');expect(out!.load.series.load_kw![25]).toBe('0');expect(JSON.stringify(input)).toBe(before);
});
it('retains incomplete measured coverage without constructing replacement values',()=>{
 const out=verifiedFactoryLoad(factoryFixture(7296),'2026-11',['SYN-A','SYN-B','SYN-C']);
 expect(out!.measuredHours).toBe(7296);expect(out!.missingHours).toBe(1464);
 expect(out!.load.series.load_kw!.filter(value=>value===null)).toHaveLength(1464);
 expect(out!.load.requiresConfirmation).toBe(true);
});
it('rejects a changed source, scope, omitted meter or overlapping hours',()=>{
 const input=factoryFixture();input.excelContent!.candidates[0]!.source.fileSha256='b'.repeat(64);
 expect(()=>verifiedFactoryLoad(input,'2026-11',['SYN-A','SYN-B','SYN-C'])).toThrow();
 const other=factoryFixture();expect(()=>verifiedFactoryLoad(other,'2026-11',['SYN-A'])).toThrow();
 other.excelContent!.candidates[0]!.overlaps=['other'];expect(()=>verifiedFactoryLoad(other,'2026-11',['SYN-A','SYN-B','SYN-C'])).toThrow();
});
