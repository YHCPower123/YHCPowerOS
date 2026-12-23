<script setup lang="ts">
import { computed } from "vue";
import { screenLabel, type ScreenId } from "../../app/screen";

const props = defineProps<{ screen: ScreenId }>();
const title = computed(() => screenLabel(props.screen));
</script>

<template>
  <section class="expert-aux-page" :aria-label="title">
    <template v-if="props.screen === 'load-analysis'">
      <header class="expert-page-heading"><div><h1>负荷分析</h1></div></header>
      <div class="expert-data-placeholder" role="status"><h2>尚无负荷数据</h2></div>
    </template>
    <template v-else-if="props.screen === 'output-config'">
      <header class="expert-page-heading"><div><h1>方案输出配置</h1></div></header>
      <div class="expert-output-grid">
        <article v-for="item in ['效果图', '公司介绍', '案例介绍', '联系人名片']" :key="item"><span>{{ item }}</span><h2>尚未设置</h2><button type="button" disabled>单独设置</button></article>
      </div>
    </template>
    <template v-else-if="props.screen === 'export'">
      <header class="expert-page-heading"><div><h1>方案/数据导出</h1></div></header>
      <div class="expert-output-grid"><article v-for="item in ['项目方案', '可研报告', '测算模型 Excel']" :key="item"><span>{{ item }}</span><h2>预览与导出</h2><button type="button" disabled>导出</button></article></div>
    </template>
    <div v-else class="expert-data-placeholder" role="status"><h1>{{ title }}</h1><p>此功能暂不可用。</p></div>
  </section>
</template>
