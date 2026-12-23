const editors=new Set<()=>Promise<boolean>>();
let hosts=0;
export function registerVisualExitGuard(guard:()=>Promise<boolean>){editors.add(guard);return()=>editors.delete(guard);}
export function registerVisualExitHost(){hosts++;let active=true;return()=>{if(active){active=false;hosts--;}};}
export function hasVisualExitHost(){return hosts>0;}
export async function flushVisualEditors(){for(const guard of [...editors])if(!await guard())return false;return true;}
