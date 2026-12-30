import {mount,flushPromises} from "@vue/test-utils";
import {it,expect,vi,afterEach} from "vitest";
import App from "../../App.vue";
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();});
it("routes the park overview to local device intake without losing the existing screens",async()=>{
  // A computer that already collected here before projects existed.
  const old=createLab(async()=>makeFrame(Math.floor(Date.now()/1000)));await old.start();old.stop();
  const w=mount(App);
  try{
    await w.get('[data-screen="iot-operations"]').trigger("click");await flushPromises();
    await w.get('[data-monitor]').trigger("click");
    expect(w.findAll('[data-asset]')).toHaveLength(9);
    expect(w.get('[data-monitor-board]').text()).toContain("总进线");
    await w.get('[data-configure-devices]').trigger("click");
    expect(w.get('[data-category="gateway"]').attributes("aria-current")).toBe("page");
    expect(w.find('.approved-global-rail').exists()).toBe(false);
    expect(w.get('[data-settings-page]').text()).not.toMatch(/工作台|账户/);
    await w.get('[data-asset-name]').setValue("合成进线甲");
    await w.get('[data-save-nav]').trigger('click');
    await w.get('[data-return-desktop]').trigger("click");
    // Kept readings keep the name they were taken under; the setting has the new one.
    await w.get('[data-configure-devices]').trigger("click");
    expect((w.get('[data-asset-name]').element as HTMLInputElement).value).toBe("合成进线甲");
    await w.get('[data-return-desktop]').trigger("click");
    await w.get('[data-demo]').trigger('click');
    expect(w.get('[data-energy-overview]').text()).toContain("园区能碳管理中心");
    expect(w.text()).not.toMatch(/仅展示最近连续采样|缺测不补零 · 不用于结算|联合帧/);
  }finally{w.unmount();}
});
import {defaults, decodeFrame, createLab, configKey, sampleKey, pointValue, feed, traceSegments} from "./energyLab";
import {splitMeter} from "../../../../../../scripts/energy-lab/boundary";

function makeFrame(at:number, values=[190,1234,65,333,50,385,-22,73,18,99,40,123,0,95,10,100,20,88]){
  return [0x5948,1,0,22,(at>>>16),at&65535,...values.flatMap(v=>[Math.round(v*1000)>>>16,Math.round(v*1000)&65535])];
}
it('decodes signed power, SOC, unit dimensions and ignores submeter in site KPI',()=>{
 const frame=decodeFrame(makeFrame(101),101);
 expect(feed(frame)).toEqual([190,1234]);
 expect(pointValue(frame,3,0,false)).toEqual([-22,'kW']);
 expect(pointValue(frame,3,1,true)).toEqual([73,'%']);
 expect(pointValue(frame,6,0,true)).toEqual([0,'L/h']);
 expect(pointValue(frame,7,1,false)).toEqual([100,'kWh冷']);
 expect(pointValue(frame,8,1,false)).toEqual([88,'kWh热']);
 expect(pointValue(frame,1,1,true)).toEqual([.333,'MWh']);
 expect(()=>decodeFrame(makeFrame(1),100)).toThrow();
 expect(()=>decodeFrame([1,2,3],101)).toThrow();
 const raw=makeFrame(101);raw[6]=32768;raw[7]=0;
 expect(feed(decodeFrame(raw,101))[0]).toBeNull();
});
it('separates gaps, sessions and missing samples rather than extrapolating',()=>{
 const fs=[1,3,27,29,31,33,35].map(v=>decodeFrame(makeFrame(v),v));
 fs[4]!.v[0]=null;fs[6]!.session=7;
 expect(traceSegments(fs,0,0,2).map(g=>g.length)).toEqual([2,2,1,1]);
});
it("probe is read-only, stop ignores late packets, restart shows last saved data only",async()=>{
 const now=Math.floor(Date.now()/1000);
 let done!:(x:number[])=>void;
 const read=vi.fn(async(probe:boolean)=>probe?[0x5948,1,0,22]:makeFrame(now));
 const lab=createLab(read);
 await lab.probe();expect(localStorage.getItem(sampleKey)).toBeNull();
 read.mockImplementationOnce(()=>new Promise(resolve=>{done=resolve;}));
 const a=lab.start();lab.stop();done(makeFrame(now));await a;
 expect(lab.frames.value).toHaveLength(0);
 await lab.start();lab.stop();
 const copy=createLab(read);
 expect(copy.active.value).toBe(false);
 expect(copy.frames.value).toHaveLength(1);
 expect(feed(copy.frames.value[0]!)).toEqual([190,1234]);
 expect(localStorage.getItem(configKey)).toBeNull();
 expect(defaults().assets.length).toBe(9);
 expect(read).toHaveBeenCalledTimes(3);
});
it('disabled devices remain missing and corrupted or stale data never becomes current',async()=>{
 const now=Math.floor(Date.now()/1000);
 const read=vi.fn(async()=>makeFrame(now));
 const lab=createLab(read);
 const config=defaults();config.assets[0]!.enabled=false;lab.apply(config);
 await lab.start();lab.stop();
 expect(feed(lab.frames.value[0]!)).toEqual([null,null]);
 read.mockRejectedValueOnce(Error('offline'));
 await lab.start();lab.stop();expect(lab.frames.value).toHaveLength(1);
 localStorage.setItem(sampleKey,'[{"at":11,"v":[1]}]');expect(createLab(read).frames.value).toEqual([]);
});
it("isolated tariff fixture splits meter 001234 only at a measured boundary",()=>{
 expect(splitMeter([100,103,108,112])).toEqual([8,4,800]);
 expect(splitMeter([100,103,109,112])).toEqual([9,3,840]);
 expect(splitMeter([100,103,null,112])).toBeNull();
});
it("reports offline without promoting old readings and recovers automatically without double polling",async()=>{
  vi.useFakeTimers();
  try{
    const read=vi.fn(async()=>makeFrame(Math.floor(Date.now()/1000)));
    const l=createLab(read);await l.start();await l.start();expect(read).toHaveBeenCalledTimes(1);
    read.mockRejectedValueOnce(new Error("unavailable"));await vi.advanceTimersByTimeAsync(2000);
    expect(l.current.value).toBeUndefined();expect(l.issue.value).toContain("重连");
    await vi.advanceTimersByTimeAsync(2000);expect(l.frames.value).toHaveLength(2);
    expect(l.current.value?.gap).toBe(true);
    read.mockRejectedValueOnce(new Error("offline"));await vi.advanceTimersByTimeAsync(2000);l.stop();
    await vi.advanceTimersByTimeAsync(30000);expect(read).toHaveBeenCalledTimes(4);
    expect(l.issue.value).not.toContain("重连");
  }finally{vi.useRealTimers();}
});
it("does not reuse a same-second old frame if the simulator restarts or settings change",async()=>{
  const frame=makeFrame(Math.floor(Date.now()/1000));
  const l=createLab(async()=>frame);
  await l.start();l.stop();frame[3]=33;
  await l.start();expect(l.current.value).toBeUndefined();l.stop();
});
it("a quota error never publishes an unsaved reading",async()=>{
  const lab=createLab(async()=>makeFrame(Math.floor(Date.now()/1000)));
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error('quota');});
  await lab.start();expect(lab.active.value).toBe(false);
  expect(lab.latest.value).toBeUndefined();expect(lab.issue.value).toContain("保存失败");
});
