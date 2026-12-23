<script setup lang="ts">
import { computed, ref, watch } from "vue";

import type { CatalogRecord } from "../../api/catalog";
import type { CatalogRegionGroup } from "../../api/catalogImport";

export type RegionGroupDraftInput = Readonly<{
  groupCode: string;
  displayName: string;
  provinceCode: string;
  cityReleaseIds: readonly string[];
}>;

const props = defineProps<{ groups: readonly CatalogRegionGroup[]; records: readonly CatalogRecord[]; disabled: boolean }>();
const emit = defineEmits<{ save: [input: RegionGroupDraftInput] }>();

const selectedKey = ref("");
const groupCode = ref("");
const displayName = ref("");
const provinceCode = ref("");
const cityReleaseIds = ref<string[]>([]);

const adminRegions = computed(() => props.records.filter(record => record.release.categoryCode === "ADMIN_REGION" && record.release.status === "PUBLISHED"));
const provinces = computed(() => adminRegions.value
  .filter(record => record.data.level === "PROVINCE")
  .map(record => ({ code: String(record.data.regionCode ?? "").match(/(\d{2})$/)?.[1] ?? "", name: String(record.data.displayName ?? "") }))
  .filter(item => item.code)
  .sort((left, right) => left.name.localeCompare(right.name, "zh-CN")));
const cities = computed(() => adminRegions.value
  .filter(record => record.data.level === "CITY" && String(record.data.regionCode ?? "").startsWith(`CN_C_${provinceCode.value}`))
  .map(record => ({ releaseId: String(record.release.releaseId), regionCode: String(record.data.regionCode), displayName: String(record.data.displayName) }))
  .sort((left, right) => left.regionCode.localeCompare(right.regionCode)));
const groupChoices = computed(() => {
  const result = new Map(props.groups.map(group => [group.groupCode, group]));
  const cityByRelease = new Map(adminRegions.value.map(record => [String(record.release.releaseId), { code: String(record.data.regionCode), name: String(record.data.displayName) }]));
  const grids = props.records.filter(record => record.release.categoryCode === "GRID_AREA" && String(record.data.gridAreaCode ?? "").startsWith("CN_RG_"));
  for (const grid of grids) {
    const groupCode = String(grid.data.gridAreaCode);
    const current = grids.filter(candidate => candidate.data.gridAreaCode === groupCode).sort((left, right) => Number(right.release.version ?? 0) - Number(left.release.version ?? 0))[0];
    if (current !== grid) continue;
    const province = groupCode.match(/^CN_RG_(\d{2})_/)?.[1] ?? "";
    const linked = props.records
      .filter(record => record.release.categoryCode === "REGION_GRID_BINDING" && record.data.gridAreaReleaseId === current.release.releaseId)
      .map(record => cityByRelease.get(String(record.data.regionReleaseId)))
      .filter((item): item is { code: string; name: string } => Boolean(item));
    result.set(groupCode, { groupCode, displayName: String(grid.data.displayName), aliases: [], provinceCode: province, provinceRegionCode: `CN_P_${province}`, cityRegionCodes: linked.map(item => item.code), cityNames: linked.map(item => item.name), mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" });
  }
  return [...result.values()];
});

function selectGroup(key: string) {
  selectedKey.value = key;
  const group = groupChoices.value.find(item => item.groupCode === key);
  if (!group) return;
  groupCode.value = group.groupCode;
  displayName.value = group.displayName;
  provinceCode.value = group.provinceCode;
  const selectedCodes = new Set(group.cityRegionCodes);
  cityReleaseIds.value = adminRegions.value
    .filter(record => selectedCodes.has(String(record.data.regionCode)))
    .map(record => String(record.release.releaseId));
}

function startNew() {
  selectedKey.value = "";
  groupCode.value = "";
  displayName.value = "";
  provinceCode.value = provinces.value[0]?.code ?? "";
  cityReleaseIds.value = [];
}
function changeProvince() { cityReleaseIds.value = []; }

function save() {
  emit("save", { groupCode: groupCode.value.trim(), displayName: displayName.value.trim(), provinceCode: provinceCode.value, cityReleaseIds: [...cityReleaseIds.value] });
}

watch([() => props.groups, () => props.records], () => {
  if (!selectedKey.value && groupChoices.value[0]) selectGroup(groupChoices.value[0].groupCode);
  else if (selectedKey.value) selectGroup(selectedKey.value);
  else if (!provinceCode.value && provinces.value[0]) provinceCode.value = provinces.value[0].code;
}, { immediate: true, deep: true });
</script>

<template>
  <section class="region-group-manager" data-region-group-manager>
    <header>
      <div><p class="eyebrow">REGION COMBINATION</p><h3>区域组合与关联城市</h3><p>附加区域组合，不改变省—市—区县行政层级；保存后形成电网区域与城市关联草稿。</p></div>
      <button type="button" data-new-region-group @click="startNew">新增区域组合</button>
    </header>
    <nav v-if="groupChoices.length" class="group-tabs" aria-label="已有区域组合">
      <button v-for="group in groupChoices" :key="group.groupCode" type="button" :aria-pressed="selectedKey === group.groupCode" @click="selectGroup(group.groupCode)">{{ group.displayName }}</button>
    </nav>
    <form @submit.prevent="save">
      <label>所属省份<select v-model="provinceCode" data-region-group-province required @change="changeProvince"><option v-for="province in provinces" :key="province.code" :value="province.code">{{ province.name }}</option></select></label>
      <label>区域组合代码<input v-model.trim="groupCode" data-region-group-code required placeholder="例如 CN_RG_13_SOUTH" /></label>
      <label>区域组合名称<input v-model.trim="displayName" data-region-group-name required placeholder="例如 河北南部" /></label>
      <fieldset class="city-options"><legend>关联城市（{{ cityReleaseIds.length }}）</legend><p v-if="!cities.length">请先读取正式行政区版本。</p><label v-for="city in cities" :key="city.releaseId" data-city-option><input v-model="cityReleaseIds" type="checkbox" :value="city.releaseId" />{{ city.displayName }}</label></fieldset>
      <button class="save" :disabled="disabled || !groupCode || !displayName || !provinceCode" type="submit">保存区域组合草稿</button>
    </form>
  </section>
</template>

<style scoped>
.region-group-manager{margin:1rem 0;padding:var(--yhc-density-panel-padding);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);box-shadow:var(--yhc-shadow-card)}header{display:flex;justify-content:space-between;gap:1rem;align-items:start}h3{margin:.15rem 0 .25rem;font-size:1rem}header p{margin:0;color:var(--yhc-text-muted);font-size:var(--yhc-density-body-font)}.eyebrow{color:var(--yhc-blue-700);font:750 .65rem/1 var(--yhc-font-mono);letter-spacing:.08em}.group-tabs{display:flex;gap:.35rem;flex-wrap:wrap;margin:.65rem 0;padding-bottom:.65rem;border-bottom:1px solid var(--yhc-line)}.region-group-manager button{min-height:var(--yhc-density-control-height);padding:.25rem .65rem;color:var(--yhc-blue-action);font-size:var(--yhc-density-body-font);cursor:pointer;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}.region-group-manager button[aria-pressed="true"],.region-group-manager button.save{color:#fff;background:var(--yhc-blue-700);border-color:var(--yhc-blue-700)}form{display:grid;grid-template-columns:minmax(9rem,.7fr) minmax(12rem,1fr) minmax(12rem,1fr);gap:.6rem;align-items:end}form>label{display:grid;gap:.25rem;color:#354b64;font-size:var(--yhc-density-caption-font);font-weight:700}.region-group-manager input,.region-group-manager select{min-height:var(--yhc-density-control-height);padding:.25rem .5rem;color:var(--yhc-text);font-size:var(--yhc-density-body-font);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}.city-options{grid-column:1/-1;display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;margin:0;padding:.5rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control)}.city-options legend{padding:0 .25rem;color:#354b64;font-size:var(--yhc-density-caption-font);font-weight:700}.city-options label{display:flex;gap:.3rem;align-items:center;padding:.2rem .45rem;white-space:nowrap;background:var(--yhc-paper);border:1px solid var(--yhc-line);border-radius:999px;font-size:var(--yhc-density-caption-font)}.city-options input{min-height:0}.city-options p{margin:0;color:var(--yhc-text-muted)}button.save{justify-self:start}.save:disabled{cursor:not-allowed;opacity:.5}@media(max-width:55rem){header{display:block}header>button{margin-top:.5rem}form{grid-template-columns:1fr}.city-options{grid-column:1}}
</style>
