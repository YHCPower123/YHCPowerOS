<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { deleteGeoBindingCurrentExact, previewGeoBindingCurrentDelete, type GeoBindingCurrentDeletePreview } from "../../api/catalog";

const props = defineProps<{ releaseId: string; actorId: string; expectedRegionId: string; expectedAreaId: string;
  regionLabel: string | null; areaLabel: string | null }>();
const emit = defineEmits<{ deleted: []; cancel: [] }>();
const secret = ref("");
const preview = ref<GeoBindingCurrentDeletePreview | null>(null);
const acknowledged = ref(false);
const busy = ref(false);
const error = ref("");
const panel = ref<HTMLElement | null>(null);
function clear() { secret.value = ""; preview.value = null; acknowledged.value = false; error.value = ""; }
function localTime(value: string | null) { return value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未设截止"; }
watch(() => props.releaseId, clear);
watch(() => props.actorId, clear);
onMounted(() => { if (typeof panel.value?.scrollIntoView === "function") panel.value.scrollIntoView({ block: "center" }); });
onBeforeUnmount(clear);
async function loadPreview() {
  busy.value = true; error.value = ""; preview.value = null; acknowledged.value = false;
  try {
    const result = await previewGeoBindingCurrentDelete(props.releaseId, props.actorId, secret.value);
    if (result.regionObjectId !== props.expectedRegionId || result.priceAreaObjectId !== props.expectedAreaId)
      throw new Error("预览关联身份与所选记录不一致，已阻止删除。");
    preview.value = result;
    if (preview.value.blocked) secret.value = "";
  } catch (cause) { secret.value = ""; error.value = cause instanceof Error ? cause.message : "无法读取删除影响；请勿删除。"; }
  finally { busy.value = false; }
}
async function confirmDelete() {
  if (!preview.value || preview.value.blocked || !acknowledged.value || busy.value) return;
  busy.value = true; error.value = "";
  try {
    await deleteGeoBindingCurrentExact(props.releaseId, preview.value.fingerprint, props.actorId, secret.value);
    clear(); emit("deleted");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "精确删除未完成，请重新预览。";
    secret.value = ""; preview.value = null; acknowledged.value = false;
  } finally { busy.value = false; }
}
function cancel() { clear(); emit("cancel"); }
</script>

<template>
  <section ref="panel" class="geo-delete-panel" aria-label="精确删除实际电价区域关联">
    <div class="geo-delete-heading"><strong>删除正式实际电价区域关联</strong><button type="button" data-action="cancel-geo-delete" :disabled="busy" @click="cancel">取消</button></div>
    <p>目标 Release：<code>{{ releaseId }}</code>。先查看影响，删除该关联的整个正式生效区间；不会回退旧关联。</p>
    <label>本机管理员解锁密钥<input data-action="geo-delete-unlock" v-model="secret" type="password" autocomplete="off" maxlength="128" :disabled="busy" @input="preview = null; acknowledged = false" /></label>
    <button type="button" data-action="preview-geo-delete" :disabled="busy || !secret" @click="loadPreview">查看精确影响</button>
    <p v-if="error" role="alert" class="geo-delete-error">{{ error }}</p>
    <div v-if="preview" class="geo-delete-impact">
      <p><strong>行政区：</strong>{{ regionLabel || '正式名称尚未核实' }} <code>{{ preview.regionObjectId }}</code>；<strong>实际电价区域：</strong>{{ areaLabel || '正式名称尚未核实' }} <code>{{ preview.priceAreaObjectId }}</code>；<strong>覆盖类型：</strong>{{ preview.coverageType }}</p>
      <p><strong>实际缺口范围：</strong>北京时间 {{ localTime(preview.validFrom) }} 起，{{ preview.gapValidTo ? `至 ${localTime(preview.gapValidTo)}` : '持续到后继正式版本生效前（当前未设截止）' }}。原 Release 截止：{{ localTime(preview.validTo) }}。</p>
      <p><strong>后继正式生效：</strong>{{ localTime(preview.nextFormalValidFrom) }}；<strong>同对象其他版本：</strong>{{ preview.otherObjectReleases.length }}</p>
      <ul v-if="preview.otherObjectReleases.length"><li v-for="item in preview.otherObjectReleases" :key="item.releaseId">{{ item.status }} · {{ localTime(item.validFrom) }} · <code>{{ item.releaseId }}</code></li></ul>
      <p><strong>关联记录：</strong>{{ Object.entries(preview.references).map(([name, count]) => `${name} ${count}`).join("，") }}</p>
      <p v-if="preview.blocked" role="alert" class="geo-delete-error">该关联仍有未纳入同一事务的正式引用，暂不可删除；不会留下半删除状态。</p>
      <template v-else>
        <p v-if="!regionLabel || !areaLabel" role="alert" class="geo-delete-error">名称无法从当前版本列表核实；请仅依据上方精确对象 ID 和生效范围确认，不要凭名称判断目标。</p>
        <label class="geo-delete-ack"><input data-action="ack-geo-delete" v-model="acknowledged" type="checkbox" />我已核对上方两个精确对象 ID，并确认删除这条正式关联的整个有效期；该行政区对应月份显示缺失，不回退旧值。</label>
        <button type="button" data-action="confirm-geo-delete" class="geo-delete-danger" :disabled="busy || !acknowledged" @click="confirmDelete">确认永久删除此关联</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.geo-delete-panel{margin:12px 0;padding:16px;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);color:var(--yhc-text)}
.geo-delete-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.geo-delete-panel p{margin:9px 0;line-height:1.5}.geo-delete-panel code{overflow-wrap:anywhere}
.geo-delete-panel label{display:block;margin:10px 0}.geo-delete-panel input[type=password]{display:block;width:min(100%,420px);padding:9px;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.geo-delete-panel button{padding:8px 13px;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-blue-action);cursor:pointer}
.geo-delete-panel button:disabled{cursor:not-allowed;opacity:.55}.geo-delete-impact{margin-top:12px;padding:12px;background:var(--yhc-paper);border-radius:var(--yhc-radius-control)}
.geo-delete-error{color:var(--yhc-danger)}.geo-delete-ack{display:flex!important;gap:8px;align-items:flex-start}.geo-delete-danger{background:var(--yhc-danger)!important;color:#fff!important;border-color:var(--yhc-danger)!important;font-weight:700}
</style>
