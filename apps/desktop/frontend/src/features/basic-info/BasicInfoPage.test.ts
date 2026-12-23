import {mount} from '@vue/test-utils';
import {it,expect} from 'vitest';
import BasicInfoPage from './BasicInfoPage.vue';
import {residentialCatalog,residentialRecord} from '../../application/residentialTestFixtures';
import {resolveResidentialTariff} from '../../application/residentialTariff';
import {snapshot} from '../../application/projectWorkflow';
it.each(['CN','VN'])('shows %s adopted residential month without industrial empty fields',country=>{
 const c=residentialCatalog(country),d=residentialRecord(country==='CN'?0:1).data;
 const r=resolveResidentialTariff({countryCode:country,priceAreaObjectId:d.priceAreaObjectId,month:'2023-01',schemeCode:d.schemeCode,voltageKv:'0.22'},c);if(r.status!=='RESOLVED')throw new Error();
 const w=mount(BasicInfoPage,{props:{projectName:'测试',draftAvailable:true,draftBusy:false,draftDirty:false,draftPersisted:true,draftMessage:'',countryCode:country,retailSelection:snapshot(r.value,'b'.repeat(64)),tariffLabel:d.displayName}});
 expect(w.text()).toContain('居民阶梯电价');expect(w.text()).toContain('2023-01');expect(w.text()).toContain(d.energyUnit);expect(w.text()).not.toContain('未提供');
});
