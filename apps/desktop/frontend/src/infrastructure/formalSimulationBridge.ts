import {invokeDesktopCommand} from './desktopBridge';
import {parsePresetRelease,parsePresetSnapshot,isUuid,validatePresetScope,type FormalSimulationPort,type FormalOperation} from '../application/simulationPresets';
type Invoke=(command:string,args?:Record<string,unknown>)=>Promise<unknown>;
export function createFormalSimulationPort(invoke:Invoke=invokeDesktopCommand):FormalSimulationPort{
 return {
  async current(scope,refresh){validatePresetScope(scope);if(typeof refresh!=='boolean')throw Error('FORMAL_REQUEST_INVALID');return parsePresetSnapshot(await invoke('read_simulation_presets',{country:scope.countryCode,category:scope.category,projectType:scope.projectType,refresh}),scope);},
  async history(scope,releaseId){validatePresetScope(scope);if(!isUuid(releaseId))throw Error('FORMAL_REQUEST_INVALID');const row=parsePresetRelease(await invoke('read_simulation_preset_release',{country:scope.countryCode,category:scope.category,releaseId}),scope,true);if(row.releaseId!==releaseId)throw Error('FORMAL_PRESET_RESPONSE_INVALID');return row;},
  async calculate<T>(operation:FormalOperation,requestId:string,payload:Record<string,unknown>,financialBinding?:import('../application/financialCapability').FinancialBinding){
   if(!['CABLE_LOSS_REFERENCE_V1','PV_FORMAL_FIRST_YEAR_V1','STORAGE_FORMAL_FIRST_YEAR_V1','WIND_FORMAL_FIRST_YEAR_V1','CHARGING_FORMAL_FIRST_YEAR_V1','DIESEL_FORMAL_FIRST_YEAR_V1','COUPLED_FORMAL_FIRST_YEAR_V1','MODEL_FINANCIAL_STATEMENTS_V1'].includes(operation)||!isUuid(requestId)||operation!=='CABLE_LOSS_REFERENCE_V1'&&payload.requestId!==requestId)throw Error('FORMAL_REQUEST_INVALID');
   return await invoke('calculate_formal_simulation',{request:{protocolVersion:1,requestId,operation,payload,...(financialBinding?{financialBinding}:{})}}) as T;
  },
  async cancel(requestId){if(!isUuid(requestId))throw Error('FORMAL_REQUEST_INVALID');await invoke('cancel_formal_calculation',{requestId});},
 };
}
