<script setup lang="ts">
import { computed, useId } from "vue";
import type { KnowledgeScene } from "../../../../../../../packages/domain/src/platformKnowledge";
import { arrow, draw, skies, tones } from "./drawings";

const props = defineProps<{ scene: KnowledgeScene; cover?: boolean }>();
const id = useId().replace(/[^\w-]/g, "");
const markup = computed(() => (skies[props.scene.sky] ?? skies.day!).draw(`sky-${id}`) + props.scene.items.filter(item => !props.cover || item.art !== "person").map(item => item.art === "arrow"
  ? arrow(item.x, item.y, item.dx ?? 100, item.dy ?? 0, item.tone ?? "yellow")
  : draw(item.art, item.x, item.y, item.s ?? 1, item.tone ?? "blue", item.look ?? "")).join(""));
const labelColor = { light: "#ffe9a8", dark: "#173a66", warm: "#b5492b" } as const;
</script>

<template>
  <!-- A card shows only the middle of the picture; the title and the person stay out of it. -->
  <svg :viewBox="cover ? '0 410 584 328' : '0 0 584 900'" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <!-- eslint-disable-next-line vue/no-v-html -- made in drawings.ts from fixed shapes and numbers -->
    <g v-html="markup" />
    <text v-for="(label, index) in cover ? [] : scene.labels ?? []" :key="index" :x="label.x" :y="label.y"
      font-size="25" font-weight="800" :fill="labelColor[label.tone ?? 'dark'] ?? tones.blue">{{ label.text }}</text>
  </svg>
</template>
