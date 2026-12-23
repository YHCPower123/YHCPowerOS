// Overlay-only chrome. Scene and camera controls belong to household.js.
export function installHouseholdUI(doc=document, win=window) {
 const panel=doc.getElementById('household-panel'),toggle=doc.getElementById('toggle-sidebar'),handle=doc.getElementById('panel-resize');
 let width=win.innerWidth<=720?280:350,active=null;
 const limits=()=>({min:Math.min(240,Math.max(1,win.innerWidth-24)),max:Math.min(580,Math.max(1,win.innerWidth-24))});
 function sync(){const {min,max}=limits();width=Math.max(min,Math.min(max,width));panel.style.width=width+'px';handle.style.right=(width+7)+'px';handle.hidden=panel.hidden;toggle.textContent=panel.hidden?'展开侧栏 ‹':'收起侧栏 ›';toggle.setAttribute('aria-expanded',!panel.hidden);handle.setAttribute('aria-valuemin',min);handle.setAttribute('aria-valuemax',max);handle.setAttribute('aria-valuenow',Math.round(width));}
 function finish(){if(!active)return;const id=active.id;active=null;try{handle.releasePointerCapture(id)}catch{}}
 toggle.addEventListener('click',()=>{finish();panel.hidden=!panel.hidden;sync()});
 handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();active={x:e.clientX,width,id:e.pointerId};handle.setPointerCapture(e.pointerId)});
 handle.addEventListener('pointermove',e=>{if(!active||active.id!==e.pointerId)return;e.preventDefault();width=active.width+active.x-e.clientX;sync()});
 for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,finish);
 handle.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const {min,max}=limits();width=e.key==='Home'?min:e.key==='End'?max:width+(e.key==='ArrowLeft'?1:-1)*(e.shiftKey?30:10);sync()});
 win.addEventListener('resize',sync);win.addEventListener('blur',finish);sync();return {sync,get width(){return width}};
}
if(typeof document!=='undefined')installHouseholdUI();
