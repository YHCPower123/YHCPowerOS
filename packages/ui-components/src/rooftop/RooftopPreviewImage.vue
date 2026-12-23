<script setup lang="ts">
import { computed } from "vue";
import type { RooftopDesign, RooftopView } from "./design";
import type { RooftopPoint } from "./geometry";

const props = defineProps<{ design: RooftopDesign; imageUrl: string; view: RooftopView }>();
const scale = computed(() => props.design.scene.metresPerPixel);
const regions = computed(() => props.design.scene.regions ?? [{
  id: undefined, heightM: 0, roof: props.design.scene.roof, excluded: props.design.scene.excluded,
}]);
const heights = computed(() => new Map(regions.value.map(region => [region.id, region.heightM])));
const bearing = computed(() => (props.design.scene.northDegrees ?? 0) * Math.PI / 180);
function projectPoint({ x, y }: RooftopPoint) {
  if (props.view === "plan") return { x: x / scale.value, y: y / scale.value };
  const a = x * Math.cos(bearing.value) + y * Math.sin(bearing.value);
  const b = -x * Math.sin(bearing.value) + y * Math.cos(bearing.value);
  return { x: a - b, y: (a + b) * .48 };
}
const elevation = (height: number) => props.view === "three" ? height : 0;
const points = (ring: readonly RooftopPoint[], elevation = 0) => ring.map(point => {
  const view = projectPoint(point);
  return `${view.x},${view.y - elevation}`;
}).join(" ");
const viewBox = computed(() => {
  const roof = regions.value.flatMap(region => region.roof.flatMap(point => {
    const projected = projectPoint(point);
    return [projected, { x: projected.x, y: projected.y - elevation(region.heightM) }];
  }));
  const xs = roof.map(point => point.x), ys = roof.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
  const margin = Math.max(width, height) * .065;
  return [x - margin, y - margin, width + 2 * margin, height + 2 * margin].join(" ");
});
</script>

<template>
  <svg :viewBox="viewBox" role="img" :aria-label="view === 'three' ? '屋顶三维排布' : '屋顶光伏效果图'">
    <image v-if="view === 'plan'" :href="imageUrl" :width="design.input.image.width" :height="design.input.image.height" />
    <template v-for="(region, i) in regions" :key="region.id ?? i">
      <template v-if="view === 'three' && region.heightM">
        <polygon v-for="(point, edge) in region.roof" :key="edge"
          :points="points([point, region.roof[(edge + 1) % region.roof.length]!]) + ' ' +
            points([region.roof[(edge + 1) % region.roof.length]!, point], region.heightM)" fill="#859aa8" />
      </template>
      <polygon :points="points(region.roof, elevation(region.heightM))" :fill="view === 'three' ? '#c9d6db' : '#dbe9f43b'"
        stroke="#437899" stroke-width="1" vector-effect="non-scaling-stroke" />
      <path v-for="(area, index) in region.excluded" :key="index"
        :d="area.map(ring => 'M' + points(ring.map(([x, y]) => ({ x, y })), elevation(region.heightM)) + 'Z').join(' ')"
        fill="#b56562" fill-opacity=".6" fill-rule="evenodd" />
    </template>
    <polygon v-for="panel in design.scene.modules" :key="panel.id" :points="points(panel.corners, elevation((heights.get(panel.regionId) ?? 0) + .1))"
      data-rooftop-preview-module fill="#176cb9" stroke="#a3d0f3" stroke-width="1" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<style scoped>
svg { display: block; width: 100%; height: 100%; background: #eef5f8; }
</style>
