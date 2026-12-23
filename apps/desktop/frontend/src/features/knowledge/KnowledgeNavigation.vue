<script lang="ts">
import type { KnowledgeCard } from "../../../../../../packages/domain/src/platformKnowledge";

export type KnowledgeNavigationEntry = Pick<KnowledgeCard, "id" | "title" | "categoryId">;
</script>

<script setup lang="ts">
import { computed, nextTick, reactive, useId } from "vue";
import type { KnowledgeCategory } from "../../../../../../packages/domain/src/platformKnowledge";

const props = defineProps<{
  categories: readonly KnowledgeCategory[];
  entries: readonly KnowledgeNavigationEntry[];
  category: string;
  article: string;
}>();
const emit = defineEmits<{ category: [id: string]; article: [id: string] }>();
const batch = 15;
const listPrefix = useId();
const visibleCounts = reactive(new Map<string, number>());
const collapsed = reactive(new Set<string>());
const groups = computed(() => {
  const byCategory = new Map<string, KnowledgeNavigationEntry[]>();
  for (const entry of props.entries) {
    const entries = byCategory.get(entry.categoryId) ?? [];
    entries.push(entry);
    byCategory.set(entry.categoryId, entries);
  }
  return props.categories.map(category => {
    const entries = byCategory.get(category.id) ?? [];
    const count = visibleCounts.get(category.id) ?? batch;
    return {
      ...category,
      entries: entries.slice(0, count),
      hasMore: entries.length > count,
      expanded: entries.length ? !collapsed.has(category.id) : undefined,
    };
  });
});

function selectCategory(id: string, expanded: boolean | undefined) {
  if (expanded === true) collapsed.add(id);
  if (expanded === false) collapsed.delete(id);
  emit("category", id);
}

async function showMore(id: string, event: MouseEvent) {
  const previous = visibleCounts.get(id) ?? batch;
  const group = (event.currentTarget as HTMLButtonElement).closest("[data-knowledge-group]");
  visibleCounts.set(id, previous + batch);
  await nextTick();
  group?.querySelectorAll<HTMLButtonElement>("[data-knowledge-article]")[previous]?.focus();
}
</script>

<template>
  <nav class="approved-side-scroll approved-side-navigation knowledge-navigation" aria-label="知识分类">
    <button type="button" :aria-current="!category && !article ? 'page' : undefined" @click="emit('category', '')">全部知识</button>
    <section v-for="group in groups" :key="group.id" :data-knowledge-group="group.id">
      <button type="button" class="knowledge-nav-category" :aria-current="category === group.id && !article ? 'page' : undefined"
        :aria-expanded="group.expanded" :aria-controls="group.entries.length ? `${listPrefix}-${group.id}` : undefined"
        @click="selectCategory(group.id, group.expanded)">
        <span>{{ group.label }}</span>
        <svg v-if="group.entries.length" class="knowledge-nav-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <ul v-if="group.entries.length" v-show="group.expanded" :id="`${listPrefix}-${group.id}`"
        class="knowledge-nav-entries" :aria-label="`${group.label}条目`">
        <li v-for="entry in group.entries" :key="entry.id">
          <button type="button" class="knowledge-nav-article" :data-knowledge-article="entry.id" :title="entry.title"
            :aria-current="article === entry.id ? 'page' : undefined" @click="emit('article', entry.id)">{{ entry.title }}</button>
        </li>
        <li v-if="group.hasMore">
          <button type="button" class="knowledge-nav-more" data-knowledge-more :aria-label="`显示更多${group.label}条目`"
            @click="showMore(group.id, $event)">显示更多</button>
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
.knowledge-navigation section { min-width: 0; }
.knowledge-nav-category, .knowledge-nav-article { width: 100%; }
.knowledge-nav-category { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.knowledge-nav-chevron { flex: 0 0 14px; width: 14px; height: 14px; }
.knowledge-nav-category[aria-expanded="false"] .knowledge-nav-chevron { transform: rotate(-90deg); }
.knowledge-nav-entries { list-style: none; margin: 0 0 6px 11px; padding: 0 0 0 7px; border-inline-start: 1px solid var(--approved-line); }
.knowledge-navigation .knowledge-nav-article { display: block; min-height: 31px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.knowledge-navigation .knowledge-nav-more { color: var(--approved-blue); min-height: 31px; }
</style>
