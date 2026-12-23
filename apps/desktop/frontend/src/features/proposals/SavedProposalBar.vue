<script setup lang="ts">
import { ref } from "vue";
import { capacitySummary, proposalBasisLabel, proposalIrr, proposalName, proposalPayback, type ProposalSummary } from "./proposalModels";
defineProps<{items:readonly ProposalSummary[];listState?:'LOADING'|'READY'|'FAILED';archiveAvailable?:boolean;offerCreation?:boolean}>();
const emit=defineEmits<{open:[proposalId:string];archive:[];create:[]}>();
const dialog=ref<HTMLDialogElement|null>(null);
function choose(id:string){dialog.value?.close();emit("open",id);}
</script>

<template>
  <div class="saved-proposals" data-saved-proposals>
    <button v-if="archiveAvailable" type="button" data-open-saved-calculation @click="emit('archive')">查看测算归档</button>
    <b>已保存的方案</b>
    <span v-if="listState==='LOADING'&&!items.length" class="empty" role="status">正在读取已保存方案…</span>
    <span v-else-if="listState==='FAILED'" class="empty" role="status">已保存方案读取失败</span>
    <span v-else-if="!items.length" class="empty">尚未生成方案</span>
    <button v-for="item in items.slice(0,2)" :key="item.proposalId" class="scheme" type="button" @click="choose(item.proposalId)">
      {{proposalName(item)}}（{{capacitySummary(item)}}）
    </button>
    <button v-if="items.length" class="more" type="button" @click="dialog?.showModal()">更多方案</button>
    <button v-else-if="offerCreation&&listState==='READY'" class="more" type="button" data-go-to-proposal @click="emit('create')">前往方案输出</button>
    <dialog ref="dialog" aria-label="更多方案">
      <header><h3>更多方案</h3><button type="button" @click="dialog?.close()">关闭</button></header>
      <div class="list"><table><thead><tr><th>方案</th><th>装机容量</th><th>IRR</th><th>回收期</th><th>算法</th></tr></thead>
        <tbody><tr v-for="item in items" :key="item.proposalId"><td><button type="button" @click="choose(item.proposalId)">{{proposalName(item)}}</button></td>
          <td>{{capacitySummary(item)}}</td><td>{{proposalIrr(item)}}</td><td>{{proposalPayback(item)}}</td><td>{{proposalBasisLabel(item.basis)}}</td></tr></tbody>
      </table></div>
    </dialog>
  </div>
</template>

<style scoped>
.saved-proposals{display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;width:100%;margin-top:.6rem;font-size:var(--desktop-font-small)}
.empty{color:var(--approved-muted)}.more{margin-left:auto}.scheme{max-width:min(30rem,100%);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{border:1px solid var(--approved-line,#dce6ee);background:#fff;color:#155b93;padding:.32rem .55rem;border-radius:.45rem;font:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}
dialog{color:var(--approved-text,#16364b);width:min(50rem,calc(100vw - 3rem));max-height:75vh;border:1px solid var(--approved-line,#dce6ee);border-radius:1rem;padding:1rem}dialog::backdrop{background:#11283b80}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem}h3{margin:0}.list{overflow:auto;margin-top:.7rem}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.55rem;border-bottom:1px solid var(--approved-line,#dce6ee)}
</style>
