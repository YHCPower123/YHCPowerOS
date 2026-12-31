<script lang="ts">
/** `own`: things of the person looking; they can always be hidden and listed. */
export interface MenuGroup { key: string; title: string; unit: string; own?: boolean; rows: readonly { key: string; title: string; colour: string; n: number | null; line: boolean }[] }
export interface MenuFigure { title: string; value: string; date: string; source: string; parts: readonly { code: string; name: string; value: string }[] }
export interface MenuItem { id: string; title: string; note: string }
</script>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Region } from '../../../../../../packages/ui-components/src/map/regions';
import HelpTip from '../../components/HelpTip.vue';

/** The sidebar of 电力地图: where one is and the way back, the regions below, and what is there, to filter and to open. */
const props = defineProps<{ here: Region; up: Region | undefined; below: readonly { code: string; name: string; n: number; tag: string }[]; groups: readonly MenuGroup[]; off: ReadonlySet<string>;
  figures: readonly MenuFigure[]; unplaced: number; found: readonly { key: string; title: string; type: string; act: () => void }[]; itemsOf: (key: string) => MenuItem[] | null;
  canHide: boolean; detailed: boolean; loading: boolean; noBase: boolean;
  secrets?: readonly { key: string; title: string; rows: readonly MenuItem[] }[]; secretFault?: boolean }>();
const words = defineModel<string>('words', { required: true }), only = defineModel<boolean>('only', { required: true });
const emit = defineEmits<{ go: [code: string]; toggle: [keys: readonly string[], shown: boolean]; show: [id: string]; secret: [id: string] }>();
const levels = { country: '全国', province: '省', city: '市', county: '区县' };
const next = computed(() => ({ country: '选择省份', province: '选择市', city: '选择区县', county: '同级区县' })[props.here.level]);
const nextTitle = computed(() => props.here.level === 'province' && props.below[0] && !props.below[0].code.endsWith('00') ? '选择区县' : next.value);
const open = ref(new Set(['regions', 'content'])), listed = ref(''), shown = ref(30), picked = ref("");
const fold = (key: string) => { if (!open.value.delete(key)) open.value.add(key); };
// The list belongs to one region; what was open there says nothing about the next one.
watch(() => props.here.code, () => { shown.value = 30; });
const list = computed(() => listed.value && !listed.value.startsWith('secret-') ? props.itemsOf(listed.value) : null);
function look(key: string) { listed.value = listed.value === key ? '' : key; shown.value = 30; }
const keys = (group: MenuGroup) => group.rows.map(row => row.key), on = (group: MenuGroup) => group.rows.some(row => !props.off.has(row.key));
const listable = (key: string) => !key.startsWith('LINE') && (key === 'COMPANY' || key === 'RECORD' || key === 'HALL' || props.detailed && props.here.level !== 'country');
const count = (n: number) => n.toLocaleString('zh-CN');
function choose(row: { act: () => void }) { words.value = ''; row.act(); }
function openItem(id: string) { picked.value = id; emit('show', id); }
</script>

<template>
  <div class="map-menu" data-energy-map-menu data-web-allow>
    <div class="where"><button v-if="up" type="button" class="up" data-up @click="emit('go', up.code)">‹ 返回{{ up.name }}</button><small>{{ levels[props.here.level] }}</small><b data-here>{{ props.here.name }}</b></div>
    <div class="find"><input v-model="words" type="search" maxlength="40" aria-label="查找地区、电站或公司" placeholder="查找地区、电站或公司">
      <ul v-if="found.length"><li v-for="row in found" :key="row.key"><button type="button" @click="choose(row)"><span>{{ row.title }}</span><small>{{ row.type }}</small></button></li></ul>
      <p v-else-if="words.trim().length > 1">没有找到。先选择一个省，再查找省内的电站。</p></div>
    <slot />
    <section v-if="below.length"><button type="button" class="head" data-section="regions" :aria-expanded="open.has('regions')" @click="fold('regions')">{{ nextTitle }}<i aria-hidden="true">›</i></button>
      <div v-if="open.has('regions')" class="regions"><button v-for="row in below" :key="row.code" type="button" class="row" :data-region="row.code" :aria-current="row.code === props.here.code ? 'true' : undefined" @click="emit('go', row.code)"><span>{{ row.name }}<em v-if="row.tag">{{ row.tag }}</em></span><small v-if="row.n">{{ count(row.n) }}</small></button></div></section>
    <section><button type="button" class="head" data-section="content" :aria-expanded="open.has('content')" @click="fold('content')">地图内容<i aria-hidden="true">›</i></button>
      <template v-if="open.has('content')">
        <label v-if="canHide && props.here.level !== 'country'" class="only"><input v-model="only" type="checkbox" data-only>只显示{{ props.here.name }}</label>
        <div v-for="group in groups" :key="group.key" class="group" :data-group="group.key">
          <label class="title"><input v-if="(canHide || group.own) && group.rows.length" type="checkbox" :checked="on(group)" @change="emit('toggle', keys(group), ($event.target as HTMLInputElement).checked)">{{ group.title }}<small v-if="!group.rows.length">暂无</small></label>
          <template v-for="row in group.rows" :key="row.key">
            <div class="kind"><input v-if="canHide || group.own" type="checkbox" :checked="!off.has(row.key)" :aria-label="`显示${group.title}：${row.title}`" @change="emit('toggle', [row.key], ($event.target as HTMLInputElement).checked)">
              <component :is="listable(row.key) ? 'button' : 'span'" class="what" :type="listable(row.key) ? 'button' : undefined" :data-list="row.key" :aria-expanded="listable(row.key) ? listed === row.key : undefined" @click="listable(row.key) && look(row.key)"><u :class="{ line: row.line }" :style="{ background: row.colour }" />{{ row.title }}<b v-if="row.n !== null">{{ count(row.n) }} {{ group.unit }}</b><i v-if="listable(row.key)" aria-hidden="true">›</i></component></div>
            <div v-if="listed === row.key && listable(row.key)" class="items" data-items>
              <button v-for="item in list?.slice(0, shown)" :key="item.id" type="button" class="row" :aria-current="item.id === picked ? 'true' : undefined" @click="openItem(item.id)"><span>{{ item.title }}</span><small>{{ item.note }}</small></button>
              <button v-if="list && list.length > shown" type="button" class="row more" @click="shown += 50">再显示 {{ Math.min(50, list.length - shown) }} 个</button>
              <p v-if="!list">正在加载…</p></div>
          </template></div>
        <p v-if="unplaced" class="soft" data-unplaced>全省还有 {{ count(unplaced) }} 处内容只知道所在省，没有计入。</p>
      </template></section>
    <section v-if="figures.length" data-figures><button type="button" class="head" :aria-expanded="!open.has('no-figures')" @click="fold('no-figures')">地区合计<i aria-hidden="true">›</i></button>
      <ul v-if="!open.has('no-figures')"><li v-for="row in figures" :key="row.title" :title="`资料日期 ${row.date}`"><div><span>{{ row.title }}</span><b>{{ row.value }}</b></div>
        <button v-for="part in row.parts" :key="part.code" type="button" class="row" :data-figure-part="part.code" @click="emit('go', part.code)"><span>{{ part.name }}</span><small>{{ part.value }}</small></button>
        <small v-if="row.source" class="from">{{ row.source }}，{{ row.date }}</small></li></ul></section>
    <section v-if="secrets?.length" data-secrets><button type="button" class="head" :aria-expanded="open.has('secrets')" @click="fold('secrets')">内部资料<i aria-hidden="true">›</i></button>
      <template v-if="open.has('secrets')">
        <p v-if="props.here.level === 'country'" class="soft">先选择一个省。</p><p v-else-if="secretFault" class="soft" role="alert">没有读到内部资料，请稍后重新选择这个省。</p>
        <template v-for="group in secrets" v-else :key="group.key">
          <button type="button" class="what" :aria-expanded="listed === `secret-${group.key}`" :data-secret-group="group.key" :disabled="!group.rows.length" @click="look(`secret-${group.key}`)">{{ group.title }}<b>{{ group.rows.length ? `${count(group.rows.length)} 条` : '暂无' }}</b><i aria-hidden="true">›</i></button>
          <div v-if="listed === `secret-${group.key}` && group.rows.length" class="items"><button v-for="row in group.rows.slice(0, shown)" :key="row.id" type="button" class="row" data-secret-row @click="emit('secret', row.id)"><span>{{ row.title }}</span><small>{{ row.note }}</small></button>
            <button v-if="group.rows.length > shown" type="button" class="row more" @click="shown += 50">再显示 {{ Math.min(50, group.rows.length - shown) }} 个</button></div></template></template></section>
    <p class="soft source">数据说明<HelpTip label="数据说明">位置为大致位置，只供了解情况和初步选址参考，不能用于施工和接入设计。接入条件以电网企业的批复为准。线路走向来自 OpenStreetMap 贡献者（ODbL 许可），站点和电站主要来自公开的全国输电网数据集，部分资料不完整。电站所在的市和区县按位置推算，靠近边界的可能有出入。{{ noBase ? '底图正在申请，现在只显示各省名称和电网。' : '' }}</HelpTip></p>
  </div>
</template>

<style scoped>
.map-menu { padding: 4px 0 16px; font-size: var(--desktop-font-body, 14px); line-height: 1.45; color: #16263a; }
button { font: inherit; color: inherit; text-align: left; cursor: pointer; background: none; border: 0; }
button:focus-visible, input:focus-visible { outline: 2px solid #0d64b8; outline-offset: -2px; }
.where { margin: 2px 0 10px; padding: 11px 12px; background: #f0f5fa; border-radius: 10px; }
.where small { display: block; } .where b { display: block; font-size: 15px; font-weight: 600; }
.up { min-height: 28px; padding: 0 0 6px; color: #0d64b8; }
small { flex: none; font-size: 12px; color: #5a6b7f; }
.find { position: relative; margin-bottom: 10px; }
.find input { width: 100%; height: 34px; padding: 0 10px; font: inherit; font-size: 13px; background: #fff; border: 1px solid #d3deea; border-radius: 8px; }
.find ul, .find > p { margin: 4px 0 0; padding: 4px; list-style: none; background: #fff; border: 1px solid #d3deea; border-radius: 8px; }
.find > p { padding: 8px 10px; font-size: 13px; color: #5a6b7f; }
.find li button, .row { display: flex; gap: 8px; align-items: center; justify-content: space-between; width: 100%; min-height: 32px; padding: 3px 10px; font-size: 13px; border-radius: 7px; }
.find li button:hover, .row:hover, .what:is(button):hover { background: #eaf2fa; }
.row[aria-current] { color: #fff; background: #0d64b8; } .row[aria-current] small { color: #fff; }
.row span, .find li span { min-width: 0; overflow-wrap: anywhere; }
em { margin-left: 6px; padding: 0 5px; font-size: 12px; font-style: normal; color: #0d64b8; background: #e1eefb; border-radius: 4px; }
section { padding: 4px 0; border-top: 1px solid #e1e9f1; }
.head { display: flex; align-items: center; width: 100%; min-height: 36px; padding: 4px 4px; font-weight: 600; }
i { margin-left: auto; font-style: normal; color: #77879a; transition: transform .15s; } [aria-expanded=true] > i { transform: rotate(90deg); }
.regions { max-height: 15.5rem; overflow: auto; }
.only, .title, .kind { display: flex; gap: 8px; align-items: center; padding: 0 4px; }
.only { min-height: 32px; font-size: 13px; color: #0d64b8; cursor: pointer; }
.title { min-height: 30px; font-size: 13px; font-weight: 600; } .title small { font-weight: 400; }
input[type=checkbox] { flex: none; margin: 0; }
.kind { padding-left: 20px; }
.what { display: flex; flex: 1; gap: 8px; align-items: center; min-width: 0; min-height: 29px; padding: 2px 4px; font-size: 13px; border-radius: 6px; }
.what b { margin-left: auto; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; } .what i { margin-left: 0; }
u { flex: none; width: 9px; height: 9px; border-radius: 50%; } u.line { width: 14px; height: 3px; border-radius: 2px; }
.items { max-height: 18rem; margin: 2px 0 6px 20px; overflow: auto; border-left: 2px solid #d3e3f3; }
.items p { margin: 4px 10px; font-size: 13px; color: #5a6b7f; } .more { color: #0d64b8; }
ul { margin: 0; padding: 0; list-style: none; } [data-figures] li { padding: 3px 4px; font-size: 13px; } [data-figures] li > div { display: flex; justify-content: space-between; } .from { display: block; line-height: 1.5; }
.soft { margin: 6px 4px; font-size: 12px; color: #5a6b7f; } .source { display: flex; gap: 4px; align-items: center; padding-top: 6px; border-top: 1px solid #e1e9f1; }
</style>
