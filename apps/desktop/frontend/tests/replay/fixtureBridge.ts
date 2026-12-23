import {reactive} from 'vue';
import {snapshot} from './knowledge-fixtures';
export const calls=reactive<Array<{command:string;args:unknown}>>([]);
export let imageDenied=false;
export function setImageDenied(value:boolean){imageDenied=value;}
export async function invokeDesktopCommand<T>(command:string,args?:unknown):Promise<T>{
 calls.push({command,args});
 if(command==='read_platform_knowledge'||command==='read_public_platform_knowledge')return structuredClone(snapshot) as T;
 if(command==='read_knowledge_image'){
  if(imageDenied)throw Error('KNOWLEDGE_AUTHORIZATION_REQUIRED');
  return await (await fetch('/qa-fixture/image.jpg')).arrayBuffer() as T;
 }
 if(command==='read_pending_knowledge_export')return null as T;
 throw Error('FIXTURE_UNSUPPORTED_COMMAND');
}
export const isNativeDesktop=()=>false;
