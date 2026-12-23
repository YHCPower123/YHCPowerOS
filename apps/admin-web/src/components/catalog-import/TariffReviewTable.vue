<script setup lang="ts">
import { ref } from "vue";

const props = withDefaults(defineProps<{ rows: readonly Record<string, unknown>[]; editable: boolean; priceAreas?: readonly Readonly<{ objectId: string; label: string }>[] }>(), { priceAreas: () => [] });
const emit = defineEmits<{ change: [rows: Record<string, unknown>[]]; "validity-change": [valid: boolean] }>();
const tiers = [["sharp", "尖"], ["peak", "峰"], ["flat", "平"], ["valley", "谷"], ["deepValley", "深谷"]] as const;
const dimensions = [["billingPeriod", "账期"], ["city", "城市"], ["gridZone", "电网区域"], ["userCategory", "用电分类"], ["userType", "用户类型"], ["voltageLevel", "电压等级"], ["billingMode", "计价方式"], ["capacityBand", "容量档位"]] as const;
const metadata = [["priceComponent", "电价组成说明"], ["dataStatus", "数据状态"], ["sourceLevel", "来源级别"], ["sourceName", "来源名称"], ["sourceUrl", "来源链接"], ["publishDate", "发布日期"], ["collectDate", "采集日期"]] as const;
function text(value: unknown) { return value == null ? "" : String(value); }
function price(row: Record<string, unknown>, tier: string) { return text((row.pricesCnyPerKwh as Record<string, unknown> | undefined)?.[tier]); }
function changed(index: number, patch: Record<string, unknown>) { emit("change", props.rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : { ...row })); }
function setText(index: number, key: string, value: string) { changed(index, { [key]: value.trim() === "" ? null : value }); }
function setPrice(index: number, tier: string, value: string) { const row = props.rows[index]!; changed(index, { pricesCnyPerKwh: { ...(row.pricesCnyPerKwh as Record<string, unknown>), [tier]: value.trim() === "" ? null : value } }); }
function componentText(row: Record<string, unknown>) { return Object.entries((row.componentsCnyPerKwh as Record<string, unknown> | undefined) ?? {}).map(([key, value]) => `${key}=${value ?? ""}`).join("\n"); }
const componentErrors = ref<Record<number, string>>({});
function setComponents(index: number, value: string) {
  const components: Record<string, string | null> = {};
  let validationError = "";
  for (const [lineIndex, line] of value.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const separator = line.indexOf("=");
    const key = separator < 0 ? "" : line.slice(0, separator).trim();
    if (separator < 1 || !key) { validationError = `第 ${lineIndex + 1} 行应使用“项目=电价”格式`; break; }
    if (key in components) { validationError = `第 ${lineIndex + 1} 行存在重复项目“${key}”`; break; }
    const price = line.slice(separator + 1).trim();
    components[key] = price || null;
  }
  const nextErrors = { ...componentErrors.value };
  if (validationError) nextErrors[index] = validationError;
  else delete nextErrors[index];
  componentErrors.value = nextErrors;
  emit("validity-change", Object.keys(nextErrors).length === 0);
  if (!validationError) changed(index, { componentsCnyPerKwh: components });
}
</script>
<template>
  <section class="tariff-dimension-editor" data-density="compact" aria-label="电价维度编辑">
    <header><h3>电价维度明细</h3><p>没有的价格请留空。价格默认含税。</p></header>
    <div class="tariff-table"><table>
      <thead><tr><th>实际电价区域</th><th v-for="[,label] in dimensions" :key="label">{{ label }}</th><th v-for="[,label] in tiers" :key="label">{{ label }}价</th><th>容量价</th><th>需量价</th><th>价格组成</th><th>含税</th><th v-for="[,label] in metadata" :key="label">{{ label }}</th></tr></thead>
      <tbody><tr v-for="(row,index) in rows" :key="`${String(row.rowKey??'row')}-${String(row.__draftIndex??index)}`">
        <td><select data-tariff-row-price-area :aria-label="`第${index + 1}行实际电价区域`" :disabled="!editable" :value="text(row.priceAreaObjectId)" @change="setText(index,'priceAreaObjectId',($event.target as HTMLSelectElement).value)"><option value="">保持原区域</option><option v-if="row.priceAreaObjectId && !priceAreas.some(area => area.objectId === row.priceAreaObjectId)" :value="text(row.priceAreaObjectId)">当前指定区域 · {{ row.priceAreaObjectId }}</option><option v-for="area in priceAreas" :key="area.objectId" :value="area.objectId">{{ area.label }}</option></select></td>
        <td v-for="[key,label] in dimensions" :key="key"><input :aria-label="label" :value="text(row[key])" :readonly="!editable" placeholder="未提供" @change="setText(index,key,($event.target as HTMLInputElement).value)"/></td>
        <td v-for="[tier,label] in tiers" :key="tier"><input :aria-label="`${label}价`" :value="price(row,tier)" :readonly="!editable" inputmode="decimal" placeholder="未提供" @change="setPrice(index,tier,($event.target as HTMLInputElement).value)"/></td>
        <td><input aria-label="容量价" :value="text(row.capacityPriceCnyPerKvaMonth)" :readonly="!editable" inputmode="decimal" placeholder="未提供" @change="setText(index,'capacityPriceCnyPerKvaMonth',($event.target as HTMLInputElement).value)"/></td>
        <td><input aria-label="需量价" :value="text(row.demandPriceCnyPerKwMonth)" :readonly="!editable" inputmode="decimal" placeholder="未提供" @change="setText(index,'demandPriceCnyPerKwMonth',($event.target as HTMLInputElement).value)"/></td>
        <td><textarea aria-label="价格组成" :aria-invalid="componentErrors[index] ? 'true' : 'false'" :aria-describedby="componentErrors[index] ? `component-error-${index}` : undefined" :value="componentText(row)" :readonly="!editable" rows="2" placeholder="项目=电价，每行一项" @input="setComponents(index,($event.target as HTMLTextAreaElement).value)"/><small v-if="componentErrors[index]" :id="`component-error-${index}`" class="field-error" role="alert">{{ componentErrors[index] }}</small></td>
        <td><select aria-label="含税状态" :disabled="!editable" :value="row.taxIncluded === false ? 'false' : 'true'" @change="changed(index,{taxIncluded:($event.target as HTMLSelectElement).value==='true'})"><option value="true">含税（默认）</option><option value="false">不含税</option></select></td>
        <td v-for="[key,label] in metadata" :key="key"><input :aria-label="label" :value="text(row[key])" :readonly="!editable" placeholder="未提供" @change="setText(index,key,($event.target as HTMLInputElement).value)"/></td>
      </tr></tbody>
    </table></div>
  </section>
</template>
<style scoped>
.tariff-dimension-editor{margin-top:.75rem}.tariff-dimension-editor header{display:flex;justify-content:space-between;gap:.75rem;align-items:baseline;margin-bottom:.5rem}.tariff-dimension-editor h3{margin:0;color:var(--yhc-text-strong);font-size:.9rem}.tariff-dimension-editor p{margin:0;color:var(--yhc-text-muted);font-size:var(--yhc-density-caption-font)}.tariff-table{overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}table{width:max-content;min-width:100%;border-collapse:collapse;background:var(--yhc-surface)}th,td{height:36px;padding:.3rem .35rem;border-bottom:1px solid var(--yhc-line);text-align:left;font-size:.72rem;white-space:nowrap}th{position:sticky;top:0;color:#24485f;background:var(--yhc-table-head)}input,select,textarea{width:6rem;min-height:30px;padding:.25rem .35rem;color:var(--yhc-text);font-size:.72rem;border:1px solid transparent;background:transparent;border-radius:var(--yhc-radius-control)}input[aria-label="账期"]{width:5.5rem}input::placeholder,textarea::placeholder{color:#8797a8}input:not([readonly]),textarea:not([readonly]),select:not(:disabled){border-color:var(--yhc-control-line);background:var(--yhc-surface)}select{width:6.4rem}textarea{width:9rem;resize:vertical}.field-error{display:block;width:9rem;margin-top:.2rem;color:var(--yhc-danger);white-space:normal}
select[data-tariff-row-price-area]{width:10rem}
</style>
