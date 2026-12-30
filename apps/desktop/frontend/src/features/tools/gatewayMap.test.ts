import {walk} from './deskWalk.testkit'
import {expect,it,afterEach,vi} from 'vitest';
import {flushPromises,mount} from '@vue/test-utils';
import App from '../../App.vue';
import {readBook,newDevice,newPoint,bookError,syncProjection,freshBook} from './deviceAccess';
import {newGateway,bindGateway,changeGateway,decodePublication} from './gatewayMap';
afterEach(()=>{localStorage.clear();vi.restoreAllMocks()});
function setup(){
 const b=freshBook(),d=newDevice(1),g=newGateway(1);
 g.host='192.168.0.42';g.protocol='MQTT';g.port=1883;
 b.devices=[d];b.gateways=[g];bindGateway(d,g);d.sn='M01';d.topic='factory/a';
 Object.assign(d.points[0]!,{code:'P',key:'activePower',scale:0.01,offset:1});
 return {b,d,g};
}
it('matches the gateway, exact topic, meter SN and configured key, no imputation',()=>{
 const {b,d,g}=setup();expect(bookError(b)).toBe('');
 const frame='{"SN":"M01","activePower":1200,"unused":99}';
 const read=(payload:string)=>decodePublication(d,g.id,d.topic!,payload);
 expect(read(frame)[0]).toMatchObject({code:'P',value:13,unit:'kW'});
 expect(read('{"SN":"M01"}')[0]?.value).toBeNull();
 expect(read('{"SN":"M01","activePower":0}')[0]?.value).toBe(1);
 expect(read('{"SN":"M01","activePower":"12"}')[0]?.value).toBeNull();
 expect(()=>read('{"SN":"M02","activePower":12}')).toThrow();
 expect(()=>decodePublication(d,'other',d.topic!,frame)).toThrow();
 expect(()=>decodePublication(d,g.id,'factory/b',frame)).toThrow();
 expect(()=>read('{"SN":"M01","SN":"M02"}')).toThrow();
 d.points[0]!.enabled=false;expect(read(frame)).toEqual([]);
});
it('preserves a shared gateway binding, distinguishes meter ids, rejects duplicate keys or topics with wildcards',()=>{
 const {b,d,g}=setup();const d2=newDevice(2);bindGateway(d2,g);
 d2.sn=d.sn!;d2.topic=d.topic!;Object.assign(d2.points[0]!,{code:'W',key:'val'});b.devices.push(d2);
 expect(bookError(b)).toContain('序列号');d2.sn='M02';expect(bookError(b)).toBe('');
 d.topic='factory/#';expect(bookError(b)).toContain('主题');d.topic='factory/a';
 d.points.push({...newPoint(),key:'activePower',code:'E'});expect(bookError(b)).toContain('重复');
 d.points.pop();g.host='10.0.0.99';changeGateway(b,g);
 expect(d2.host).toBe(g.host);expect(bookError(b)).toBe('');
 b.mode='plan';b.selected=[d.id];g.location='LOCAL-ONLY';
 const safe=JSON.stringify(syncProjection(b));expect(safe).toContain('activePower');
 expect(safe).not.toMatch(/10\.0|LOCAL-ONLY|M02|M01|factory\/a|address|unitId/);
 b.includeHost=true;expect(JSON.stringify(syncProjection(b))).toContain('factory/a');
 b.gateways=[];expect(bookError(b)).toContain('网关');
});
it('configures gateway, device, point, decodes a payload and reopens via settings',async()=>{
 const w=mount(App);
 try{
  await w.get('[data-screen="iot-operations"]').trigger('click');await flushPromises();
  await w.get('[data-create-own]').trigger('click');
  await w.get('[aria-label="项目名称"]').setValue('计量验收企业');
  await w.get('[data-create-form]').trigger('submit');await flushPromises();
  await w.get('[data-new-gateway]').trigger('click');
  await w.get('[data-gateway-host]').setValue('192.168.1.17');
  await w.get('[data-gateway-protocol]').setValue('MQTT');
  await w.get('[data-attach]').trigger('click');
  await w.get('[data-mqtt-sn]').setValue('M01');await w.get('[data-mqtt-topic]').setValue('lab/a');
  await w.get('[data-edit-points]').trigger('click');
  await w.get('[data-mqtt-key]').setValue('kw');await w.get('[data-code]').setValue('P');
  await w.get('[data-json]').setValue('{"SN":"M01","kw":43.7}');
  expect(w.text()).toContain('43.7 kW');
  await w.get('[data-save-setup]').trigger('click');expect(readBook().devices[0]!.protocol).toBe('MQTT');
  await w.get('[data-all-projects]').trigger('click');await w.get('[data-park-site]').trigger('click');await flushPromises();
  await walk(()=>w).page('devices');
  expect(w.text()).toContain('GW-01');expect(JSON.stringify(readBook())).not.toContain('43.7');
 }finally{w.unmount()}
});
