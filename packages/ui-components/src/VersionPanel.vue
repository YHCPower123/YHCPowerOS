<script setup lang="ts">
import { computed } from "vue";

import type { VersionInfo } from "@yhcpower/domain/version";

const props = defineProps<{
  version: VersionInfo;
  readiness: "ready" | "not_ready";
}>();

const shortCommit = computed(() => props.version.gitCommit.slice(0, 7));
const shortArtifact = computed(() => props.version.artifactSha256.slice(0, 12));
const readinessLabel = computed(() =>
  props.readiness === "ready" ? "API 就绪" : "API 未就绪",
);
</script>

<template>
  <section class="version-panel" aria-labelledby="version-panel-title">
    <header class="version-panel__header">
      <div>
        <p class="version-panel__eyebrow">Release identity</p>
        <h2 id="version-panel-title">当前构建</h2>
      </div>
      <p
        class="version-panel__status"
        :class="`version-panel__status--${readiness}`"
        role="status"
        aria-live="polite"
      >
        <span class="version-panel__status-dot" aria-hidden="true" />
        {{ readinessLabel }}
      </p>
    </header>

    <dl class="version-panel__identity">
      <div class="version-panel__item version-panel__item--primary">
        <dt>环境</dt>
        <dd>{{ version.environment }}</dd>
      </div>
      <div class="version-panel__item version-panel__item--primary">
        <dt>应用版本</dt>
        <dd>{{ version.applicationVersion }}</dd>
      </div>
      <div class="version-panel__item">
        <dt>Git 提交</dt>
        <dd><code>{{ shortCommit }}</code></dd>
      </div>
      <div class="version-panel__item">
        <dt>构建 ID</dt>
        <dd><code>{{ version.buildId }}</code></dd>
      </div>
      <div class="version-panel__item version-panel__item--wide">
        <dt>制品摘要</dt>
        <dd><code>{{ shortArtifact }}</code></dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.version-panel {
  --panel-ink: #15231f;
  --panel-muted: #64736e;
  --panel-line: #d7e1dd;
  --panel-surface: #fbfdfc;
  --panel-accent: #167454;
  --panel-accent-soft: #e1f3eb;
  --panel-warning: #9a5a0a;
  --panel-warning-soft: #fff0d6;
  overflow: hidden;
  color: var(--panel-ink);
  background: var(--panel-surface);
  border: 0.0625rem solid var(--panel-line);
  border-radius: 1.25rem;
  box-shadow: 0 1.5rem 4rem rgb(21 35 31 / 9%);
}

.version-panel__header {
  display: flex;
  gap: 1.5rem;
  align-items: flex-start;
  justify-content: space-between;
  padding: 1.75rem 1.75rem 1.5rem;
  border-bottom: 0.0625rem solid var(--panel-line);
}

.version-panel__eyebrow {
  margin: 0 0 0.4rem;
  color: var(--panel-accent);
  font-family: ui-monospace, "Cascadia Code", monospace;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

h2 {
  margin: 0;
  font-family: "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif;
  font-size: clamp(1.55rem, 3vw, 2.15rem);
  font-weight: 620;
  letter-spacing: -0.035em;
}

.version-panel__status {
  display: inline-flex;
  gap: 0.55rem;
  align-items: center;
  margin: 0;
  padding: 0.55rem 0.8rem;
  font-size: 0.84rem;
  font-weight: 700;
  border-radius: 999rem;
}

.version-panel__status--ready {
  color: var(--panel-accent);
  background: var(--panel-accent-soft);
}

.version-panel__status--not_ready {
  color: var(--panel-warning);
  background: var(--panel-warning-soft);
}

.version-panel__status-dot {
  width: 0.5rem;
  height: 0.5rem;
  background: currentColor;
  border-radius: 50%;
  box-shadow: 0 0 0 0.22rem rgb(255 255 255 / 55%);
}

.version-panel__identity {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin: 0;
}

.version-panel__item {
  min-width: 0;
  padding: 1.3rem 1.75rem;
  border-right: 0.0625rem solid var(--panel-line);
  border-bottom: 0.0625rem solid var(--panel-line);
}

.version-panel__item:nth-child(even),
.version-panel__item--wide {
  border-right: 0;
}

.version-panel__item--wide {
  grid-column: 1 / -1;
  border-bottom: 0;
}

dt {
  margin-bottom: 0.45rem;
  color: var(--panel-muted);
  font-size: 0.78rem;
  font-weight: 650;
  letter-spacing: 0.04em;
}

dd {
  margin: 0;
  overflow: hidden;
  font-size: 1rem;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.version-panel__item--primary dd {
  color: var(--panel-accent);
  font-size: 1.2rem;
}

code {
  font-family: ui-monospace, "Cascadia Code", monospace;
  font-size: 0.93em;
}

@media (max-width: 36rem) {
  .version-panel__header {
    flex-direction: column;
  }

  .version-panel__identity {
    grid-template-columns: 1fr;
  }

  .version-panel__item,
  .version-panel__item:nth-child(even) {
    border-right: 0;
    border-bottom: 0.0625rem solid var(--panel-line);
  }

  .version-panel__item--wide {
    grid-column: auto;
    border-bottom: 0;
  }
}
</style>
