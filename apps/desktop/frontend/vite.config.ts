import {fileURLToPath,URL} from "node:url";
import { cpSync, readFileSync, lstatSync, realpathSync, mkdirSync, copyFileSync, constants, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";

let outputDirectory: string;
const visualSource=fileURLToPath(new URL('./public/visual-v62/',import.meta.url));
const publicSource=fileURLToPath(new URL('./public/',import.meta.url));
const memberPolicy=JSON.parse(readFileSync(fileURLToPath(new URL('./knowledge-member-tiers.json',import.meta.url)),'utf8')) as {full:string[];files:Record<string,{sha256:string;byteLength:number;tier:string}>};
const privateAssets=new Set(memberPolicy.full);
function checkedVisual(source:string){
  const relative=path.relative(visualSource,source).split(path.sep).join('/');
  const expected=memberPolicy.files[relative];
  if(!expected)throw Error('Unreviewed visual input');
  const bytes=readFileSync(source);
  if(bytes.length!==expected.byteLength||createHash('sha256').update(bytes).digest('hex')!==expected.sha256)throw Error('Visual release input changed');
  return !privateAssets.has(relative);
}
const publicFilter=(source:string)=>{const metadata=lstatSync(source);if(metadata.isSymbolicLink())throw Error('Public asset redirect refused');
  if(metadata.isFile()&&path.relative(visualSource,source).split(path.sep)[0]!=='..')return checkedVisual(source);
  return true;
};
function copyBasicKnowledge(source:string,destination:string){
  const file=process.env.YHC_KNOWLEDGE_PUBLIC_FILE,pin=process.env.YHC_KNOWLEDGE_PUBLIC_SHA256;
  if(!file||!pin)throw Error('Public knowledge media needs the reviewed GUEST projection and SHA');
  const bytes=readFileSync(file);if(bytes.length>8*1024*1024||createHash('sha256').update(bytes).digest('hex')!==pin)throw Error('Basic source digest changed');
  const snapshot=JSON.parse(bytes.toString('utf8')) as {cards:Array<{visibility?:string;canRead?:boolean;reader?:{thumbnail?:string;image?:string;demo?:{path:string}}}>};
  const files=new Set<string>();
  for(const card of snapshot.cards){
    if(card.reader?.thumbnail)files.add(card.reader.thumbnail);
    if(card.visibility!=='GUEST'||card.canRead===false){if(card.reader?.image||card.reader?.demo)throw Error('Protected media in public projection');continue;}
    if(card.reader?.image)files.add(card.reader.image);
    if(card.reader?.demo){files.add(card.reader.demo.path);files.add('/knowledge-v2/runtime/runtime.js');files.add('/knowledge-v2/runtime/runtime.css');}
  }
  let total=0;const manifest:Record<string,{sha256:string;byteLength:number}>={};
  for(const declared of files){
    if(!/^\/knowledge-v2\/(?:assets\/(?:thumbs|covers)\/[a-z0-9-]+-landscape\.jpg|demos\/[0-9]{2}-[a-z0-9-]+\.html|runtime\/runtime\.(?:js|css))$/.test(declared))throw Error('Undeclared knowledge media path');
    const relative=declared.slice('/knowledge-v2/'.length),input=path.join(source,relative);
    const canonical=realpathSync.native(input);
    if(lstatSync(input).isSymbolicLink()||!canonical.toLowerCase().startsWith(realpathSync.native(source).toLowerCase()+path.sep))throw Error('Knowledge media redirect');
    const data=readFileSync(input);total+=data.length;
    const limit=relative==='runtime/runtime.js'?3*1024*1024:1024*1024;
    if(data.length>limit||total>80*1024*1024)throw Error('Knowledge media budget');
    const output=path.join(destination,relative);mkdirSync(path.dirname(output),{recursive:true});copyFileSync(input,output,constants.COPYFILE_EXCL);
    const digest=createHash('sha256').update(data).digest('hex');
    if(createHash('sha256').update(readFileSync(output)).digest('hex')!==digest)throw Error('Copied knowledge asset changed');
    manifest[relative]={sha256:digest,byteLength:data.length};
  }
  mkdirSync(destination,{recursive:true});writeFileSync(path.join(destination,'release-map.json'),JSON.stringify({publicSha256:pin,files:manifest}),{flag:'wx'});
}

// Browser edition preview: the API sees its own origin, as it does behind the site.
const webApi=process.env.VITE_WEB_EDITION==='1'?process.env.YHC_WEB_API||'http://127.0.0.1:8000':'';
function webProxy(target:string){
  const headers={origin:new URL(target).origin};
  return Object.fromEntries(['/api','/login','/knowledge-v2'].map(route=>[route,{target,changeOrigin:true,secure:false,headers}]));
}

// The web edition hands out the calculation model; the visitor's browser runs it.
const modelPath=process.env.VITE_WEB_MODEL,modelFolder=process.env.YHC_WEB_MODEL_DIR;
function webModelFiles():Plugin{
  let output='';
  return {name:'web-model-files',
    configResolved(config){output=path.resolve(config.root,config.build.outDir);},
    configureServer(server){
      if(!modelPath||!modelFolder)return;
      server.middlewares.use((req,res,next)=>{
        const url=(req.url??'').split('?',1)[0]!,name=url.slice(modelPath.length);
        if(!url.startsWith(modelPath)||!/^[A-Za-z0-9_.-]+$/.test(name))return next();
        readFile(path.join(modelFolder,name)).then(data=>{
          res.setHeader('Content-Type',name.endsWith('.mjs')?'text/javascript':name.endsWith('.json')?'application/json':'application/octet-stream');res.end(data);
        },next);
      });
    },
    closeBundle(){
      if(modelPath&&modelFolder&&process.argv.includes('build'))cpSync(modelFolder,path.join(output,modelPath),{recursive:true});
    },
  };
}

export default defineConfig({
  // Builds copy the public files they need. The browser preview serves them as they are.
  publicDir:webApi&&!process.argv.includes('build')?'public':false,
  optimizeDeps:{entries:['index.html']},
  worker:{format:'es'},
  plugins: [vue(), webModelFiles(), {name:'knowledge-full-import-refusal',enforce:'pre',
    load(id){
      let canonical='';try{canonical=realpathSync.native(id.split('?',1)[0]??'').toLowerCase();}catch{return;}
      for(const asset of privateAssets)if(canonical===realpathSync.native(path.join(visualSource,asset)).toLowerCase())throw Error('FULL knowledge resources cannot enter the public application module graph');
    },
  }, {name:"knowledge-lite-serve",apply:"serve",
    configureServer(server){
      server.middlewares.use((req,res,next)=>{
        let requested=(req.url??'').split('?',1)[0]??'';
        try{requested=decodeURIComponent(requested).replaceAll('\\','/');}catch{res.statusCode=400;res.end();return;}
        const input=requested.startsWith('/@fs/')?requested.slice(5):requested.startsWith('/visual-v62/')
          ?path.join(visualSource,requested.slice('/visual-v62/'.length)):path.resolve(server.config.root,'.'+requested);
        let canonical='';try{canonical=realpathSync.native(input).toLowerCase();}catch{/* A missing input is handled by Vite. */}
        if(canonical.startsWith(realpathSync.native(visualSource).toLowerCase()+path.sep)){
          try{if(!lstatSync(input).isDirectory()&&!checkedVisual(realpathSync.native(input))){res.statusCode=403;res.end();return;}}
          catch{res.statusCode=403;res.end();return;}
        }
        const denied=[...privateAssets].some(asset=>{
          const direct=requested.toLowerCase().endsWith('/visual-v62/'+asset.toLowerCase());
          let actual='';try{actual=realpathSync.native(path.join(visualSource,asset)).toLowerCase();}catch{}
          return direct||Boolean(canonical&&actual&&canonical===actual);
        });
        if(denied){res.statusCode=403;res.end('Member resource requires the authenticated desktop resource channel');return;}
        next();
      });
      // Vite's normal public serving is disabled so a detail file cannot bypass this policy.
      server.middlewares.use(async(req,res,next)=>{
        const requested=(req.url??'').split('?',1)[0]??'';
        if(!requested.startsWith('/'))return next();
        const relative=requested.slice(1);
        if(!/^[A-Za-z0-9_./-]+$/.test(relative)||relative.split('/').some(x=>!x||x==='.'||x==='..'))return next();
        try{const data=await readFile(path.join(publicSource,relative));
          const mime=({'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.webp':'image/webp','.png':'image/png'} as Record<string,string>)[path.extname(relative)]??'application/octet-stream';
          res.setHeader('Content-Type',mime);res.end(data);
        }catch{next();}
      });
    },
  }, {
    name: "knowledge-release-assets",
    apply: "build",
    configResolved(config) {
      outputDirectory = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      cpSync(publicSource,outputDirectory,{recursive:true,filter:publicFilter,errorOnExist:true,force:false});
      for(const [name,entry] of Object.entries(memberPolicy.files)){
        const output=path.join(outputDirectory,'visual-v62',name);
        if(entry.tier==='FULL'){try{lstatSync(output);throw Error('FULL resource entered public build');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}continue;}
        const actual=readFileSync(output);if(actual.length!==entry.byteLength||createHash('sha256').update(actual).digest('hex')!==entry.sha256)throw Error('Copied visual asset changed');
      }
      const source = process.env.YHC_KNOWLEDGE_ASSET_DIR;
      if (source) copyBasicKnowledge(source,path.join(outputDirectory,'knowledge-v2'));
    },
  }],
  resolve: {
    alias: [
      { find: /^vue$/, replacement: fileURLToPath(new URL("./node_modules/vue/dist/vue.runtime.esm-bundler.js", import.meta.url)) },
    ],
  },
  ...(process.env.YHC_DESKTOP_VITE_CACHE_DIR
    ? { cacheDir: process.env.YHC_DESKTOP_VITE_CACHE_DIR }
    : {}),
  server: { host: "127.0.0.1", port: 18133, strictPort: true, ...(webApi ? { proxy: webProxy(webApi) } : {}) },
});
