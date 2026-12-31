<script setup lang="ts">
import ModuleSwitch from '../components/ModuleSwitch.vue';

/** Opens and closes 电力地图 for everybody; the same switch as the one of 项目大厅. */
const emit = defineEmits<{ guard: [value: boolean] }>();
</script>

<template>
  <div class="rule-panel" data-map-switch>
    <ModuleSwitch module="energy-map" name="电力地图" @guard="emit('guard', $event)">点了马上生效。打开后固定显示在左侧导航栏，关闭后没有入口。关闭不影响已经导入和发布的地图。</ModuleSwitch>
  </div>
</template>
