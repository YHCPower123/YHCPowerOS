<script setup lang="ts">
import { computed, inject } from "vue";
import { moduleIcons } from "../../../../../../packages/ui-components/src/moduleIcons";
import { accountAccessKey, toolEntry } from "../../application/accountAccess";
import type { ScreenId } from "../../app/screen";
import { chosenCategory, shownCategories } from "../../app/toolCategories";

/** The sidebar of the tool library: categories, and the tools of the open one. */
const props = defineProps<{ screen: ScreenId }>();
const emit = defineEmits<{ navigate: [screen: ScreenId] }>();
const access = inject(accountAccessKey, computed(() => null));
const categories = computed(() => shownCategories(access.value));
const total = computed(() => categories.value.reduce((sum, category) => sum + category.tools.length, 0));
const open = computed(() => {
  const wanted = props.screen === "tools" ? (category: { key: string }) => category.key === chosenCategory.value
    : (category: (typeof categories.value)[number]) => category.tools.some(tool => tool.screen === props.screen);
  return categories.value.find(wanted)?.key ?? null;
});
function choose(key: string | null) {
  chosenCategory.value = key;
  if (props.screen !== "tools") emit("navigate", "tools");
}
</script>

<template>
  <nav class="tool-menu" aria-label="工具分类">
    <button type="button" class="category" data-tool-category="all" :aria-current="screen === 'tools' && !open ? 'page' : undefined" @click="choose(null)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="moduleIcons.scene" /></svg><span>全部工具</span><small>{{ total }}</small>
    </button>
    <template v-for="category in categories" :key="category.key">
      <button type="button" class="category" :class="{ open: open === category.key }" :data-tool-category="category.key"
        :aria-expanded="open === category.key" :aria-current="screen === 'tools' && open === category.key ? 'page' : undefined" @click="choose(category.key)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="moduleIcons[category.icon]" /></svg><span>{{ category.title }}</span><small>{{ category.tools.length }}</small>
      </button>
      <div v-if="open === category.key" class="tools" role="group" :aria-label="category.title">
        <button v-for="tool in category.tools" :key="tool.id" type="button" :data-tool-link="tool.id"
          :aria-current="tool.screen === screen ? 'page' : undefined" @click="emit('navigate', toolEntry(access, tool.screen) ?? tool.screen)">{{ tool.title }}</button>
      </div>
    </template>
  </nav>
</template>

<style scoped>
.tool-menu { display: flex; flex-direction: column; gap: 4px; min-height: 0; padding: 12px 0; overflow: auto; }
button { flex: none; border: 1px solid transparent; border-radius: 9px; color: var(--approved-ink); background: transparent; text-align: left; }
button:hover { background: #edf4fa; }
button:focus-visible { outline: 2px solid var(--approved-blue); outline-offset: -2px; }
button[aria-current="page"] { color: #124b7a; background: #e3f0fb; border-color: #bcd5ec; font-weight: 600; }
.category { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 8px 10px; }
.category.open { color: #124b7a; font-weight: 600; }
.category span { flex: 1; min-width: 0; }
.category small { color: #5a6b7f; font-weight: 400; font-variant-numeric: tabular-nums; }
svg { flex: none; width: 18px; height: 18px; fill: none; stroke: #2c6a9e; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; }
.tools { display: grid; gap: 2px; margin: 0 0 6px 18px; padding-left: 10px; border-left: 1px solid var(--approved-line); }
.tools button { min-height: 34px; padding: 6px 10px; }
</style>
