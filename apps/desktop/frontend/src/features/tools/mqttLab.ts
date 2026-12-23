import {invoke} from '@tauri-apps/api/core';
export const labTopic='yhc/lab/telemetry';
export const labSerial='LAB-01';

// The native lab command takes no arguments. It cannot receive a site address or command.
export async function samplePublication(signal:AbortSignal):Promise<string>{
 if(signal.aborted)throw Error('cancelled');
 const body=await invoke<string>('read_energy_mqtt_lab');
 if(signal.aborted)throw Error('cancelled');
 if(typeof body!=='string'||body.length>108)throw Error('lab frame');
 const {SN,ts}=JSON.parse(body);
 if(SN!==labSerial||!Number.isInteger(ts)||Math.abs(Date.now()/1000-ts)>8)throw Error('stale');
 return body;
}
