// Runs Vite for the browser edition: node scripts/web.mjs [dev|build]
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {webModel} from './webModel.mjs';
const {id,folder}=await webModel();
const args=process.argv[2]==='build'?['build','--outDir','dist-web']:[];
const vite=fileURLToPath(new URL('../node_modules/vite/bin/vite.js',import.meta.url));
const result=spawnSync(process.execPath,[vite,...args,'--configLoader','runner'],
  {stdio:'inherit',cwd:fileURLToPath(new URL('..',import.meta.url)),env:{...process.env,VITE_WEB_EDITION:'1',VITE_WEB_MODEL:`/model/${id}/`,YHC_WEB_MODEL_DIR:folder}});
process.exit(result.status??1);
