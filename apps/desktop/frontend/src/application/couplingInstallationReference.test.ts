import {expect,it} from 'vitest';
import {readCouplingResourceDisplay} from './couplingResourceDisplay';
it('keeps a custom zero and exposes the separately published local tilt through the same expert reader',async()=>{
 const reference={countryCode:'CN',regionObjectId:'synthetic-city',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const source={weatherReference:reference,readers:{weather:{month:async()=>({year:2024,month:1,field:'ghi_w_m2',unit:'W/m2',reference,resource:{countryCode:'CN',regionObjectId:reference.regionObjectId,year:2024,resourceVersion:reference.resourceVersion,displayName:'合成市',level:'CITY',pvReferenceTilt:{status:'AVAILABLE',tiltDeg:'20.85',azimuthDeg:'180',albedo:'0.2',referenceYear:2024,sourceArtifactSha256:'b'.repeat(64),methodVersion:'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'}}})}}};
 const input={models:['PV'],modelInputs:{PV:{tiltDeg:'0'}},common:{provinceObjectId:'p',cityObjectId:reference.regionObjectId,countyObjectId:null}};
 const result=await readCouplingResourceDisplay(input as never,{defaults:{},snapshots:{}} as never,source as never);
 expect(result.tiltDeg).toBe('0');
 expect(result.installationReference).toMatchObject({tiltDeg:'20.85',sourceRegionObjectId:reference.regionObjectId,sourceLabel:'参考合成市'});
});
it('refuses a same-name seat inferred from navigation instead of an authoritative published source',async()=>{
 const city={countryCode:'CN',regionObjectId:'city',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const seat={...city,regionObjectId:'seat',resourceVersion:'c'.repeat(64),artifactSha256:'d'.repeat(64)};
 const reads:string[]=[];
 const source={weatherReference:city,weatherIndex:{countryCode:'CN',sourceYear:2024,relationBusinessMonth:'2026-11',regions:[{regionObjectId:'city',displayName:'合成市',level:'CITY',parentRegionObjectId:'province'},{regionObjectId:'seat',displayName:'合成驻地区',level:'COUNTY',parentRegionObjectId:'city'}],resources:[{regionObjectId:'seat',year:2024,resourceVersion:seat.resourceVersion}]},readers:{weather:{month:async(_c:string,id:string)=>{
  reads.push(id);const selected=id==='city',reference=selected?city:seat;
  return {year:2024,month:1,field:'ghi_w_m2',unit:'W/m2',reference,resource:{countryCode:'CN',regionObjectId:id,year:2024,resourceVersion:reference.resourceVersion,displayName:selected?'合成市':'合成驻地区',level:selected?'CITY':'COUNTY',...(selected?{}:{pvReferenceTilt:{status:'AVAILABLE',tiltDeg:'19.75',azimuthDeg:'180',albedo:'0.2',referenceYear:2024,sourceArtifactSha256:seat.artifactSha256,methodVersion:'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'}})},...(selected?{coordinateReference:{kind:'GOVERNMENT_SEAT',sequenceReference:city,governmentSeat:{methodVersion:'VERIFIED_GOVERNMENT_SEAT_COORDINATES_V1',recordId:'synthetic-approved-seat',countryCode:'CN',regionObjectId:'city',regionLevel:'CITY',seatName:'合成驻地区'}}}:{})};
 }}}};
 const input={models:['PV'],modelInputs:{PV:{}},common:{countryCode:'CN',businessMonth:'2026-11',provinceObjectId:'province',cityObjectId:'city',countyObjectId:null}};
 const result=await readCouplingResourceDisplay(input as never,{defaults:{},snapshots:{}} as never,source as never);
 expect(result.installationReference).toBeNull();
 expect(result.tiltDeg).toBeNull();expect(reads).toEqual(['city']);expect(source.weatherReference).toEqual(city);
});
