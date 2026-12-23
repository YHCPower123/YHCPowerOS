export const diagramSceneIds=Object.freeze(['pv','storage','ac','dc','wind','hv','household']);
export function normalizeDiagramSnapshot(sceneId,raw,createdAt=new Date().toISOString()){
 if(!diagramSceneIds.includes(sceneId))throw Error('Unknown diagram scene');if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const list=(items)=>Array.isArray(items)?items.filter(x=>x&&typeof x==='object'&&typeof x.id==='string'&&x.validation?.ok!==false):[];
 return JSON.parse(JSON.stringify({schema:'yhc.diagram.snapshot.v1',sceneId,createdAt,connections:list(raw.connections),semanticConnections:list(raw.semanticConnections),metadata:raw.metadata||{},checks:Array.isArray(raw.checks)?raw.checks:[],energyPath:raw.energyPath||null,energyPaths:raw.energyPaths||null,visibleFlags:raw.visibleFlags||{},scope:'snapshot-of-teaching-connection-records; not engineering connectivity or live synchronization'}));
}
export function mountDiagramBridge({sceneId,document,window,storage,navigate}){
 if(!diagramSceneIds.includes(sceneId))throw Error('Unknown diagram scene');const header=document.querySelector('header');if(!header)return;
 const target=sceneId==='household'?document.querySelector('#scene-diagram-nav'):null,nav=target||document.createElement('nav');nav.setAttribute('aria-label','三种教学视图');if(!target)nav.style.cssText='display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;pointer-events:auto';
 const active=document.createElement('span');active.textContent=target?'3D':'3D（当前）';active.setAttribute('aria-current','page');active.style.cssText='background:#d9edf5;border:1px solid #6c9cb2;border-radius:5px;padding:5px 9px';nav.append(active);
 for(const [mode,name]of [['topology','拓扑图'],['wiring','接线示意']]){const a=document.createElement('a');a.href='system-diagrams.html?scene='+sceneId+'&view='+mode;a.textContent=target&&mode==='wiring'?'接线图':name;a.style.cssText='background:#fff;border:1px solid #98b4c2;border-radius:5px;padding:5px 9px';a.onclick=event=>{event.preventDefault();let raw=null;window.dispatchEvent(new window.CustomEvent('yhc-request-diagram-snapshot',{detail:{sceneId,respond:value=>{raw=value}}}));try{const key='yhc.diagram.snapshot.'+sceneId,snapshot=normalizeDiagramSnapshot(sceneId,raw);if(snapshot)storage.setItem(key,JSON.stringify(snapshot));else storage.removeItem(key)}catch{try{storage.removeItem('yhc.diagram.snapshot.'+sceneId)}catch{}}navigate(a.href)};nav.append(a)}if(!target)header.append(nav);return nav;
}
if(typeof document!=='undefined'&&typeof window!=='undefined'){
 const id=document.documentElement.dataset.diagramScene;let storage;try{storage=window.sessionStorage}catch{storage={setItem(){throw Error('Session storage unavailable')},removeItem(){}}}if(id)mountDiagramBridge({sceneId:id,document,window,storage,navigate:url=>{window.location.href=url}});
}
