<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { listCatalogImportRegions, type CatalogRegion } from "../../api/catalogImport";
import type { PriceAreaAdministrativeSelection } from "../../api/catalog";
import RegionFilter from "../filters/RegionFilter.vue";

type ExternalSelection = Readonly<{ requestId: number; provinceCode: string; cityObjectId?:string; cityName?: string; cityNames?: readonly string[] }>;
const props = withDefaults(defineProps<{ actorId: string; countryCode?: string; countries?: readonly Readonly<{ countryCode: string; displayName: string }>[]; countryDisabled?: boolean; provinceRow?: boolean; provinces?: readonly CatalogRegion[]; formalRegions?: readonly CatalogRegion[] | undefined; externalSelection?: ExternalSelection | null; disabled?: boolean;
  /** Reads a province's cities and counties when that province is first opened. */
  loadRegions?: ((parentRegionCode: string, provinceRegionCode: string) => Promise<readonly CatalogRegion[]>) | undefined }>(), { provinceRow: true });
const emit = defineEmits<{ country: [countryCode: string]; change: [regionCode: string | undefined, provinceCode: string | undefined, administrativeSelection: PriceAreaAdministrativeSelection | null, origin?: "external"] }>();
const provinces = ref<readonly CatalogRegion[]>([]);
const cities = ref<readonly CatalogRegion[]>([]);
const districts = ref<readonly CatalogRegion[]>([]);
const province = ref(""); const city = ref(""); const district = ref("");
const linkedCityNames = ref<readonly string[]>([]);
const error = ref("");
const loadingRegions = ref(false);
let operationToken = 0;
let latestExternalRequestId = -1;
const options = (rows: readonly CatalogRegion[]) => rows.map(row => ({ value: row.regionCode, label: row.displayName }));
async function load(parent: string) {
  if (!props.formalRegions) return await listCatalogImportRegions(parent, props.actorId);
  const known = props.formalRegions.filter(item => item.parentRegionCode === parent);
  return known.length || !props.loadRegions ? known : await props.loadRegions(parent, province.value);
}
/** A failed read must leave a visible reason, not an empty city list. */
async function loadChildren(parent: string, token: number): Promise<readonly CatalogRegion[] | null> {
  loadingRegions.value = true; error.value = "";
  try { const result = await load(parent); return token === operationToken ? result : null; }
  catch (value) { if (token === operationToken) error.value = value instanceof Error ? value.message : "行政区加载失败"; return null; }
  finally { if (token === operationToken) loadingRegions.value = false; }
}
function administrativeSelection(): PriceAreaAdministrativeSelection | null {
  const selectedProvince = provinces.value.find(item => item.regionCode === province.value);
  if (props.formalRegions && selectedProvince?.objectId && !city.value)
    return { provinceObjectId: selectedProvince.objectId, cityObjectId: null, countyObjectId: null };
  const selectedCity = cities.value.find(item => item.regionCode === city.value);
  if (!selectedCity?.objectId || !selectedCity.parentObjectId) return null;
  const selectedCounty = districts.value.find(item => item.regionCode === district.value);
  if (district.value && (!selectedCounty?.objectId || selectedCounty.parentObjectId !== selectedCity.objectId)) return null;
  return { provinceObjectId: selectedCity.parentObjectId, cityObjectId: selectedCity.objectId, countyObjectId: selectedCounty?.objectId ?? null, cityName: selectedCity.displayName };
}
async function chooseProvince() { const token=++operationToken;const selected=province.value;linkedCityNames.value=[];city.value="";district.value="";cities.value=[];districts.value=[];emit("change",selected||undefined,selected||undefined,administrativeSelection());if(selected){const result=await loadChildren(selected,token);if(result&&province.value===selected)cities.value=result;} }
async function chooseCity() { const token=++operationToken;const selected=city.value;const selectedProvince=province.value;linkedCityNames.value=[];district.value="";districts.value=[];emit("change",selected||selectedProvince||undefined,selectedProvince||undefined,administrativeSelection());if(selected){const result=await loadChildren(selected,token);if(result&&province.value===selectedProvince&&city.value===selected)districts.value=result;} }
function chooseDistrict() { ++operationToken;linkedCityNames.value=[];emit("change",district.value||city.value||province.value||undefined,province.value||undefined,administrativeSelection()); }
async function applyExternal(selection: ExternalSelection | null | undefined) {
  if (!selection) return;
  if (selection.requestId < latestExternalRequestId) return;
  latestExternalRequestId = selection.requestId;
  const token = ++operationToken;
  province.value = selection.provinceCode;
  linkedCityNames.value = []; city.value = ""; district.value = ""; cities.value = []; districts.value = [];
  if (!selection.provinceCode) { emit("change", undefined, undefined, null, "external"); return; }
  const result = await loadChildren(selection.provinceCode, token);
  if (!result || selection.requestId !== latestExternalRequestId) return;
  cities.value = result;
  if (selection.cityNames?.length) {
    const available = new Set(cities.value.map(item => item.displayName));
    linkedCityNames.value = selection.cityNames.filter(name => available.has(name));
    emit("change", province.value, province.value, null, "external");
    return;
  }
  if (selection.cityObjectId) {
    const target = cities.value.find(item => item.objectId === selection.cityObjectId);
    if (!target) { error.value='所选城市不在当前省份中，请重新选择。'; return; }
    city.value=target.regionCode;
  } else if (selection.cityName) city.value = cities.value.find(item => item.displayName === selection.cityName)?.regionCode ?? "";
  emit("change", city.value || province.value, province.value, administrativeSelection(), "external");
  if(city.value){const result=await loadChildren(city.value,token);if(result)districts.value=result;}
}
watch(() => props.externalSelection, value => { void applyExternal(value); });
watch(() => props.provinces, value => { if (value) provinces.value = value; }, { immediate: true });
watch(() => props.countryCode, async (countryCode, previous) => {
  if (!countryCode || countryCode === previous) return;
  const token = ++operationToken;
  province.value = ""; city.value = ""; district.value = "";
  provinces.value = []; cities.value = []; districts.value = []; linkedCityNames.value = [];
  emit("change", undefined, undefined, null);
  if (!props.provinces) {
    try { const result = await load(countryCode); if (token === operationToken) provinces.value = result; }
    catch (value) { if (token === operationToken) error.value = value instanceof Error ? value.message : "行政区加载失败"; }
  }
});
onMounted(async()=>{ try { if (!props.provinces) provinces.value=await load(props.countryCode ?? "CN"); await applyExternal(props.externalSelection); } catch (value) { error.value=value instanceof Error?value.message:"行政区加载失败"; } });
</script>
<template>
  <RegionFilter :countries="countries ?? []" :country="countryCode ?? 'CN'" :country-disabled="countryDisabled" :provinces="options(provinces)" :province="province" :cities="options(cities)" :city="city"
    :city-placeholder="linkedCityNames.length ? `待选择（关联城市 ${linkedCityNames.length}）` : loadingRegions && !cities.length ? '正在加载…' : '待选择'"
    :counties="options(districts)" :county="district" :province-row="provinceRow" :disabled="disabled" :error="error"
    @country="emit('country', $event)" @province="province = $event; chooseProvince()" @city="city = $event; chooseCity()" @county="district = $event; chooseDistrict()">
    <slot />
  </RegionFilter>
</template>
