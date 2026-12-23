<script setup lang="ts">
import { computed } from "vue";
import type { KnowledgeFigure, KnowledgeFigureItem, KnowledgeScene as Scene } from "../../../../../../../packages/domain/src/platformKnowledge";
import KnowledgeScene from "./KnowledgeScene.vue";
import { skies } from "./drawings";
import { icons } from "./icons";

const props = defineProps<{ scene: Scene; figure: KnowledgeFigure; formatText?: (text: string) => string }>();
const show = (text: string | undefined) => text ? (props.formatText?.(text) ?? text) : "";
const lines = (text: string | undefined) => show(text).split("\n");
const dark = computed(() => (skies[props.scene.sky] ?? skies.day!).dark);
const share = (items: KnowledgeFigureItem[], item: KnowledgeFigureItem) =>
  `${Math.round((item.value ?? 0) / Math.max(1e-9, ...items.map(row => row.value ?? 0)) * 100)}%`;
function curve(items: KnowledgeFigureItem[]) {
  const top = Math.max(1e-9, ...items.map(row => row.value ?? 0));
  const points = items.map((row, index) => [24 + index * 372 / Math.max(1, items.length - 1), 112 - (row.value ?? 0) / top * 90] as const);
  let line = `M${points[0]![0].toFixed(0)} ${points[0]![1].toFixed(1)}`;
  points.slice(1).forEach((to, index) => {
    // Each part leaves and enters along the line between its neighbours, which keeps the curve smooth.
    const from = points[index]!, before = points[index - 1] ?? from, after = points[index + 2] ?? to;
    line += `C${(from[0] + (to[0] - before[0]) / 6).toFixed(1)} ${(from[1] + (to[1] - before[1]) / 6).toFixed(1)} `
      + `${(to[0] - (after[0] - from[0]) / 6).toFixed(1)} ${(to[1] - (after[1] - from[1]) / 6).toFixed(1)} ${to[0].toFixed(0)} ${to[1].toFixed(1)}`;
  });
  return { line, area: `${line}L396 116H24Z`, names: items.map((row, index) => ({ name: row.name, x: points[index]![0] })).filter(row => row.name) };
}
</script>

<template>
  <div class="figure">
    <div class="figure-sheet">
      <section class="figure-scene" :class="{ dark }">
        <KnowledgeScene :scene="scene" />
        <strong class="figure-title">{{ show(figure.title) }}</strong>
        <p v-if="figure.say" class="figure-say"><template v-for="(line, index) in lines(figure.say)" :key="index"><br v-if="index">{{ line }}</template></p>
        <p class="figure-answer" :class="{ long: show(figure.answer.name).length > 10 }"><strong>{{ show(figure.answer.name) }}</strong><span>{{ show(figure.answer.text) }}</span></p>
      </section>
      <div class="figure-panels">
        <section v-for="(part, number) in figure.panels" :key="number" class="figure-panel">
          <strong class="figure-heading"><i>{{ number + 1 }}</i>{{ show(part.title) }}</strong>
          <div v-if="part.kind === 'flow'" class="figure-flow">
            <template v-for="(item, index) in part.items" :key="index">
              <svg v-if="index" class="figure-next" viewBox="0 0 20 30" aria-hidden="true"><path d="M4 4l11 11L4 26" /></svg>
              <!-- eslint-disable-next-line vue/no-v-html -- fixed shapes from icons.ts -->
              <div><svg class="figure-icon" viewBox="0 0 58 58" aria-hidden="true" v-html="icons[item.icon ?? ''] ?? ''" /><b>{{ show(item.name) }}</b><span>{{ show(item.text) }}</span></div>
            </template>
          </div>
          <div v-else-if="part.kind === 'bars'" class="figure-bars">
            <div v-for="(item, index) in part.items" :key="index"><span>{{ show(item.name) }}</span><b><i :data-tone="part.tone ?? 'blue'" :style="{ width: share(part.items, item) }" /></b><em>{{ show(item.text) }}</em></div>
          </div>
          <div v-else-if="part.kind === 'curve'" class="figure-curve">
            <svg viewBox="0 0 420 146" role="img" :aria-label="show(part.title)">
              <path :d="curve(part.items).area" fill="#ffe7a6" /><path :d="curve(part.items).line" fill="none" stroke="#f3a81c" stroke-width="6" stroke-linecap="round" />
              <path d="M14 116H406" stroke="#8ea6b8" stroke-width="2.5" />
              <text v-for="row in curve(part.items).names" :key="row.x" :x="row.x" y="140" text-anchor="middle">{{ show(row.name) }}</text>
            </svg>
          </div>
          <div v-else :class="part.kind === 'pair' ? 'figure-pair' : part.kind === 'big' ? 'figure-big' : 'figure-rows'">
            <div v-for="(item, index) in part.items" :key="index">
              <!-- eslint-disable-next-line vue/no-v-html -- fixed shapes from icons.ts -->
              <svg class="figure-icon" viewBox="0 0 58 58" aria-hidden="true" v-html="icons[item.icon ?? ''] ?? ''" />
              <p><b>{{ show(item.name) }}</b><span><template v-for="(line, row) in lines(item.text)" :key="row"><br v-if="row">{{ line }}</template></span></p>
            </div>
          </div>
        </section>
      </div>
      <p class="figure-key"><b>记住</b><span>{{ show(figure.key) }}</span></p>
    </div>
  </div>
</template>

<style scoped>
/* The sheet is laid out as 1600 units wide and grows with the space it gets, so the words stay sharp at every size. */
.figure { container-type: inline-size; width: 100%; color: #22384f; text-align: start; }
.figure-sheet { --u: calc(100cqw / 1600); display: grid; grid-template-columns: 584fr 1016fr; grid-template-rows: 1fr auto; aspect-ratio: 16 / 9;
  overflow: hidden; background: #f3f8f5; border-radius: calc(20 * var(--u)); line-height: 1.4; }
.figure-sheet  p { margin: 0; line-height: inherit; }
.figure-scene { position: relative; grid-row: 1 / 3; overflow: hidden; min-width: 0; }
.figure-scene > svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.figure-title { position: absolute; inset: calc(34 * var(--u)) calc(24 * var(--u)) auto calc(38 * var(--u)); font-size: calc(56 * var(--u)); line-height: 1.24; font-weight: 900; color: #173a66; white-space: pre-line; }
.dark .figure-title { color: #fff; }
.figure-say { position: absolute; left: calc(34 * var(--u)); top: calc(318 * var(--u)); padding: calc(12 * var(--u)) calc(22 * var(--u)); font-size: calc(27 * var(--u)); font-weight: 750;
  color: #173a66; background: #fff; border-radius: calc(24 * var(--u)); box-shadow: 0 calc(6 * var(--u)) calc(18 * var(--u)) #173a6626; }
.figure-answer { position: absolute; inset: auto calc(22 * var(--u)) calc(28 * var(--u)) calc(226 * var(--u)); padding: calc(14 * var(--u)) calc(18 * var(--u));
  background: #fff; border-left: calc(10 * var(--u)) solid #ffc94d; border-radius: calc(22 * var(--u)); box-shadow: 0 calc(6 * var(--u)) calc(20 * var(--u)) #173a6630; }
.figure-answer strong { display: block; font-size: calc(35 * var(--u)); font-weight: 900; line-height: 1.25; color: #173a66; white-space: nowrap; }
.figure-answer.long strong { font-size: calc(28 * var(--u)); }
.figure-answer span { font-size: calc(20 * var(--u)); }
.figure-panels { display: grid; grid-template-columns: 1fr 1fr; grid-auto-rows: 1fr; gap: calc(16 * var(--u)); padding: calc(26 * var(--u)) calc(28 * var(--u)) calc(16 * var(--u)) calc(24 * var(--u)); min-width: 0; min-height: 0; }
.figure-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: calc(14 * var(--u)) calc(20 * var(--u)); background: #fff; border-radius: calc(24 * var(--u)); box-shadow: 0 calc(2 * var(--u)) calc(10 * var(--u)) #1c5a4a14; }
.figure-heading { display: flex; align-items: center; gap: calc(11 * var(--u)); font-size: calc(27 * var(--u)); font-weight: 800; color: #173a66; white-space: nowrap; }
.figure-heading i { display: grid; flex: none; place-items: center; width: calc(36 * var(--u)); height: calc(36 * var(--u)); font-size: calc(22 * var(--u)); font-style: normal; color: #fff; background: #2b8a8f; border-radius: calc(12 * var(--u)); }
.dark + .figure-panels .figure-heading i { background: #3b6fb0; }
.figure-panel > div { flex: 1; min-height: 0; }
.figure-icon { display: block; flex: none; width: calc(54 * var(--u)); height: calc(54 * var(--u)); }
.figure-flow { display: flex; align-items: center; gap: calc(5 * var(--u)); }
.figure-flow > div { flex: 1; min-width: 0; padding: calc(8 * var(--u)) calc(2 * var(--u)); text-align: center; background: #f2f8fb; border-radius: calc(16 * var(--u)); }
.figure-flow .figure-icon, .figure-pair .figure-icon { margin: 0 auto calc(2 * var(--u)); }
.figure-flow b { display: block; font-size: calc(24 * var(--u)); font-weight: 800; white-space: nowrap; }
.figure-flow span { font-size: calc(20 * var(--u)); color: #4a6278; white-space: nowrap; }
.figure-next { flex: none; width: calc(17 * var(--u)); }
.figure-next path { fill: none; stroke: #2b8a8f; stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
.figure-bars { display: grid; align-content: center; gap: calc(11 * var(--u)); }
.figure-bars > div { display: grid; grid-template-columns: minmax(calc(106 * var(--u)), max-content) 1fr minmax(calc(100 * var(--u)), max-content); align-items: center; gap: calc(12 * var(--u)); font-size: calc(22 * var(--u)); white-space: nowrap; }
.figure-bars em { font-style: normal; font-weight: 750; }
.figure-bars b { height: calc(20 * var(--u)); overflow: hidden; background: #e9f1f6; border-radius: calc(10 * var(--u)); }
.figure-bars i { display: block; height: 100%; background: #3b8fd9; border-radius: inherit; }
.figure-bars i[data-tone="yellow"] { background: #f3a81c; }
.figure-bars i[data-tone="green"] { background: #3fae7d; }
.figure-bars i[data-tone="red"] { background: #f2795a; }
.figure-rows { display: grid; align-content: center; gap: calc(7 * var(--u)); }
.figure-rows > div { display: flex; align-items: center; gap: calc(13 * var(--u)); }
.figure-rows .figure-icon { width: calc(46 * var(--u)); height: calc(46 * var(--u)); }
.figure-rows p { font-size: calc(23 * var(--u)); color: #4a6278; white-space: nowrap; }
.figure-rows b { margin-inline-end: calc(10 * var(--u)); font-size: calc(24 * var(--u)); font-weight: 800; color: #22384f; }
.figure-pair { display: grid; grid-template-columns: 1fr 1fr; align-content: center; gap: calc(12 * var(--u)); }
.figure-pair > div { min-width: 0; padding: calc(10 * var(--u)) calc(8 * var(--u)); text-align: center; background: #eef6fc; border-radius: calc(16 * var(--u)); }
.figure-pair > div + div { background: #fff6de; }
.figure-pair b { display: block; font-size: calc(25 * var(--u)); font-weight: 800; white-space: nowrap; }
.figure-pair span { font-size: calc(21 * var(--u)); color: #4a6278; white-space: nowrap; }
.figure-big { display: grid; align-content: center; }
.figure-big > div { display: flex; align-items: center; gap: calc(18 * var(--u)); padding: calc(14 * var(--u)) calc(18 * var(--u)); background: #fff8e3; border-radius: calc(18 * var(--u)); }
.figure-big .figure-icon { width: calc(78 * var(--u)); height: calc(78 * var(--u)); }
.figure-big b { display: block; font-size: calc(34 * var(--u)); font-weight: 900; color: #173a66; white-space: nowrap; }
.figure-big span { font-size: calc(21 * var(--u)); color: #4a6278; }
.figure-curve { display: grid; align-items: center; }
.figure-curve svg { display: block; width: 100%; height: calc(158 * var(--u)); }
.figure-curve text { font-size: 16px; fill: #4a6278; }
.figure-key { display: flex; align-items: center; gap: calc(14 * var(--u)); margin: 0 calc(28 * var(--u)) calc(24 * var(--u)) calc(24 * var(--u)) !important; padding: calc(13 * var(--u)) calc(24 * var(--u)); font-size: calc(27 * var(--u)); font-weight: 750; color: #fff; background: #1f7a66; border-radius: calc(20 * var(--u)); }
.figure-key b { flex: none; padding: calc(2 * var(--u)) calc(14 * var(--u)); font-size: calc(23 * var(--u)); font-weight: 850; color: #173a66; background: #ffc94d; border-radius: calc(10 * var(--u)); }
/* On a narrow page the same content becomes one column at reading size. */
@container (max-width: 620px) {
  .figure-sheet { --u: .72px; display: block; aspect-ratio: auto; }
  .figure-scene { height: calc(800 * var(--u)); }
  .figure-panels { grid-template-columns: 1fr; grid-auto-rows: minmax(calc(210 * var(--u)), auto); padding: calc(20 * var(--u)); }
  .figure-answer { left: calc(200 * var(--u)); }
  .figure-key { margin: 0 calc(20 * var(--u)) calc(20 * var(--u)) !important; }
}
</style>
