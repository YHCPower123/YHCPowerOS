<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import HomeInfoSettings from './HomeInfoSettings.vue';
import DownloadPageSettings from './DownloadPageSettings.vue';
import ServiceAccountReplies from './ServiceAccountReplies.vue';
import LoginAnnouncementSettings from './LoginAnnouncementSettings.vue';
import UpdateNoticeSettings from './UpdateNoticeSettings.vue';
import KnowledgeWechatSyncSettings from './KnowledgeWechatSyncSettings.vue';
import AiModelSettings from './AiModelSettings.vue';
import ConsumptionBillingSettings from './ConsumptionBillingSettings.vue';
import PaymentSettings from './PaymentSettings.vue';
import ReferralRewardSettings from './ReferralRewardSettings.vue';
import { acceptanceProfile } from '../lib/acceptanceSession';
import { fetchSystemSettings, saveSystemSettings,
  fetchPlatformContactSettings, savePlatformContactSettings, platformContactImageMaxBytes,
  type UpdateSettings, type PlatformContactSettings } from '../api/systemSettings';

/** The menu shows these settings as three pages. */
const props = defineProps<{ section: 'billing' | 'notices' | 'system' }>();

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
  catch (reason) { error.value = reason instanceof Error ? reason.message : '无法读取系统设置，请重试。'; }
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

const downloadSaves = ref(0);
const contact = ref<PlatformContactSettings | null>(null);
const contactBusy = ref(false);
const contactUploading = ref(false);
const contactError = ref('');
const contactMessage = ref('');
const contactQrFields = [
  { key: 'groupQrCode', label: '群二维码' },
  { key: 'customerServiceQrCode', label: '客服二维码' },
  { key: 'officialAccountQrCode', label: '公众号二维码' },
  { key: 'miniProgramQrCode', label: '小程序二维码' },
] as const;

async function loadContact() {
  if (contactBusy.value || contactUploading.value) return;
  contactBusy.value = true;
  contactError.value = '';
  contactMessage.value = '';
  try {
    contact.value = await fetchPlatformContactSettings();
  } catch (reason) {
    contactError.value = reason instanceof Error ? reason.message : '无法读取平台联系方式，请重试。';
  } finally {
    contactBusy.value = false;
  }
}

async function saveContact() {
  if (!contact.value || contactBusy.value || contactUploading.value) return;
  contactBusy.value = true;
  contactError.value = '';
  contactMessage.value = '';
  try {
    contact.value = await savePlatformContactSettings(contact.value);
    contactMessage.value = '联系方式已保存';
  } catch (reason) {
    contactError.value = reason instanceof Error ? reason.message : '平台联系方式保存失败，请重试。';
  } finally {
    contactBusy.value = false;
  }
}

async function readContactImage(event: Event, field: typeof contactQrFields[number]['key']) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const draft = contact.value;
  if (!file || !draft || contactBusy.value || contactUploading.value) return;
  contactError.value = '';
  contactMessage.value = '';
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size === 0 || file.size > platformContactImageMaxBytes) {
    contactError.value = '请选择 512 KB 以内的 PNG 或 JPEG 图片。';
    return;
  }
  contactUploading.value = true;
  try {
    draft[field] = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject();
      reader.onerror = () => reject();
      reader.readAsDataURL(file);
    });
  } catch {
    contactError.value = '无法读取二维码，请重新选择图片。';
  } finally {
    contactUploading.value = false;
  }
}


onMounted(() => { if (props.section === 'system') void load(); if (props.section === 'notices') void loadContact(); });
</script>

<template>
  <section class="catalog-view settings-view" :aria-busy="busy">
    <details v-if="section === 'system'" class="settings-panel" open>
      <summary>软件更新设置</summary>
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
    </details>

    <template v-if="section === 'billing'">
      <PaymentSettings />
      <ConsumptionBillingSettings />
      <ReferralRewardSettings v-if="acceptanceProfile?.environment === 'local'" />
    </template>
    <template v-if="section === 'system'">
      <AiModelSettings />
      <KnowledgeWechatSyncSettings />
    </template>
    <template v-if="section === 'notices'">
      <HomeInfoSettings />
      <DownloadPageSettings @saved="downloadSaves++" />
      <UpdateNoticeSettings :key="downloadSaves" />
      <ServiceAccountReplies />
      <LoginAnnouncementSettings />
    </template>

    <details v-if="section === 'notices'" open class="settings-panel" :aria-busy="contactBusy || contactUploading">
      <summary>平台联系方式</summary>
      <p v-if="contactBusy && !contact" role="status">正在读取平台联系方式…</p>
      <p v-if="contactError" role="alert">{{ contactError }}
        <button type="button" :disabled="contactBusy || contactUploading" @click="loadContact">重新读取</button>
      </p>
      <form v-if="contact" class="editor" data-platform-contact-settings @submit.prevent="saveContact">
        <label for="platform-contact-phone">平台电话
          <input id="platform-contact-phone" v-model="contact.phone" name="platformContactPhone" type="tel" maxlength="80"
            :disabled="contactBusy || contactUploading" />
        </label>
        <label v-if="contact.wechatCustomerServiceUrl !== undefined" for="platform-contact-wechat" class="span">企业微信客服链接
          <input id="platform-contact-wechat" name="wechatCustomerServiceUrl" type="url" maxlength="512"
            :value="contact.wechatCustomerServiceUrl ?? ''" :disabled="contactBusy || contactUploading"
            aria-describedby="platform-contact-wechat-hint"
            @input="contact.wechatCustomerServiceUrl = ($event.target as HTMLInputElement).value.trim() || null" />
          <small id="platform-contact-wechat-hint">粘贴企业微信提供的公开客服链接。桌面端根据该链接生成扫码二维码，清空后保存可停用。</small>
        </label>
        <p id="platform-contact-image-hint" class="span">二维码图片支持 PNG 或 JPEG，最大 512 KB，每边不超过 4096 像素。</p>
        <div v-for="{ key, label } in contactQrFields" :key="key" class="contact-asset">
          <label :for="'platform-contact-' + key">{{ label }}
            <input :id="'platform-contact-' + key" :name="key" type="file" accept="image/png,image/jpeg"
              aria-describedby="platform-contact-image-hint" :disabled="contactBusy || contactUploading"
              @change="readContactImage($event, key)" />
          </label>
          <template v-if="contact[key]">
            <img :src="contact[key]" :alt="label" />
            <button type="button" :disabled="contactBusy || contactUploading" @click="contact[key] = null">移除{{ label }}</button>
          </template>
          <small v-else>未配置</small>
        </div>
        <div class="span settings-actions">
          <button type="submit" :disabled="contactBusy || contactUploading">{{ contactBusy ? '正在保存…' : '保存联系方式' }}</button>
          <span role="status">{{ contactMessage }}</span>
        </div>
      </form>
    </details>

  </section>
</template>

<style scoped>
.settings-view :deep(.settings-panel) {
  margin-block: 0 1rem; padding: 1rem; border: 1px solid var(--yhc-control-line);
  border-radius: var(--yhc-radius-card); background: var(--yhc-surface);
}
.settings-view :deep(.settings-panel > .editor) { margin: 0; padding: 0; border: 0; box-shadow: none; }
.settings-view :deep(.settings-panel > summary) {
  cursor: pointer; font-size: 1.15rem; font-weight: 700; min-height: 36px;
}
.settings-view :deep(.settings-panel[open] > summary) { margin-bottom: .75rem; }
.settings-view :deep(.settings-panel > summary:focus-visible) {
  outline: 2px solid var(--yhc-blue-action); outline-offset: 2px;
}
.settings-view select { width: 100%; padding: .68rem .75rem; color: var(--yhc-text); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.settings-actions { display: flex; align-items: center; gap: 1rem; }
.field-error, [role="alert"] { color: var(--yhc-danger); }
.settings-view input:focus-visible, .settings-view select:focus-visible, .settings-view button:focus-visible { outline: 2px solid var(--yhc-blue-action); outline-offset: 2px; }
.contact-asset { display: grid; align-content: start; justify-items: start; gap: .5rem; }
.contact-asset img { width: 7.5rem; height: 7.5rem; object-fit: contain; background: var(--yhc-surface); }
</style>
