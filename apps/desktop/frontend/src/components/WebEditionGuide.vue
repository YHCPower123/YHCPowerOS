<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue';
import { enquiryHost } from '../application/enquiry';
import { desktopDownloadUrl } from '../application/webEdition';
import EnquiryForm from './EnquiryForm.vue';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';

const props = defineProps<{ feature: string | null }>();
const emit = defineEmits<{ close: []; custom: [] }>();
const title = computed(() => `${props.feature ?? '此功能'}在桌面端使用`);
const mayAsk = inject(enquiryHost, null) !== null, asking = ref(false);
watch(() => props.feature, () => { asking.value = false; });
</script>

<template>
  <WorkspacePreviewDialog :open="feature !== null" :title="title" compact @request-close="emit('close')">
    <div class="web-guide">
      <p>网页端展示页面样式。需要配置或长期保存数据时，请下载桌面端；需要自有品牌或专属功能，可以定制专属版本。</p>
      <div class="web-guide-actions">
        <a data-web-download :href="desktopDownloadUrl" target="_blank" rel="noopener" @click="emit('close')">下载桌面端</a>
        <button type="button" data-web-custom @click="emit('custom')">定制专属版本</button>
        <button v-if="mayAsk && !asking" type="button" data-web-enquiry @click="asking = true">留言咨询</button>
      </div>
      <EnquiryForm v-if="asking" wants="CUSTOM" @leave="emit('close')" />
    </div>
  </WorkspacePreviewDialog>
</template>

<style scoped>
.web-guide { display: grid; gap: 1.1rem; max-width: 30rem; padding: .25rem 0; line-height: 1.7; }
.web-guide p { margin: 0; }
.web-guide-actions { display: flex; flex-wrap: wrap; gap: .75rem; }
.web-guide-actions > * { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 1.1rem; border: 1px solid var(--yhc-blue-action, #155b93); border-radius: .625rem; background: #fff; color: var(--yhc-blue-action, #155b93); font: inherit; text-decoration: none; cursor: pointer; }
.web-guide-actions > a { background: var(--yhc-blue-action, #155b93); color: #fff; }
.web-guide-actions > *:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
