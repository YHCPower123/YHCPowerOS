<script setup lang="ts">
import { computed } from "vue";
import type { SelectedPriceValue } from "../../application/workingDraft";

const props = defineProps<{ selection: SelectedPriceValue | null; month: string; confirmedMonth?: string | null }>();
const labels: Record<string, string> = { SHARP: "尖", PEAK: "峰", FLAT: "平", VALLEY: "谷", DEEP_VALLEY: "深谷" };
const dayLabels: Record<string, string> = {
  ALL_DAYS: "每日", ORDINARY: "普通日", WEEKEND: "周末", HOLIDAY: "节假日", WORKDAY: "工作日",
  MON_SAT: "周一至周六", SUNDAY: "周日",
};
const periods = computed(() => {
  const month = Number(props.month.slice(5, 7));
  const raw = props.selection?.data.periods;
  return Array.isArray(raw) ? raw.filter((period) => period && typeof period === "object" && period.month === month)
    .sort((a, b) => Number(a.order) - Number(b.order)) : [];
});
function time(minute: number): string { return `${Math.floor(minute / 60).toString().padStart(2, "0")}:${(minute % 60).toString().padStart(2, "0")}`; }
</script>

<template>
  <section class="tou-schedule-panel" aria-label="已选分时时段">
    <h4>分时时段</h4>
    <p v-if="!props.selection" role="status">尚未选择分时时段。</p>
    <template v-else>
      <p>已选{{ props.selection.source === 'PERSONAL' ? '我的电价库' : '平台电价库' }}的分时时段。</p>
      <p v-if="props.confirmedMonth !== props.month" class="project-info-error" role="status">当前月份为 {{ props.month }}，请重新确认分时时段；下方显示的是此前保存的时段。</p>
      <div v-if="periods.length" class="tou-table-region" role="region" tabindex="0" aria-label="所选月份分时时段表，可横向滚动">
        <table class="tou-period-table"><caption>{{ props.month }} {{ props.confirmedMonth === props.month ? '已确认分时时段' : '已保存分时时段（待重新确认）' }}</caption><thead><tr><th scope="col">日期类型</th><th scope="col">开始</th><th scope="col">结束</th><th scope="col">时段</th></tr></thead>
          <tbody><tr v-for="(period, index) in periods" :key="`${period.dayTypeCode}-${period.startMinute}-${index}`"><td>{{ dayLabels[period.dayTypeCode] ?? period.dayTypeCode }}</td><td>{{ time(period.startMinute) }}</td><td>{{ time(period.endMinute) }}</td><td>{{ labels[period.tierCode] ?? '其他时段' }}</td></tr></tbody>
        </table>
      </div>
      <p v-else-if="props.confirmedMonth === props.month" role="status">所选月份没有分时时段。</p>
    </template>
  </section>
</template>
