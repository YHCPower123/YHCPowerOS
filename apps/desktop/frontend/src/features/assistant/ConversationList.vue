<script setup lang="ts">
import { computed, ref } from 'vue';
import { mainId, type Conversation } from '../../application/assistant/desk';
const props = defineProps<{ conversations: readonly Conversation[]; open: string; busy?: boolean }>();
const emit = defineEmits<{ open: [id: string]; create: [] }>();
const words = ref('');
const main = computed(() => props.conversations.find(row => row.id === mainId));
const projects = computed(() => { const text = words.value.trim().toLowerCase(); return props.conversations.filter(row => row.id !== mainId && (!text || row.title.toLowerCase().includes(text))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); });
const many = computed(() => props.conversations.length > 9);
function when(at: string) { const date = new Date(at), today = new Date(); if (!at || Number.isNaN(+date)) return '';
  return date.toDateString() === today.toDateString() ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : `${date.getMonth() + 1}月${date.getDate()}日`; }
</script>
<template>
  <nav class="as-list" aria-label="对话">
    <button v-if="main" type="button" class="as-main-item" :aria-current="open === main.id ? 'page' : undefined" data-conversation="main" @click="emit('open', main.id)"><b>主对话</b><span>{{ main.last || '问问题、建项目、查资料' }}</span><em v-if="main.unread">{{ main.unread }} 条新</em></button>
    <div class="as-list-head"><span>项目对话</span><button type="button" :disabled="busy" data-new-project @click="emit('create')">新建项目</button></div>
    <input v-if="many" v-model="words" type="search" placeholder="找项目" aria-label="找项目">
    <div class="as-list-rows"><button v-for="row in projects" :key="row.id" type="button" :aria-current="open === row.id ? 'page' : undefined" :data-conversation="row.id" @click="emit('open', row.id)"><b :title="row.title">{{ row.title }}</b><time>{{ when(row.updatedAt) }}</time><span>{{ row.last || '还没有对话' }}</span><em v-if="row.unread" :aria-label="`${row.unread} 条未读`">{{ row.unread > 99 ? '99+' : row.unread }} 条新</em></button>
      <p v-if="!projects.length">{{ words ? '没有找到这个项目。' : '还没有项目。在主对话里说一句就能建，比如“在东莞建一个厂房光伏项目”。' }}</p></div>
  </nav>
</template>
