<script setup lang="ts">
import {nextTick} from 'vue';
import type {WorkspacePage} from '../../application/couplingTypes';

const props=defineProps<{pages:readonly (readonly [WorkspacePage,string])[];page:WorkspacePage;projectMode?:boolean}>();
const emit=defineEmits<{change:[page:WorkspacePage]}>();

async function move(event:KeyboardEvent){
 const count=props.pages.length,index=props.pages.findIndex(([id])=>id===props.page);
 let next:number;
 if(event.key==='ArrowRight')next=(index+1)%count;
 else if(event.key==='ArrowLeft')next=(index+count-1)%count;
 else if(event.key==='Home')next=0;
 else if(event.key==='End')next=count-1;
 else return;
 const id=props.pages[next]?.[0];
 if(!id)return;
 const nav=(event.currentTarget as HTMLElement).parentElement;
 event.preventDefault();
 emit('change',id);
 await nextTick();
 nav?.querySelector<HTMLElement>(`[data-workspace-page="${id}"]`)?.focus();
}
</script>
<template>
 <div class="workspace-navigation" :class="{'project-navigation':projectMode}" data-workspace-navigation>
  <nav class="workspace-page-tabs" role="tablist" aria-label="测算业务流程">
   <button v-for="[id,label] in pages" :id="'workspace-tab-'+id" :key="id" type="button" role="tab" :data-workspace-page="id" :tabindex="page===id?0:-1" :aria-selected="page===id" :aria-controls="'workspace-panel-'+id" @click="emit('change',id)" @keydown="move">{{label}}</button>
  </nav>
  <slot/>
 </div>
</template>
<style scoped>
.workspace-navigation{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.workspace-page-tabs{display:flex;gap:0;flex-wrap:wrap;padding:.5rem 0 1rem;flex-shrink:0}
.workspace-page-tabs button{font:inherit;font-size:calc(var(--desktop-font-body) + 2px);font-weight:700;color:#133f60;min-height:2.75rem;padding:.7rem 1rem;border:0;border-radius:0;background:var(--yhc-surface-tint,#e8f2fa);cursor:pointer}
.workspace-page-tabs button[aria-selected=true]{background:var(--yhc-surface,#fff);color:#103b5b;box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}
.workspace-page-tabs button:first-child{border-top-left-radius:.6rem}
.workspace-page-tabs button:last-child{border-top-right-radius:.6rem}
.workspace-page-tabs button:focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
.project-navigation{position:sticky;top:0;z-index:20;background:var(--approved-paper,#f6f9fc);padding:.35rem 0 .6rem;margin-bottom:.75rem;box-shadow:0 1px 0 var(--yhc-line,#dce6ee)}
.project-navigation .workspace-page-tabs{padding:0}
@media(max-width:45rem){.workspace-page-tabs{flex-shrink:1}.workspace-page-tabs button{flex:1 1 40%}}
</style>
