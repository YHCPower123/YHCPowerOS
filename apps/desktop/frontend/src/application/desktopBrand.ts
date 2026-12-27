import { inject, shallowRef, type InjectionKey, type Ref } from 'vue';

export interface DesktopBrand {name:string;logoUrl:string|null}
/** The name in the shipped texts. */
export const shippedName = '源和储';
/** A website whose owner chose another name says so in the page (server: site_brand.py). */
export const siteName = typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name=site-brand]')?.content.trim() || null;
/** Its own logo, when it has one. */
export const siteLogo = typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name=site-logo]')?.content || null;
export const defaultDesktopBrandName = siteName ?? shippedName;
/** The OEM brand that the desktop shows now; null means 源和储. Set by App.vue. */
export const shownDesktopBrand = shallowRef<DesktopBrand|null>(null);
export const productName = () => shownDesktopBrand.value?.name.trim() || defaultDesktopBrandName;
/** The logo that goes with productName; null when the OEM brand has none. */
export const productLogo = () => shownDesktopBrand.value ? shownDesktopBrand.value.logoUrl : siteLogo ?? '/brand/源和储_注册商标_用户提供原图.png';
/** Puts the shown brand in a text about the product. The mini program and the company keep their own names. */
export const withProductName = (text:string) => text.replace(/源和储(?!小程序|公众号|新能源科技)/gu, () => productName());
/** Issuer of a proposal: the chosen company, else the shown OEM brand, else none (源和储). */
export function proposalBranding(company?:{name:string;logo?:string|null|undefined}|null) {
 const shown=shownDesktopBrand.value;
 const issuer=company??(shown?{name:productName(),logo:shown.logoUrl}:null);
 return issuer?{branding:{name:issuer.name,...(issuer.logo?{logo:issuer.logo}:{})}}:{};
}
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
