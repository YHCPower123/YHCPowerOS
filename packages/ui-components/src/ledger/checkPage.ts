import rules from '../../../domain/src/powerLedger.js?raw';

/** A page of its own that checks proof files on any computer, without this site and without a network. */
export function checkPage(): string {
  const code = rules.replace(/^export /gm, '');
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>电量和碳量核对工具</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>body{margin:0;background:#f0f3f7;color:#16263a;font:16px/1.6 "Microsoft YaHei","PingFang SC",sans-serif}main{max-width:760px;margin:0 auto;padding:32px 20px}h1{font-size:24px;margin:0 0 4px}p{margin:4px 0;color:#5a6b7f}label{display:block;margin:20px 0;padding:32px;border:2px dashed #b9cde2;border-radius:12px;background:#fff;text-align:center;cursor:pointer}label.over{border-color:#0d64b8}section{background:#fff;border-radius:12px;padding:18px 20px;margin-top:14px}h2{font-size:18px;margin:0 0 8px}li{margin:6px 0}ul{list-style:none;padding:0;margin:0}.ok{color:#1a7f43}.no{color:#c22f2f}.un{color:#8a5a00}small{color:#5a6b7f;overflow-wrap:anywhere}</style>
<main><h1>电量和碳量核对工具</h1><p>选择从台账下载的凭证文件，每天的电量和每月的碳量可以一起选。核对在这台电脑上完成，不联网，也不上传。</p>
<label id="drop">选择凭证文件，或把文件拖到这里<br><input id="file" type="file" accept=".json" multiple></label><div id="out"></div></main>
<script type="module">
${code}
const out=document.getElementById('out'),drop=document.getElementById('drop');
const put=(parent,tag,text,name)=>{const node=document.createElement(tag);node.textContent=text;if(name)node.className=name;parent.append(node);return node};
async function check(files){out.textContent='';const all=[];for(const file of files){let value=null;try{value=JSON.parse(await file.text())}catch{}all.push([file,value])}
 const days=all.map(x=>x[1]).filter(x=>x?.format==='yhc-power-ledger-day');for(const [file,value] of all){const box=document.createElement('section');out.append(box);
 try{const v=value?.format==='yhc-carbon-month'?await verifyMonth(value,days):await verifyDay(value);
  put(box,'h2',v.project+'　'+v.day+'　'+(v.ok?'核对通过':v.ok===null?'有一项没能核对':'核对不通过'),v.ok?'ok':v.ok===null?'un':'no');
  const list=put(box,'ul','');for(const c of v.checks)put(list,'li',(c.ok?'✓ ':c.ok===null?'？ ':'✗ ')+c.title+'：'+c.detail,c.ok?'ok':c.ok===null?'un':'no');
  if(!v.closed)put(box,'p','这一天还没有结束，还没有当日指纹。');
  put(box,'small',(v.devices.length?'签名设备：'+v.devices.join('、')+'　':'')+(v.root?'指纹：'+v.root:''));put(box,'p','请再和平台页面上显示的'+(v.devices.length?'签名设备、':'')+'指纹对照，确认文件确实来自这个项目。')}
 catch{put(box,'h2',file.name+'　不是台账凭证文件，或者内容已经损坏','no')}}}
document.getElementById('file').addEventListener('change',e=>check(e.target.files));
for(const name of ['dragover','dragleave','drop'])drop.addEventListener(name,e=>{e.preventDefault();drop.classList.toggle('over',name==='dragover');if(name==='drop')check(e.dataTransfer.files)});
</script></html>`;
}
