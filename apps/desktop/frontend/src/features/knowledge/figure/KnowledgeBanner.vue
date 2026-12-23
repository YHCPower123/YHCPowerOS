<script setup lang="ts">
import { computed } from "vue";
import { draw, type Tone } from "./drawings";

/** The heading of an article, drawn like its one-picture explanation. The default slot replaces the drawing at the end. */
const props = defineProps<{ category: string }>();
type Item = [art: string, x: number, y: number, s: number, tone?: Tone, look?: string];
// Positions are in a 460 x 230 picture that stands on the ground line at 214.
const pictures: Record<string, Item[]> = {
  "CH-01": [["sun", 60, 62, .6], ["pylon", 132, 44, .68], ["house", 236, 78, .69], ["tree", 432, 212, .8]],
  "SG-SYSTEM-GUIDE": [["cloud", 6, 20, .7], ["chart", 120, 52, 1.12], ["phone", 356, 60, .8, "teal"], ["tree", 74, 212, .8]],
  "CH-05": [["sun", 60, 62, .6], ["panels", 150, 60, .92], ["tree", 436, 212, .85]],
  "SG-STORAGE": [["cloud", 10, 16, .7], ["cabinet", 146, 50, .7], ["cabinet", 256, 50, .7], ["tree", 420, 212, .85], ["tree", 100, 212, .7]],
  "SG-WIND": [["cloud", 10, 14, .7], ["turbine", 170, 86, .43], ["turbine", 290, 66, .5], ["turbine", 400, 98, .39]],
  "SG-CHARGING": [["cloud", 300, 10, .7], ["charger", 110, 52, .78, "teal"], ["car", 220, 116, .94, "blue"]],
  "SG-ZERO-VPP": [["sun", 44, 48, .46], ["turbine", 118, 78, .46], ["panels", 178, 104, .64], ["cabinet", 364, 64, .64]],
};
const markup = computed(() => (pictures[props.category] ?? pictures["CH-01"]!)
  .map(([art, x, y, s, tone, look]) => draw(art, x, y, s, tone ?? "blue", look ?? "")).join(""));
</script>

<template>
  <header class="knowledge-banner">
    <svg class="banner-ground" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d="M0 48Q200 4 460 42T940 30T1200 20V120H0Z" fill="#cdeadb" /><path d="M0 76Q300 40 640 70T1200 52V120H0Z" fill="#b2deca" />
      <path d="M0 102Q520 80 1200 94V120H0Z" fill="#8fcfb1" />
    </svg>
    <div class="banner-words"><slot name="words" /></div>
    <slot>
      <!-- eslint-disable-next-line vue/no-v-html -- made in drawings.ts from fixed shapes and numbers -->
      <svg class="banner-picture" viewBox="0 0 460 230" aria-hidden="true" focusable="false" v-html="markup" />
    </slot>
  </header>
</template>

<style scoped>
.knowledge-banner { position: relative; isolation: isolate; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 28px;
  overflow: hidden; padding: clamp(16px, 3vw, 30px) clamp(16px, 3.4vw, 38px); color: #22384f; background: linear-gradient(#b9e1f6, #eef8f4 78%); border-radius: 16px; }
.banner-ground { position: absolute; z-index: -1; inset: auto 0 0; width: 100%; height: 42%; }
.banner-words { flex: 1 1 260px; min-width: 0; }
.banner-picture { flex: 0 0 auto; width: min(38%, 320px); height: auto; margin-block: -6px; }
@media (max-width: 740px) { .banner-picture { display: none; } }
</style>
