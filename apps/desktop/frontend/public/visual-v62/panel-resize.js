// Independent overlay resizing; never changes the renderer/canvas width.
export function widthLimits(base, viewport) {
 const max=Math.max(1,Math.min(base*5/3,viewport-24));
 return {min:Math.min(base*2/3,max),max};
}
export function clampWidth(value,base,viewport){const {min,max}=widthLimits(base,viewport);return Math.max(min,Math.min(max,value));}
export function installPanelResize(doc=document,win=window){
 const panels=[{panel:doc.getElementById('site-panel'),side:'left',base:win.innerWidth<=800?260:300,label:'参考图侧栏宽度'}, {panel:doc.querySelector('aside'),side:'right',base:win.innerWidth<=850?300:340,label:'元素侧栏宽度'}];
 let active=null;
 function sync(){
  const top=doc.getElementById('view-tabs').getBoundingClientRect().top;
  doc.getElementById('camera-tools').style.bottom=Math.max(0,top)+'px';
  for(const p of panels){
   p.width=clampWidth(p.width,p.base,win.innerWidth);if(p.panel.style.width!==p.width+'px')p.panel.style.width=p.width+'px';
   const r=p.panel.getBoundingClientRect(),visible=!p.panel.hidden&&win.getComputedStyle(p.panel).display!=='none';
   p.handle.hidden=!visible;p.handle.style.left=(p.side==='left'?r.right-5:r.left-5)+'px';p.handle.style.top=r.top+'px';p.handle.style.height=r.height+'px';
   const lim=widthLimits(p.base,win.innerWidth);p.handle.setAttribute('aria-valuemin',Math.round(lim.min));p.handle.setAttribute('aria-valuemax',Math.round(lim.max));p.handle.setAttribute('aria-valuenow',Math.round(p.width));
  }
 }
 function finish(){if(!active)return;const a=active;active=null;doc.body.classList.remove('resizing-panels');try{a.p.handle.releasePointerCapture(a.id)}catch{}}
 for(const p of panels){
  p.width=p.base;const h=doc.createElement('div');p.handle=h;h.className='panel-resize-handle';h.tabIndex=0;h.setAttribute('role','separator');h.setAttribute('aria-orientation','vertical');h.setAttribute('aria-label',p.label);h.title='拖动调整宽度；方向键微调';doc.body.appendChild(h);
  h.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();active={p,x:e.clientX,width:p.width,id:e.pointerId};h.setPointerCapture(e.pointerId);doc.body.classList.add('resizing-panels')});
  h.addEventListener('pointermove',e=>{if(!active||active.p!==p||active.id!==e.pointerId)return;e.preventDefault();p.width=clampWidth(active.width+(e.clientX-active.x)*(p.side==='left'?1:-1),p.base,win.innerWidth);sync()});
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])h.addEventListener(ev,finish);
  h.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const lim=widthLimits(p.base,win.innerWidth);p.width=e.key==='Home'?lim.min:e.key==='End'?lim.max:p.width+(e.key==='ArrowRight'?1:-1)*(p.side==='left'?1:-1)*(e.shiftKey?30:10);sync()});
 }
 win.addEventListener('resize',sync);win.addEventListener('blur',finish);
 const observer=new win.MutationObserver(sync);observer.observe(doc.body,{attributes:true,attributeFilter:['class']});for(const p of panels)observer.observe(p.panel,{attributes:true,attributeFilter:['hidden','style']});
 sync();return {sync,panels};
}
if(typeof document!=='undefined')installPanelResize();
