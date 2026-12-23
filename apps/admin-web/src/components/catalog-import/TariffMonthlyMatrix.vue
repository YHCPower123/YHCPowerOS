<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { NewTariffTarget } from "../../lib/tariffRowMaintenance";
import TariffMoreDrawer, { type TariffDrawerMode } from "./TariffMoreDrawer.vue";

const props = defineProps<{ rows: readonly Record<string, unknown>[]; year: string; month?: string; editable: boolean; actorId?: string; countryCode?: string;
  /** Returns the area that owns this month, or null when that month cannot take a new row. */
  createTargetFor?: ((billingPeriod: string) => NewTariffTarget | null) | undefined }>();
const emit = defineEmits<{ change: [rows: Record<string, unknown>[]]; published: []; stopped: [] }>();
const tiers = [
  ["sharp", "尖"], ["peak", "峰"], ["flat", "平"], ["valley", "谷"], ["deepValley", "深谷"], ["proxyPurchase", "代理购电价"],
] as const;
type PriceGroup = { row: Record<string, unknown>; sources: Record<string, unknown>[] };
const maintainable = computed(() => !props.editable && Boolean(props.actorId && props.countryCode));
const isV22 = computed(() => !props.editable && props.rows.some(row => Boolean(row.sourceWorkbookSha256) || (maintainable.value && row.priceComponent === "TOTAL_RETAIL_TOU")));
const openMonth = ref<string | null>(null);
const openMode = ref<TariffDrawerMode>("VIEW");
const opener = ref<HTMLButtonElement | null>(null);
const v22Columns = [
  ["proxyPurchase", "代理购电价"], ["sharp", "尖"], ["peak", "峰"], ["flat", "平"],
  ["valley", "谷"], ["deepValley", "深谷"], ["transmission", "输配电"],
  ["lineLoss", "线损"], ["system", "系统运行"], ["capacity", "容量价"], ["demand", "需量价"],
] as const;
function v22Value(row: Record<string, unknown>, key: string): unknown {
  if (key === "proxyPurchase") return row.sourceWorkbookSha256 ? row.agencyPurchasePriceCnyPerKwh : (row.componentsCnyPerKwh as Record<string, unknown> | undefined)?.proxyPurchase;
  if (["sharp", "peak", "flat", "valley", "deepValley"].includes(key)) return (row.pricesCnyPerKwh as Record<string, unknown> | undefined)?.[key];
  if (key === "capacity") return row.capacityPriceCnyPerKvaMonth;
  if (key === "demand") return row.demandPriceCnyPerKwMonth;
  const codes: Record<string,string> = { transmission: "TRANSMISSION_DISTRIBUTION_FEE", lineLoss: "LINE_LOSS_FEE", system: "SYSTEM_OPERATION_FEE" };
  const componentCode = codes[key];
  return componentCode ? (row.componentsCnyPerKwh as Record<string, unknown> | undefined)?.[componentCode] : undefined;
}
function shown(value: unknown): string { return value === null || value === undefined || value === "" ? "-" : String(value); }
function groupsFor(rows: Record<string, unknown>[]): PriceGroup[] {
  const grouped = new Map<string,PriceGroup>();
  for (const row of rows) {
    const components = row.componentsCnyPerKwh as Record<string, unknown> | undefined;
    const normalized = (value: unknown) => value === undefined || value === "" ? null : value;
    const signature = JSON.stringify({
      identity: ["priceAreaObjectId", "billingPeriod", "sourcePriceAreaName", "provinceCode", "userCategory", "userType", "billingMode", "voltageLevel"].map(key => normalized(row[key])),
      prices: v22Columns.map(([key]) => normalized(v22Value(row,key))),
      components: Object.keys(components ?? {}).filter(key => key !== "proxyPurchase").sort().map(key => [key, normalized(components?.[key])]),
      other: normalized(row.otherAreaMonthCategoryText), tax: row.taxIncluded,
      pending: normalized(row.pendingAgencyPriceText),
    });
    const group = grouped.get(signature);
    if (group) group.sources.push(row);
    else grouped.set(signature,{ row, sources: [row] });
  }
  return [...grouped.values()];
}
const v22Months = computed(() => Array.from({ length: 12 }, (_, index) => {
  const month = String(index + 1).padStart(2,"0");
  const billingPeriod = `${props.year}-${month}`;
  return { month: index + 1, billingPeriod, groups: groupsFor(props.rows.filter(row => row.billingPeriod === billingPeriod) as Record<string,unknown>[]) };
}).filter(entry => !props.month || entry.billingPeriod.endsWith(`-${props.month}`)));
const drawerGroups = computed(() => v22Months.value.find(entry => entry.billingPeriod === openMonth.value)?.groups ?? []);
function openRow(month: string, mode: TariffDrawerMode, event: Event) { opener.value = event.currentTarget as HTMLButtonElement; openMode.value = mode; openMonth.value = month; }
function finish(event: "published" | "stopped") { closeMore(); if (event === "published") emit("published"); else emit("stopped"); }
const canCreate = (month: string) => maintainable.value && Boolean(props.createTargetFor?.(month));
function closeMore() { openMonth.value = null; void nextTick(() => opener.value?.focus()); }

const months = computed(() => Array.from({ length: 12 }, (_, index) => {
  const month = String(index + 1).padStart(2, "0");
  const billingPeriod = `${props.year}-${month}`;
  const matches = props.rows.filter(row => String(row.billingPeriod ?? "") === billingPeriod);
  return { month: index + 1, billingPeriod, matches, row: matches.length === 1 ? matches[0] : null };
}).filter(entry => !props.month || entry.billingPeriod.endsWith(`-${props.month}`)));

function value(row: Record<string, unknown>, key: string) {
  const source = key === "proxyPurchase" ? row.componentsCnyPerKwh : row.pricesCnyPerKwh;
  const result = (source as Record<string, unknown> | undefined)?.[key];
  return result === null || result === undefined || result === "" ? "" : String(result);
}

function update(row: Record<string, unknown>, key: string, nextValue: string) {
  const next = { ...row };
  if (key === "proxyPurchase") next.componentsCnyPerKwh = { ...(row.componentsCnyPerKwh as Record<string, unknown>), proxyPurchase: nextValue || null };
  else next.pricesCnyPerKwh = { ...(row.pricesCnyPerKwh as Record<string, unknown>), [key]: nextValue || null };
  emit("change", [next]);
}

function updateTax(row: Record<string, unknown>, value: string) {
  emit("change", [{ ...row, taxIncluded: value === "true" }]);
}
</script>

<template>
  <div class="tariff-monthly-matrix" data-tariff-monthly-matrix>
    <template v-if="isV22">
      <h3 class="v22-title" data-tariff-matrix-title>{{ year || "未选择年度" }}年代理购电价及分时电价（元/千瓦时）</h3>
      <slot name="before-table" />
      <table class="v22-table">
        <caption class="visually-hidden">{{ year || "未选择年度" }}年代理购电价及分时电价（元/千瓦时）</caption>
        <thead><tr><th scope="col">月份</th><th v-for="[,label] in v22Columns" :key="label" scope="col">{{ label }}</th><th scope="col" class="row-actions">操作</th></tr></thead>
        <tbody><tr v-for="entry in v22Months" :key="entry.billingPeriod" data-tariff-month-row>
          <th scope="row">{{ entry.month }}月</th>
          <template v-if="entry.groups.length > 1"><td :colspan="v22Columns.length" class="conflict">同月存在 {{ entry.groups.length }} 组不同价格，请核对来源。</td></template>
          <template v-else><td v-for="[key] in v22Columns" :key="key">{{ entry.groups[0] ? shown(v22Value(entry.groups[0].row,key)) : "-" }}</td></template>
          <td class="row-actions">
            <template v-if="entry.groups.length"><button type="button" :data-tariff-more="entry.billingPeriod" :aria-label="`查看${entry.month}月电价`" @click="openRow(entry.billingPeriod,'VIEW',$event)">查看</button>
              <template v-if="maintainable && entry.groups.length === 1 && entry.groups[0]!.sources.length === 1"><button type="button" :data-tariff-edit="entry.billingPeriod" :aria-label="`修改${entry.month}月电价`" @click="openRow(entry.billingPeriod,'EDIT',$event)">修改</button><button type="button" class="row-stop" :data-tariff-stop="entry.billingPeriod" :aria-label="`停用${entry.month}月电价`" @click="openRow(entry.billingPeriod,'STOP',$event)">停用</button></template></template>
            <button v-else-if="canCreate(entry.billingPeriod)" type="button" :data-tariff-create="entry.billingPeriod" :aria-label="`新增${entry.month}月电价`" @click="openRow(entry.billingPeriod,'CREATE',$event)">新增</button><span v-else>—</span></td>
        </tr></tbody>
      </table>
      <TariffMoreDrawer v-if="openMonth" :key="`${openMonth}:${openMode}`" :month="openMonth" :groups="drawerGroups" :mode="openMode" :actor-id="maintainable ? actorId : undefined" :country-code="countryCode" :create-target="openMode === 'CREATE' ? createTargetFor?.(openMonth) ?? undefined : undefined" :create-seed="rows[0]" @close="closeMore" @published="finish('published')" @stopped="finish('stopped')"/>
    </template>
    <template v-else>
    <slot name="before-table" />
    <table>
      <caption>{{ year || "未选择年度" }}年代理购电价（CNY/kWh）</caption>
      <thead><tr><th scope="col">月份</th><th v-for="[,label] in tiers" :key="label" scope="col">{{ label }}</th><th scope="col">含税状态</th></tr></thead>
      <tbody>
        <tr v-for="entry in months" :key="entry.billingPeriod" data-tariff-month-row>
          <th scope="row">{{ entry.month }}月</th>
          <template v-if="entry.matches.length > 1"><td :colspan="tiers.length + 1" class="conflict">同月存在 {{ entry.matches.length }} 条不同的价格，请选择更具体的分类。</td></template>
          <template v-else>
            <td v-for="[key] in tiers" :key="key">
              <input
                v-if="entry.row && editable"
                :value="value(entry.row,key)"
                inputmode="decimal"
                :aria-label="`${entry.month}月${tiers.find(item=>item[0]===key)?.[1]}`"
                placeholder="—"
                @change="update(entry.row,key,($event.target as HTMLInputElement).value)"
              />
              <span v-else-if="entry.row">{{ value(entry.row,key) || '—' }}</span>
              <span v-else>—</span>
            </td>
            <td>
              <select v-if="entry.row && editable" :value="entry.row.taxIncluded === false ? 'false' : 'true'" :aria-label="`${entry.month}月含税状态`" @change="updateTax(entry.row,($event.target as HTMLSelectElement).value)"><option value="true">含税（默认）</option><option value="false">不含税</option></select>
              <span v-else-if="entry.row">{{ entry.row.taxIncluded === false ? '不含税' : '含税' }}</span><span v-else>—</span>
            </td>
          </template>
        </tr>
      </tbody>
    </table>
    </template>
  </div>
</template>

<style scoped>
.tariff-monthly-matrix{overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface)}table{width:100%;min-width:46rem;border-collapse:collapse;font-size:var(--yhc-density-body-font)}caption{padding:.65rem .75rem;text-align:left;color:var(--yhc-text-strong);font-size:.875rem;font-weight:750}th,td{height:2.35rem;padding:.3rem .45rem;border-top:1px solid var(--yhc-line);border-right:1px solid #e8eef3;text-align:center;white-space:nowrap}thead th{color:#24485f;background:var(--yhc-table-head);font-size:var(--yhc-density-caption-font)}tbody th{color:var(--yhc-text-strong);background:var(--yhc-paper)}td:nth-child(2){background:#fff0f1}td:nth-child(3){background:#fff4df}td:nth-child(4){background:#fff9d8}td:nth-child(5){background:#edf7eb}td:nth-child(6){background:#eaf4fb}td:nth-child(7){background:#f4f1ff}input,select{width:100%;min-width:4.5rem;min-height:30px;padding:.25rem;color:var(--yhc-text);font-size:var(--yhc-density-body-font);text-align:center;background:transparent;border:1px solid transparent;border-radius:var(--yhc-radius-control)}input::placeholder{color:#8797a8}input:not([readonly]),select{background:var(--yhc-surface);border-color:#91b9da}.conflict{color:var(--yhc-danger);background:var(--yhc-danger-bg)!important;font-weight:650}
.v22-table{min-width:92rem}.v22-table td{min-width:6rem;font-variant-numeric:tabular-nums}.v22-table .row-actions{position:sticky;right:0;z-index:1;min-width:11.5rem;background:var(--yhc-surface);border-left:1px solid var(--yhc-line)}.v22-table thead .row-actions{background:var(--yhc-table-head)}.v22-table .row-actions button{min-height:32px;padding:0 .55rem;border:0;border-radius:var(--yhc-radius-control);background:transparent;color:var(--yhc-blue-action);font:inherit;cursor:pointer}.v22-table .row-actions button:hover{background:var(--yhc-selected-soft)}.v22-table .row-actions .row-stop{color:var(--yhc-danger)}.v22-table button:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:1px}.v22-table tbody th{position:sticky;left:0;z-index:1}
.v22-title{margin:0;padding:.65rem .75rem;color:var(--yhc-text-strong);font-size:.875rem;font-weight:750}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
</style>
