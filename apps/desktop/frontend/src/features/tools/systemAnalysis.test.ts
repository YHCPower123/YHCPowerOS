import { mount } from "@vue/test-utils";
import { afterEach, expect, it } from "vitest";
import { createLab, energyKey, type Frame } from "./energyLab";
import ParkDashboard from "./ParkDashboard.vue";

function row(at:number, kw=-10):Frame {
 return {at,session:1,v:[70,1234+at/50,40,20,30,830+at/100,kw,65,20,90+at/200,10,920+at/300,4,720,100,371,50,681]};
}
afterEach(()=>localStorage.clear());
it("shows five task-specific displays, using the park clock and the same active window",async()=>{
 const lab=createLab();
 lab.frames.value=Array.from({length:36},(_,i)=>row(2*i+1));
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  for(const [key,id,copy] of [[2,"solar","阵列"],[3,"storage","充放电"],[4,"charging","单枪"],[5,"wind","风向"],[0,"grid","进线"]] as const){
   await w.get('[data-park-link="'+key+'"]').trigger("click");
   const board=w.get('[data-system-board="'+key+'"]');
   expect(board.attributes("data-business")).toBe(id);
   expect(board.text()).toContain(copy);
   expect(board.text()).toContain("历史");
   expect(board.text()).not.toMatch(/NaN|undefined|Infinity/);
   expect(board.findAll("[data-series]").length).toBeGreaterThanOrEqual(2);
   expect(board.text()).toContain(lab.config.value.assets[key]!.name);
   if(key===2){
     await board.get('[data-array="2"]').trigger("click");
     expect(board.text()).toContain("C 区");
     await w.get('[data-time="90"]').trigger('click');
     expect(w.text()).toContain("36 次读数");
     expect(w.text()).not.toMatch(/联合帧|连续 \d+ 帧|仅展示最近连续采样|不用于结算与正式碳核算/);
   }
   if(key===0){
     await board.get('[data-branch="4"]').trigger("click");
     expect(w.find('[data-business="charging"]').exists()).toBe(true);
   }
   await w.get('[data-back-park]').trigger("click");
  }
 }finally{w.unmount()}
});
it("keeps no sample and disabled states honest, and respects configured units",async()=>{
 const lab=createLab();
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  for(const i of [0,2,3,4,5]){
   lab.frames.value=[];
   await w.get('[data-park-link="'+i+'"]').trigger('click');
   const board=w.get('[data-system-board="'+i+'"]');
   expect(board.text()).toContain("缺测");
   lab.config.value.assets[i]!.alternate=true;lab.frames.value=[row(4)];
   await w.vm.$nextTick();expect(board.text()).toContain("MW");
   lab.config.value.assets[i]!.enabled=false;await w.vm.$nextTick();
   expect(board.text()).toContain("停用");
   expect(board.text()).not.toMatch(/NaN|undefined|Infinity/);
   lab.config.value.assets[i]!.enabled=true;
  }
 }finally{w.unmount()}
});

import { simulatedPoints, storageIntegral, meterSteps, feeder, bins } from "./systemAnalysis";
it("keeps the one physical boundary and reconciles auxiliary array and phase shares",()=>{
 const f=row(11),x=simulatedPoints(f);
 expect(feeder(f)).toEqual({load:100,rest:40,charge:10,discharge:0});
 expect(x.pv!.arrays.reduce((a,b)=>a+b,0)).toBeCloseTo(30,6);
 expect(x.grid!.phases.reduce((s,p)=>s+p.kw,0)).toBeCloseTo(70,6);
 expect(x.wind!.direction).toBeGreaterThanOrEqual(0);
 expect(x.wind!.direction).toBeLessThan(360);
 f.v[2]=101;expect(feeder(f).rest).toBeNull();
 f.v.fill(null);expect(feeder(f).load).toBeNull();
 expect(Object.values(simulatedPoints(f)).every(v=>v===null)).toBe(true);
 f.v.fill(0);expect(simulatedPoints(f).pv!.arrays.every(n=>n===0)).toBe(true);
 expect(feeder(f).rest).toBe(0);
});
it("separates power integration at zero crossings and never integrates over missing samples",()=>{
 const a=row(1,-18),b=row(5,18);
 expect(storageIntegral([a,b])).toEqual({inWh:5,outWh:5,seconds:4});
 expect(storageIntegral([a])).toBeNull();
 expect(storageIntegral([a,{...b,gap:true}])).toBeNull();
 b.v[6]=null;expect(storageIntegral([a,b])).toBeNull();
});
it("shows OCPP register steps as increments in Wh, never billing or inventing an order",()=>{
 const a=row(1),b=row(3),c=row(5);
 expect(meterSteps([a,b,c],4)).toEqual([null,10,10]);
 b.v[9]=1;expect(meterSteps([a,b],4)).toEqual([null,null]);
 b.v[9]=null;expect(meterSteps([a,b,c],4)).toEqual([null,null,null]);
 expect(bins([0,2,null,3,4], [2,4])).toEqual([1,2,1]);
});

it("stops animated claims on a stale frame and leaves auxiliary simulation out of the sample store",async()=>{
 const lab=createLab(),at=Math.floor(Date.now()/1000);
 lab.frames.value=[row(at-2),row(at)];lab.active.value=true;
 const raw=JSON.stringify(lab.frames.value);
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
   await w.get('[data-park-link="4"]').trigger("click");
   expect(w.text()).toContain("正在取电");
   lab.issue.value="源不可用";await w.vm.$nextTick();
   expect(w.text()).toContain("采样时取电");expect(w.text()).not.toContain("正在取电");
   for(const i of [2,3,4,5,0]){
     await w.get('[data-park-link="'+i+'"]').trigger("click");
     expect(w.get("[data-system-board]").text()).toContain("辅助估算");
   }
   expect(JSON.stringify(lab.frames.value)).toEqual(raw);
   expect(localStorage.getItem("yhc.desktop.simulation.lab01.frames.v1")).toBeNull();
 }finally{w.unmount()}
});
it("replays missing samples without stepping through a switch of gateway sessions",()=>{
 const one=row(50,18),two={...row(52),session:4};
 expect(storageIntegral([one,two])).toBeNull();
 expect(meterSteps([one,two],4)).toEqual([null,null]);
 const zeros=row(56,0);
 expect(storageIntegral([zeros,{...zeros,at:60}])).toEqual({inWh:0,outWh:0,seconds:4});
 for(let k=0;k<900;k++){
   const f=row(1797577000+k);
   f.v[4]=k/1000;
   const a=simulatedPoints(f);
   expect(a.pv!.arrays.reduce((x,y)=>x+y,0)).toBeCloseTo(k/1000,6);
   expect(a.pv!.arrays.every(v=>v>=0)).toBe(true);
   expect(a.wind!.direction>=0&&a.wind!.direction<360).toBe(true);
 }
});
