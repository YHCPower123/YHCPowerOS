<script setup lang="ts">
import { computed } from 'vue';
import type { FileGroup, UpdateFiles } from '../api/systemUpdate';

const props = defineProps<{ files: UpdateFiles }>();
const titles: Readonly<Record<FileGroup, string>> = { web: '用户网页', admin: '总后台网页', app: '网站程序', migrations: '数据库结构', tools: '更新工具' };
const problems = { MISSING: '没有下载到', DIFFERENT: '和发布的不一样', EXTRA: '发布里没有这个文件' } as const;
const groups = computed(() => (Object.keys(titles) as FileGroup[]).flatMap(key => props.files.groups?.filter(row => row.key === key) ?? []));
const compared = computed(() => props.files.checked !== undefined);
const wrong = computed(() => props.files.wrong ?? []);
const more = computed(() => props.files.changed - (props.files.list?.length ?? 0));
</script>

<template>
  <div class="files" data-files>
    <p v-if="!compared">这次要更换 <b>{{ files.changed }}</b> 个文件，新版本共 {{ files.total }} 个。</p>
    <p v-else-if="wrong.length" class="wrong"><b>比对没有通过</b>，已经比对一致 {{ files.checked }} 个，共 {{ files.total }} 个。</p>
    <p v-else-if="files.checked === files.total"><b>比对通过</b>，{{ files.total }} 个文件全部一致，其中 {{ files.changed }} 个有变化。</p>
    <p v-else>正在比对，已经一致 <b>{{ files.checked }}</b> 个，共 {{ files.total }} 个。</p>
    <ul v-if="wrong.length" class="wrong names"><li v-for="row in wrong" :key="row.name">{{ row.name }}：{{ problems[row.problem] }}</li></ul>
    <div v-if="groups.length" class="table-scroll" tabindex="0"><table>
      <thead><tr><th>目录</th><th>全部文件</th><th>有变化</th></tr></thead>
      <tbody><tr v-for="row in groups" :key="row.key"><td>{{ titles[row.key] }}</td><td>{{ row.total }}</td><td>{{ row.changed }}</td></tr></tbody>
    </table></div>
    <details v-if="files.list?.length"><summary>查看有变化的文件</summary>
      <ul class="names"><li v-for="row in files.list" :key="row.name">{{ row.name }} <span class="muted">{{ row.change === 'NEW' ? '新增' : '修改' }}</span></li></ul>
      <p v-if="more > 0" class="muted">还有 {{ more }} 个没有列出。</p>
    </details>
  </div>
</template>

<style scoped>
.files { margin: 1rem 0; }
.names { max-height: 18rem; margin: .5rem 0 0; padding: 0; overflow: auto; font-size: .9rem; list-style: none; }
.names li { word-break: break-all; }
.wrong { color: var(--yhc-danger); }
summary { cursor: pointer; }
</style>
