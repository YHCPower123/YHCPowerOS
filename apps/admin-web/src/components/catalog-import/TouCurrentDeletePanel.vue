<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { deleteTouCurrentExact, previewTouCurrentDelete, type TouCurrentDeletePreview } from "../../api/catalog";

const props = defineProps<{ releaseId: string; month: string; actorId: string;
  areaLabels?: readonly Readonly<{ objectId: string; displayName: string }>[] }>();
const emit = defineEmits<{ deleted: []; cancel: [] }>();
const secret = ref("");
const preview = ref<TouCurrentDeletePreview | null>(null);
const acknowledged = ref(false);
const busy = ref(false);
const error = ref("");

function clear() { secret.value = ""; preview.value = null; acknowledged.value = false; error.value = ""; }
function areaLabel(id: string) {
  const name = props.areaLabels?.find(area => area.objectId === id)?.displayName;
  return name ? `${name}（${id}）` : id;
}
function localTime(value: string | null) {
  return value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未设截止";
}
watch(() => props.releaseId, clear);
onBeforeUnmount(clear);

async function loadPreview() {
  busy.value = true; error.value = ""; preview.value = null; acknowledged.value = false;
  try {
    preview.value = await previewTouCurrentDelete(props.releaseId, props.actorId, secret.value);
    if (preview.value.blocked) secret.value = "";
  }
  catch (cause) { secret.value = ""; error.value = cause instanceof Error ? cause.message : "无法读取删除影响，请先不要删除。"; }
  finally { busy.value = false; }
}

async function confirmDelete() {
  if (!preview.value || preview.value.blocked || !acknowledged.value || busy.value) return;
  busy.value = true; error.value = "";
  try {
    await deleteTouCurrentExact(props.releaseId, preview.value.fingerprint, props.actorId, secret.value);
    clear(); emit("deleted");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "没有删除成功，请重试。";
    secret.value = ""; preview.value = null; acknowledged.value = false;
  } finally { busy.value = false; }
}

function cancel() { clear(); emit("cancel"); }
</script>

<template>
  <section class="tou-delete-panel" aria-label="删除分时时段">
    <div class="tou-delete-heading"><strong>删除 {{ month }} 对应的分时时段</strong><button type="button" data-action="cancel-tou-delete" :disabled="busy" @click="cancel">取消</button></div>
    <p>删除会影响这段时段的所有月份和共用它的区域，请先查看影响。</p>
    <label>删除密码<input data-action="tou-delete-unlock" v-model="secret" type="password" autocomplete="off" maxlength="128" :disabled="busy" @input="preview = null; acknowledged = false" /></label>
    <button type="button" data-action="preview-tou-delete" :disabled="busy || !secret" @click="loadPreview">查看影响</button>
    <p v-if="error" role="alert" class="tou-delete-error">{{ error }}</p>
    <div v-if="preview" class="tou-delete-impact">
      <p><strong>时段所在区域：</strong>{{ areaLabel(preview.sourcePriceAreaObjectId) }}</p>
      <p><strong>删除后没有时段的月份：</strong>北京时间 {{ localTime(preview.validFrom) }} 起，{{ preview.gapValidTo ? `至 ${localTime(preview.gapValidTo)}` : '一直到下一段时段生效' }}。这段时段的所有月份都会删除。</p>
      <p><strong>时段记录：</strong>{{ preview.periodCount }}；<strong>受影响的共用区域：</strong>{{ preview.affectedTargetPriceAreaObjectIds.length }}</p>
      <p><strong>将一并清除的按月停用边界：</strong>{{ preview.monthlyStops.length }} 条。</p>
      <ul v-if="preview.monthlyStops.length"><li v-for="stop in preview.monthlyStops" :key="stop.stopId">北京时间 {{ localTime(stop.validFrom) }} 起已停用；登记时间 {{ localTime(stop.stoppedAt) }}。</li></ul>
      <ul v-if="preview.affectedTargetPriceAreaObjectIds.length"><li v-for="id in preview.affectedTargetPriceAreaObjectIds" :key="id">{{ areaLabel(id) }}</li></ul>
      <p><strong>关联记录：</strong>{{ Object.entries(preview.references).map(([name, count]) => `${name} ${count}`).join("，") || "无" }}</p>
      <p v-if="preview.blocked" role="alert" class="tou-delete-error">还有其他数据在使用这段时段，暂时不能删除。</p>
      <template v-else>
        <label class="tou-delete-ack"><input data-action="ack-tou-delete" v-model="acknowledged" type="checkbox" />我确认删除这段时段，共用它的区域在这些月份也不再有时段。</label>
        <button type="button" data-action="confirm-tou-delete" class="tou-delete-danger" :disabled="busy || !acknowledged" @click="confirmDelete">确认永久删除</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.tou-delete-panel{margin:12px 0;padding:16px;border:1px solid #d4dce7;border-radius:12px;background:#fff;color:#23374e;box-shadow:0 8px 24px rgba(25,48,73,.08)}
.tou-delete-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}
.tou-delete-panel p{margin:9px 0;line-height:1.5}.tou-delete-panel code{overflow-wrap:anywhere}
.tou-delete-panel label{display:block;margin:10px 0}.tou-delete-panel input[type=password]{display:block;width:min(100%,420px);padding:9px;border:1px solid #bac9d9;border-radius:7px}
.tou-delete-panel button{padding:8px 13px;border:1px solid #aac0d4;border-radius:8px;background:#f4f8fc;color:#164a76;cursor:pointer}
.tou-delete-panel button:disabled{cursor:not-allowed;opacity:.55}.tou-delete-impact{margin-top:12px;padding:12px;background:#f7f9fc;border-radius:8px}
.tou-delete-impact ul{margin:4px 0;padding-left:20px}.tou-delete-error{color:#a6262b}.tou-delete-ack{display:flex!important;gap:8px;align-items:flex-start}
.tou-delete-danger{background:#a6262b!important;color:#fff!important;border-color:#a6262b!important;font-weight:700}
</style>
