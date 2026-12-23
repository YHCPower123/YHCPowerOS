<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ text: string }>();
type Token = { text: string; strong: boolean };
type Row = { text: string; value?: number };
type Block = { kind: 'text' | 'title' | 'steps' | 'bullets'; rows: Row[]; table?: never }
  | { kind: 'table'; rows: Row[]; table: { head: string[]; body: string[][] } };
const numbered = /^(\d{1,2})[)）.、](?:\s+|(?=[\p{L}*（(]))(.+)$/u;
const bullet = /^[-*•][ \t]+(.+)$/u;
const visibleLabels = /^(通用解答|结论|要点|计算依据|下一步|提示|注意|示例)([：:])/u;

const separator = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/u;
const cells = (line: string) => line.trim().replace(/^\||\|$/gu, '').split('|').map(cell => cell.trim());
// Keep a value and its unit on one line.
const numeric = (value: string) => /^[-+−]?[\d,]+(?:\.\d+)?\s*(?:%|元|万元|亿元|kW|kWh|万kWh|MW|MWh|kVA|年|元\/\S+)?$/u.test(value.replace(/\*\*/gu, ''));

function inlineList(line: string): string[] {
  // Only recover a sequence starting at 1 with punctuation boundaries.
  // Bare dates, percentages, units, model names and comma-separated values are not items.
  const hits = [...line.matchAll(/(^|[：:；;。！？])([ \t]*)(\d{1,2})[)）.、](?:[ \t]+|(?=[\p{L}*（(]))/gu)];
  if (hits.length < 2 || hits.some((hit, i) => Number(hit[3]) !== i + 1)) return [line];
  const starts = hits.map(hit => hit.index! + hit[1]!.length + hit[2]!.length);
  return [line.slice(0, starts[0]), ...starts.map((start, i) => line.slice(start, starts[i + 1]))];
}

function tokens(value: string, list: boolean): Token[] {
  const label = value.match(visibleLabels) ?? (list ? value.match(/^([\p{L}\p{N} /·-]{2,18})([：:])(?=\s*\S)/u) : null);
  const rest = label ? value.slice(label[0].length) : value;
  const result: Token[] = label ? [{text: label[0], strong: true}] : [];
  let pos = 0;
  for (const match of rest.matchAll(/\*\*([^*\n]+)\*\*/gu)) {
    const index = match.index!;
    if (index > pos) result.push({text: rest.slice(pos, index), strong: false});
    result.push({text: match[1]!, strong: true});
    pos = index + match[0].length;
  }
  if (pos < rest.length) result.push({text: rest.slice(pos), strong: false});
  return result;
}

const blocks = computed<Block[]>(() => {
  const result: Block[] = [];
  let group: Block | undefined;
  const append = (kind: Exclude<Block['kind'], 'table'>, row: Row) => {
    if ((kind === 'steps' || kind === 'bullets') && group?.kind === kind) {
      group.rows.push(row);
    } else {
      group = {kind, rows: [row]};
      result.push(group);
    }
  };
  const lines = props.text.split(/\r\n?|\n/u);
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n]!;
    if (!raw.trim() || /^\s*-{3,}\s*$/u.test(raw)) { group = undefined; continue; }
    // Only a header followed by its separator row is a table; a lone "|" stays text.
    if (raw.includes('|') && separator.test(lines[n + 1]?.trim() ?? '') && cells(raw).length === cells(lines[n + 1]!).length) {
      const head = cells(raw), body: string[][] = [];
      for (n += 2; n < lines.length && lines[n]!.trim().includes('|'); n++) {
        const row = cells(lines[n]!);
        body.push(head.map((_, i) => row[i] ?? ''));
      }
      n--;
      group = undefined;
      result.push({kind: 'table', rows: [], table: {head, body}});
      continue;
    }
    for (const segment of inlineList(raw.trim())) {
      // Render short callouts in their own paragraph even in older saved answers.
      for (const piece of segment.split(/(?<=[。！？])[ \t]*(?=(?:注意|提示|下一步)[：:])/u)) {
        const line = piece.trim();
        if (!line) continue;
        const title = line.match(/^#{1,6}[ \t]+(.+)$/u);
        const step = line.match(numbered);
        const item = line.match(bullet);
        if (title) append('title', {text: title[1]!});
        else if (step) append('steps', {text: step[2]!, value: Number(step[1])});
        else if (item) append('bullets', {text: item[1]!});
        else append('text', {text: line});
      }
    }
  }
  return result;
});
</script>

<template>
  <div class="ai-reply-body">
    <template v-for="(block, i) in blocks" :key="i">
      <p v-if="block.kind === 'title' || block.kind === 'text'" :class="{ 'ai-reply-title': block.kind === 'title' }">
        <template v-for="(token, j) in tokens(block.rows[0]!.text, false)" :key="j"><strong v-if="token.strong">{{ token.text }}</strong><template v-else>{{ token.text }}</template></template>
      </p>
      <div v-else-if="block.kind === 'table'" class="ai-reply-table" tabindex="0">
        <table>
          <thead><tr><th v-for="(cell, c) in block.table.head" :key="c" scope="col">
            <template v-for="(token, k) in tokens(cell, false)" :key="k"><strong v-if="token.strong">{{ token.text }}</strong><template v-else>{{ token.text }}</template></template>
          </th></tr></thead>
          <tbody><tr v-for="(row, r) in block.table.body" :key="r"><td v-for="(cell, c) in row" :key="c" :class="{ number: numeric(cell) }">
            <template v-for="(token, k) in tokens(cell, false)" :key="k"><strong v-if="token.strong">{{ token.text }}</strong><template v-else>{{ token.text }}</template></template>
          </td></tr></tbody>
        </table>
      </div>
      <component :is="block.kind === 'steps' ? 'ol' : 'ul'" v-else>
        <li v-for="(row, j) in block.rows" :key="j" :value="row.value">
          <template v-for="(token, k) in tokens(row.text, true)" :key="k"><strong v-if="token.strong">{{ token.text }}</strong><template v-else>{{ token.text }}</template></template>
        </li>
      </component>
    </template>
  </div>
</template>

<style scoped>
.ai-reply-body { display:grid; gap:.62em; min-width:0; line-height:1.7; overflow-wrap:anywhere; color:var(--approved-ink,#203a53); text-align:start; }
.ai-reply-body p,.ai-reply-body ol,.ai-reply-body ul,.ai-reply-body li { margin:0; padding-block:0; }
.ai-reply-body ol,.ai-reply-body ul { padding-inline-start:1.45em; }
.ai-reply-body li+li { margin-block-start:.42em; }
.ai-reply-body li::marker { color:var(--approved-blue,#155b93); font-weight:650; }
.ai-reply-body strong,.ai-reply-title { font-weight:700; }
.ai-reply-table { overflow-x:auto; }
.ai-reply-table table { font:inherit; border-collapse:collapse; min-width:min(100%,24rem); font-variant-numeric:tabular-nums; }
.ai-reply-table :is(th,td) { padding:.45em .9em .45em 0; text-align:start; vertical-align:top; border-block-end:1px solid var(--approved-line,#dce6ee); }
.ai-reply-table th { font-weight:650; white-space:nowrap; }
.ai-reply-table td.number { white-space:nowrap; }
</style>
