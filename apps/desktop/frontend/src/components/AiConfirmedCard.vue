<script lang="ts">
import {defineComponent,h,type PropType,type VNode} from 'vue';
import {validConfirmation,type ConfirmationSnapshot,type ConfirmationNode} from '../application/aiConfirmationPresentation';
export default defineComponent({
 props:{snapshot:{type:Object as PropType<ConfirmationSnapshot>,required:true},viewChange:{type:Boolean,default:false},disabled:{type:Boolean,default:false}},
 emits:['viewChange'],
 setup(props,{emit}){
  const render=(n:string|ConfirmationNode):VNode|string=>typeof n==='string'?n:h(n.tag,{class:n.className},n.children.map(render));
  return()=>validConfirmation(props.snapshot)?h('section',{class:'confirmed-information-card','aria-label':'已确认的信息', 'data-confirmed-card':props.snapshot.id},[
   h('header',{class:'confirmation-heading'},[h('p',{class:'confirmation-status'},'已确认'),...(props.viewChange?[h('button',{type:'button','data-view-modification':'',disabled:props.disabled,onClick:()=>{if(!props.disabled)emit('viewChange');}},'查看修改')]:[])]),...props.snapshot.nodes.map(render),
  ]):null;
 },
});
</script>
<style scoped>
.confirmed-information-card{border:1px solid var(--approved-line);border-radius:12px;padding:14px 16px;background:var(--product-white,white);overflow-wrap:anywhere}
.confirmation-status{color:var(--approved-blue);font-size:var(--desktop-font-caption);margin:0 0 8px}
.confirmed-information-card :deep(h2){margin:0 0 8px;font-size:var(--desktop-font-section)}
.confirmed-information-card :deep(h3){font-size:1em;margin:10px 0 6px}
.confirmed-information-card :deep(dl){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:8px;margin:0}
.confirmed-information-card :deep(dl>div){padding:7px 9px;border-radius:6px;background:var(--yhc-surface-tint,#eff5f9)}
.confirmed-information-card :deep(dt){font-size:var(--desktop-font-caption);color:var(--yhc-text-muted)}
.confirmed-information-card :deep(dd){margin:2px 0 0;font-weight:600}
.confirmed-information-card :deep(table){border-collapse:collapse;max-width:100%}
.confirmed-information-card :deep(th),.confirmed-information-card :deep(td){border:1px solid var(--approved-line);padding:6px}
.confirmed-information-card :deep(.table-scroll){max-width:100%;overflow:auto}
.confirmed-information-card :deep(.project-ai-card){border:0;padding:0}
.confirmed-information-card :deep(.confirmed-field){display:flex;flex-direction:column;gap:4px;margin-block:8px;color:var(--yhc-text-muted)}
.confirmed-information-card :deep(.confirmed-field>strong){color:var(--approved-ink)}
.confirmed-information-card :deep(.zip-project-fields){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:10px}
.confirmed-information-card :deep(.confirmed-meter-label){display:inline-block;padding:5px 9px;margin:3px;border:1px solid var(--approved-line);border-radius:7px}
.confirmation-heading{display:flex;align-items:start;justify-content:space-between;gap:12px}.confirmation-heading button{font:inherit;min-height:36px;border:1px solid var(--approved-line);border-radius:7px;padding:5px 12px;background:var(--approved-blue,#155b93);color:#fff;cursor:pointer}.confirmation-heading button:disabled{opacity:.55;cursor:default}.confirmation-heading button:focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
</style>
