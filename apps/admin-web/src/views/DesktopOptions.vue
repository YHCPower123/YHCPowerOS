<script lang="ts">
/** A file on its way to the server, or how that ended. */
export type UploadState = Readonly<{ kind: 'samples' | 'examples'; running: boolean; sent: number; total: number; message: string; failed?: boolean }>;
</script>

<script setup lang="ts">
import { computed } from 'vue';
import type { DesktopCountry, DesktopOptions, DesktopPrograms } from '../api/clientPrograms';

/** What the next installer carries. What this site does not have is shown, but cannot be chosen. */
const props = defineProps<{ desktop: DesktopPrograms; disabled: boolean; upload: UploadState | null }>();
const choice = defineModel<DesktopOptions>({ required: true });
const emit = defineEmits<{ samples: [kind: UploadState['kind'], files: File[]]; cancel: [] }>();

const change = (value: Partial<DesktopOptions>) => {
  const next = { ...choice.value, ...value };
  choice.value = { ...next, projects: next.projects && next.countries.includes('CN') };
};
const china = computed(() => choice.value.countries.includes('CN'));
const why = (country: DesktopCountry) => !country.supported ? '桌面端还不支持' : !country.province ? '服务器上还没有数据' : '';
const chosen = computed(() => props.desktop.countries.filter(country => choice.value.countries.includes(country.code)));
const withoutDistricts = computed(() => chosen.value.filter(country => !country.all).map(country => country.name).join('、'));
const size = (bytes: number) => bytes < 1048576 ? '不到 1 MB' : `约 ${Math.round(bytes / 1048576)} MB`;
const anything = computed(() => props.desktop.countries.some(country => !why(country)));

function level(data: DesktopOptions['data']) {
  const first = props.desktop.countries.find(country => !why(country));
  change({ data, countries: data === 'NONE' ? [] : choice.value.countries.length ? choice.value.countries : first ? [first.code] : [] });
}
function country(code: string, on: boolean) {
  const countries = on ? [...choice.value.countries, code] : choice.value.countries.filter(item => item !== code);
  const all = props.desktop.countries.filter(item => countries.includes(item.code)).every(item => item.all);
  change({ countries, data: choice.value.data === 'ALL' && !all ? 'PROVINCE' : choice.value.data });
}
const mb = (bytes: number) => (bytes / 1048576).toFixed(1);
const percent = computed(() => props.upload?.total ? Math.floor(props.upload.sent * 100 / props.upload.total) : 0);
function add(kind: UploadState['kind'], event: Event) {
  const input = event.target as HTMLInputElement, files = [...input.files ?? []];
  input.value = '';
  if (files.length) emit('samples', kind, files);
}
</script>

<template>
  <fieldset class="options" :disabled="disabled" data-options>
    <legend>基础数据</legend>
    <label><input type="radio" name="desktop-data" :checked="choice.data === 'NONE'" data-level="NONE" @change="level('NONE')" />
      <span><b>不带</b> 安装包约 30 MB。使用时连接本站服务器下载。</span></label>
    <label><input type="radio" name="desktop-data" :checked="choice.data !== 'NONE'" :disabled="!anything" data-level="WITH" @change="level('PROVINCE')" />
      <span><b>带基础数据</b> 装好后就有数据，联网时只同步更新。</span></label>
    <div v-if="choice.data !== 'NONE'" class="inner">
      <p>带哪些国家的数据</p>
      <label v-for="item in desktop.countries" :key="item.code" :class="{ off: why(item) }"><input type="checkbox" :checked="choice.countries.includes(item.code)" :disabled="!!why(item)" :data-country="item.code"
        @change="country(item.code, ($event.target as HTMLInputElement).checked)" /><span>{{ item.name }}<small v-if="why(item)">（{{ why(item) }}）</small></span></label>
      <p>带到哪一级</p>
      <label><input type="radio" name="desktop-level" :checked="choice.data === 'PROVINCE'" data-level="PROVINCE" @change="change({ data: 'PROVINCE' })" />
        <span><b>省级</b> 安装包约 160 MB。含省和市，区县用到时再下载。</span></label>
      <label :class="{ off: withoutDistricts }"><input type="radio" name="desktop-level" :checked="choice.data === 'ALL'" :disabled="!!withoutDistricts" data-level="ALL" @change="change({ data: 'ALL' })" />
        <span><b>全部</b> 安装包约 470 MB。含省、市和全部区县。<small v-if="withoutDistricts">（{{ withoutDistricts }}还没有区县数据）</small></span></label>
      <p class="muted">大小按中国的完整数据计算，本站数据较少时安装包也较小。</p>
      <p>一起带上</p>
      <ul data-contents>
        <li>产品库和基础知识库文章</li>
        <li v-for="item in desktop.contents" :key="item.name" :class="{ off: !item.ready }">{{ item.name }}<small>（{{ item.ready ? size(item.sizeBytes) : '服务器上还没有' }}）</small></li>
      </ul>
      <p>选“全部”时还可以带上</p>
      <label v-for="item in desktop.advanced" :key="item.code" class="off"><input type="checkbox" disabled :data-advanced="item.code" /><span>{{ item.name }}<small>（本站还没有这类内容）</small></span></label>
      <p class="muted">会员才能看的内容不放进安装包，会员打开时从网站读取。</p>
    </div>
  </fieldset>

  <fieldset class="options" :disabled="disabled">
    <legend>电费单识别</legend>
    <label><input type="radio" name="desktop-reader" :checked="!choice.reader" data-reader="off" @change="change({ reader: false })" />
      <span><b>用到时再下载</b> 第一次识别电费单时自动下载，约 109 MB，只下载一次。</span></label>
    <label><input type="radio" name="desktop-reader" :checked="choice.reader" data-reader="on" @change="change({ reader: true })" />
      <span><b>放进安装包</b> 不联网也能识别，安装包增加约 109 MB。</span></label>
  </fieldset>

  <fieldset class="options" :disabled="disabled">
    <legend>仿真机</legend>
    <label><input type="radio" name="desktop-simulator" :checked="!choice.simulator" data-simulator="off" @change="change({ simulator: false })" /><span><b>不带</b></span></label>
    <label :class="{ off: !desktop.sampleReady }"><input type="radio" name="desktop-simulator" :checked="choice.simulator" :disabled="!desktop.sampleReady" data-simulator="on" @change="change({ simulator: true })" />
      <span><b>带仿真机（含样例仿真数据）</b> 几乎不增加大小。<small v-if="!desktop.sampleReady">（服务器上还没有样例仿真数据）</small></span></label>
    <div v-if="!desktop.sampleReady || desktop.stationsReady === false" class="inner">
      <label class="file"><span v-if="!desktop.sampleReady">添加样例仿真数据，只需一次。请同时选择 public-4.dat.gz、reference.gz 和 sites.gz 三个文件。</span><span v-else>还可以添加示例电站数据：有 sites.gz 文件时请选择它，没有就不用管，其他功能不受影响。</span><input type="file" accept=".gz" multiple data-samples :disabled="upload?.running" @change="add('samples', $event)" /></label>
    </div>
    <div v-if="upload?.kind === 'samples'" class="inner" data-upload>
      <template v-if="upload.running">
        <p role="status">{{ upload.sent < upload.total ? `正在上传 ${percent}%，${mb(upload.sent)} / ${mb(upload.total)} MB。请不要关闭或刷新这个页面。` : '已经传完，服务器正在核对。' }}</p>
        <progress :value="percent" max="100" aria-label="上传进度"></progress>
        <div><button type="button" class="quiet" data-upload-cancel @click="emit('cancel')">取消上传</button></div>
      </template>
      <p v-else class="notice" :class="{ error: upload.failed }" :role="upload.failed ? 'alert' : 'status'">{{ upload.message }}</p>
    </div>
  </fieldset>

  <fieldset class="options" :disabled="disabled">
    <legend>示例项目</legend>
    <label><input type="radio" name="desktop-projects" :checked="!choice.projects" data-projects="off" @change="change({ projects: false })" /><span><b>不带</b></span></label>
    <label :class="{ off: !desktop.examplesReady || !china }"><input type="radio" name="desktop-projects" :checked="choice.projects" :disabled="!desktop.examplesReady || !china" data-projects="on" @change="change({ projects: true })" />
      <span><b>带四个示例项目</b> 山东储能、浙江光伏、江苏多模型、广东光储，不登录也能打开看。<small v-if="!desktop.examplesReady">（服务器上还没有示例项目）</small><small v-else-if="!china">（要同时带中国的基础数据）</small></span></label>
    <div v-if="!desktop.examplesReady" class="inner">
      <label class="file"><span>添加示例项目，只需一次。请选择“示例项目.sqlite3”文件。</span><input type="file" accept=".sqlite3" data-examples :disabled="upload?.running" @change="add('examples', $event)" /></label>
    </div>
    <div v-if="upload?.kind === 'examples'" class="inner" data-upload>
      <template v-if="upload.running">
        <p role="status">{{ upload.sent < upload.total ? `正在上传 ${percent}%，${mb(upload.sent)} / ${mb(upload.total)} MB。请不要关闭或刷新这个页面。` : '已经传完，服务器正在核对。' }}</p>
        <progress :value="percent" max="100" aria-label="上传进度"></progress>
        <div><button type="button" class="quiet" data-upload-cancel @click="emit('cancel')">取消上传</button></div>
      </template>
      <p v-else class="notice" :class="{ error: upload.failed }" :role="upload.failed ? 'alert' : 'status'">{{ upload.message }}</p>
    </div>
  </fieldset>

  <fieldset class="options" :disabled="disabled">
    <legend>界面语言</legend>
    <label v-for="item in desktop.languages" :key="item.code" :class="{ off: !item.ready }"><input type="radio" name="desktop-language" :checked="choice.language === item.code" :disabled="!item.ready" :data-language="item.code"
      @change="change({ language: item.code })" /><span>{{ item.name }}<small v-if="!item.ready">（还没有这种语言的版本）</small></span></label>
  </fieldset>
</template>

<style scoped>
.options { display: grid; gap: .5rem; min-width: 0; margin: 0 0 1rem; padding: .75rem 1rem 1rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
legend { padding: 0 .4rem; }
label { display: flex; gap: .55rem; align-items: baseline; }
label input { flex: none; width: auto; }
label b { margin-right: .4rem; }
.off { color: var(--yhc-text-muted); }
.inner { display: grid; gap: .5rem; padding-left: 1.6rem; }
.inner p { margin: .25rem 0 0; }
.file { display: grid; }
progress { width: 100%; max-width: 34rem; }
ul { display: grid; gap: .25rem; margin: 0; padding-left: 1.2rem; }
</style>
