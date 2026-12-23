import {invokeDesktopCommand} from './desktopBridge';
import {isUuid,type ProjectType} from '../application/simulationPresets';
import {parseCoupledParameterSuite,parseCoupledSuiteCurrent,type CoupledParameterSuitePort} from '../application/coupledParameterSuite';
type Invoke=(command:string,args?:Record<string,unknown>)=>Promise<unknown>;
function scope(country:string,project:ProjectType){if(!['CN','VN'].includes(country)||!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(project))throw Error('COUPLED_PARAMETER_SUITE_SCOPE_INVALID');}
export function createCoupledParameterSuitePort(invoke:Invoke=invokeDesktopCommand):CoupledParameterSuitePort{
 return {
  async current(country,project,refresh=false){
   scope(country,project);if(typeof refresh!=='boolean')throw Error('COUPLED_PARAMETER_SUITE_SCOPE_INVALID');
   return parseCoupledSuiteCurrent(await invoke('read_coupled_parameter_suite',{country,projectType:project,refresh}),{countryCode:country,projectType:project});
  },
  async history(country,project,releaseId){
   scope(country,project);if(!isUuid(releaseId))throw Error('COUPLED_PARAMETER_SUITE_SCOPE_INVALID');
   const pair=await parseCoupledParameterSuite(await invoke('read_coupled_parameter_suite_release',{country,projectType:project,releaseId}),{countryCode:country,projectType:project});
   if(pair.profile.releaseId!==releaseId)throw Error('COUPLED_PARAMETER_SUITE_RELEASE_MISMATCH');return pair;
  },
 };
}
