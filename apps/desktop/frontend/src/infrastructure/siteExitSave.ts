import type {SiteDesign} from './projectVisuals';
export type ExitSaveSession={mark(input?:{draftSaved:boolean}):void;recover():boolean;flush():Promise<boolean>;readonly editingBlocked:boolean;readonly canKeepPending:boolean;readonly recoveryRequired:boolean;readonly dirty:boolean};
export type ExitSaveOptions={scope:string;revision:string|null;storage?:Storage;capture():Promise<SiteDesign>;persist(design:SiteDesign,revision:string|null):Promise<string>;current():boolean;status(message:string):void};
export async function createSiteExitSave(options:ExitSaveOptions):Promise<ExitSaveSession>{
 const path='/visual-v62/site-exit-save.js';
 const module=await import(/* @vite-ignore */ path) as {createExitSave(options:ExitSaveOptions):ExitSaveSession};
 return module.createExitSave(options);
}
export async function acquireSiteExitLease(scope:string):Promise<()=>void>{
 const path='/visual-v62/site-exit-save.js';
 const module=await import(/* @vite-ignore */ path) as {acquireExitLease(scope:string):Promise<()=>void>};
 return module.acquireExitLease(scope);
}
