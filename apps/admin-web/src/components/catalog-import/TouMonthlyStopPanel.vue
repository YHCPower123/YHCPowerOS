<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { previewTouMonthlyStop, stopTouMonthly, type TouMonthlyStopPreview } from "../../api/catalog";

const props = defineProps<{ releaseId: string; month: string; actorId: string;
  areaLabels?: readonly Readonly<{ objectId: string; displayName: string }>[] }>();
const emit = defineEmits<{ stopped: [month: string]; cancel: [] }>();
const effectiveMonth = ref(props.month);
const secret = ref("");
const preview = ref<TouMonthlyStopPreview | null>(null);
const confirmed = ref(false);
const busy = ref(false);
const error = ref("");

function clear() { secret.value = ""; preview.value = null; confirmed.value = false; error.value = ""; }
watch(() => [props.releaseId, props.month], () => { clear(); effectiveMonth.value = props.month; });
watch(effectiveMonth, () => { preview.value = null; confirmed.value = false; });
onBeforeUnmount(clear);
function cancel() { clear(); emit("cancel"); }
function areaLabel(id: string) {
  const name = props.areaLabels?.find(area => area.objectId === id)?.displayName;
  return name ? `${name}（${id}）` : id;
}
async function loadPreview() {
  if (busy.value || !secret.value || !/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth.value)) return;
  busy.value = true; preview.value = null; confirmed.value = false; error.value = "";
  try { preview.value = await previewTouMonthlyStop(props.releaseId, effectiveMonth.value, props.actorId, secret.value); }
  catch (cause) { secret.value = ""; error.value = cause instanceof Error ? cause.message : "停用影响预览失败；请勿停用。"; }
  finally { busy.value = false; }
}

async function stop() {
  if (busy.value || !preview.value || preview.value.blocked || !confirmed.value || !secret.value ||
    preview.value.effectiveMonth !== effectiveMonth.value) return;
  busy.value = true; error.value = "";
  try {
    await stopTouMonthly(props.releaseId, effectiveMonth.value, preview.value.fingerprint, props.actorId, secret.value);
    const month = effectiveMonth.value;
    clear(); emit("stopped", month);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "没有停用成功，请重新读取。";
    secret.value = ""; preview.value = null; confirmed.value = false;
  } finally { busy.value = false; }
}
</script>

<template>
  <section class="tou-stop-panel" aria-label="停用分时时段">
    <div class="heading"><strong>停用分时时段</strong><button type="button" :disabled="busy" @click="cancel">取消</button></div>
    <p>从所选月份起停用，以前的月份不变。共用这份时段的区域会一起停用，需要恢复时请新增一段时段。</p>
    <label>停用生效月<input v-model="effectiveMonth" data-action="tou-stop-month" type="month" :disabled="busy" /></label>
    <label>删除密码<input v-model="secret" data-action="tou-stop-unlock" type="password" autocomplete="off" maxlength="128" :disabled="busy" @input="preview = null; confirmed = false" /></label>
    <button type="button" data-action="preview-tou-stop" :disabled="busy || !secret || !/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth)" @click="loadPreview">查看停用影响</button>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="preview" class="impact">
      <p><strong>时段所在区域：</strong>{{ areaLabel(preview.sourcePriceAreaObjectId) }}</p>
      <p><strong>所选时段：</strong>生效 {{ new Date(preview.targetValidFrom).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) }}，{{ preview.targetValidTo ? `截止 ${new Date(preview.targetValidTo).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}` : '未设截止' }}。</p>
      <p><strong>共同受影响的其他价区：</strong>{{ preview.affectedTargetPriceAreaObjectIds.length }}</p>
      <ul v-if="preview.affectedTargetPriceAreaObjectIds.length"><li v-for="id in preview.affectedTargetPriceAreaObjectIds" :key="id">{{ areaLabel(id) }}</li></ul>
      <p v-if="preview.blocked" role="alert">所选时段在这个月没有使用，或已经停用，请重新选择。</p>
      <template v-else>
        <label class="ack"><input v-model="confirmed" data-action="ack-tou-stop" type="checkbox" :disabled="busy" />我已核对 {{ preview.effectiveMonth }} 起受影响的区域，确认停用。</label>
        <button type="button" data-action="confirm-tou-stop" :disabled="busy || !confirmed || !secret" @click="stop">确认按月停用</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.tou-stop-panel{margin:12px 0;padding:16px;border:1px solid #b9cde0;border-radius:12px;background:#fff;color:#23374e;box-shadow:0 8px 24px rgba(25,48,73,.08)}
.heading{display:flex;justify-content:space-between;align-items:center;gap:12px}
.tou-stop-panel p{line-height:1.5}.tou-stop-panel code{overflow-wrap:anywhere}
.tou-stop-panel label{display:block;margin:10px 0}.tou-stop-panel input[type=month],.tou-stop-panel input[type=password]{display:block;width:min(100%,420px);padding:9px;border:1px solid #bac9d9;border-radius:7px}
.tou-stop-panel button{padding:8px 13px;border:1px solid #aac0d4;border-radius:8px;background:#f4f8fc;color:#164a76;cursor:pointer}.tou-stop-panel button:disabled{cursor:not-allowed;opacity:.55}
.tou-stop-panel .ack{display:flex;gap:8px;align-items:flex-start}.tou-stop-panel [role=alert]{color:#a6262b}
.tou-stop-panel .impact{margin-top:12px;padding:12px;background:#f7f9fc;border-radius:8px}.tou-stop-panel .impact ul{margin:4px 0;padding-left:20px}
</style>
