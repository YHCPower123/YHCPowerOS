<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { fetchSystemSettings, saveSystemSettings, type UpdateSettings } from '../api/systemSettings';

/** 桌面软件检查更新的时间. */
const settings = ref<UpdateSettings | null>(null);
const delay = ref<number | string>('');
const mode = ref<UpdateSettings['checkMode']>('EVERY_STARTUP');
const days = ref<number | string>('');
const busy = ref(false);
const message = ref('');
const error = ref('');
const invalidDelay = computed(() => delay.value === '' || !Number.isSafeInteger(Number(delay.value)) || Number(delay.value) < 0);
const invalidDays = computed(() => mode.value === 'INTERVAL_DAYS'
  && (days.value === '' || !Number.isSafeInteger(Number(days.value)) || Number(days.value) < 1));

function adopt(value: UpdateSettings) {
  settings.value = value; delay.value = value.startupDelayMinutes; mode.value = value.checkMode;
  days.value = value.intervalDays ?? '';
}
async function load() {
  busy.value = true; error.value = ''; message.value = '';
  try { adopt(await fetchSystemSettings()); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '无法读取检查更新的时间，请重试。'; }
  finally { busy.value = false; }
}
async function save() {
  if (!settings.value || busy.value || invalidDelay.value || invalidDays.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try {
    adopt(await saveSystemSettings({ revision: settings.value.revision, startupDelayMinutes: Number(delay.value),
      checkMode: mode.value, intervalDays: mode.value === 'INTERVAL_DAYS' ? Number(days.value) : null }));
    message.value = '已保存';
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '保存失败，请重试。'; }
  finally { busy.value = false; }
}
onMounted(load);
</script>

<template>
  <section class="settings-panel" :aria-busy="busy">
    <p v-if="busy && !settings" role="status">正在读取设置…</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="load">重新读取</button></p>
    <form v-if="settings" class="editor" data-update-settings @submit.prevent="save">
      <label for="update-delay">启动后检查延迟（分钟）
        <input id="update-delay" v-model="delay" name="startupDelayMinutes" type="number" min="0" step="1"
          :disabled="busy" :aria-invalid="invalidDelay" aria-describedby="delay-error" />
        <span v-if="invalidDelay" id="delay-error" class="field-error">请输入非负整数。</span>
      </label>
      <label for="update-frequency">检查频率
        <select id="update-frequency" v-model="mode" name="checkMode" :disabled="busy">
          <option value="EVERY_STARTUP">每次启动</option><option value="INTERVAL_DAYS">按间隔天数</option>
        </select>
      </label>
      <label v-if="mode === 'INTERVAL_DAYS'" for="update-days">距上次成功检查的间隔（天）
        <input id="update-days" v-model="days" name="intervalDays" type="number" min="1" step="1"
          :disabled="busy" :aria-invalid="invalidDays" aria-describedby="days-error" />
        <span v-if="invalidDays" id="days-error" class="field-error">请输入正整数。</span>
      </label>
      <div class="span settings-actions"><button type="submit" :disabled="busy || invalidDelay || invalidDays">{{ busy ? '正在保存…' : '保存' }}</button>
        <span role="status">{{ message }}</span></div>
    </form>
  </section>
</template>

<style scoped>
.settings-actions { display: flex; align-items: center; gap: 1rem; }
.field-error, [role="alert"] { color: var(--yhc-danger); }
</style>
