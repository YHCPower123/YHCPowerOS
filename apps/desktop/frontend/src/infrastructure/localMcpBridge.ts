import { listen } from '@tauri-apps/api/event';
import { invokeDesktopCommand, isNativeDesktop } from './desktopBridge';
import type { LocalMcpReply } from '../application/localMcpWorkflow';

export interface LocalMcpStatus { enabled: boolean; connected: boolean; clientName: string }
interface Delivery { serial: number; name: string; args: unknown }
export interface LocalMcpTransport {
  invoke<T>(command: string, args?: Record<string,unknown>): Promise<T>;
  listen(event: string, callback: () => void): Promise<() => void>;
}
/** Only drains the native queue. Event payloads are never executed as commands. */
export async function openLocalMcpBridge(handle: (name: string,args: unknown) => Promise<LocalMcpReply>, state: (value: LocalMcpStatus) => void,
  transport?: LocalMcpTransport): Promise<() => void> {
  if (!transport && !isNativeDesktop()) return () => {};
  const port: LocalMcpTransport = transport ?? { invoke: invokeDesktopCommand, listen: (event, callback) => listen(event, callback) };
  const initial = await port.invoke<LocalMcpStatus>('local_mcp_status');
  if (!initial.enabled) return () => {};
  let alive=true, work=Promise.resolve();
  state(initial);
  const drain = () => { work=work.then(async () => {
    if(alive)state(await port.invoke<LocalMcpStatus>('local_mcp_status'));
    while (alive) {
      const request=await port.invoke<Delivery|null>('take_local_mcp_request');
      if (!request || !alive) break;
      let result: LocalMcpReply;
      try { result=await handle(request.name,request.args); } catch { result={status:'LOCAL_WORKFLOW_FAILED'}; }
      if (!alive) break;
      // Retired/cancelled requests are intentionally not retried or re-executed.
      await port.invoke('complete_local_mcp_request',{serial:request.serial,result}).catch(()=>{});
    }
    if (alive) state(await port.invoke<LocalMcpStatus>('local_mcp_status'));
  }).catch(()=>{}); };
  const stopRequests=await port.listen('yhcpower:local-mcp-request',drain);
  const stopState=await port.listen('yhcpower:local-mcp-state',()=>{if(alive)void port.invoke<LocalMcpStatus>('local_mcp_status').then(value=>{if(alive)state(value);}).catch(()=>{});});
  drain();
  return () => { alive=false;stopRequests();stopState(); };
}
