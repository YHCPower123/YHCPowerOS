<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { fetchPlatformContactSettings, savePlatformContactSettings, platformContactImageMaxBytes, type PlatformContactSettings } from '../api/systemSettings';

/** 平台联系方式. */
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
onMounted(loadContact);
</script>

<template>
  <section class="settings-panel" :aria-busy="contactBusy || contactUploading">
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
  </section>
</template>

<style scoped>
.settings-actions { display: flex; align-items: center; gap: 1rem; }
[role="alert"] { color: var(--yhc-danger); }
.contact-asset { display: grid; align-content: start; justify-items: start; gap: .5rem; }
.contact-asset img { width: 7.5rem; height: 7.5rem; object-fit: contain; background: var(--yhc-surface); }
</style>
