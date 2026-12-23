import {it,expect,vi,afterEach} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import {invoke} from '@tauri-apps/api/core';
import MqttPanel from './MqttPanel.vue';
import {newDevice,freshBook} from './deviceAccess';
import {newGateway,bindGateway} from './gatewayMap';
import {labSerial,labTopic,samplePublication} from './mqttLab';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
afterEach(()=>{vi.clearAllMocks()});
function sample(age=0){return JSON.stringify({SN:'LAB-01',ts:Math.floor(Date.now()/1000)-age,power:192.34})}
it('uses a no-argument native lab call, never sends a user broker address or custom topic',async()=>{
 const book=freshBook(),g=newGateway(1),d=newDevice(0);
 Object.assign(g,{host:'192.168.12.30',protocol:'MQTT',port:1883});
 bindGateway(d,g);d.topic=labTopic;d.sn=labSerial;d.points[0]!.key='power';book.devices=[d];book.gateways=[g];
 const w=mount(MqttPanel,{props:{book,device:d}});
 try{
   vi.mocked(invoke).mockResolvedValueOnce(sample());
   await w.get('[data-mqtt-test]').trigger('click');await flushPromises();
   expect(invoke).toHaveBeenCalledExactlyOnceWith('read_energy_mqtt_lab');
   expect(w.text()).toContain('192.34 kW');
   vi.mocked(invoke).mockRejectedValueOnce(Error('not available'));
   await w.get('[data-mqtt-test]').trigger('click');await flushPromises();
   expect(w.text()).toContain('没有收到有效数据');expect(w.text()).not.toContain('192.34');
   await w.setProps({device:{...d,topic:'something/else'}});
   expect(w.get('[data-mqtt-test]').attributes('disabled')).toBeDefined();
 }finally{w.unmount()}
});
it('rejects a stale or mismatched sample and cancels a pending view',async()=>{
 for(const raw of [sample(60),sample().replace('LAB-01','LAB-02')]){
   vi.mocked(invoke).mockResolvedValueOnce(raw);
   await expect(samplePublication(new AbortController().signal)).rejects.toThrow();
 }
 const c=new AbortController();
 vi.mocked(invoke).mockResolvedValueOnce(sample());
 const pending=samplePublication(c.signal);c.abort();
 await expect(pending).rejects.toThrow();
});
