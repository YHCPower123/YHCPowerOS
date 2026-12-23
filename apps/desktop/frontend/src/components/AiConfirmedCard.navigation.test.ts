import {mount} from '@vue/test-utils';
import {expect,it} from 'vitest';
import AiConfirmedCard from './AiConfirmedCard.vue';
const snapshot={id:'confirmation-synthetic-area',nodes:[{tag:'h3',children:['面积需要核对']},{tag:'p',children:['改为 7437.27 m²']} ]};
it('places 查看修改 in the confirmed card header and emits only navigation',async()=>{
 const w=mount(AiConfirmedCard,{props:{snapshot,viewChange:true}});try{
  const link=w.get('.confirmation-heading [data-view-modification]');expect(link.text()).toBe('查看修改');await link.trigger('click');expect(w.emitted('viewChange')).toEqual([[]]);expect(w.text()).toContain('7437.27');
 }finally{w.unmount();}
});
it('has no invented navigation for an unbound historical confirmation',()=>{
 const w=mount(AiConfirmedCard,{props:{snapshot}});try{expect(w.find('[data-view-modification]').exists()).toBe(false);}finally{w.unmount();}
});
