import {parseRecognitionCurrent,parseRecognitionRelease,type RecognitionPort} from '../application/dataRecognitionPlugin';
import {invokeDesktopCommand} from './desktopBridge';
export function createDataRecognitionPort(invoke:typeof invokeDesktopCommand=invokeDesktopCommand):RecognitionPort{
 return {async current(country,projectType,refresh){const raw=await invoke('read_data_recognition_plugin',{country,projectType,refresh});return parseRecognitionCurrent(raw,country,projectType);},
  async history(country,releaseId){const raw=await invoke('read_data_recognition_plugin_release',{country,releaseId});const r=await parseRecognitionRelease(raw,country,true);if(r.releaseId!==releaseId)throw Error('识别历史引用不一致。');return r;}};
}
