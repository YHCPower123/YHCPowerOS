<script setup lang="ts">
import {meterLabel,type MeterScope} from '../../application/projectMeterTotals';
withDefaults(defineProps<{points:readonly MeterScope[];scope:string;busy:boolean;canManage?:boolean}>(),{canManage:true});
const emit=defineEmits<{select:[scope:string];manage:[]}>();
</script>
<template>
 <div class="meter-bar" data-project-meter-bar aria-label="计量点">
  <strong>{{points.length}}个计量点：</strong>
  <button v-if="points.length>1" type="button" :aria-pressed="scope==='TOTAL'" :disabled="busy" @click="emit('select','TOTAL')">计量点合计</button>
  <button v-for="point in points" :key="point.workspaceId" type="button" :aria-pressed="scope===point.workspaceId" :disabled="busy" @click="emit('select',point.workspaceId)">{{meterLabel(point)}}</button>
  <button v-if="canManage" class="manage-meter" type="button" aria-haspopup="dialog" :disabled="busy" @click="emit('manage')">计量点管理</button>
 </div>
</template>
<style scoped>
.meter-bar{display:flex;align-items:center;flex-wrap:wrap;gap:.42rem;margin-block:.6rem 0;color:var(--yhc-text,#17394f);font-size:var(--desktop-font-small,.85rem)}
.meter-bar button{border:1px solid var(--yhc-line,#dce6ee);border-radius:.4rem;background:var(--yhc-surface,#fff);color:var(--yhc-blue-action,#176197);font:inherit;padding:.32rem .55rem;min-height:1.85rem;cursor:pointer}
.meter-bar button[aria-pressed=true]{font-weight:700;background:var(--yhc-surface-tint,#e8f2fa);border-color:var(--yhc-blue-action,#176197)}
.meter-bar button:disabled{cursor:default;opacity:.6}
.meter-bar button:focus-visible{outline:2px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
.manage-meter{margin-left:auto}
</style>
