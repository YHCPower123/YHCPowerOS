<script setup lang="ts">
import './couplingPresentation.css';
</script>
<template><span class="source-legend" aria-label="数据来源"><span data-value-origin="SIMULATED">模拟数据</span><span data-value-origin="PLATFORM">平台数据</span><span data-value-origin="USER">用户数据</span></span></template>
<style scoped>
.source-legend{display:inline-flex;align-items:center;gap:.65rem;flex-wrap:wrap;font-size:var(--desktop-font-small);line-height:1.5}.source-legend>span{display:inline-flex;align-items:center;gap:.35rem;border-radius:.3rem;padding:.12rem .4rem;white-space:nowrap}.source-legend>span::before{content:'';display:inline-block;width:.4rem;height:.4rem;border-radius:50%;background:currentColor}
</style>
