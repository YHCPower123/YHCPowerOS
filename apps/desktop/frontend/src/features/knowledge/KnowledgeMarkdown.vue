<script setup lang="ts">
import { computed, ref } from "vue";
import KnowledgeFigures from "./KnowledgeFigures.vue";
import KnowledgeText from "./KnowledgeText.vue";
import type { KnowledgeDemo } from "../../../../../../packages/domain/src/platformKnowledge";

const props = defineProps<{ text: string; chaptered?: boolean; formatText?: (value: string) => string; clips?: KnowledgeDemo["inline"] }>();
const emit = defineEmits<{ article: [id: string] }>();
const content = ref<HTMLElement | null>(null);
type Block = { kind: "chapter" | "heading" | "paragraph" | "quote" | "code" | "list" | "steps"; lines: string[] }
  | { kind: "table"; rows: string[][] };

function tableRow(text: string) {
  return text.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
}

const blocks = computed(() => {
  const output: Block[] = [];
  const lines = props.text.replace(/\r\n/g, "\n").split("\n");
  let code: string[] | null = null;
  let consecutiveTable = false;
  for (const original of lines) {
    const line = original.trim();
    if (line.startsWith("```")) {
      consecutiveTable = false;
      if (code) { output.push({ kind: "code", lines: code }); code = null; }
      else code = [];
      continue;
    }
    if (code) { code.push(original); continue; }
    if (!line || /^-{3,}$/.test(line)) { consecutiveTable = false; continue; }
    const last = output.at(-1);
    if (line.startsWith("|")) {
      const row = tableRow(line);
      if (row.every(cell => /^:?-+:?$/.test(cell))) continue;
      if (consecutiveTable && last?.kind === "table") last.rows.push(row);
      else output.push({ kind: "table", rows: [row] });
      consecutiveTable = true;
      continue;
    }
    consecutiveTable = false;
    const kind = /^##\s/.test(line) && props.chaptered ? "chapter" : /^#+\s/.test(line) ? "heading" : line.startsWith(">") ? "quote"
      : /^\d+[.)]\s/.test(line) ? "steps" : /^[-*]\s/.test(line) ? "list" : "paragraph";
    const text = line.replace(/^(?:#+|>|[-*]|\d+[.)])\s+/, "");
    if ((kind === "list" || kind === "steps") && last?.kind === kind) last.lines.push(text);
    else output.push({ kind, lines: [text] });
  }
  if (code) output.push({ kind: "code", lines: code });
  return output;
});

function readable(text: string) {
  const plain = text.replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
  return props.formatText ? props.formatText(plain) : plain;
}

const sections = computed(() => blocks.value.flatMap((block, index) =>
  block.kind === "chapter" ? [{ index, title: readable(block.lines[0] ?? "") }] : []));

function goToChapter(index: number) {
  const heading = content.value?.querySelector<HTMLElement>(`[data-knowledge-chapter="${index}"]`);
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView?.({ block: "start" });
}

function reference(text: string) {
  const match = /^\[([^\]\n]{1,180})\]\(knowledge:([A-Za-z0-9][A-Za-z0-9-]{0,63})\)$/.exec(text);
  return match ? { title: match[1]!, id: match[2]! } : null;
}
</script>

<template>
  <div ref="content" :class="['knowledge-markdown', { chaptered }]">
    <nav v-if="sections.length > 1" class="chapter-index" aria-label="文章目录">
      <strong>文章目录</strong>
      <button v-for="(section, index) in sections" :key="section.index" type="button" @click="goToChapter(section.index)">
        <span>{{ String(index + 1).padStart(2, '0') }}</span>{{ section.title.replace(/^\d+\s+/, '') }}
      </button>
    </nav>
    <template v-for="(block, index) in blocks" :key="index">
      <KnowledgeFigures v-if="block.kind === 'table'" :rows="block.rows.map(row => row.map(readable))">
        <template #cell="{ text }"><KnowledgeText :text="text" @article="emit('article', $event)" /></template>
      </KnowledgeFigures>
      <h3 v-else-if="block.kind === 'chapter'" class="chapter-title" data-knowledge-heading :data-knowledge-chapter="index" tabindex="-1">{{ readable(block.lines[0] ?? '') }}</h3>
      <component v-else-if="block.kind === 'heading'" :is="chaptered ? 'h4' : 'h3'" data-knowledge-heading tabindex="-1">{{ readable(block.lines[0] ?? '') }}</component>
      <blockquote v-else-if="block.kind === 'quote'"><KnowledgeText :text="readable(block.lines[0] ?? '')" @article="emit('article', $event)" /></blockquote>
      <pre v-else-if="block.kind === 'code'">{{ block.lines.join('\n') }}</pre>
      <component v-else-if="block.kind === 'list' || block.kind === 'steps'" :is="block.kind === 'steps' ? 'ol' : 'ul'">
        <li v-for="(line, i) in block.lines" :key="i">
          <button v-if="reference(line)" type="button" class="article-reference" @click="emit('article', reference(line)!.id)">{{ readable(reference(line)!.title) }} <span aria-hidden="true">→</span></button>
          <KnowledgeText v-else :text="readable(line)" @article="emit('article', $event)" />
        </li>
      </component>
      <p v-else><KnowledgeText :text="readable(block.lines[0] ?? '')" @article="emit('article', $event)" /></p>
      <template v-if="'lines' in block">
        <slot v-for="clip in clips?.filter(item => block.lines.some(line => line.includes(item.anchor)))"
          name="clip" :key="clip.id" :clip="clip" />
      </template>
    </template>
  </div>
</template>

<style scoped>
.knowledge-markdown { line-height: 1.75; overflow-wrap: anywhere; }
h3 { margin-top: 18px; font-size: var(--desktop-font-body); }
.chapter-index { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 8px; margin: 20px 0 28px; padding: 14px; border: 1px solid var(--approved-line); border-radius: 12px; background: #f3f8fb; }
.chapter-index strong { grid-column: 1 / -1; }
.chapter-index button, .article-reference { min-height: 34px; padding: 5px 9px; font: inherit; color: #17537d; text-align: start; cursor: pointer; border: 1px solid var(--approved-line); border-radius: 7px; background: #fff; }
.chapter-index button span { margin-inline-end: 10px; color: #276f69; font-weight: 700; font-variant-numeric: tabular-nums; }
.chapter-title { margin: 28px 0 12px; padding-inline-start: 12px; border-inline-start: 4px solid #247f72; color: #164861; font-size: var(--desktop-font-section); scroll-margin-block-start: 18px; }
.chaptered h4 { margin: 16px 0 6px; }
.chaptered :is(ol, ul) { padding-inline-start: 1.6em; }
.chaptered li { margin-block: 6px; }
blockquote, pre { margin: 10px 0; padding: 10px 14px; background: #f0f5f9; border-radius: 7px; }
blockquote { border-left: 3px solid #3978a5; }
pre { white-space: pre-wrap; }
</style>
