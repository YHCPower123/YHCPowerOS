/** Yield to a compositor frame when available, without blocking background work
 * indefinitely in an occluded/minimized WebView. This does not certify a paint. */
export function schedulePresentationTurn(ready:()=>void,frames=1):()=>void{
 let active=true,frame:number|undefined,remaining=frames;
 const stop=()=>{if(frame!==undefined&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);clearTimeout(timer);};
 const finish=()=>{if(!active)return;active=false;stop();ready();};
 const timer=setTimeout(finish,typeof requestAnimationFrame==='function'?50:0);
 const next=()=>{if(!active)return;if(--remaining<=0)finish();else frame=requestAnimationFrame(next);};
 if(typeof requestAnimationFrame==='function')frame=requestAnimationFrame(next);
 return ()=>{if(!active)return;active=false;stop();};
}
