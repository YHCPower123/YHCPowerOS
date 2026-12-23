import { expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { openLocalMcpBridge, type LocalMcpTransport } from './localMcpBridge';

it('drains only native deliveries, ignores notification data, and never exposes arbitrary invoke', async () => {
  const listeners=new Map<string,()=>void>(),completed:unknown[]=[];
  const requests=[{serial:1,name:'yhcpower_read_active',args:{}}];
  const port: LocalMcpTransport = {
    invoke:vi.fn(async <T>(command:string,args?:Record<string,unknown>):Promise<T>=>{
      if(command==='local_mcp_status')return {enabled:true,connected:true,clientName:'synthetic'} as T;
      if(command==='take_local_mcp_request')return (requests.shift()??null) as T;
      if(command==='complete_local_mcp_request'){completed.push(args);return undefined as T;}
      throw Error('Unexpected native command');
    }) as LocalMcpTransport['invoke'],
    listen:async(event,callback)=>{listeners.set(event,callback);return()=>{listeners.delete(event);};},
  };
  const handle=vi.fn(async()=>({status:'ACTIVE'}));
  const stop=await openLocalMcpBridge(handle,()=>{},port); await flushPromises();
  expect(handle).toHaveBeenCalledExactlyOnceWith('yhcpower_read_active',{});
  expect(completed).toEqual([{serial:1,result:{status:'ACTIVE'}}]);
  listeners.get('yhcpower:local-mcp-request')!(); await flushPromises();
  expect(handle).toHaveBeenCalledTimes(1);
  expect(vi.mocked(port.invoke).mock.calls.every(([command])=>['local_mcp_status','take_local_mcp_request','complete_local_mcp_request'].includes(command))).toBe(true);
  stop();expect(listeners.size).toBe(0);
});

it('does nothing when the opt-in native entry is disabled', async () => {
  const port: LocalMcpTransport={invoke:vi.fn(async<T>()=>({enabled:false,connected:false,clientName:''}) as T) as LocalMcpTransport['invoke'],listen:vi.fn()};
  const handle=vi.fn();const stop=await openLocalMcpBridge(handle,()=>{},port);stop();
  expect(port.listen).not.toHaveBeenCalled();expect(handle).not.toHaveBeenCalled();
});

it('does not send an async result after disposal or retry a retired request', async () => {
  let finish!:(value:{status:string})=>void;
  const invoke=vi.fn(async<T>(command:string):Promise<T>=>{
    if(command==='local_mcp_status')return {enabled:true,connected:true,clientName:'test'} as T;
    if(command==='take_local_mcp_request')return {serial:1,name:'yhcpower_read_saved_result',args:{}} as T;
    throw Error('Completion after disposal is forbidden');
  });
  const stop=await openLocalMcpBridge(()=>new Promise(resolve=>{finish=resolve;}),()=>{},{invoke:invoke as LocalMcpTransport['invoke'],listen:async()=>()=>{}});
  await flushPromises();stop();finish({status:'SAVED_RESULT'});await flushPromises();
  expect(invoke.mock.calls.some(([command])=>command==='complete_local_mcp_request')).toBe(false);
});
