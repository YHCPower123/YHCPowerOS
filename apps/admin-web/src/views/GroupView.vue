<script setup lang="ts">
import { computed, inject, onMounted, shallowRef } from 'vue';
import { desktopModules } from '../../../../packages/ui-components/src/desktopModules';
import { fetchOverview, type Overview } from '../api/adminStaff';
import CardSections from '../components/CardSections.vue';
import type { MenuPage } from '../lib/adminMenu';
import { monthsBehind } from '../lib/overview';

defineProps<{ pages: readonly MenuPage[] }>();
const open = inject<(key: string) => void>('openAdminPage', () => undefined);
const overview = shallowRef<Overview | null>(null);
const behind = computed(() => monthsBehind(overview.value));
const drafts = (key: string) => overview.value?.drafts.find(row => row.page === key)?.count ?? 0;
const tools = (page: MenuPage) => desktopModules.filter(tool => page.tools?.includes(tool.id)).map(tool => tool.title).join('、');
// The cards work without the reminders, so a failed read stays silent here; the home page reports it.
onMounted(() => { void fetchOverview().then(value => { overview.value = value; }).catch(() => undefined); });
</script>

<template>
  <CardSections :cards="pages" kind="page" data-group-cards @open="open">
    <template #default="{ card }">
      <span v-if="drafts(card.key) || behind.has(card.key)" class="states"><strong v-if="drafts(card.key)">{{ drafts(card.key) }} 份草稿待发布</strong><strong v-if="behind.has(card.key)">该补数据了</strong></span>
      <span v-if="tools(card)" class="tool">桌面端：{{ tools(card) }}</span>
    </template>
  </CardSections>
</template>

<style scoped>
.states { display: flex; flex-wrap: wrap; gap: .4rem; }
.states strong { padding: .15rem .6rem; color: var(--yhc-warning); font-size: var(--yhc-text-hint); background: var(--yhc-warning-bg); border-radius: 1rem; }
.tool { align-self: end; color: var(--yhc-text-muted); font-size: var(--yhc-text-hint); }
</style>
