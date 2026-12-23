import { expect, it, vi } from 'vitest';
import * as catalog from './catalog';

const months = Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
const selection = {provinceObjectId:'province',cityObjectId:'city',countyObjectId:null};
function response(country='CN') { return Response.json({contractVersion:'2.0.0',countryCode:country,
  months:months.map(businessMonth=>({businessMonth,status:'RESOLVED',priceAreaObjectId:businessMonth<'2026-08'?'old':'new'}))}); }

it('resolves the twelve months with one request and preserves the exact month boundary',async()=>{
  const fetcher=vi.fn().mockResolvedValue(response());
  const abort=new AbortController();
  const resolve=catalog.createPriceAreaYearResolver(2026,'CN',fetcher,abort.signal);
  const results=await Promise.all(months.map(month=>resolve(selection,month,null)));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetcher.mock.calls[0]![1].body).businessMonths).toEqual(months);
  expect(fetcher.mock.calls[0]![1].signal).toBe(abort.signal);
  expect(results[6]!.priceAreaObjectId).toBe('old');
  expect(results[7]!.priceAreaObjectId).toBe('new');
});

it.each(['wrong-country','missing-month','duplicate-month'])('rejects %s instead of substituting an empty result',async(kind)=>{
  const body=await response(kind==='wrong-country'?'VN':'CN').json();
  if(kind==='missing-month')body.months.pop();
  if(kind==='duplicate-month')body.months[11]=body.months[0];
  const resolve=catalog.createPriceAreaYearResolver(2026,'CN',vi.fn().mockResolvedValue(Response.json(body)));
  await expect(resolve(selection,'2026-08',null)).rejects.toThrow();
});

it('uses a fresh request for a later interaction and propagates cancellation',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response()).mockResolvedValueOnce(response());
  await catalog.createPriceAreaYearResolver(2026,'CN',fetcher)(selection,'2026-07',null);
  await catalog.createPriceAreaYearResolver(2026,'CN',fetcher)(selection,'2026-07',null);
  expect(fetcher).toHaveBeenCalledTimes(2);
  const failure=new DOMException('Aborted','AbortError');
  const resolve=catalog.createPriceAreaYearResolver(2026,'CN',vi.fn().mockRejectedValue(failure));
  await expect(resolve(selection,'2026-07',null)).rejects.toBe(failure);
});
