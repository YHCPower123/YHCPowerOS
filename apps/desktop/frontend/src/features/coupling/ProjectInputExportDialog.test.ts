import {flushPromises,mount} from '@vue/test-utils';
import {ref} from 'vue';
import {expect,it,vi} from 'vitest';
import * as bridge from '../../infrastructure/desktopBridge';
import type {ProductAccountStatus} from '../../application/productAccount';
import ProjectInputExportDialog,{projectInputExportAccountKey} from './ProjectInputExportDialog.vue';

it('describes each meter workbook and the selected region’s weather data', async()=>{
 const wrapper=mount(ProjectInputExportDialog,{props:{
  open:true,labels:['计量点合计','计量点1（4248）','计量点2（4247）'],weatherRegion:'广东省 / 东莞市',
  exportData:vi.fn(),
 }});
 try{
  const rows=wrapper.findAll('.export-list li');
  expect(rows.slice(0,3).map(row=>row.get('small').text())).toEqual(
   Array(3).fill('12个月分时电量、电价、全年8760负荷数据、热力图'),
  );
  expect(rows[3]?.text()).toContain('（广东省 / 东莞市）全年总辐射、散射辐射、风速、温度、湿度');
  await wrapper.setProps({weatherRegion:''});
  expect(rows[3]?.text()).toContain('全年总辐射、散射辐射、风速、温度、湿度');
  expect(rows[3]?.text()).not.toContain('（）');
  expect(rows[3]?.text()).toContain('有可用资料时纳入');
 }finally{wrapper.unmount();}
});

it('opens the existing checkout in the project and refreshes export access after payment', async()=>{
 const account=ref<ProductAccountStatus>({epoch:4,connected:true,user:{userId:'fixture',loginName:'test',displayName:'本机测试'}});
 const monthly={sku:'PERSONAL_MONTHLY',kind:'PERSONAL_MONTHLY',amountFen:990,points:8000};
 const personal={sku:'PERSONAL',kind:'PERSONAL',amountFen:98000,points:50000};
 const overview={enabled:true,channels:{WECHAT:true,ALIPAY:false},balance:150,offers:[monthly,personal],orders:[],grants:[] as object[]};
 const order={...monthly,channel:'WECHAT',id:'test-order',expiresAt:new Date(Date.now()+60000).toISOString()};
 let pending:{receipt:string;fileName:string}|null=null;
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async(command,args)=>{
  if(command==='read_pending_project_input_export')return pending;
  if(command==='save_project_input_export')return {destination:'export.zip',weatherIncluded:true,deductedPoints:300};
  if(args&&'sku' in args)return {...order,state:'WAITING'};
  if(args&&'orderId' in args){
   overview.grants=[{edition:'PERSONAL_MONTHLY',active:true,expiresAt:new Date(Date.now()+86400000).toISOString()}];
   return {...order,state:'FULFILLED'};
  }
  return overview;
 });
 const exportData=vi.fn().mockResolvedValue({saved:false,weatherIncluded:true});
 const prototype=HTMLDialogElement.prototype;
 const previous=Object.getOwnPropertyDescriptors(prototype);
 Object.defineProperties(prototype,{
  showModal:{configurable:true,value(this:HTMLDialogElement){this.open=true;}},
  close:{configurable:true,value(this:HTMLDialogElement){this.open=false;this.dispatchEvent(new Event('close'));}},
 });
 const wrapper=mount(ProjectInputExportDialog,{props:{open:true,labels:['计量点1'],exportData},
  global:{provide:{[projectInputExportAccountKey as symbol]:account}}});
 try{
  await wrapper.get('.input-export-action').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('您当前为免费会员，本次导出将需 300 点源力点');
  expect(wrapper.get<HTMLButtonElement>('[data-confirm-input-export]').element.disabled).toBe(true);
  expect(wrapper.text()).toContain('余额不足');
  expect(wrapper.find('[data-export-plan="PERSONAL"]').exists()).toBe(true);
  await wrapper.get('[data-export-plan="PERSONAL_MONTHLY"]').trigger('click');
  await flushPromises();
  const checkout=wrapper.get('dialog.checkout-dialog[open]');
  expect(checkout.text()).toContain('订单支付');
  expect(invoke.mock.calls.every(([,args])=>!args||!('sku' in args))).toBe(true);
  await checkout.get('[data-payment-channel="WECHAT"]').trigger('click');
  await flushPromises();
  expect(checkout.text()).toContain('待支付');
  await checkout.findAll('button').find(button=>button.text()==='查询支付结果')!.trigger('click');
  await flushPromises();
  expect(wrapper.find('dialog.checkout-dialog[open]').exists()).toBe(false);
  expect(wrapper.text()).toContain('您当前的权限，可免费导出。');
  expect(wrapper.find('[data-export-plan="PERSONAL"]').exists()).toBe(false);
  expect(wrapper.get<HTMLButtonElement>('[data-confirm-input-export]').element.disabled).toBe(false);
  expect(exportData).not.toHaveBeenCalled();
  await wrapper.get('[data-confirm-input-export]').trigger('click');
  expect(exportData).toHaveBeenCalledWith(expect.any(Function),0);
  await flushPromises();
  pending={receipt:'existing-receipt',fileName:'上次的基础数据.zip'};
  overview.grants=[];
  await wrapper.get('.input-export-action').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('上次的基础数据.zip');
  expect(wrapper.get('[data-confirm-input-export]').text()).toBe('继续上次导出');
  await wrapper.get('[data-confirm-input-export]').trigger('click');
  await flushPromises();
  expect(invoke).toHaveBeenCalledWith('save_project_input_export',expect.any(ArrayBuffer),{headers:{
   'x-yhc-export-receipt':'existing-receipt','x-yhc-account-epoch':'4',
  }});
  expect(exportData).toHaveBeenCalledTimes(1);
  expect(wrapper.text()).toContain('本次扣除 300 点源力点');
 }finally{
  wrapper.unmount();invoke.mockRestore();
  for(const method of ['showModal','close']){
   if(previous[method])Object.defineProperty(prototype,method,previous[method]);
   else Reflect.deleteProperty(prototype,method);
  }
 }
});

it('lets the member of a team export without points, and counts the points of the team otherwise', async()=>{
 const account=ref<ProductAccountStatus>({epoch:4,connected:true,user:{userId:'fixture',loginName:'test',displayName:'本机测试'}});
 let view:object={enabled:true,channels:{WECHAT:true,ALIPAY:false},balance:100,offers:[],orders:[],grants:[],member:true,teamPoints:50};
 const invoke=vi.spyOn(bridge,'invokeDesktopCommand').mockImplementation(async command=>command==='read_pending_project_input_export'?null:view);
 const mounted=()=>mount(ProjectInputExportDialog,{props:{open:true,labels:['计量点1'],exportData:vi.fn()},global:{provide:{[projectInputExportAccountKey as symbol]:account}}});
 const prototype=HTMLDialogElement.prototype,previous=Object.getOwnPropertyDescriptors(prototype);
 Object.defineProperties(prototype,{showModal:{configurable:true,value(this:HTMLDialogElement){this.open=true;}},close:{configurable:true,value(this:HTMLDialogElement){this.open=false;}}});
 try{
  for(const [change,text,off] of [[{},'可免费导出',false],[{member:false},'余额不足',true],[{member:false,teamPoints:200},'可用余额 300 点',false],[{member:false,teamPoints:null,balance:299},'余额不足',true]] as const){
   view={...view,...change};
   const wrapper=mounted();
   await wrapper.get('.input-export-action').trigger('click');
   await flushPromises();
   expect(wrapper.text()).toContain(text);
   expect(wrapper.get<HTMLButtonElement>('[data-confirm-input-export]').element.disabled).toBe(off);
   wrapper.unmount();
  }
 }finally{
  invoke.mockRestore();
  for(const name of ['showModal','close'])if(previous[name])Object.defineProperty(prototype,name,previous[name]!);else delete (prototype as unknown as Record<string,unknown>)[name];
 }
});
