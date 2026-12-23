<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';
import ProposalOutputPage from '../features/proposals/ProposalOutputPage.vue';
import {proposalPort,type OpenProposal} from '../features/proposals/proposalModels';
import type {ProjectResultReference} from '../application/projectResultHistory';
const props=defineProps<{reference:ProjectResultReference;accountId?:string|null|undefined;contextKey?:string|undefined}>();
const emit=defineEmits<{close:[]}>();
const opened=shallowRef<OpenProposal|null>(null),failure=ref(''),reading=ref(false);
const output=ref<InstanceType<typeof ProposalOutputPage>|null>(null);
const preview=computed(()=>output.value?.assistantH5State()??null);
let ticket=0,alive=true;
watch([()=>props.reference,()=>props.contextKey],async([reference])=>{
 const request=++ticket;opened.value=null;failure.value='';reading.value=true;
 try{
  const saved=await proposalPort.read(reference.workspaceId,reference.proposalId);
  if(!alive||request!==ticket)return;
  if(saved.archive.projectId!==reference.workspaceId||saved.archive.projectVersionId!==reference.projectVersionId||
   saved.proposal.proposalId!==reference.proposalId||saved.proposal.projectVersionId!==reference.projectVersionId||
   saved.proposal.archiveSha256!==reference.archiveSha256||saved.archiveSha256!==reference.archiveSha256||
   saved.proposal.draftRevision!==reference.draftRevision||saved.proposal.basis!=='INVESTOR')throw Error('SAVED_PROPOSAL_MISMATCH');
  opened.value=saved;
 }catch{if(alive&&request===ticket)failure.value='这份历史方案暂时无法打开。当前项目和已保存结果保持不变。';}
 finally{if(alive&&request===ticket)reading.value=false;}
},{immediate:true});
onBeforeUnmount(()=>{alive=false;ticket++;});
</script>
<template>
 <WorkspacePreviewDialog :open="true" title="项目 H5 方案" @request-close="emit('close')">
  <p v-if="failure" role="alert">{{failure}}</p>
  <p v-else-if="reading || preview?.busy">正在读取已保存方案…</p>
  <p v-else-if="preview?.error" role="alert">{{preview.error}}</p>
  <p v-else-if="opened && !preview?.html" role="alert">这份历史方案尚未能显示，请从项目方案中查看。</p>
  <iframe v-if="!failure && preview?.html" class="saved-proposal-frame" title="历史项目 H5 方案预览" :srcdoc="preview.html" sandbox="allow-scripts" />
  <ProposalOutputPage v-if="opened" v-show="false" ref="output" :project-id="reference.workspaceId"
   :country-code="opened.archive.content.countryCode" :project-name="opened.archive.content.projectName" :context-key="contextKey??''" :account-id="accountId??null"
   :draft-months="[]" :candidate="null" :opened="opened" :history="true" :pending="false" basis="INVESTOR"
   :assistant-h5="true" :assistant-complete="true" :back-to-draft="()=>{}" />
 </WorkspacePreviewDialog>
</template>
<style scoped>.saved-proposal-frame{display:block;width:100%;height:64vh;border:0;background:#fff}</style>
