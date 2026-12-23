import { inject, type InjectionKey, type Ref } from 'vue';

export interface DesktopBrand {name:string;logoUrl:string|null}
export const defaultDesktopBrandName = '源和储';
export const conversationNamesKey:InjectionKey<Readonly<Ref<{user:string;assistant:string}>>>=Symbol('conversationNames');
export function useConversationNames(){
 return inject(conversationNamesKey,null);
}
export function parseDesktopBrand(value:unknown):DesktopBrand|null {
 if(value===null)return null;
 if(typeof value!=='object'||!value)throw Error('DESKTOP_BRAND_INVALID');
 const v=value as Record<string,unknown>;
 if(typeof v.name!=='string'||!v.name.trim()||v.name.length>80||v.logoUrl!==null&&(typeof v.logoUrl!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(v.logoUrl)))throw Error('DESKTOP_BRAND_INVALID');
 return {name:v.name,logoUrl:v.logoUrl as string|null};
}
