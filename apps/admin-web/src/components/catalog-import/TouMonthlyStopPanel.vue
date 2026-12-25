<script setup lang="ts">
import { onMounted, ref } from "vue";
import { fetchTouSharedAreas, restoreCatalogRecord, stopCatalogRecord, stopErrorText } from "../../api/catalog";

const props = defineProps<{ releaseId: string; stoppedFrom: string | null; actorId: string;
  areaLabels?: readonly Readonly<{ objectId: string; displayName: string }>[] }>();
const emit = defineEmits<{ changed: [stoppedFrom: string | null]; cancel: [] }>();
const effectiveMonth = ref("");
const shared = ref<readonly string[] | null>(null);
const busy = ref(false);
const error = ref("");
const areaLabel = (id: string) => props.areaLabels?.find(area => area.objectId === id)?.displayName ?? "其他区域";

onMounted(async () => {
  try { shared.value = await fetchTouSharedAreas(props.releaseId, props.actorId); }
  catch { error.value = "共用区域没有读到，请关闭后重试。"; }
});
async function confirm() {
  const month = props.stoppedFrom ? null : effectiveMonth.value;
  if (busy.value || !shared.value || month === "") return;
  busy.value = true; error.value = "";
  try {
    if (month) await stopCatalogRecord("tou-plans", props.releaseId, month, props.actorId);
    else await restoreCatalogRecord("tou-plans", props.releaseId, props.actorId);
    emit("changed", month);
  } catch (cause) { error.value = stopErrorText(cause, props.stoppedFrom ? "没有恢复成功，请刷新后重试。" : "没有停用成功，请刷新后重试。"); }
  finally { busy.value = false; }
}
</script>

<template>
  <section class="tou-stop-panel" :aria-label="stoppedFrom ? '恢复分时时段' : '停用分时时段'">
    <div class="heading"><strong>{{ stoppedFrom ? "恢复分时时段" : "停用分时时段" }}</strong><button type="button" :disabled="busy" @click="emit('cancel')">取消</button></div>
    <p v-if="stoppedFrom">这份时段从 {{ stoppedFrom }} 起停用。恢复后，新的测算会重新使用它，已保存的项目不变。</p>
    <template v-else>
      <p>从所选月份起停用，以前的月份和已保存的项目不变，停用后可以恢复。</p>
      <label>从哪个月开始停用<input v-model="effectiveMonth" data-action="tou-stop-month" type="month" :disabled="busy" /></label>
    </template>
    <p v-if="shared?.length" data-tou-shared>以下区域共用这份时段，会一起{{ stoppedFrom ? "恢复" : "停用" }}：{{ shared.map(areaLabel).join("、") }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <button type="button" data-action="confirm-tou-stop" :disabled="busy || !shared || (!stoppedFrom && !effectiveMonth)" @click="confirm">{{ busy ? "正在处理…" : stoppedFrom ? "确认恢复" : "确认停用" }}</button>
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
