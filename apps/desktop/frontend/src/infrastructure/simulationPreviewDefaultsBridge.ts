import type {ProductInvoke} from './productBridge';
import {parseSimulationPreviewDefaults,type PreviewModel,type SimulationPreviewDefaultsPort} from '../application/simulationPreviewDefaults';
export function createSimulationPreviewDefaultsPort(invoke:ProductInvoke,countryCode:string,modelCode:PreviewModel):SimulationPreviewDefaultsPort{
 if(!['CN','VN'].includes(countryCode)||!['PV','STORAGE','WIND','CHARGING','DIESEL'].includes(modelCode))throw Error('SIMULATION_DEFAULTS_SCOPE_INVALID');
 const epoch=invoke<{epoch:number}>('product_account_status').then(value=>{if(!Number.isSafeInteger(value?.epoch)||value.epoch<0)throw Error('ACCOUNT_RESPONSE_INVALID');return value.epoch;});
 return {async read(refresh=false){return parseSimulationPreviewDefaults(await invoke<unknown>('read_simulation_preview_defaults',{accountEpoch:await epoch,countryCode,modelCode,refresh}),modelCode);}};
}
