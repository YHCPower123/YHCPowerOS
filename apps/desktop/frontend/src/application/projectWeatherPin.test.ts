import {expect,it,vi} from 'vitest';
import {CouplingSession} from './couplingSession';
import {makeProjectWeatherPin,retainedProjectWeatherReference} from './projectWeatherPin';
import {ProjectWorkflow,type ProjectDraftPort} from './projectWorkflow';
import {asDraftContentV4,emptyDraftContentV1,type ProjectWorkingDraft} from './workingDraft';
import type {WeatherResourceReference} from './weatherResourceWorkflow';
import {ProjectInputCodec} from './projectCouplingWorkflow';
import {restoreProjectInput} from './projectCouplingContract';
import cases from '../../../../../contracts/project-workspace/v1/golden-cases.json';

const old:WeatherResourceReference={countryCode:'CN',regionObjectId:'10000000-0000-4000-8000-000000000001',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
const fresh={...old,resourceVersion:'c'.repeat(64),artifactSha256:'d'.repeat(64)};
it('round-trips a source-only geographic pin without tying it to business month or model selection',()=>{
 const common={...new CouplingSession('CN').common,countyObjectId:old.regionObjectId};
 const pin=JSON.parse(JSON.stringify(makeProjectWeatherPin(common,old)));
 expect(retainedProjectWeatherReference(pin,{...common,businessMonth:'2027-02'})).toEqual(old);
 expect(retainedProjectWeatherReference(pin,{...common,countyObjectId:null})).toBeNull();
 expect(retainedProjectWeatherReference(pin,{...common,countryCode:'VN'})).toBeNull();
});
it('keeps independent coordinate provenance in a settings-only pin after adopted sources are cleared',()=>{
 const common={...new CouplingSession('CN').common,countyObjectId:old.regionObjectId};
 const coordinate={kind:'RESOURCE' as const,sequenceReference:{...old},latitudeDeg:23,longitudeDeg:113,coordinateSource:'SYNTHETIC_V1',coordinateVersion:old.resourceVersion};
 const pin=makeProjectWeatherPin(common,old,coordinate)!;
 const saved=JSON.parse(JSON.stringify({editor:{weatherResourcePin:pin},adopted:null}));
 expect(saved.editor.weatherResourcePin.coordinateReference).toEqual(coordinate);
 expect(retainedProjectWeatherReference(saved.editor.weatherResourcePin,{...common,businessMonth:'2027-02'})).toEqual(old);
});
it('persists pin-only edits through the full input codec and never mutates the prior saved workspace',()=>{
 const draft=structuredClone(cases.cases[0]!.value) as any;
 const input=restoreProjectInput(draft,'SYNTHETIC','CN');input.common={...input.common,countyObjectId:old.regionObjectId};
 const codec=new ProjectInputCodec(),first=codec.pack('source',input,draft.editor,null);
 const editor={...draft.editor,weatherResourcePin:makeProjectWeatherPin(input.common,old)!};
 const second=codec.pack('source',input,editor,null);
 expect(second.editor.weatherResourcePin?.reference).toEqual(old);expect(first.editor.weatherResourcePin).toBeUndefined();
 const third=codec.pack('source',input,{...editor,weatherResourcePin:makeProjectWeatherPin(input.common,fresh)!},null);
 expect(third.editor.weatherResourcePin?.reference).toEqual(fresh);expect(second.editor.weatherResourcePin?.reference).toEqual(old);
});
it.each(['rejected','wrong-project','wrong-pin','wrong-revision'])('does not expose an unverified saved pin after a %s receipt',async mode=>{
 const content={...asDraftContentV4(emptyDraftContentV1()),weatherResourceReference:old};
 const port:ProjectDraftPort={open:vi.fn(async()=>({projectId:'project',revision:1,savedAt:'2026-11-29',content})),save:vi.fn(async(id,revision,submitted)=>{
  if(mode==='rejected')throw Error('DRAFT_REVISION_CONFLICT');
  return {projectId:mode==='wrong-project'?'other':id,revision:mode==='wrong-revision'?1:(revision??0)+1,savedAt:'2026-11-29',content:{...submitted,...(mode==='wrong-pin'?{weatherResourceReference:old}:{})}};
 })};
 const workflow=new ProjectWorkflow(port);await workflow.openDraft('project');expect(workflow.savedWeatherReference('project')).toEqual(old);
 workflow.selectWeatherResource(fresh);expect(workflow.savedWeatherReference('project')).toEqual(old);
 await expect(workflow.saveDraft()).rejects.toThrow();expect(workflow.savedWeatherReference('project')).toEqual(old);expect(workflow.savedWeatherReference('other')).toBeNull();
});
it('publishes the exact pin only after a matching save and rejects a late save after another project opens',async()=>{
 const content={...asDraftContentV4(emptyDraftContentV1()),weatherResourceReference:old};
 const port:ProjectDraftPort={open:vi.fn(async id=>({projectId:id,revision:1,savedAt:'2026-11-29',content})),save:vi.fn(async(id,revision,submitted)=>({projectId:id,revision:(revision??0)+1,savedAt:'2026-11-29',content:submitted}))};
 const workflow=new ProjectWorkflow(port);await workflow.openDraft('project');workflow.selectWeatherResource(fresh);await workflow.saveDraft();expect(workflow.savedWeatherReference('project')).toEqual(fresh);
 let finish!:(value:ProjectWorkingDraft)=>void;port.save=vi.fn(()=>new Promise<ProjectWorkingDraft>(resolve=>{finish=resolve;}));workflow.selectWeatherResource(old);const pending=workflow.saveDraft();
 // This is a transport race regression, not an application login or project mutation.
 workflow.dirty=false;await workflow.openDraft('other');finish({projectId:'project',revision:3,savedAt:'2026-11-29',content});
 await expect(pending).rejects.toThrow('PROJECT_SAVE_STALE');expect(workflow.projectId).toBe('other');expect(workflow.savedWeatherReference('other')).toEqual(old);
});
