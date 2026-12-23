<script setup lang="ts">
import type { CaptionAction } from './desktopFrame'
defineProps<{maximized:boolean}>()
defineEmits<{action:[value:CaptionAction]}>()
</script>
<template>
  <div class="desktop-caption" role="group" aria-label="窗口操作">
    <button type="button" data-caption="minimize" aria-label="最小化" title="最小化" @click="$emit('action','minimize')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8.5h12"/></svg>
    </button>
    <button type="button" data-caption="maximize" :aria-label="maximized?'还原':'最大化'" :title="maximized?'还原':'最大化'" @click="$emit('action','toggle')">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path v-if="maximized" d="M2.5 5.5h8v8h-8zM5.5 5.5v-3h8v8h-3"/>
        <rect v-else x="2.5" y="2.5" width="11" height="11" rx="1"/>
      </svg>
    </button>
    <button type="button" data-caption="close" aria-label="关闭窗口" title="关闭窗口" @click="$emit('action','close')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M3 13 13 3"/></svg>
    </button>
  </div>
</template>
