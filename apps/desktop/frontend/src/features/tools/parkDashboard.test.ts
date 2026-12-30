import { mount } from "@vue/test-utils";
import { afterEach, expect, it } from "vitest";
import EnergyOverview from "./EnergyOverview.vue";
import { createLab, devices, energyKey, type Frame } from "./energyLab";
import { balance, counterDelta, continuous, describe, gridCarbon } from "./parkMetrics";

const frame=(at:number,grid=1234):Frame=>({at,session:1,
  v:[70,grid,40,20,30,830,-10,65,20,90,10,920,4,720,100,371,50,681]});
afterEach(()=>localStorage.clear());
it("opens the live park first and can drill into every system outside of the point viewer",async()=>{
 const lab=createLab();
 lab.frames.value=[frame(10),frame(12,1234.6)];
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
   expect(w.find("[data-park]").exists()).toBe(true);
   expect(w.get("[data-park]").text()).toContain("历史");
   expect(w.get("[data-load]").text()).toContain("100");
   expect(w.findAll("[data-park-link]")).toHaveLength(9);
   for(let i=0;i<9;i++){
     await w.get('[data-park-link="'+i+'"]').trigger("click");
     const detail=w.get('[data-system-board="'+i+'"]');
     expect(detail.text()).toContain(devices[i]![3]);
     expect(detail.findAll("[data-series]").length).toBeGreaterThanOrEqual(2);
     expect(detail.text()).not.toMatch(/NaN|Infinity/);
     await w.get('[data-back-park]').trigger('click');
   }
   await w.get('[data-time="90"]').trigger('click');
   await w.get('[data-flow="3"]').trigger("click");
   expect(w.get("[data-system-board]").text()).toContain("充电");
   await w.get('[data-back-park]').trigger('click');
   expect(w.get('[data-time="90"]').attributes('aria-pressed')).toBe('true');
   await w.get("[data-monitor]").trigger("click");
   await w.get("[data-demo]").trigger("click");
   expect(w.find("[data-park]").exists()).toBe(true);
 }finally{w.unmount()}
});
it("does not invent readings for offline, disabled, missing or zero samples",async()=>{
 const lab=createLab();
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
   // Nothing was ever collected here: the energy pages, not the old board.
   expect(w.find('[data-park]').exists()).toBe(false);
   const empty=frame(1);empty.v=empty.v.map(()=>null);lab.frames.value=[empty];await w.vm.$nextTick();
   expect(w.get('[data-load]').text()).toContain("缺测");
   lab.frames.value=[frame(1)];lab.config.value.assets[2]!.enabled=false;
   await w.vm.$nextTick();
   expect(w.get('[data-load]').text()).toContain("缺测");
   expect(w.get('[data-flow="2"]').text()).toContain("停用");
   await w.get('[data-park-link="2"]').trigger("click");
   expect(w.get('[data-system-board]').text()).not.toContain("830");
   expect(w.text()).not.toMatch(/NaN|Infinity/);
 }finally{w.unmount()}
});
it("uses grid + solar + wind + signed storage; EV and shop already belong to demand",()=>{
 const f=frame(11);
 expect(balance(f).load).toBe(100);
 expect(balance(f).green).toBe(40);
 f.v[2]=null; f.v[8]=null;
 expect(balance(f).load).toBe(100);
 f.v[6]=10;expect(balance(f).load).toBe(120);
 f.v[6]=-200;expect(balance(f).load).toBeNull();
 f.v[4]=null;expect(balance(f).green).toBeNull();
 f.v.fill(0);expect(balance(f).load).toBe(0);
 expect(balance(f).share).toBeNull();
 expect(describe([null,0,1]).average).toBe(.5);
});
it("keeps the latest uninterrupted window; no carbon over a gap, meter reset or missing value",()=>{
 const a=frame(10),b=frame(12,1235),c=frame(14,1236);
 expect(gridCarbon([a,b,c])).toBe(1);
 expect(counterDelta([a,b,c],0)).toBe(2);
 expect(counterDelta([a,b,c],3)).toBeNull();
 for(const edge of [{...b,gap:true},{...b,session:2},frame(24)]) {
    const xs=continuous([a,edge],2);
    expect(xs).toEqual([edge]);expect(gridCarbon(xs)).toBeNull();
 }
 b.v[1]=1000;expect(gridCarbon([a,b,c])).toBeNull();
 b.v[1]=null;expect(gridCarbon([a,b,c])).toBeNull();
 expect(gridCarbon([a,frame(12,1234)])).toBe(0);
});
