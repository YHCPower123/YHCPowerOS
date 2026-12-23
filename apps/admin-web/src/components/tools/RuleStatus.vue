<script setup lang="ts">
defineProps<{ rule: { state: { draft: unknown; publishedRevision: number; publishedAt: string | null } | null; form: unknown;
  dirty: boolean; busy: boolean; error: string; message: string; load(): unknown } }>();
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
</script>

<template>
  <p v-if="rule.error" class="notice error" role="alert">{{ rule.error }} <button v-if="!rule.busy" type="button" class="quiet" @click="rule.load()">重新读取</button></p>
  <p v-if="rule.message" class="notice" role="status">{{ rule.message }}</p>
  <p v-if="!rule.state && rule.busy" role="status">正在读取规则…</p>
  <p v-if="rule.state && !rule.form" role="status">还没有已发布的规则。</p>
  <div v-if="rule.state && rule.form" class="status-line">
    <span>{{ time(rule.state.publishedAt) }} 发布</span>
    <strong v-if="rule.dirty" class="tag">有未保存的修改</strong>
    <strong v-else-if="rule.state.draft" class="tag" data-draft-tag>有草稿，待发布</strong>
  </div>
</template>
