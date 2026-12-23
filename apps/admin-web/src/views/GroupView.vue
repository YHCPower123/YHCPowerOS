<script setup lang="ts">
import { computed, inject, onMounted, shallowRef } from 'vue';
import ModuleCard from '../../../../packages/ui-components/src/ModuleCard.vue';
import { desktopModules } from '../../../../packages/ui-components/src/desktopModules';
import { fetchOverview, type Overview } from '../api/adminStaff';
import type { MenuPage } from '../lib/adminMenu';
import { monthsBehind } from '../lib/overview';

const props = defineProps<{ pages: readonly MenuPage[] }>();
const open = inject<(key: string) => void>('openAdminPage', () => undefined);
const overview = shallowRef<Overview | null>(null);
const sections = computed(() => {
  const named = new Map<string, MenuPage[]>();
  for (const page of props.pages) named.set(page.section ?? '', [...named.get(page.section ?? '') ?? [], page]);
  return [...named].map(([title, pages]) => ({ title, pages }));
});
const behind = computed(() => monthsBehind(overview.value));
const drafts = (key: string) => overview.value?.drafts.find(row => row.page === key)?.count ?? 0;
const tools = (page: MenuPage) => desktopModules.filter(tool => page.tools?.includes(tool.id)).map(tool => tool.title).join('、');
// The cards work without the reminders, so a failed read stays silent here; the home page reports it.
onMounted(() => { void fetchOverview().then(value => { overview.value = value; }).catch(() => undefined); });
</script>

<template>
  <div class="group" data-group-cards>
    <section v-for="section in sections" :key="section.title">
      <h2 v-if="section.title">{{ section.title }}</h2>
      <div class="cards">
        <ModuleCard v-for="page in section.pages" :key="page.key" :title="page.title" :icon="page.icon" :description="page.text" interactive :data-page="page.key" @click="open(page.key)">
          <span v-if="drafts(page.key) || behind.has(page.key)" class="states"><strong v-if="drafts(page.key)">{{ drafts(page.key) }} 份草稿待发布</strong><strong v-if="behind.has(page.key)">该补数据了</strong></span>
          <span v-if="tools(page)" class="tool">桌面端：{{ tools(page) }}</span>
        </ModuleCard>
      </div>
    </section>
  </div>
</template>

<style scoped>
.group { display: grid; gap: 1.5rem; }
h2 { margin: 0 0 .7rem; color: var(--yhc-text-muted); font-size: .95rem; font-weight: 600; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16.5rem), 1fr)); gap: 1rem; }
.cards :deep(.yhc-module-card) { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: .6rem .75rem; align-items: center; min-height: 8.5rem; }
.cards :deep(.yhc-module-card__section), .states, .tool { grid-column: 1 / -1; }
.cards :deep(.yhc-module-card__section) { align-self: start; }
.cards :deep(.yhc-module-card__label) { display: none; }
.states { display: flex; flex-wrap: wrap; gap: .4rem; }
.states strong { padding: .15rem .6rem; color: var(--yhc-warning); font-size: .8rem; background: var(--yhc-warning-bg); border-radius: 1rem; }
.tool { align-self: end; color: var(--yhc-text-muted); font-size: .8rem; }
</style>
