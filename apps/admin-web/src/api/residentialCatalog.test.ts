import { expect, it, vi } from 'vitest';
import * as api from './catalog';
import samples from '../../../../tests/fixtures/residential/review-samples.json';
const data=samples.records[0]!;
const record={release:{schemaVersion:'2.0.0',categoryCode:'RETAIL_TOU_TARIFF',status:'PUBLISHED',scopeType:'GLOBAL',releaseId:'test-r'},data};
const response=(body:unknown)=>new Response(JSON.stringify(body),{status:200});
it('queries the existing resident selector and preserves every returned price and status',async()=>{
 const fetcher=vi.fn().mockResolvedValue(response({status:'RESOLVED',record}));
 expect(await api.fetchResidentialEffective('CN',data.priceAreaObjectId,'2025-04',data.schemeCode,fetcher)).toEqual({status:'RESOLVED',record});
 const url=new URL(fetcher.mock.calls[0]![0],'http://test');
 expect(url.pathname).toBe('/api/v2/catalog/retail-tou-tariffs/residential/effective');
 expect(Object.fromEntries(url.searchParams)).toEqual({countryCode:'CN',priceAreaObjectId:data.priceAreaObjectId,businessMonth:'2025-04',schemeCode:data.schemeCode,voltageKv:'0.22'});
});
it.each([
 ['country',{...record,data:{...data,countryCode:'VN'}}],
 ['area',{...record,data:{...data,priceAreaObjectId:'other'}}],
 ['scheme',{...record,data:{...data,schemeCode:'OTHER'}}],
 ['start month',{...record,data:{...data,effectiveFromMonth:'2025-05'}}],
 ['right-open end',{...record,data:{...data,effectiveToMonthExclusive:'2025-04'}}],
 ['draft',{...record,release:{...record.release,status:'DRAFT'}}],
 ['industrial v1',{...record,release:{...record.release,schemaVersion:'1.0.0'}}],
])('rejects a response for another %s',async(_name,value)=>{
 const fetcher=vi.fn().mockResolvedValue(response({status:'RESOLVED',record:value}));
 await expect(api.fetchResidentialEffective('CN',data.priceAreaObjectId,'2025-04',data.schemeCode,fetcher)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
});
it('keeps MISSING null and rejects a fabricated record in a missing response',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({status:'MISSING',record:null})).mockResolvedValueOnce(response({status:'MISSING',record}));
 expect(await api.fetchResidentialEffective('CN',data.priceAreaObjectId,'2025-04',data.schemeCode,fetcher)).toEqual({status:'MISSING',record:null});
 await expect(api.fetchResidentialEffective('CN',data.priceAreaObjectId,'2025-04',data.schemeCode,fetcher)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
});
it('batches ordered months with the same value validation and abort signal',async()=>{
 const months=[{businessMonth:'2025-04',status:'RESOLVED',record},{businessMonth:'2025-05',status:'MISSING',record:null}];
 const fetcher=vi.fn().mockResolvedValue(response({months}));const abort=new AbortController();
 expect(await api.fetchResidentialMonths('CN',data.priceAreaObjectId,['2025-04','2025-05'],data.schemeCode,fetcher,abort.signal)).toEqual({months});
 expect(new URL(fetcher.mock.calls[0]![0],'http://test').searchParams.getAll('businessMonths')).toEqual(['2025-04','2025-05']);
 expect(fetcher.mock.calls[0]![1].signal).toBe(abort.signal);
});
it.each(['count','month','country','scope','missing-value'])('rejects invalid batch %s without a fallback',async kind=>{
 const one:any={businessMonth:'2025-04',status:'RESOLVED',record:structuredClone(record)};
 const body={months:[one]};
 if(kind==='count')body.months=[];
 if(kind==='month')one.businessMonth='2025-05';
 if(kind==='country')one.record.data.countryCode='VN';
 if(kind==='scope')one.record.release.scopeType='OEM';
 if(kind==='missing-value')one.status='MISSING';
 const fetcher=vi.fn().mockResolvedValue(response(body));
 await expect(api.fetchResidentialMonths('CN',data.priceAreaObjectId,['2025-04'],data.schemeCode,fetcher)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
 expect(fetcher).toHaveBeenCalledTimes(1);
});
