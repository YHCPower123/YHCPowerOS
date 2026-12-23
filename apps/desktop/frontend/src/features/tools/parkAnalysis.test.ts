import { mount } from "@vue/test-utils";
import { afterEach, expect, it } from "vitest";
import { nextTick } from "vue";
import { createLab, energyKey, type Frame } from "./energyLab";
import { overview } from "./parkAnalysis";
import ParkDashboard from "./ParkDashboard.vue";

const reading=(at:number):Frame=>({at,session:3,v:[
  70,500+at*.07, 40,20+at*.04, 30,200+at*.03, -10,65, 20,40+at*.02, 10,90+at*.01,
  4,120+at*.001, 90,20+at*.025, 50,10+at*.014
]});
function open(){
 const lab=createLab();
 lab.config.value.seconds=10;
 lab.frames.value=[reading(10),reading(20),reading(30)];
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 return {lab,w};
}
afterEach(()=>localStorage.clear());
it("balances a charging bus, keeps end meters inside estimated demand, and links all nine screens",async()=>{
 const {lab,w}=open();
 try{
   expect(w.get('[data-load]').text()).toContain("100");
   expect(w.find('[data-park-flow]').exists()).toBe(true);
   expect(w.get('[data-residual]').text()).toContain("40");
   expect(w.get('[data-flow="3"]').text()).toContain("充电");
   for(let i=0;i<9;i++)expect(w.findAll('[data-flow="'+i+'"]')).toHaveLength(1);
   expect(w.get('[data-flow="6"]').text()).toContain("0.02");
   expect(w.get('[data-flow="7"]').text()).toContain("0.5");
   expect(w.get('[data-flow="8"]').text()).toContain("0.28");
   const end=reading(30); end.v[6]=10;
   lab.frames.value=[reading(20),end];await nextTick();
   expect(w.get('[data-load]').text()).toContain("120");
   expect(w.get('[data-flow="3"]').text()).toContain("放电");
   expect(w.get('[data-residual]').text()).toContain("60");
   await w.get('[data-view="map"]').trigger("click");
   expect(w.findAll(".hotspots ellipse")).toHaveLength(6);
   await w.get('[data-flow="5"]').trigger('click');
   expect(w.find('[data-system-board="5"]').exists()).toBe(true);
 }finally{w.unmount()}
});
it("uses matched grid and wind/solar counters for the all-grid scenario, never attributes storage or heat twice",async()=>{
 const {lab,w}=open();
 try{
   expect(w.find('[data-co2]').exists()).toBe(true);
   expect(w.get('[data-co2]').text()).toContain("0.7");
   expect(w.get('[data-co2-base]').text()).toContain("1.1");
   expect(w.get('[data-co2-gap]').text()).toContain("0.4");
   await w.get('[data-rate]').trigger('click');
   expect(w.get('[data-emissions]').text()).toContain('35');
   const interrupted=reading(20);interrupted.v[5]=null;
   lab.frames.value=[reading(10),interrupted,reading(30)];await nextTick();
   expect(w.get('[data-co2]').text()).toContain('0.7');
   expect(w.get('[data-co2-gap]').text()).toContain('缺测');
   expect(w.get('[data-co2-base]').text()).toContain('缺测');
   const reset=reading(30);reset.v[1]=4;
   lab.frames.value=[reading(20),reset];await nextTick();
   expect(w.get('[data-co2]').text()).toContain('缺测');
   expect(w.get('[data-co2-gap]').text()).toContain('缺测');
 }finally{w.unmount()}
});
it("distinguishes a gap, an invalid split and a true zero without drawing spurious flows",async()=>{
 const {lab,w}=open();
 try{
   const bad=reading(30);bad.v[2]=123;
   lab.frames.value=[reading(10),{...bad,gap:true}];await nextTick();
   expect(w.find('[data-residual]').exists()).toBe(true);
   expect(w.get('[data-residual]').text()).toContain('待核');
   expect(w.get('[data-co2]').text()).toContain('缺测');
   const a=reading(1),b=reading(11);a.v.fill(0);b.v.fill(0);
   lab.frames.value=[a,b];await nextTick();
   expect(w.get('[data-co2]').text()).toContain('0');
   expect(w.get('[data-park-flow]').findAll('[data-current]').length).toBe(0);
   lab.config.value.assets[3]!.enabled=false;
   await nextTick();
   expect(w.get('[data-load]').text()).toContain('缺测');
   expect(w.get('[data-flow="3"]').text()).toContain('停用');
   expect(w.text()).not.toMatch(/NaN|Infinity|undefined/);
 }finally{w.unmount()}
});

it("splits charging and discharging across a zero crossing without reading energy from SOC",()=>{
 const a=reading(10),b=reading(20);
 a.v[6]=-36;b.v[6]=36;b.v[7]=95;
 const result=overview([a,b]);
 expect(result.window).toMatchObject({charge:.025,discharge:.025,grid:.7,pv:.3,wind:.1,
   consumed:1.1,workshop:.4,ev:.2,residual:.5});
 expect(result.co2.gridPath).toEqual([0,.35]);
 expect(result.co2.basePath).toEqual([0,.55]);
 b.v[6]=null;
 expect(overview([a,b]).window.consumed).toBeNull();
 expect(overview([a,b]).co2.kg).toBe(.35);
});
it("selects a common horizon for all 9 streams and keeps displayed flow and stored registers separate",async()=>{
 const {lab,w}=open();
 try{
  const samples=Array.from({length:180},(_,i)=>reading(i*2+10));
  const original=JSON.stringify(samples);
  lab.frames.value=samples;
  await nextTick();
  for(const n of [30,90,180]){
   await w.get('[data-time="'+n+'"]').trigger('click');
   const out=w.get('[data-co2]').text();
   expect(out).toContain(((n-1)*.07).toFixed(2));
   expect(w.get('[data-flow="6"]').text()).toContain(((n-1)*2/1000).toFixed(2));
  }
  lab.config.value.assets[6]!.alternate=true;
  await nextTick();
  expect(w.get('[data-flow="6"]').text()).toContain("358.00 L");
  expect(JSON.stringify(samples)).toEqual(original);
 }finally{w.unmount()}
});
