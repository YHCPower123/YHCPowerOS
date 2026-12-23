<script setup lang="ts">
import {articleDigest} from "../../../../../../services/platform-api/src/yhcpower_platform/identity_oem/knowledge_identity.js";
import { ref, shallowRef, watch, onBeforeUnmount } from 'vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { knowledgeWord, type KnowledgeExportSource } from './knowledgeExport';
const props=defineProps<{articleId:string;articleVersion:number;sourceVersion?:string|null;article?:object;accountEpoch:number;brandName:string;connected:boolean}>();
const dialog=ref<HTMLDialogElement>();
const source=shallowRef<KnowledgeExportSource>();
const pending=shallowRef<{receipt:string;fileName:string}|null>(null);
const busy=ref(false), status=ref('');
let request=0;
const messages:Record<string,string>={
  SOURCE_POINTS_INSUFFICIENT:'源力点不足，本次未扣点。',
  ACCOUNT_SESSION_REQUIRED:'请先登录并联网。',
  ACCOUNT_STALE_OPERATION:'账户已变化，请重新确认。',
  PROJECT_EXPORT_PRICE_CHANGED:'会员状态或价格已变化，请重新确认。',
  KNOWLEDGE_EXPORT_SOURCE_CHANGED:'文章已更新，请同步后重新确认。',
  KNOWLEDGE_ARTICLE_NOT_READABLE:'当前账户没有该文章的阅读权限。',
  PROJECT_EXPORT_RECOVERY_REQUIRED:'导出尚未完成。请继续上次导出；若已结算会沿用同一收据，不会重复扣点。',
  PROJECT_EXPORT_DESTINATION_EXISTS:'同名文件已存在，请选择新文件名。',
  PROPOSAL_EXPORT_BUSY:'另一项导出正在处理，请稍后重试。',
};
async function refreshPending(){const ticket=request,epoch=props.accountEpoch;try{const value=await invokeDesktopCommand<{receipt:string;fileName:string}|null>('read_pending_knowledge_export',{accountEpoch:epoch});if(ticket===request&&epoch===props.accountEpoch)pending.value=value;}catch{if(ticket===request)pending.value=null;}}
watch(()=>[props.accountEpoch,props.articleId,props.articleVersion,props.sourceVersion,props.article],()=>{request++;busy.value=false;pending.value=null;source.value=undefined;dialog.value?.close();status.value='';void refreshPending();},{immediate:true});
onBeforeUnmount(()=>{request++;dialog.value?.close();});
async function open(){
  const ticket=++request;busy.value=true;status.value='';
  try{
    const value=await invokeDesktopCommand<KnowledgeExportSource>('read_knowledge_export_source',{accountEpoch:props.accountEpoch,articleId:props.articleId});
    if(ticket!==request)return;
    if(value.article.version!==props.articleVersion||props.sourceVersion!==undefined&&value.article.sourceVersion!==props.sourceVersion)throw Error('KNOWLEDGE_EXPORT_SOURCE_CHANGED');
    if(![0,300].includes(value.points)||value.article.id!==props.articleId||!/^[a-f0-9]{64}$/.test(value.sourceSha256))throw Error('INVALID');
    if(props.article && await articleDigest(props.article)!==value.sourceSha256)throw Error("KNOWLEDGE_EXPORT_SOURCE_CHANGED");
    if(ticket!==request)return;
    source.value=value;dialog.value?.showModal();
  }catch(error){if(ticket===request)status.value=messages[String(error)]??'无法读取导出权益，请检查账户连接后重试。';}
  finally{if(ticket===request)busy.value=false;}
}
async function save(recover=false){
  const frozen=source.value, old=pending.value, ticket=++request, epoch=props.accountEpoch;
  if(!recover&&!frozen)return;
  busy.value=true;status.value='';dialog.value?.close();
  try{
    const bytes=recover?new ArrayBuffer(0):await knowledgeWord(frozen!.article,props.brandName);
    if(ticket!==request)return;
    const name=`${frozen?.article.title??'知识文章'}.docx`.replace(/[\\/:<>"|?*\x00-\x1f]/g,'-').slice(0,110).replace(/(?:\.docx)?$/,'.docx');
    const headers:Record<string,string>={'x-yhc-account-epoch':String(epoch)};
    if(recover){if(!old)return;headers['x-yhc-export-receipt']=old.receipt;}
    else Object.assign(headers,{'x-yhc-export-name':btoa(String.fromCharCode(...new TextEncoder().encode(name))),
      'x-yhc-export-max-points':String(frozen!.points),'x-yhc-article-id':frozen!.article.id,
      'x-yhc-article-version':String(frozen!.article.version),'x-yhc-source-sha256':frozen!.sourceSha256});
    const result=await invokeDesktopCommand<{destination:string;deductedPoints:number}|null>('save_knowledge_export',bytes,{headers});
    if(ticket===request)status.value=result?`已保存可编辑 Word${result.deductedPoints?`，本次使用 ${result.deductedPoints} 源力点`:'，会员免费'}。`:'已取消，未发起本次结算。';
  }catch(error){if(ticket===request)status.value=messages[String(error)]??'导出未完成，请检查保存位置并继续上次导出。';}
  finally{if(ticket===request){busy.value=false;await refreshPending();}}
}
</script>
<template>
  <div class="knowledge-export">
    <button type="button" :disabled="busy||!connected||!!pending" @click="open">导出文章 Word</button>
    <button v-if="pending" type="button" :disabled="busy||!connected" @click="save(true)">继续上次导出：{{ pending.fileName }}</button>
    <p v-if="status" role="status">{{ status }}</p>
    <dialog ref="dialog" aria-labelledby="knowledge-export-title" @cancel="source=undefined">
      <h2 id="knowledge-export-title">导出可编辑文章</h2>
      <p>{{ source?.article.title }}</p>
      <p>{{ source?.points===0?'您是会员，本次免费。':'本次使用 300 源力点。阅读仍然免费。' }}</p>
      <p>导出当前文章正文和来源，不包含交互式 3D 资产。取消保存不发起结算；中断后可继续同一份导出。</p>
      <div class="knowledge-actions"><button type="button" @click="dialog?.close()">取消</button><button type="button" :disabled="busy||!source" @click="save()">确认并选择保存位置</button></div>
    </dialog>
  </div>
</template>
<style scoped>
.knowledge-export{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-inline-start:auto}.knowledge-export>p{flex-basis:100%;margin:0;font-size:.9rem;text-align:end}dialog{max-width:32rem;padding:1.5rem;border:1px solid #cbd5e1;border-radius:12px;color:#243247}dialog::backdrop{background:#12213d66}h2{margin-top:0}.knowledge-actions{display:flex;gap:.75rem;justify-content:flex-end}
.knowledge-export button{min-height:38px;padding:8px 14px;border:1px solid var(--approved-line,#cbd5e1);border-radius:8px;background:var(--approved-surface,#fff);color:var(--approved-ink,#243247);font:inherit;line-height:1.4;cursor:pointer}
.knowledge-export button:hover:not(:disabled){background:#edf5fa;border-color:#93b4c8}
.knowledge-export button:focus-visible{outline:3px solid #195f87;outline-offset:2px}
.knowledge-export button:disabled{opacity:.55;cursor:not-allowed}
.knowledge-actions{flex-wrap:wrap}.knowledge-actions button:last-child{background:#195f87;border-color:#195f87;color:#fff}
.knowledge-actions button:last-child:hover:not(:disabled){background:#124d70}
@media(max-width:540px){dialog{max-width:calc(100vw - 40px);padding:1.1rem}.knowledge-actions button{flex:1 1 140px}}
</style>
