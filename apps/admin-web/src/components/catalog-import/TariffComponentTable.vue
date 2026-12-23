<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ rows: readonly Record<string, unknown>[]; year: string; month?: string }>();
const componentLabels: Record<string, string> = {
  AGENCY_PURCHASE_PRICE: "代理购电价", TRANSMISSION_DISTRIBUTION_PRICE: "输配电价",
  SYSTEM_OPERATION_FEE: "系统运行费", LINE_LOSS_FEE: "线损费", GOVERNMENT_FUNDS: "政府性基金",
  ANCILLARY_SERVICE_FEE: "辅助服务费", RENEWABLE_ENERGY_FEE: "可再生能源附加",
  PUMPED_STORAGE_CAPACITY_FEE: "抽水蓄能容量费", COAL_CAPACITY_FEE: "煤电容量费",
};
const months = computed(() => Array.from({ length: 12 }, (_, index) => {
  const period = `${props.year}-${String(index + 1).padStart(2, "0")}`;
  const matches = props.rows.filter(row => row.billingPeriod === period);
  return { period, month: index + 1, row: matches.length === 1 ? matches[0] : null, duplicate: matches.length > 1 };
}).filter(entry => !props.month || entry.period.endsWith(`-${props.month}`)));
function display(value: unknown) { return value === null || value === undefined || value === "" ? "—" : String(value); }
function components(row: Record<string, unknown>) {
  const map = row.componentsCnyPerKwh as Record<string, unknown> | undefined;
  return Object.entries(map ?? {}).filter(([key]) => key !== "proxyPurchase").sort(([left], [right]) => left.localeCompare(right));
}
function component(row: Record<string, unknown>, key: string) { return display((row.componentsCnyPerKwh as Record<string, unknown> | undefined)?.[key]); }
</script>

<template>
  <div class="supplemental-table" data-tariff-component-table>
    <table>
      <caption>其他价格和组成项</caption>
      <thead><tr><th scope="col">月份</th><th scope="col">输配电价<br/>元/kWh</th><th scope="col">容量单价<br/>元/kVA·月</th><th scope="col">需量单价<br/>元/kW·月</th><th scope="col">其他组成项</th></tr></thead>
      <tbody><tr v-for="entry in months" :key="entry.period">
        <th scope="row">{{ entry.month }}月</th>
        <td v-if="entry.duplicate" colspan="4">同一规格有多条价格，请核对来源。</td>
        <template v-else>
          <td>{{ entry.row ? component(entry.row, 'TRANSMISSION_DISTRIBUTION_PRICE') : '—' }}</td>
          <td>{{ entry.row ? display(entry.row.capacityPriceCnyPerKvaMonth) : '—' }}</td>
          <td>{{ entry.row ? display(entry.row.demandPriceCnyPerKwMonth) : '—' }}</td>
          <td><details v-if="entry.row && components(entry.row).length"><summary>{{ components(entry.row).length }} 项 · 查看</summary><div v-for="[code,value] in components(entry.row)" :key="code">{{ componentLabels[code] ?? code }}：{{ display(value) }}</div></details><span v-else>—</span></td>
        </template>
      </tr></tbody>
    </table>
  </div>
</template>

<style scoped>
.supplemental-table{margin-top:.5rem;overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface)}table{width:100%;border-collapse:collapse;font-size:var(--yhc-density-caption-font)}caption{padding:.55rem .65rem;text-align:left;font-weight:700}th,td{padding:.35rem .45rem;border-top:1px solid var(--yhc-line);text-align:left}thead th{background:var(--yhc-table-head)}tbody th{background:var(--yhc-paper)}td details{max-width:24rem}summary{color:var(--yhc-blue-action);cursor:pointer}details div{padding:.15rem 0;color:var(--yhc-text-muted)}
</style>
