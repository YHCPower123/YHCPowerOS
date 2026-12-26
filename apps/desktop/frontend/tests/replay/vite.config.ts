import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';
import {fileURLToPath} from 'node:url';
import {readFileSync,realpathSync} from 'node:fs';
import path from 'node:path';

const here=fileURLToPath(new URL('.',import.meta.url));
const root=fileURLToPath(new URL('../../',import.meta.url));
const publicRoot=path.join(root,'public');
const image=process.env.YHC_KNOWLEDGE_REPLAY_IMAGE;
const inside=(parent:string,file:string)=>{const rel=path.relative(parent,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
function isRealPublicFile(file:string){
 if(inside(publicRoot,path.resolve(file)))return true;
 try{return inside(realpathSync.native(publicRoot),realpathSync.native(file));}catch{return false;}
}
function requestPath(raw:string){
 let value=raw.split('?',1)[0]??'';
 for(let i=0;i<3&&/%[0-9a-f]{2}/i.test(value);i++)value=decodeURIComponent(value);
 if(/%[0-9a-f]{2}|\0/i.test(value))throw Error('Invalid fixture path');
 return value.replaceAll('\\','/');
}
export default defineConfig({
 root,publicDir:false,cacheDir:process.env.YHC_KNOWLEDGE_REPLAY_CACHE_DIR??here+'.vite-cache',
 optimizeDeps:{entries:['tests/replay/knowledge-replay.html']},
 plugins:[vue(),{
  name:'qa-only-static-boundary',enforce:'pre',
  load(id){if(isRealPublicFile(id.split('?',1)[0]??''))throw Error('Real public assets cannot enter the fixture sandbox module graph');},
  configureServer(server){server.middlewares.use((req,res,next)=>{
   let requested='';try{requested=requestPath(req.url??'');}catch{res.statusCode=400;res.end();return;}
   const file=requested.startsWith('/@fs/')?requested.slice(5):path.resolve(root,'.'+requested);
   if(isRealPublicFile(file)){res.statusCode=403;res.end('Real public assets are not fixture data');return;}
   if(['/qa-fixture/image.jpg','/knowledge-v2/assets/thumbs/qa-landscape.jpg','/knowledge-v2/assets/covers/qa-landscape.jpg'].includes(requested)){
    if(!image){res.statusCode=404;res.end();return;}res.setHeader('Content-Type','image/jpeg');res.end(readFileSync(image));return;
   }
   if(requested==='/visual-v62/typical-scenes.html'){
    res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<!doctype html><html lang="zh-CN"><body><!-- typical-scenes.js --><h2>合成 3D 路由占位</h2><p>只验证真实图解对话框的路径与返回；未加载完整资产，不代表实际3D渲染或会员授权。</p></body></html>');return;
   }
   if(/^\/(?:api(?:\/|$)|knowledge-member|public(?:\/|$)|knowledge-v2(?:\/|$)|visual-v62(?:\/|$))/i.test(requested)){
    res.statusCode=403;res.end('No real services or publication assets in fixture sandbox');return;
   }
   if(requested==='/'||requested==='/index.html'){res.statusCode=404;res.end('Fixture route not provided');return;}
   next();
  });},
 }],
 resolve:{alias:[{find:/^(?:\.\.\/)+infrastructure\/desktopBridge$/,replacement:here+'fixtureBridge.ts'}]},
 server:{host:'127.0.0.1',port:18158,strictPort:true,hmr:false,fs:{allow:[path.join(root,'src'),here,realpathSync.native(path.join(root,'node_modules')),fileURLToPath(new URL('../../../../../packages/',import.meta.url))]}},
});
