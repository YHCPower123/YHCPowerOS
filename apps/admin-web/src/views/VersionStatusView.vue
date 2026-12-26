<script setup lang="ts">
import { shownVersion } from '@yhcpower/domain/version';
import { onMounted, ref } from "vue";

import type { VersionInfo } from "@yhcpower/domain/version";
import { VersionPanel } from "@yhcpower/ui-components";

import {
  fetchApiReadiness,
  fetchDesktopReleaseStatus,
  fetchVersionInfo,
  type ApiReadiness,
  type DesktopReleaseStatus,
} from "../api/version";

const state = ref<"loading" | "available" | "unavailable">("loading");
const version = ref<VersionInfo | null>(null);
const readiness = ref<ApiReadiness>("not_ready");
const desktopReleaseStatus = ref<DesktopReleaseStatus | null>(null);
const desktopReleaseLoading = ref(true);

async function readDesktop() {
  desktopReleaseStatus.value = await fetchDesktopReleaseStatus().catch(() => null);
  desktopReleaseLoading.value = false;
}

onMounted(async () => {
  void readDesktop();
  try {
    version.value = await fetchVersionInfo();
  } catch {
    state.value = "unavailable";
    return;
  }
  readiness.value = await fetchApiReadiness();
  state.value = "available";
});
</script>

<template>
  <section class="status-page" aria-label="版本状态">
    <section class="desktop-release-status" aria-label="桌面端发布版本">
      <h2>桌面端发布版本</h2>
      <p v-if="desktopReleaseLoading" role="status">正在读取…</p>
      <p v-else-if="!desktopReleaseStatus" role="status">暂时没有桌面端发布记录。</p>
      <template v-else>
        <p>当前发布版本 <strong>{{ shownVersion(desktopReleaseStatus.currentVersion) }}</strong>，{{ desktopReleaseStatus.environment === "staging" ? "测试服" : "正式服" }}</p>
        <table>
          <caption>最近发布记录</caption>
          <thead><tr><th scope="col">版本</th><th scope="col">核对码</th></tr></thead>
          <tbody>
            <tr v-for="release in desktopReleaseStatus.releases" :key="release.version">
              <th scope="row">{{ shownVersion(release.version) }}</th>
              <td><details><summary>查看</summary>程序 <code>{{ release.applicationSha256.slice(0, 12) }}</code>，资料 <code>{{ release.resourceManifestSha256.slice(0, 12) }}</code></details></td>
            </tr>
          </tbody>
        </table>
      </template>
    </section>
    <p v-if="state === 'loading'" role="status">正在读取后台版本…</p>
    <p v-else-if="state === 'unavailable'" class="status-error" role="alert">后台版本暂时读不到，请稍后刷新页面。</p>
    <section v-else-if="version" class="desktop-release-status" aria-label="后台服务">
      <h2>后台服务</h2>
      <p>{{ readiness === "ready" ? "运行正常" : "暂时不能使用，请联系维护人员" }}，版本 <strong>{{ shownVersion(version.applicationVersion) }}</strong></p>
      <details><summary>给维护人员看的信息</summary><VersionPanel :version="version" :readiness="readiness" /></details>
    </section>
  </section>
</template>

<style scoped>
.status-error { color: var(--yhc-danger); }
.desktop-release-status {
  margin-block-end: 1.5rem;
  padding: 1.25rem;
  background: var(--yhc-surface);
  border: 1px solid var(--yhc-line);
  border-radius: var(--yhc-radius-card);
  overflow-x: auto;
}

.desktop-release-status h2 { margin-block: 0 0.75rem; font-size: 1.125rem; }
.desktop-release-status p:last-child { margin-bottom: 0; }
.desktop-release-status table { width: 100%; border-collapse: collapse; }
.desktop-release-status caption { text-align: left; margin-block-end: 0.5rem; color: var(--yhc-text-muted); }
.desktop-release-status th { background: var(--yhc-paper); }
.desktop-release-status th, .desktop-release-status td {
  padding: 0.6rem 0.4rem;
  text-align: left;
  border-bottom: 1px solid var(--yhc-line);
}
</style>
