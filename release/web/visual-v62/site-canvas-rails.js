/** Keeps the floating editor rails independent of their open/closed state. */
const IDS=['left','right'];
const DEFAULT={left:286,right:264};
const SPACE=150; // Outer insets, two 45px rails, inner gaps, and separation.
const STEP=12;
const limits=width=>[Math.round(width*2/3),Math.round(width*5/3)];
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const positive=(n,d)=>Number.isFinite(n)&&n>0?n:d;
const budget=viewport=>Math.max(2,Math.floor(viewport-SPACE));

export function fitRailWidths(preferred,initial=DEFAULT,viewport=Infinity) {
 const [a,b]=IDS.map(side=>{
  const ref=positive(initial[side],DEFAULT[side]);
  return clamp(Math.round(positive(preferred[side],ref)),...limits(ref));
 });
 const room=budget(viewport);
 if(a+b<=room)return {left:a,right:b};
 // On narrow screens shrink both together without losing their wider-screen preferences.
 const left=clamp(Math.round(room*a/(a+b)),1,room-1);
 return {left,right:room-left};
}

export function bindRailWidths({host,left,right}={}) {
 const handle={left,right};
 if(typeof host?.style?.setProperty!=='function'||!IDS.some(side=>handle[side]?.addEventListener))
  return {refresh(){},destroy(){}};
 const css=typeof globalThis.getComputedStyle==='function'?globalThis.getComputedStyle(host):host.style;
 const widthValue=side=>{
  const raw=css?.getPropertyValue?.('--'+side)?.trim()??'';
  return /^\d+(?:\.\d+)?px$/i.test(raw)?positive(Number.parseFloat(raw),DEFAULT[side]):DEFAULT[side];
 };
 const initial=Object.fromEntries(IDS.map(side=>[side,widthValue(side)]));
 const preferred={...initial};
 let effective={...preferred},drag=null;
 const offs=[];
 const listen=(target,type,fn)=>{if(!target?.addEventListener)return;target.addEventListener(type,fn);offs.push(()=>target.removeEventListener?.(type,fn));};
 const width=()=>positive(host.clientWidth,positive(host.getBoundingClientRect?.().width,Infinity));
 const other=side=>side==='left'?'right':'left';
 const allowed=(side,room)=>{
  const [lo,hi]=limits(initial[side]),max=Math.max(1,Math.min(hi,room-effective[other(side)]));
  return [Math.min(lo,effective[side],max),max];
 };
 function refresh(){
  const w=width();effective=fitRailWidths(preferred,initial,w);
  for(const side of IDS){
   host.style.setProperty('--'+side,effective[side]+'px');
   const [min,max]=allowed(side,budget(w));
   handle[side]?.setAttribute?.('aria-valuemin',String(min));
   handle[side]?.setAttribute?.('aria-valuemax',String(max));
   handle[side]?.setAttribute?.('aria-valuenow',String(effective[side]));
   handle[side]?.setAttribute?.('aria-valuetext',effective[side]+' 像素');
  }
 }
 function set(side,value){
  const desired=clamp(Math.round(value),...allowed(side,budget(width())));
  if(desired===effective[side])return;
  preferred[side]=desired;refresh();
 }
 function start(side,e){
  if(drag||e.button!==0||e.isPrimary===false||!Number.isFinite(e.clientX))return;
  e.preventDefault?.();drag={side,id:e.pointerId,start:e.clientX,origin:effective[side],preferred:preferred[side]};
  try{handle[side]?.setPointerCapture?.(e.pointerId);}catch{}
 }
 function move(side,e){
  if(drag?.side!==side||drag.id!==e.pointerId||!Number.isFinite(e.clientX))return;
  e.preventDefault?.();set(side,drag.origin+(side==='left'?1:-1)*(e.clientX-drag.start));
 }
 function end(side,e,aborted){
  if(drag?.side!==side||drag.id!==e.pointerId)return;
  if(!aborted)move(side,e);
  else {preferred[side]=drag.preferred;refresh();}
  drag=null;
  const el=handle[side];
  try{if(el?.hasPointerCapture?.(e.pointerId))el.releasePointerCapture(e.pointerId);}catch{}
 }
 for(const side of IDS){
  const el=handle[side];
  el?.setAttribute?.('role','separator');el?.setAttribute?.('aria-orientation','vertical');el?.setAttribute?.('tabindex','0');
  listen(el,'pointerdown',e=>start(side,e));
  listen(el,'pointermove',e=>move(side,e));
  listen(el,'pointerup',e=>end(side,e,false));
  listen(el,'pointercancel',e=>end(side,e,true));
  listen(el,'lostpointercapture',e=>end(side,e,true));
  listen(el,'keydown',e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)||drag)return;
   e.preventDefault?.();
   const [min,max]=allowed(side,budget(width())),amount=STEP*(e.shiftKey?4:1)*(e.key==='ArrowRight'?1:-1)*(side==='left'?1:-1);
   set(side,e.key==='Home'?min:e.key==='End'?max:effective[side]+amount);
  });
 }
 listen(globalThis,'resize',refresh);
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(refresh):null;observer?.observe(host);
 refresh();
 return {refresh,destroy(){
  if(drag)end(drag.side,{pointerId:drag.id},true);
  observer?.disconnect();for(const off of offs)off();
 }};
}
