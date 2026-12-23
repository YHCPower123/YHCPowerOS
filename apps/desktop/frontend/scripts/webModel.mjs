// The calculation model as static files for the browser edition.
//
// The Python files are the ones the desktop application packages
// (load-engine/yhc_load); there is no second copy. Pyodide runs them in the
// browser. It is fetched once, checked against a fixed hash and kept outside
// the desktop build, which does not need it.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';

const version='314.0.8';
const integrity='74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==';
const engine=fileURLToPath(new URL('../../load-engine/yhc_load/',import.meta.url));
const kernel=fileURLToPath(new URL('../../load-engine/native/web-kernel/web_kernel.wasm',import.meta.url));
const host=fileURLToPath(new URL('../src/web-model/',import.meta.url));
const cache=process.env.YHC_PYODIDE_DIR||fileURLToPath(new URL('../node_modules/.cache/',import.meta.url));

async function runtime(){
  const folder=path.join(cache,`pyodide-${version}`);
  if(existsSync(folder))return folder;
  const url=`https://registry.npmjs.org/pyodide/-/pyodide-${version}.tgz`;
  console.log(`准备网页计算环境 ${version}（只需一次）`);
  const response=await fetch(url).catch(()=>null);
  if(!response?.ok)throw Error(`网页计算环境下载失败：${url}`);
  const archive=Buffer.from(await response.arrayBuffer());
  if(createHash('sha512').update(archive).digest('base64')!==integrity)throw Error('网页计算环境的校验值不一致');
  mkdirSync(cache,{recursive:true});
  const temporary=mkdtempSync(path.join(cache,'pyodide-'));
  writeFileSync(path.join(temporary,'archive.tgz'),archive);
  if(spawnSync('tar',['-xzf','archive.tgz'],{cwd:temporary,stdio:'inherit'}).status!==0)throw Error('网页计算环境解压失败');
  renameSync(path.join(temporary,'package'),folder);
  rmSync(temporary,{recursive:true});
  return folder;
}

function sources(root,folder=''){
  return readdirSync(path.join(root,folder),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1).flatMap(entry=>{
    const name=folder+entry.name;
    if(entry.isDirectory())return entry.name==='__pycache__'?[]:sources(root,`${name}/`);
    return entry.name.endsWith('.py')?[name]:[];
  });
}

/** Writes the files into a folder named after their content. */
export async function webModel(){
  const folder=await runtime();
  const text=file=>readFileSync(file,'utf8').replaceAll('\r\n','\n');
  const model=JSON.stringify(Object.fromEntries(sources(engine).map(name=>[name,text(path.join(engine,name))])));
  const digest=createHash('sha256').update(version).update(model);
  for(const name of ['browser_host.py','browser_kernel.py','exact_fractions.py'])digest.update(text(path.join(host,name)));
  digest.update(readFileSync(kernel));
  const id=digest.digest('hex').slice(0,16),target=path.join(cache,'web-model',id);
  rmSync(path.dirname(target),{recursive:true,force:true});mkdirSync(target,{recursive:true});
  writeFileSync(path.join(target,'engine.json'),model);
  for(const file of [path.join(folder,'pyodide.asm.wasm'),kernel])writeFileSync(path.join(target,`${path.basename(file)}.gz`),gzipSync(readFileSync(file),{level:9}));
  for(const name of ['pyodide.mjs','pyodide.asm.mjs','python_stdlib.zip','pyodide-lock.json'])copyFileSync(path.join(folder,name),path.join(target,name));
  return {id,folder:target};
}
