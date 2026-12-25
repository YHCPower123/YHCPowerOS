<script setup lang="ts">
import { ref, shallowRef, watch } from "vue";
import { setTariffRowStopped, tariffDimensionFields, tariffErrorText } from "../../lib/tariffRowMaintenance";

type Row = Record<string, unknown>;
const props = defineProps<{ rows: readonly Row[]; actorId: string; countryCode: string }>();
const emit = defineEmits<{ restored: [] }>();
const confirming = shallowRef<Row | null>(null);
const busy = ref(false);
const error = ref("");
watch(() => props.rows, () => { confirming.value = null; error.value = ""; });
const label = (row: Row) => tariffDimensionFields.map(field => String(row[field.code] ?? "-")).join(" · ");
const flatPrice = (row: Row) => (row.pricesCnyPerKwh as Row | undefined)?.flat ?? "-";

async function restore(row: Row) {
  if (busy.value) return;
  busy.value = true; error.value = "";
  try { await setTariffRowStopped(props.countryCode, row, false, props.actorId); confirming.value = null; emit("restored"); }
  catch (cause) { error.value = tariffErrorText(cause, "恢复没有成功，这条电价仍是停用状态。"); }
  finally { busy.value = false; }
}
</script>

<template>
  <details class="stopped-tariffs" data-stopped-tariffs>
    <summary>已停用的电价（{{ rows.length }}）</summary>
    <ul>
      <li v-for="row in rows" :key="String(row.__releaseId)">
        <span><strong>{{ row.billingPeriod }}</strong> {{ label(row) }}<small>平段 {{ flatPrice(row) }}</small></span>
        <span v-if="confirming === row" class="actions">
          <span>恢复后，新项目会重新使用这条电价。</span>
          <button type="button" :disabled="busy" @click="confirming = null">取消</button>
          <button type="button" class="primary" data-tariff-restore-confirm :disabled="busy" @click="restore(row)">{{ busy ? "正在恢复…" : "确认恢复" }}</button>
        </span>
        <button v-else type="button" data-tariff-restore :disabled="busy" @click="confirming = row; error = ''">恢复</button>
      </li>
    </ul>
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.stopped-tariffs{margin:.6rem 0;padding:.6rem .9rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);font-size:.875rem}summary{cursor:pointer;color:var(--yhc-text-strong);font-weight:650}ul{display:grid;margin:.5rem 0 0;padding:0;list-style:none}li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;padding:.45rem 0;border-top:1px solid var(--yhc-line)}small{margin-left:.6rem;color:var(--yhc-text-muted)}.actions{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;color:var(--yhc-text-muted)}
button{min-height:32px;padding:0 .8rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-text-strong);font:inherit;cursor:pointer}.primary{border-color:var(--yhc-blue-action);background:var(--yhc-blue-action);color:#fff}button:disabled{cursor:not-allowed;opacity:.55}button:focus-visible,summary:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:1px}[role=alert]{margin:.5rem 0 0;color:var(--yhc-danger)}
</style>
