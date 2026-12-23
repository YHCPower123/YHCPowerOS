import {invokeDesktopCommand} from './desktopBridge';
import {parseProjectSpotPrices,type ProjectSpotImportPort,type ProjectSpotPreview} from '../application/projectSpotPrices';
export function createProjectSpotImportPort(invoke:typeof invokeDesktopCommand=invokeDesktopCommand):ProjectSpotImportPort{
 return async(file,unit,period,countryCode)=>{
  if(!/\.xlsx$/i.test(file.name)||!file.size||file.size>64*1024*1024)throw Error('PROJECT_SPOT_FILE_INVALID');
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  const result=await invoke<ProjectSpotPreview>('preview_project_spot',{fileBase64:btoa(binary),unit,period});
  return parseProjectSpotPrices({schemaVersion:1,source:'USER',id:crypto.randomUUID(),countryCode,fileName:file.name,sourceSha256:result.sourceSha256,inputUnit:result.inputUnit,period:result.period,policyVersion:result.policyVersion,rounding:result.rounding,sourceRows:result.sourceRows,droppedLeapRows:result.droppedLeapRows,monthly:result.monthly,timestamps:result.hourly.map(x=>x.timestamp),prices:result.hourly.map(x=>x.priceCnyPerKwh),bands:result.hourly.map(x=>x.band)});
 };
}
