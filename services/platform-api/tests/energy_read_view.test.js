// Isolated DOM tests for the existing workspace's read-only consumer.
import {test, expect, vi} from 'vitest';
import {mountEnergyReadView} from '../src/yhcpower_platform/identity_oem/energy_read_view.js';

const replica={revision:3,config:{version:1,devices:[{name:'仿真总进线',id:'d1',host:'10.0.0.2',points:[
 {id:'k',name:'电能',unit:'kWh'},{id:'p',name:'功率',unit:'kW'},{id:'s',name:'流量',unit:'m³/h'}]}]},
 records:[{id:'k',at:1735700010,value:2}],latest:{k:{at:1735700010,value:0},p:{at:1735700010,value:null}}};
test("reads point projections, excludes host and renders null distinctly from zero",async()=>{
 const host=document.createElement("main");document.body.append(host);
 const read=vi.fn().mockResolvedValue(replica);
 const view=mountEnergyReadView(host,read);
 await view.refresh();expect(host.shadowRoot.textContent).toContain("仿真总进线");
 expect(host.shadowRoot.textContent).toContain('0 kWh');expect(host.shadowRoot.textContent).toContain('缺测');expect(host.shadowRoot.textContent).toContain('暂无读数');
 expect(host.shadowRoot.textContent).not.toContain('10.0.0.2');expect(host.shadowRoot.textContent).toContain("版本 3");
 expect(host.shadowRoot.querySelectorAll('input,select,form')).toHaveLength(0);
 read.mockRejectedValueOnce(Error("forbidden"));await view.refresh();
 expect(host.shadowRoot.textContent).not.toContain("仿真总进线");expect(host.shadowRoot.textContent).toContain("无法读取");
 view.close();expect(host.shadowRoot.textContent).toBe("");host.remove();
});
test("drops an in-flight response on signout or account changes",async()=>{
 const host=document.createElement('main');
 let release;
 const view=mountEnergyReadView(host,()=>new Promise(resolve=>{release=resolve}));
 const load=view.refresh();view.close();release(replica);await load;
 expect(host.shadowRoot.textContent).toBe('');
});
