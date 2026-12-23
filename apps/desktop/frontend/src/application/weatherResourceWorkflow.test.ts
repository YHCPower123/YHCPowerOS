import {expect,it,vi} from 'vitest';
import {WeatherResourceWorkflow,type WeatherDistribution,type WeatherMonth,type WeatherResourcePort,type WeatherResourceReference} from './weatherResourceWorkflow';

const pinned:WeatherResourceReference={countryCode:'CN',regionObjectId:'county',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
const latest={...pinned,resourceVersion:'c'.repeat(64),artifactSha256:'d'.repeat(64)};
export function weatherFixture(){
 const manifest:WeatherDistribution={countryCode:'CN',sourceYear:2024,regions:[
  {regionObjectId:'province',displayName:'合成省',level:'PROVINCE',parentRegionObjectId:null},
  {regionObjectId:'city',displayName:'合成市',level:'CITY',parentRegionObjectId:'province'},
  {regionObjectId:'county',displayName:'合成县',level:'COUNTY',parentRegionObjectId:'city'}],
  resources:[{regionObjectId:'county',displayName:'合成县',level:'COUNTY',year:2024,resourceVersion:latest.resourceVersion}]};
 const row=(reference=pinned,month=1,field='ghi_w_m2'):WeatherMonth=>({year:reference.sourceYear,month,field,unit:'W/m2',reference:{...reference},
  values:[0,null,-3],coverage:[[1,1,1,1],[0,1,0,1],[1,1,1,1]],resource:{displayName:'合成县',level:'COUNTY'},annualSummary:{quality:'WARNING'},
  summary:{validHours:2,expectedHours:3,min:-3,max:0},cached:true});
 const port:WeatherResourcePort={distribution:vi.fn(async()=>manifest),month:vi.fn(async(_country,_region,_year,version,month,field)=>row(version===pinned.resourceVersion?pinned:latest,month,field))};
 return {manifest,row,port};
}
it('reads exact project V1 even when the current directory offers only V2, preserving zero and missing',async()=>{
 const {port}=weatherFixture(),wf=new WeatherResourceWorkflow(port,pinned);await wf.load();
 expect(port.month).toHaveBeenCalledExactlyOnceWith('CN','county',2024,pinned.resourceVersion,1,'ghi_w_m2');
 expect(wf.series?.reference).toEqual(pinned);expect(wf.series?.values).toEqual([0,null,-3]);
});
it.each(['countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256','month','field'])('rejects a mismatched %s before publishing any series',async key=>{
 const {port,row}=weatherFixture();port.month=vi.fn(async()=>{
  const value=row();if(key==='month')value.month=2;else if(key==='field')value.field='temp_c';
  else (value.reference as any)[key]=key==='sourceYear'?2023:'wrong';return value;
 });
 const wf=new WeatherResourceWorkflow(port,pinned);await wf.load();expect(wf.series).toBeNull();expect(wf.message).not.toBe('');
});
it('retains the adopted version after the save receipt, directory refresh and another month read',async()=>{
 const {port,manifest}=weatherFixture();manifest.resources[0]!.resourceVersion=pinned.resourceVersion;
 const wf=new WeatherResourceWorkflow(port);await wf.load();await wf.select('county');
 expect(wf.series?.reference).toEqual(pinned);
 await wf.syncPinned(pinned);manifest.resources[0]!.resourceVersion=latest.resourceVersion;
 await wf.load(true,true);wf.month=2;await wf.read();expect(wf.series?.reference).toEqual(pinned);
 expect(vi.mocked(port.month).mock.calls.every(call=>call[3]===pinned.resourceVersion)).toBe(true);
 // Explicit selection is the existing action that adopts the current directory.
 await wf.select('county');expect(wf.series?.reference).toEqual(latest);
});
it('reports missing adopted V1 without substituting V2 and discards a late result after invalidation',async()=>{
 const {port,row}=weatherFixture();port.month=vi.fn(async()=>{throw Error('WEATHER_HTTP_409');});
 const wf=new WeatherResourceWorkflow(port,pinned);await wf.load();expect(wf.series).toBeNull();expect(wf.message).toContain('原来采用的气候资料');
 let finish!:(value:WeatherMonth)=>void;port.month=vi.fn(()=>new Promise<WeatherMonth>(resolve=>{finish=resolve;}));
 const pending=wf.read();wf.invalidate();finish(row());await pending;expect(wf.series).toBeNull();
});
it.each([null,{...pinned,regionObjectId:'other'}])('retires a pending month when the saved project pin becomes %j',async next=>{
 const {port,row}=weatherFixture(),wf=new WeatherResourceWorkflow(port,pinned);await wf.load();
 let finish!:(value:WeatherMonth)=>void;port.month=vi.fn(()=>new Promise<WeatherMonth>(resolve=>{finish=resolve;}));
 const pending=wf.read();await wf.syncPinned(next);finish(row());await pending;expect(wf.series).toBeNull();expect(wf.busy).toBe(false);
});
it('restarts an initial directory read when its saved pin changes, and ends loading before an old directory reply arrives',async()=>{
 const {port,manifest}=weatherFixture();let finish!:(value:WeatherDistribution)=>void;
 vi.mocked(port.distribution).mockImplementationOnce(()=>new Promise<WeatherDistribution>(resolve=>{finish=resolve;}));
 const wf=new WeatherResourceWorkflow(port,pinned),first=wf.load();await wf.syncPinned(latest);
 expect(wf.busy).toBe(false);expect(wf.series?.reference).toEqual(latest);
 finish({...manifest,resources:[]});await first;expect(wf.busy).toBe(false);expect(wf.series?.reference).toEqual(latest);
});
