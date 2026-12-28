<script setup lang="ts">
import { desktopDownloadUrl, filingNumber, introductionUrl } from '../application/webEdition';
const filing = filingNumber();
</script>

<template>
  <nav class="web-footer-links" aria-label="网站信息">
    <a :href="desktopDownloadUrl" target="_blank" rel="noopener" data-web-footer-download>下载桌面端</a>
    <a :href="introductionUrl" target="_blank" rel="noopener">产品介绍</a>
    <a v-if="filing" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" data-web-filing>{{ filing }}</a>
  </nav>
</template>

<style scoped>
.web-footer-links { display: flex; flex: 1; flex-wrap: wrap; justify-content: center; align-items: center; gap: 0 1.25rem; min-width: 0; padding-top: .35rem; }
.web-footer-links a { padding: .2rem 0; color: var(--approved-muted); font-size: var(--desktop-font-caption); text-decoration: none; white-space: nowrap; }
.web-footer-links a[data-web-footer-download] { color: var(--approved-blue); font-size: var(--desktop-font-body); font-weight: 600; }
.web-footer-links a:hover { color: var(--approved-blue); text-decoration: underline; }
.web-footer-links a:focus-visible { outline: 3px solid var(--yhc-focus-color, #5b9ac8); outline-offset: 2px; }
@media (max-width: 760px) { .web-footer-links { gap: 0 .6rem; } .web-footer-links a[data-web-footer-download] { font-size: var(--desktop-font-caption); } }
</style>
