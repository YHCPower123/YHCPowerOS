import {mount} from '@vue/test-utils';
import {it,expect} from 'vitest';
import ResidentialTariffPanel from './ResidentialTariffPanel.vue';
import {residentialRecord} from '../../application/residentialTestFixtures';
it('shows each tier with its price, and only the periods that have one',()=>{
 const r=residentialRecord();r.data.seasons[0].tiers[0].prices.PEAK={status:'KNOWN',value:'0.0000'};
 const w=mount(ResidentialTariffPanel,{props:{record:r,month:'2024-01'}});
 expect(w.text()).toContain('0.0000');expect(w.text()).toContain('0.5380');expect(w.text()).toContain('4800 以上');expect(w.text()).toContain('每年用电量');expect(w.text()).toContain('元/度');expect(w.text()).not.toContain('平价');expect(w.text()).toContain('含税');expect(w.text()).not.toContain('sourceNotes');expect(w.text()).not.toContain(r.release.releaseId);
});
it('keeps a project override separate and emits its exact string, then resets editing on record switch',async()=>{
 const r=residentialRecord();const w=mount(ResidentialTariffPanel,{props:{record:r,month:'2024-01',editable:true}});
 await w.get('[data-override-path]').setValue('seasons/0/tiers/0/allDayPrice');await w.get('[data-override-value]').setValue('0.0000');await w.get('[data-override-reason]').setValue('约定价');await w.get('[data-apply-override]').trigger('click');
 const emitted=w.emitted('edit-overrides')![0]![0] as any;expect(emitted.fields[0].value).toEqual({status:'KNOWN',value:'0.0000'});expect(r.data.seasons[0].tiers[0].allDayPrice.value).toBe('0.5380');
 await w.setProps({record:residentialRecord(1)});expect((w.get('[data-override-path]').element as HTMLSelectElement).value).toBe('');expect(w.text()).toContain('每月用电量');expect(w.text()).toContain('VND/kWh');expect(w.text()).toContain('不含税');
 const unknown=residentialRecord(1);unknown.data.taxTreatment='UNKNOWN';await w.setProps({record:unknown});expect(w.text()).not.toContain('含税');
});

import {incompleteResidentialRecord} from '../../application/residentialTestFixtures';
it('says that limits are missing instead of guessing them, and keeps source notes out',async()=>{
 const record=incompleteResidentialRecord();record.data.sourceNotes='ENGINEERING_ONLY_DO_NOT_SHOW';
 const w=mount(ResidentialTariffPanel,{props:{record,month:'2025-05'}});
 expect(w.text()).toContain('未收录');expect(w.text()).toContain('各档电量还不完整');expect(w.text()).toContain('0.0000');
 expect(w.text()).not.toContain('以上');expect(w.text()).not.toContain('UNKNOWN');expect(w.text()).not.toContain('ENGINEERING_ONLY');
 await w.setProps({record:incompleteResidentialRecord(1)});
 expect(w.text()).toContain('不分档');expect(w.text()).not.toContain('各档电量还不完整');
});
