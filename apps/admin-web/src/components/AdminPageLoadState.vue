<script setup lang="ts">
defineProps<{ error?: Error }>();

function reload() {
  window.location.reload();
}
</script>

<template>
  <div v-if="error" role="alert">
    页面加载失败。<button type="button" @click="reload">刷新后台</button>
  </div>
  <p v-else role="status">正在加载页面…</p>
</template>
