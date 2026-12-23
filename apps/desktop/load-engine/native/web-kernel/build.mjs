// Compiles ../coupled-kernel for the browser: node build.mjs
// Needs Rust with the wasm32-wasip1 target. The result, web_kernel.wasm, is
// committed, so building the web edition does not need Rust.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyFileSync,cpSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url)),kernel=path.join(here,'../coupled-kernel');
const target=process.env.CARGO_TARGET_DIR||path.join(here,'target'),work=path.join(target,'web-source');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

/** The source identity recorded next to the desktop library (coupled-kernel.json). */
export function sourceIdentity(){
  const names=['Cargo.toml','Cargo.lock',...['lib','exact','finite','wire','storage','storage_priority','bus','first_year','annual','annual_finite','annual_plan','projection','projection_sum','validation','key_metrics'].map(name=>`src/${name}.rs`)];
  return sha(JSON.stringify(names.map(name=>({name,sha256:sha(readFileSync(path.join(kernel,name)))}))));
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  rmSync(work,{recursive:true,force:true});mkdirSync(work,{recursive:true});
  cpSync(kernel,path.join(work,'coupled-kernel'),{recursive:true,filter:file=>path.basename(file)!=='target'});
  cpSync(here,path.join(work,'web-kernel'),{recursive:true,filter:file=>path.basename(file)!=='target'});
  // A browser module cannot start threads. The kernel has the same step without
  // them, and its own test proves both give equal results; use that one here.
  const file=path.join(work,'coupled-kernel/src/projection.rs'),source=readFileSync(file,'utf8');
  const threaded='self.build_mode(p,first,s,result,flag,true)';
  if(source.split(threaded).length!==2)throw Error('coupled-kernel changed: check how projection.rs starts threads');
  writeFileSync(file,source.replace(threaded,'self.build_mode(p,first,s,result,flag,false)'));
  const built=spawnSync('cargo',['build','--locked','--release','--target','wasm32-wasip1',...process.argv.slice(2)],
    {cwd:path.join(work,'web-kernel'),stdio:'inherit',env:{...process.env,CARGO_TARGET_DIR:target,RUSTFLAGS:`${process.env.RUSTFLAGS??""} --remap-path-prefix=${work}=. --remap-path-prefix=${process.env.CARGO_HOME||path.join(process.env.HOME??process.env.USERPROFILE,'.cargo')}=cargo -C link-arg=-zstack-size=8388608`}});
  if(built.status!==0)throw Error('web kernel build failed');
  copyFileSync(path.join(target,'wasm32-wasip1/release/web_kernel.wasm'),path.join(here,'web_kernel.wasm'));
  writeFileSync(path.join(here,'web_kernel.json'),JSON.stringify({sourceIdentity:sourceIdentity(),sha256:sha(readFileSync(path.join(here,'web_kernel.wasm')))},null,2)+'\n');
}
