import {flushPromises,type VueWrapper} from '@vue/test-utils'
/** Walks the energy pages in a test the way a person does: by the sidebar, opening a column when its page is folded away. */
export function walk(w:()=>VueWrapper<any>){
 const click=async(key:string)=>{await w().get(key).trigger('click');await flushPromises()}
 const page=async(id:string)=>{
  const has=()=>w().find(`[data-page="${id}"]`).exists()
  for(const s of w().findAll('[data-section]').map(b=>b.attributes('data-section')!)){if(has())break;if(w().get(`[data-section="${s}"]`).attributes('aria-expanded')!=='true')await click(`[data-section="${s}"]`)}
  await click(`[data-page="${id}"]`)
 }
 const all=async(id?:string)=>{await click('[data-all-projects]');if(id)await page(id)}
 const site=async(plan:number,id?:string)=>{await all();await click(`[data-park-site="${plan}"]`);if(id)await page(id)}
 const park=async(of:string,id?:string)=>{await all();await click(`[data-park-group="${of}"]`);if(id)await page(id)}
 return {click,page,all,site,park}
}
