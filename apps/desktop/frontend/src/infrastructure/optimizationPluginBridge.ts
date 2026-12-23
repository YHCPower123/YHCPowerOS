import {invokeDesktopCommand}from './desktopBridge';
import {parseOptimizationCurrent,type OptimizationPluginPort}from '../application/optimizationPlugin';
export function createOptimizationPluginPort(invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>=invokeDesktopCommand):OptimizationPluginPort{return {async current(country,refresh=false){return parseOptimizationCurrent(await invoke('read_optimization_plugin',{country,refresh}),country);}};}
