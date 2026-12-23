import { expect,it,vi } from 'vitest';
import { fetchResidentialEffective } from './catalog';
const old='00000000-0000-4000-8000-000000000001',next='00000000-0000-4000-8000-000000000002';
function response(){const refs=[{fromMonth:'2023-01',toMonthExclusive:'2025-01',priceAreaReleaseId:old},{fromMonth:'2025-01',toMonthExclusive:null,priceAreaReleaseId:next}];return {status:'RESOLVED',record:{release:{schemaVersion:'2.0.0',categoryCode:'RETAIL_TOU_TARIFF',status:'PUBLISHED',scopeType:'GLOBAL'},data:{countryCode:'CN',priceAreaObjectId:'area',schemeCode:'STANDARD',usePurpose:'RESIDENTIAL',voltageBand:'LT_1_KV',effectiveFromMonth:'2023-01',effectiveToMonthExclusive:null,priceAreaReleaseId:old,priceAreaReferences:refs}},priceAreaReference:{...refs[1]!}};}
it.each(['valid','wrong_selected','missing_selected','gap','empty','null','wrong_scalar','uncovered','outside_selected'])('checks the exact residential reference map: %s',async mode=>{
 const body:any=response();const refs=body.record.data.priceAreaReferences;
 if(mode==='wrong_selected')body.priceAreaReference.priceAreaReleaseId=old;
 if(mode==='missing_selected')delete body.priceAreaReference;
 if(mode==='gap')refs[1].fromMonth='2025-02';
 if(mode==='empty')body.record.data.priceAreaReferences=[];
 if(mode==='null')body.record.data.priceAreaReferences=null;
 if(mode==='wrong_scalar')body.record.data.priceAreaReleaseId=next;
 if(mode==='uncovered')refs[1].toMonthExclusive='2027-01';
 if(mode==='outside_selected')body.priceAreaReference={...refs[0]};
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(body),{status:200}));
 const result=fetchResidentialEffective('CN','area','2025-02','STANDARD',fetcher);
 if(mode==='valid')expect(await result).toEqual(body);else await expect(result).rejects.toThrow();
});
it('preserves a legacy scalar residential response',async()=>{const body:any=response();delete body.priceAreaReference;delete body.record.data.priceAreaReferences;const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify(body),{status:200}));expect(await fetchResidentialEffective('CN','area','2025-02','STANDARD',fetcher)).toEqual(body);});
