import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import ProductionSetup from './ProductionSetup.vue';
import {plantDefaults} from './production';
import {defaults} from './energyLab';

it('supports products, ordered stages, device and point edits in a local draft',async()=>{
 const draft={...defaults(),production:plantDefaults()};
 const w=mount(ProductionSetup,{props:{modelValue:draft}});
 try{
  await w.get('[data-add-product]').trigger('click');
  await w.get('[data-add-stage]').trigger('click');
  await w.get('[data-add-machine]').trigger('click');
  await w.findAll('[data-add-point]').at(-1)!.trigger('click');
  expect(w.findAll('[data-point-code]').length).toBe(3);
  expect(w.findAll('[data-step]').length).toBe(2);
 }finally{w.unmount()}
});

it('edits material quantities, changes mode and configures optional dispatch for just one product',async()=>{
 const draft={...defaults(),production:plantDefaults()};
 const other=JSON.stringify(draft.production.plants[0]!.products[1]);
 const w=mount(ProductionSetup,{props:{modelValue:draft}});
 try{
  await w.get('[data-supply-tab]').trigger('click');
  await w.get('[data-kg-per-unit]').setValue('1.8');
  await w.get('[data-transport-mode]').setValue('rail');
  await w.get('[data-distance]').setValue('61.5');
  await w.get('[data-add-leg]').trigger('click');
  await w.get('[data-add-material]').trigger('click');
  await w.get('[data-dispatch]').trigger('click');
  const s=draft.production.plants[0]!.products[0]!.supply!;
  expect(s.materials[0]!.kgPerUnit).toBe(1.8);
  expect(s.materials[0]!.legs[0]).toMatchObject({mode:'rail',km:61.5,factor:.02});
  expect(s.materials[0]!.legs).toHaveLength(2);
  expect(s.materials).toHaveLength(3);
  expect(s.dispatch?.legs).toHaveLength(1);
  expect(JSON.stringify(draft.production.plants[0]!.products[1])).toBe(other);
  await w.get('[data-product]').setValue('1');
  expect((w.get('[data-kg-per-unit]').element as HTMLInputElement).value).not.toBe('1.8');
 }finally{w.unmount()}
});

it('saves per-product lifetime and treatment settings without leaking them across products',async()=>{
 const draft={...defaults(),production:plantDefaults()};
 const w=mount(ProductionSetup,{props:{modelValue:draft}});
 try{
  await w.get('[data-life-tab]').trigger('click');
  await w.get('[data-years]').setValue('6.5');
  await w.get('[data-annual]').setValue('1.5');
  await w.get('[data-retire-mass]').setValue('0.08');
  await w.get('[data-end-share]').setValue('55');
  expect(w.get('.warn').text()).toContain('100');
  await w.findAll('[data-end-share]')[1]!.setValue('45');
  expect(w.find('.warn').exists()).toBe(false);
  const current=draft.production.plants[0]!.products[0]!.life!;
  expect(current.years).toBe(6.5);expect(current.mass).toBe(.08);
  expect(current.energy[0]!.annual).toBe(1.5);
  await w.get('[data-product]').setValue('1');
  expect(w.get('[data-no-energy]').text()).toContain('不耗能');
  await w.get('[data-add-energy]').trigger('click');
  expect(w.find('[data-annual]').exists()).toBe(true);
  await w.get('[data-product]').setValue('0');
  expect((w.get('[data-years]').element as HTMLInputElement).value).toBe('6.5');
 }finally{w.unmount()}
});
