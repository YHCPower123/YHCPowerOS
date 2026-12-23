import {meterWindow as measuredWindow} from "./meterAnalysis";
import {mount} from "@vue/test-utils";
import {afterEach, expect, it} from "vitest";
import ParkDashboard from "./ParkDashboard.vue";
import {createLab, energyKey, type Frame} from "./energyLab";

const row=(at:number,n=0):Frame=>({at,session:5,
 v:[70,200,40+n,30+.023*n,30,802,-10,67,20,98,10,957,3.6,720+.002*n,100,371+.055*n,50,681+.028*n]});
afterEach(()=>localStorage.clear());
function setup(){
 const lab=createLab();
 lab.frames.value=[row(100),row(102,1),row(104,2)];
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 const open=(id:number)=>w.get('[data-park-link="'+id+'"]').trigger("click");
 return {w,lab,open,board:()=>w.get("[data-system-board]")};
}
it("routes each utility to its own operating view and retains the actual register samples",async()=>{
 const {lab,w,open,board}=setup(), before=JSON.stringify(lab.frames.value);
 try{
   for(const [i,kind,main,secondary] of [[1,"electricity","负荷率","0.046"],[6,"water","流量","0.004"],
     [7,"cooling","冷冻水","0.11"],[8,"heating","换热","0.056"]] as const){
     await open(i);
     expect(board().attributes("data-business")).toBe(kind);
     expect(board().text()).toContain(main);
     expect(measuredWindow(lab.frames.value,i,false).delta).toBeCloseTo(Number(secondary),8);
     expect(board().get("[data-delta]").text()).toBe(Number(secondary).toFixed(2));
     expect(board().text()).toContain("历史");
     expect(board().findAll("[data-series]").length).toBeGreaterThanOrEqual(2);
     await board().get("[data-log]").trigger("click");
     expect(board().findAll("tbody tr")).toHaveLength(3);
     expect(board().text()).toContain("累计");
     await board().get("[data-log]").trigger("click");
   }
   expect(JSON.stringify(lab.frames.value)).toBe(before);
   expect(localStorage.length).toBe(0);
 }finally{w.unmount()}
});
it("preserves a genuine zero, suppresses missing and disabled data and never treats a register reset as use",async()=>{
 const {lab,w,open,board}=setup();
 try{
  for(const id of [1,6,7,8]){
   await open(id);
   const a=row(10), b=row(12);a.v[id*2]=b.v[id*2]=0;
   lab.frames.value=[a,b];await w.vm.$nextTick();
   expect(board().get("[data-delta]").text()).toBe("0.00");
   expect(board().get("[data-primary]").text()).toBe("0.00");
   const reset=row(14);reset.v[id*2+1]=1;
   lab.frames.value=[a,b,reset];await w.vm.$nextTick();
   expect(board().get("[data-delta]").text()).toBe("缺测");
   lab.frames.value=[a,{...b,gap:true}];await w.vm.$nextTick();
   expect(board().get("[data-delta]").text()).toBe("缺测");
   lab.config.value.assets[id]!.enabled=false;await w.vm.$nextTick();
   expect(board().get("[data-primary]").text()).toBe("缺测");
   expect(board().text()).toContain("停用");
   expect(board().text()).not.toMatch(/NaN|undefined|Infinity/);
  }
 }finally{w.unmount()}
});
it("switches displayed units exactly once and preserves separate electrical, thermal and water boundaries",async()=>{
 const {lab,w,open,board}=setup();
 try{
  for(const [i,value,delta,unit] of [[1,"0.042","0.000046","MWh"],[6,"3,600","4","L/h"],
    [7,"0.1","0.00011","MWh冷"],[8,"0.05","0.000056","MWh热"]] as const){
    lab.config.value.assets[i]!.alternate=true;
    await open(i);
    const actual=measuredWindow(lab.frames.value,i,true);
    expect(actual.current).toBeCloseTo(Number(value.replace(',','')),8);
    expect(actual.delta).toBeCloseTo(Number(delta),8);
    expect(board().get("[data-primary]").text()).toBe(i===6?'3,600.00':Number(value).toFixed(2));
    expect(board().get("[data-delta]").text()).toBe(Number(delta).toFixed(2));
    expect(board().text()).toContain(unit);
  }
 }finally{w.unmount()}
});

it("distinguishes a branch from the park total and never fills an incomplete load factor",async()=>{
 const {workshop}=await import("./meterAnalysis");
 const a=row(10), b=row(12,2);
 expect(workshop([a,b])).toMatchObject({share:42,factor:97.6,bands:[0,0,2]});
 a.v[2]=null;
 expect(workshop([a,b]).factor).toBeNull();
 b.v[10]=null;
 expect(workshop([a,b]).share).toBeNull();
 b.v.fill(0);
 expect(workshop([b,b]).factor).toBeNull();
 expect(workshop([b,b]).share).toBeNull();
});
it("integrates the flow over actual intervals in litres and never bridges a gap",async()=>{
 const {waterBalance, meterWindow}=await import("./meterAnalysis");
 const a=row(11), b=row(13,1), c=row(16,2);
 expect(waterBalance([a,b,c])).toBe(5);
 expect(meterWindow([a,b,c],6,true).delta).toBe(4);
 expect(waterBalance([a,{...b,gap:true}])).toBeNull();
 b.v[12]=null;
 expect(waterBalance([a,b,c])).toBeNull();
 expect(meterWindow([a,b,c],6,false).delta).toBe(.004);
 b.v[13]=null;
 expect(meterWindow([a,b,c],6,false).delta).toBeNull();
});
it("uses opposite supply directions and a separate synthetic loop; zero or missing power gives no synthetic temperatures",async()=>{
 const {hydronics}=await import("./meterAnalysis");
 for(const id of [7,8] as const){
  const f=row(1700000000);
  const loop=hydronics(f,id)!;
  expect((loop.supply-loop.back)*(id===8?1:-1)).toBeCloseTo(loop.lift);
  expect(1.163*loop.flow*loop.lift).toBeCloseTo(f.v[id*2]!,1);
  f.v[12]=900;
  expect(hydronics(f,id)).toEqual(loop);
  f.v[id*2]=0;
  expect(hydronics(f,id)).toBeNull();
  f.v[id*2]=null;
  expect(hydronics(f,id)).toBeNull();
 }
});
it("converts thermal energy only once and breaks the signed rate if the session changes",async()=>{
 const {heating}=await import("./meterAnalysis");
 const a=row(1), b=row(3,1), c=row(6,2);
 b.v[16]=51;
 expect(heating([a,b,c],false)).toEqual({gj:.0002016,rates:[null,30,-20]});
 expect(heating([a,b,c],true)).toEqual({gj:.0002016,rates:[null,.03,-.02]});
 expect(heating([a,{...b,session:2}],false)).toEqual({gj:null,rates:[null,null]});
});
it("resets the drill-down on switching meters, respects range, and freezes the animation on disconnect",async()=>{
 const {lab,w,open,board}=setup();
 try{
  const now=Math.floor(Date.now()/1000);
  lab.frames.value=Array.from({length:51},(_,i)=>row(now-100+2*i,i));
  lab.active.value=true;
  await open(8);
  expect(board().classes()).toContain("fresh");
  await board().get("[data-ramp]").trigger("click");
  expect(board().text()).toContain("热负荷变化率");
  await board().get('[data-mode="flow"]').trigger("click");
  expect(board().get(".temps").text()).toContain("m³/h");
  await board().get("[data-log]").trigger("click");
  expect(board().findAll("tbody tr")).toHaveLength(30);
  await w.get('[data-time="90"]').trigger("click");
  expect(board().findAll("tbody tr")).toHaveLength(51);
  await open(7);
  expect(board().find("tbody").exists()).toBe(false);
  expect(board().find("[data-ramp]").exists()).toBe(false);
  expect(board().get(".temps").text()).toContain("°C");
  expect(board().find(".running").exists()).toBe(true);
  lab.issue.value="离线";await w.vm.$nextTick();
  expect(board().classes()).not.toContain("fresh");
  expect(board().find(".running").exists()).toBe(false);
  expect(board().text()).toContain("历史");
 }finally{w.unmount()}
});
