import {expect,it} from 'vitest';
import {publishedPvInstallationReference,installationTiltValue} from './pvReferenceGeometry';
import type {WeatherResourceReference} from './weatherResourceWorkflow';
const reference=(id:string):WeatherResourceReference=>({countryCode:'CN',regionObjectId:id,sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)});
const resource=(id:string,level='CITY',tilt:string|null='20.85')=>({countryCode:'CN',regionObjectId:id,year:2024,resourceVersion:'a'.repeat(64),displayName:level==='PROVINCE'?'合成省':'合成市',level,...(tilt===null?{}:{pvReferenceTilt:{status:'AVAILABLE',tiltDeg:tilt,azimuthDeg:'180',albedo:'0.2',referenceYear:2024,sourceArtifactSha256:'b'.repeat(64),methodVersion:'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'}})});
const seat={countryCode:'CN',forRegionObjectId:'city',forRegionLevel:'CITY',regionObjectId:'seat',regionLevel:'COUNTY',displayName:'合成驻地区',status:'PUBLISHED',active:true,validFromMonth:'2026-01',validToMonthExclusive:null,reference:reference('seat'),resource:{...resource('seat','COUNTY','19.75'),displayName:'合成驻地区'}};
it('prefers the selected city published angle to its government-seat angle',()=>{
 expect(publishedPvInstallationReference(resource('city'),reference('city'),'2026-11',seat as never)).toMatchObject({tiltDeg:'20.85',sourceRegionObjectId:'city'});
});
it('uses only an effective explicitly bound government seat when the city has none',()=>{
 expect(publishedPvInstallationReference(resource('city','CITY',null),reference('city'),'2026-11',seat as never)).toMatchObject({tiltDeg:'19.75',sourceRegionObjectId:'seat',sourceLabel:'参考合成市合成驻地区'});
});
it('takes a province directly to its recorded seat rather than an arbitrary capital-city value',()=>{
 const row={...seat,forRegionObjectId:'province',forRegionLevel:'PROVINCE'};
 expect(publishedPvInstallationReference(resource('province','PROVINCE',null),reference('province'),'2026-11',row as never)?.tiltDeg).toBe('19.75');
});
it.each([
 {forRegionObjectId:'other-city'}, {status:'DRAFT'}, {active:false}, {validFromMonth:'2026-12'},
 {validToMonthExclusive:'2026-11'}, {regionLevel:'CITY'}, {resource:resource('seat','COUNTY',null)},
 {reference:reference('wrong-seat')}, {countryCode:'US'}, {displayName:'同名另区'},
])('rejects unavailable, unrelated or expired government-seat input: %o',change=>{
 expect(publishedPvInstallationReference(resource('city','CITY',null),reference('city'),'2026-11',{...seat,...change} as never)).toBeNull();
});
it('does not replace a legal explicit zero or an existing project value',()=>{
 const recommendation=publishedPvInstallationReference(resource('city'),reference('city'),'2026-11');
 expect(installationTiltValue('0',recommendation)).toBe('0');
 expect(installationTiltValue('12.5',recommendation)).toBe('12.5');
 expect(installationTiltValue(null,recommendation)).toBe('20.85');
 expect(installationTiltValue(null,null)).toBeNull();
});

it('does not rescue a mismatched selected resource through a matching seat',()=>{
 expect(publishedPvInstallationReference(resource('other-city','CITY',null),reference('city'),'2026-11',seat as never)).toBeNull();
});

it('shows the published government-seat source without relabelling the city sequence',()=>{
 const row={...resource('city','CITY','20.76'),pvReferenceTiltSource:{kind:'GOVERNMENT_SEAT_POINT',seatName:'南城街道',parentRegionObjectId:'city',sourceYear:2024,inputArtifactSha256:'b'.repeat(64),registryRecordId:'approved-seat-record'}};
 const result=publishedPvInstallationReference(row,reference('city'),'2026-11');
 expect(result).toMatchObject({tiltDeg:'20.76',sourceLabel:'参考合成市南城街道',reference:reference('city')});
 expect(publishedPvInstallationReference({...row,pvReferenceTiltSource:{...row.pvReferenceTiltSource,parentRegionObjectId:'other-city'}},reference('city'),'2026-11')).toBeNull();
});
