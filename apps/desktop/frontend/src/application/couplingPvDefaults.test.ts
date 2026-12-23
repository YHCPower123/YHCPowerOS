import {expect,it} from 'vitest';
import {withPublishedPvDefaults} from './couplingResourceDisplay';
import type {CouplingCatalogValue} from './couplingCatalog';
const catalog=(tilt:unknown)=>({defaults:{PV:{defaults:{tiltDeg:tilt}}}} as unknown as CouplingCatalogValue);
it('uses the adopted module tilt only for missing values and leaves all other inputs unchanged',()=>{
 const values={tiltDeg:null,moduleId:'chosen-module',availableAreaM2:'1000'};
 expect(withPublishedPvDefaults(values,catalog('20.85'))).toEqual({...values,tiltDeg:'20.85'});
 expect(values.tiltDeg).toBeNull();
});
it.each(['0','12.5'])('keeps the explicit project/manual tilt %s ahead of module defaults',tiltDeg=>{
 const values={tiltDeg};expect(withPublishedPvDefaults(values,catalog('20.85'))).toBe(values);
});
it.each([null,undefined,'','181','not-a-number'])('does not invent a missing or invalid default: %s',tilt=>{
 const values={tiltDeg:null};expect(withPublishedPvDefaults(values,catalog(tilt))).toBe(values);
});
