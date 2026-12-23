// Shared SVG canvas. Content remains SVG/DOM so native node clicks and keyboard
// activation survive zoom. All transforms are local to this viewer, never the model.
const styledDocuments=new WeakSet();
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function createDiagramViewport(host,{document:doc=host.ownerDocument,window:win=doc?.defaultView,aspect='16:9'}={}){
 if(!host||!doc)throw Error('Diagram viewport needs a host and document');
 if(doc.head&&!styledDocuments.has(doc)){
  const css=doc.createElement('link');css.rel='stylesheet';css.href=new URL('./diagram-viewport.css',import.meta.url).href;doc.head.append(css);styledDocuments.add(doc);
 }
 const el=(tag,className,text)=>{const e=doc.createElement(tag);e.className=className;if(text)e.textContent=text;return e};
 const shell=el('section','diagram-viewport'),bar=el('div','diagram-viewport-toolbar'),area=el('div','diagram-viewport-area'),stage=el('div','diagram-viewport-stage'),sheet=el('div','diagram-viewport-sheet');
 host.classList.add('diagram-viewport-host');shell.setAttribute('aria-label','可缩放图谱画布');bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','图谱缩放与画幅');
 stage.tabIndex=0;stage.setAttribute('aria-label','图谱：滚轮缩放，拖动平移，方向键平移，F 适配');
 const button=(label,title,fn)=>{const b=el('button','',label);b.type='button';b.title=title;b.setAttribute('aria-label',title);b.addEventListener('click',fn);bar.append(b);return b};
 const out=button('−','缩小',()=>zoomBy(1/1.25)),percentage=el('output','diagram-viewport-percentage','100%'),zoomIn=button('＋','放大',()=>zoomBy(1.25));bar.append(percentage);
 button('适配','适配完整图谱',()=>fit());button('重置','恢复 16:9 并适配完整图谱',()=>reset());
 const ratio=el('select','diagram-viewport-aspect');ratio.setAttribute('aria-label','画幅比例');
 for(const value of ['16:9','9:16']){const option=el('option','',value==='16:9'?'横屏 16:9':'竖屏 9:16');option.value=value;ratio.append(option)}
 ratio.addEventListener('change',()=>setAspect(ratio.value));bar.append(ratio,el('span','diagram-viewport-help','滚轮缩放 · 拖动平移 · 双指缩放'));
 area.append(stage);stage.append(sheet);shell.append(bar,area);host.replaceChildren(shell);
 const saved=new Map(),pointers=new Map(),captures=new Set(),removers=[];
 let width=1,height=1,contentWidth=1600,contentHeight=900,zoom=1,cx=800,cy=450,key='',dead=false,suppressClick=false,pinch=null;
 aspect=aspect==='9:16'?'9:16':'16:9';ratio.value=aspect;
 const fitScale=()=>Math.min(width/contentWidth,height/contentHeight)*.96;
 const scale=()=>fitScale()*zoom;
 function remember(){if(key)saved.set(key,{zoom,cx,cy,contentWidth,contentHeight})}
 function constrain(){
  const s=scale();
  const bound=(center,content,frame)=>content*s<=frame?content/2:clamp(center,(frame*.5-frame*.08)/s,content-(frame*.5-frame*.08)/s);
  cx=bound(cx,contentWidth,width);cy=bound(cy,contentHeight,height);
 }
 function state(){const s=scale();return {key,aspect,width,height,contentWidth,contentHeight,zoom,scale:s,centerX:cx,centerY:cy,x:width/2-cx*s,y:height/2-cy*s}}
 function paint(){
  if(dead)return;constrain();const s=state();sheet.style.transform=`translate(${s.x}px, ${s.y}px) scale(${s.scale})`;
  percentage.textContent=Math.round(zoom*100)+'%';out.disabled=zoom<=.5;zoomIn.disabled=zoom>=8;remember();
 }
 function resize(){
  if(dead)return;
  const rect=area.getBoundingClientRect?.(),hostRect=host.getBoundingClientRect?.();
  const w=rect?.width||area.clientWidth||hostRect?.width||1,h=rect?.height||area.clientHeight||Math.max(1,(hostRect?.height||600)-65),r=aspect==='16:9'?16/9:9/16;
  width=Math.max(1,Math.min(w,h*r));height=width/r;stage.style.width=width+'px';stage.style.height=height+'px';stage.dataset.aspect=aspect;paint();
 }
 function fit(){zoom=1;cx=contentWidth/2;cy=contentHeight/2;paint()}
 function reset(){aspect='16:9';ratio.value=aspect;resize();fit()}
 function setAspect(value){if(!['16:9','9:16'].includes(value))return;aspect=value;ratio.value=aspect;resize();fit()}
 function zoomBy(factor,point={x:width/2,y:height/2}){
  if(!Number.isFinite(factor)||factor<=0||![point.x,point.y].every(Number.isFinite))return;
  const before=state(),next=clamp(zoom*factor,.5,8);
  const px=(point.x-before.x)/before.scale,py=(point.y-before.y)/before.scale;
  zoom=next;cx=px-(point.x-width/2)/scale();cy=py-(point.y-height/2)/scale();paint();
 }
 function panBy(dx,dy){if(![dx,dy].every(Number.isFinite))return;cx-=dx/scale();cy-=dy/scale();paint()}
 function setContent(svg,{key:nextKey='default',reset:forceReset=false}={}){
  if(typeof svg!=='string'||!/<svg\b/i.test(svg))throw Error('Diagram content must be SVG');
  remember();const b=svg.match(/\bviewBox\s*=\s*["']\s*([^"']+)/i)?.[1]?.trim().split(/[\s,]+/).map(Number);
  const w=b?.[2],h=b?.[3];if(!b||b.length!==4||!b.every(Number.isFinite)||w<=0||h<=0)throw Error('Diagram SVG needs a positive viewBox');
  contentWidth=w;contentHeight=h;key=String(nextKey);const prev=!forceReset&&saved.get(key);
  zoom=prev?.zoom??1;cx=prev?prev.cx*w/prev.contentWidth:w/2;cy=prev?prev.cy*h/prev.contentHeight:h/2;
  sheet.innerHTML=svg;sheet.style.width=w+'px';sheet.style.height=h+'px';
  // Own sizing beats legacy page rules such as svg{min-width:680px;height:auto}.
  const root=sheet.querySelector?.('svg');if(root){root.style.width='100%';root.style.height='100%';root.style.minWidth='0';root.style.maxWidth='none';root.setAttribute('preserveAspectRatio','xMidYMid meet')}
  resize();return state();
 }
 function local(e){const rect=stage.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top}}
 function capture(id){try{stage.setPointerCapture?.(id);captures.add(id)}catch{}}
 function release(id){if(captures.has(id)){captures.delete(id);try{stage.releasePointerCapture?.(id)}catch{}}}
 function metrics(){const [a,b]=[...pointers.values()];return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:null}
 const on=(target,type,fn,opts)=>{target?.addEventListener?.(type,fn,opts);removers.push(()=>target?.removeEventListener?.(type,fn,opts))};
 on(stage,'wheel',e=>{e.preventDefault();const unit=e.deltaMode===1?16:e.deltaMode===2?height:1;zoomBy(Math.exp(clamp(-e.deltaY*unit*.0015,-1,1)),local(e))},{passive:false});
 on(stage,'pointerdown',e=>{
  if(e.button!==undefined&&e.button!==0)return;if(!pointers.size)suppressClick=false;
  const p=local(e);pointers.set(e.pointerId,{...p,startX:p.x,startY:p.y,dragged:false});
  if(pointers.size>=2){suppressClick=true;for(const [id,p]of pointers){p.dragged=true;capture(id)}pinch=metrics();e.preventDefault()}
 });
 on(win||stage,'pointermove',e=>{
  const p=pointers.get(e.pointerId);if(!p)return;const next=local(e),dx=next.x-p.x,dy=next.y-p.y;
  if(pointers.size>=2){Object.assign(p,next);const now=metrics();if(pinch&&now&&pinch.d>1){panBy(now.x-pinch.x,now.y-pinch.y);zoomBy(now.d/pinch.d,{x:now.x,y:now.y})}pinch=now;e.preventDefault();return}
  if(!p.dragged&&Math.hypot(next.x-p.startX,next.y-p.startY)>5){p.dragged=true;suppressClick=true;capture(e.pointerId);panBy(next.x-p.startX,next.y-p.startY)}
  else if(p.dragged)panBy(dx,dy);
  Object.assign(p,next);if(p.dragged){stage.classList.add('is-panning');e.preventDefault()}
 });
 function finish(e,cancel=false){
  const p=pointers.get(e.pointerId);if(!p)return;if(cancel||p.dragged)suppressClick=true;
  pointers.delete(e.pointerId);release(e.pointerId);pinch=metrics();
  for(const p of pointers.values()){p.startX=p.x;p.startY=p.y}
  if(!pointers.size)stage.classList.remove('is-panning');
 }
 on(win||stage,'pointerup',e=>finish(e));on(win||stage,'pointercancel',e=>finish(e,true));on(stage,'lostpointercapture',e=>finish(e,true));
 on(host,'click',e=>{if(suppressClick&&e.detail!==0&&stage.contains(e.target)){e.preventDefault();e.stopImmediatePropagation()}},{capture:true});
 on(stage,'keydown',e=>{
  // Do not steal native Enter/Space activation from SVG nodes.
  const moves={ArrowLeft:[50,0],ArrowRight:[-50,0],ArrowUp:[0,50],ArrowDown:[0,-50]};
  if(moves[e.key]){e.preventDefault();panBy(...moves[e.key])}
  else if(['+','=','-','0','f','F'].includes(e.key)){e.preventDefault();if(e.key==='0')reset();else if(e.key.toLowerCase()==='f')fit();else zoomBy(e.key==='-'?1/1.25:1.25)}
 });
 on(win,'resize',resize);
 const Observer=win?.ResizeObserver??globalThis.ResizeObserver,observer=Observer?new Observer(resize):null;observer?.observe(area);
 resize();
 return {setContent,fit,reset,setAspect,zoomBy,panBy,resize,state,destroy(){if(dead)return;dead=true;for(const id of captures)release(id);pointers.clear();observer?.disconnect();removers.forEach(fn=>fn());host.replaceChildren();host.classList.remove('diagram-viewport-host')}};
}
