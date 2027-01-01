import type { RooftopDesign } from "../../../../../packages/ui-components/src/rooftop/design";

export type VisualCapacity = { pvKw: number | null; moduleCount: number; qualified: boolean };
export type SiteRenderImage = { id: string; label: string; image: Blob };

export interface SiteDesign {
  version: 1;
  draft: { schema: "yhc.site.canvas.v1"; [key: string]: unknown };
  capacity: VisualCapacity;
  outputs?: {
    png: Blob | null;
    glb: Blob | null;
    topology: string;
    wiring: string;
    images: SiteRenderImage[];
  };
  media?: {
    references: { view: string; file: File }[];
    gallery: { views: unknown[]; results: unknown[] };
  };
}

import type {ProductPlacement} from '../application/productPlacement';
export interface SiteEditor {
  placeProduct?(model: ProductPlacement): void;
  loadDesign(input: { scope: string; design?: SiteDesign | null; fallbackDesign?: SiteDesign | undefined; place?: { lat: number; lon: number } }): Promise<void>;
  getDesign(options?: { outputs?: boolean }): Promise<SiteDesign>;
  flushDraft?(): Promise<void>;
  setReferenceImage(file: File): Promise<void>;
  isRendering?(): boolean;
  setModuleProduct?(spec: { widthMm: number; lengthMm: number; watts: number; visual?: ProductPlacement }): Promise<void>;
}

export function drawingCapacityForProject(capacity?: VisualCapacity): string | null {
  if (!capacity?.qualified || !Number.isSafeInteger(capacity.moduleCount) || capacity.moduleCount < 1
    || capacity.pvKw === null || !Number.isFinite(capacity.pvKw) || capacity.pvKw <= 0) return null;
  const rounded = Number(capacity.pvKw.toFixed(6));
  return rounded > 0 ? String(rounded) : null;
}

export function visualScope(accountId: string | null | undefined, projectId?: string): string {
  const owner = encodeURIComponent(accountId || "local");
  return projectId ? `account:${owner}:project:${encodeURIComponent(projectId)}` : `account:${owner}:independent`;
}

// These are local editor assets. They are independent of calculation input and its archives.
function projectVisualDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("yhcpower-project-visuals", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("designs")) db.createObjectStore("designs");
      if (!db.objectStoreNames.contains("site-designs")) db.createObjectStore("site-designs");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readVisual<T>(store: string, key: string): Promise<T | undefined> {
  const db = await projectVisualDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function saveVisual<T>(store: string, key: string, design: T): Promise<void> {
  const db = await projectVisualDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore(store).put(design, key);
    });
  } finally {
    db.close();
  }
}

export const readProjectVisual = (projectId: string) => readVisual<RooftopDesign>("designs", projectId);
export const saveProjectVisual = (projectId: string, design: RooftopDesign) => saveVisual("designs", projectId, design);
export const readSiteDesign = (scope: string) => readVisual<SiteDesign>("site-designs", scope);
const siteRevisionKey=(scope:string)=>'@yhc-site-revision:'+scope;
export async function readSiteDesignVersioned(scope:string):Promise<{design:SiteDesign|undefined;revision:string|null}>{
 const db=await projectVisualDatabase();
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('site-designs'),store=tx.objectStore('site-designs');let design:SiteDesign|undefined,revision:string|null=null;
  store.get(scope).onsuccess=e=>{design=(e.target as IDBRequest).result;};
  store.get(siteRevisionKey(scope)).onsuccess=e=>{revision=(e.target as IDBRequest).result??null;};
  tx.oncomplete=()=>resolve({design,revision});tx.onabort=tx.onerror=()=>reject(tx.error);
 });}finally{db.close();}
}
async function writeSiteDesign(scope:string,design:SiteDesign,expected?:string|null,current:()=>boolean=()=>true):Promise<string>{
 const db=await projectVisualDatabase();const revision=crypto.randomUUID();
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('site-designs','readwrite'),store=tx.objectStore('site-designs');let conflict=false,stale=false;
  store.get(siteRevisionKey(scope)).onsuccess=e=>{
   if(!current()){stale=true;tx.abort();return;}
   if(expected!==undefined&&((e.target as IDBRequest).result??null)!==expected){conflict=true;tx.abort();return;}
   store.put(design,scope);store.put(revision,siteRevisionKey(scope));
  };
  tx.oncomplete=()=>resolve(revision);tx.onabort=tx.onerror=()=>reject(stale?Error('ACCOUNT_STALE_OPERATION'):conflict?Error('VISUAL_REVISION_CONFLICT'):tx.error);
 });}finally{db.close();}
}
export const saveSiteDesign = async(scope:string,design:SiteDesign):Promise<void>=>{await writeSiteDesign(scope,design);};
export const saveSiteDesignIfCurrent=(scope:string,design:SiteDesign,expected:string|null,current?:()=>boolean)=>writeSiteDesign(scope,design,expected,current);

/** An explicit receive may fill an empty local slot, never replace an edit. */
export async function receiveSiteDesign(scope:string,design:SiteDesign,current:()=>boolean):Promise<void>{
 const {encodeCloudSiteDesign,sameVisualWire}=await import('./cloudVisualTransfer');
 const incoming=await encodeCloudSiteDesign(design);
 const prior=await readSiteDesign(scope);
 if(prior&&!sameVisualWire(await encodeCloudSiteDesign(prior),incoming))throw new Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
 await inspectReceivedSiteDesign(scope,design);
 if(!current())throw new Error('ACCOUNT_STALE_OPERATION');
 const db=await projectVisualDatabase();
 try{
  const existing=await new Promise<SiteDesign|undefined>((resolve,reject)=>{
   const tx=db.transaction('site-designs','readwrite'),store=tx.objectStore('site-designs');
   let old:SiteDesign|undefined;
   const request=store.get(scope);request.onsuccess=()=>{
    if(!current()){tx.abort();return;}
    old=request.result as SiteDesign|undefined;if(old===undefined){store.add(design,scope);store.put(crypto.randomUUID(),siteRevisionKey(scope));}
   };
   tx.oncomplete=()=>resolve(old);tx.onabort=()=>reject(new Error('TEMPORARY_VISUAL_RECEIVE_INTERRUPTED'));
  });
  if(existing!==undefined&&!sameVisualWire(await encodeCloudSiteDesign(existing),incoming))throw new Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
 }finally{db.close();}
 if(!current())throw new Error('ACCOUNT_STALE_OPERATION');
 const saved=await readSiteDesign(scope);
 if(!saved||!sameVisualWire(await encodeCloudSiteDesign(saved),incoming))throw new Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
}

/** Read-only validation by the same owner used by the actual canvas. */
export async function inspectReceivedSiteDesign(scope:string,design:SiteDesign,requireDraft=false):Promise<void>{
 const path='/visual-v62/site-cloud-transfer.js';
 const owner=await import(/* @vite-ignore */ path) as {inspectReceivedDesign(scope:string,design:SiteDesign,options:{requireDraft:boolean}):Promise<void>};
 await owner.inspectReceivedDesign(scope,design,{requireDraft});
}

export function readProposalVisualSnapshot<T>(scope: string, proposalId: string): Promise<T | undefined> {
  return readVisual<T>("site-designs", scope + ":proposal:" + encodeURIComponent(proposalId));
}

/** Pin the assets on first issue. An export retry uses the same copy. */
export async function pinProposalVisualSnapshot<T>(scope: string, proposalId: string, value: T): Promise<T> {
  const key = scope + ":proposal:" + encodeURIComponent(proposalId);
  const db = await projectVisualDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("site-designs", "readwrite");
      const store = tx.objectStore("site-designs");
      const existing = store.get(key);
      let pinned = value;
      existing.onsuccess = () => {
        if (existing.result !== undefined) pinned = existing.result as T;
        else store.add(value, key);
      };
      tx.oncomplete = () => resolve(pinned);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const siteCanvasStorage = "/visual-v62/site-canvas-storage.js?load=gallery";

export async function readSiteRenderImages(scope: string): Promise<SiteRenderImage[] | undefined> {
  const storage = await import(/* @vite-ignore */ siteCanvasStorage) as {
    readProjectRenderImages(scope: string): Promise<SiteRenderImage[] | undefined>;
  };
  return storage.readProjectRenderImages(scope);
}
