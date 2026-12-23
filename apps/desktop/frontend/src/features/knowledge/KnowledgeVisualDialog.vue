<script setup lang="ts">
import { computed, inject, ref, useId, watch, onBeforeUnmount } from "vue";
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { isValidKnowledgeVisualReference, type KnowledgeVisualReference } from "../../../../../../packages/domain/src/platformKnowledge";

import { answerInsides } from '../../../../../../packages/ui-components/src/model3d/insideAnswers';
import { membershipKey, needsMembership } from '../../application/membership';
import { models3d } from '../../infrastructure/models3dBridge';

const props = defineProps<{ references: readonly KnowledgeVisualReference[]; accountEpoch?:number|undefined }>();
const dialog = ref<HTMLDialogElement | null>(null);
const heading = useId();
const activeKey = ref("");
const available = computed(() => props.references.filter(isValidKnowledgeVisualReference));
const referenceKey = (reference: KnowledgeVisualReference) => `${reference.articleId}/${reference.articleVersion}/${reference.assetId}`;
const active = computed(() => available.value.find(reference => referenceKey(reference) === activeKey.value));
const memberBase=ref(''),memberStatus=ref(''),memberBusy=ref(false);
const askMembership=inject(membershipKey,null);
let memberRequest=0,memberTimer:ReturnType<typeof setTimeout>|undefined;
function resetMember(){memberRequest++;memberBase.value='';memberStatus.value='';memberBusy.value=false;if(memberTimer)clearTimeout(memberTimer);}
async function fullVisual(again=false){
  if(props.accountEpoch===undefined)return;
  const ticket=++memberRequest;memberBusy.value=true;memberStatus.value='';
  try{
    const value=await invokeDesktopCommand<{baseUrl:string;validUntilEpochSeconds:number}>('begin_member_knowledge_visual',{accountEpoch:props.accountEpoch});
    if(ticket!==memberRequest)return;
    if(!/^http:\/\/knowledge-member\.localhost\/[a-f0-9]{64}\/$/.test(value.baseUrl)||!Number.isSafeInteger(value.validUntilEpochSeconds)||value.validUntilEpochSeconds*1000<=Date.now())throw Error('INVALID');
    memberBase.value=value.baseUrl;
    memberTimer=setTimeout(()=>{resetMember();memberStatus.value='会员 3D 查看已过期，可以重新打开；普通预览仍可使用。';},Math.min(60000,value.validUntilEpochSeconds*1000-Date.now()));
  }catch(error){
    if(ticket!==memberRequest)return;
    if(!again&&askMembership&&String(error).includes('MEMBERSHIP_REQUIRED'))askMembership({feature:'精细 3D',done:()=>void fullVisual(true)});
    else memberStatus.value=String(error)==='KNOWLEDGE_MEMBERSHIP_REQUIRED'?'精细 3D 仅会员可看，普通预览免费。':'暂时无法确认会员权益，请联网后重试。';}
  finally{if(ticket===memberRequest)memberBusy.value=false;}
}
const frameSource=computed(()=>active.value&&(memberBase.value?memberBase.value+active.value.path.replace('/visual-v62/',''):active.value.path));

function open(assetId?: string, articleId?: string) {
  const target = available.value.find(reference =>
    (assetId === undefined || reference.assetId === assetId) && (articleId === undefined || reference.articleId === articleId));
  if (!dialog.value || !target) return;
  activeKey.value = referenceKey(target);
  if (!dialog.value.open) dialog.value.showModal();
}

function close() {
  resetMember();
  if (dialog.value?.open) dialog.value.close();
  activeKey.value = "";
}

watch(active, current => {
  resetMember();
  if (!current) close();
});
watch(()=>props.accountEpoch,close);
onBeforeUnmount(resetMember);
// Members also see the inside of the devices in the scenes.
const frame=ref<HTMLIFrameElement|null>(null);
// Asked about once more after the membership was opened, never in a circle.
let sceneOpened=false;
watch(()=>props.accountEpoch,()=>{sceneOpened=false;});
onBeforeUnmount(answerInsides(()=>frame.value,async product=>{
  await models3d.start();
  const file=models3d.library.value.find(model=>model.id===product)?.interior;
  if(!file)return null;
  try{return await models3d.interior(file);}
  catch(error){
    if(!sceneOpened&&needsMembership(error))askMembership?.({feature:'内部结构',done:()=>{
      sceneOpened=true;
      frame.value?.contentWindow?.postMessage({type:'yhc-membership'},location.origin);
    }});
    return null;
  }
}));

defineExpose({ open, close });
</script>

<template>
  <dialog v-if="available.length" ref="dialog" class="knowledge-visual-dialog" :aria-labelledby="heading" @cancel.prevent="close">
    <header>
      <h3 :id="heading">互动图解</h3>
      <button type="button" aria-label="关闭互动图解" autofocus @click="close">关闭</button>
    </header>
    <nav v-if="active && available.length > 1" class="knowledge-visual-choices" aria-label="选择互动资源">
      <button v-for="reference in available" :key="referenceKey(reference)" type="button"
        :aria-pressed="activeKey === referenceKey(reference)" @click="activeKey = referenceKey(reference)">{{ reference.label }}</button>
    </nav>
    <div v-if="active && accountEpoch!==undefined && !active.path.includes('/typical-scenes.html')"><button type="button" :disabled="memberBusy" @click="memberBase ? resetMember() : fullVisual()">{{ memberBase?'返回轻量预览':'完整精细 3D（会员）' }}</button><p v-if="memberStatus" role="status">{{ memberStatus }}</p></div>
    <iframe v-if="active" ref="frame" :key="frameSource" :src="frameSource" :title="active.label"
      sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>
  </dialog>
</template>

<style scoped>
.knowledge-visual-dialog {
  box-sizing: border-box; width: min(1280px, calc(100% - 32px)); height: min(900px, calc(100% - 32px));
  padding: 16px; color: var(--approved-ink); border: 1px solid var(--approved-line); border-radius: 14px;
}
.knowledge-visual-dialog[open] { display: flex; flex-direction: column; gap: 10px; }
.knowledge-visual-dialog::backdrop { background: rgb(12 33 54 / 55%); }
.knowledge-visual-dialog > header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.knowledge-visual-dialog h3 { margin: 0; }
.knowledge-visual-dialog button{min-height:36px;padding:7px 12px;border:1px solid var(--approved-line,#cbd5e1);border-radius:8px;background:var(--approved-surface,#fff);color:var(--approved-ink,#243247);font:inherit;line-height:1.35;cursor:pointer}
.knowledge-visual-dialog button:hover:not(:disabled),.knowledge-visual-dialog button[aria-pressed="true"]{background:#edf5fa;border-color:#93b4c8}
.knowledge-visual-dialog button:focus-visible{outline:3px solid #195f87;outline-offset:2px}
.knowledge-visual-dialog button:disabled{opacity:.55;cursor:not-allowed}
.knowledge-visual-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.knowledge-visual-dialog iframe { flex: 1 1 auto; min-height: 0; width: 100%; border: 1px solid var(--approved-line); border-radius: 8px; }
</style>
