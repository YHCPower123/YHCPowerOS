// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {fileURLToPath} from 'node:url';
import config from './vite.config';

function boundary(){
 const handlers:Array<(req:any,res:any,next:()=>void)=>void>=[];
 const plugin=(config as any).plugins.find((p:any)=>p.name==='qa-only-static-boundary');
 plugin.configureServer({middlewares:{use:(handler:any)=>handlers.push(handler)}});
 return (path:string)=>{const next=vi.fn(),res={statusCode:200,end:vi.fn(),setHeader:vi.fn()};handlers[0]!({url:path},res,next);return {res,next};};
}
it('refuses every real public asset path before Vite handles direct or module requests',()=>{
 const request=boundary();const absolute=fileURLToPath(new URL('../../public/visual-v62/',import.meta.url)).replaceAll('\\','/');
 for(const path of ['/public/visual-v62/test.glb','/public/visual-v62/test.glb?import','/visual-v62/test.glb','/@fs/'+absolute+'test.glb','/%70ublic/visual-v62/test.glb','/public%5cvisual-v62%5ctest.glb']){
  const {res,next}=request(path);expect(res.statusCode,path).toBe(403);expect(next,path).not.toHaveBeenCalled();
 }
});
it('refuses real public assets in the module loader as well',async()=>{
 const plugin=(config as any).plugins.find((p:any)=>p.name==='qa-only-static-boundary');
 const file=fileURLToPath(new URL('../../public/visual-v62/test.glb',import.meta.url));
 expect(()=>plugin.load(file+'?url')).toThrow(/public|asset|sandbox/i);
});
