<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Station } from './plantReceiver'
import { signedOut } from './energyOwner'
import EnergySignIn from './EnergySignIn.vue'

type Entry = Pick<Station, 'plan' | 'name' | 'park' | 'labels' | 'cloudProject'> & { sample?: boolean }
const props = defineProps<{ sites: Entry[]; current?: number | undefined; localName: string; campuses:{id:string;name:string;members:string[];sample?:boolean}[]; campus:string|null }>()
const emit = defineEmits<{ select: [plan: number]; configure: []; switch:[id:string|null]; create:[] }>()
// Labels group the directory visually only. Readings always use plan IDs.
const parks = computed(() => {
  const byName = new Map<string, Entry[]>()
  for (const site of props.sites) {
    // An own park may carry the same name as the example park.
    const key = (site.sample ? '1' : '0') + site.park
    const group = byName.get(key)
    if (group) group.push(site)
    else byName.set(key, [site])
  }
  return Array.from(byName, ([key, entries]) => ({ key, name: key.slice(1), entries, sample: !!entries[0]?.sample }))
})
const sections = computed(() => [
  { sample: false, title: '我的企业', parks: parks.value.filter(p => !p.sample), campuses: props.campuses.filter(c => !c.sample) },
  { sample: true, title: '示例项目', parks: parks.value.filter(p => p.sample), campuses: props.campuses.filter(c => c.sample) },
])
const activePark = computed(() => parks.value.find(p => p.entries.some(s => s.plan === props.current))?.key)
const closed = ref(new Set<string>())
watch(activePark, name => { if (name != null) closed.value.delete(name) })
function openPark(name: string, entries: Entry[]) {
  if (name !== activePark.value) {
    closed.value.delete(name)
    if (entries[0]) emit('select', entries[0].plan)
  } else if (closed.value.has(name)) closed.value.delete(name)
  else closed.value.add(name)
}
</script>

<template>
  <nav class="directory" aria-label="选择园区与企业">
    <div class="mode" v-if="!localName">
      <button type="button" :aria-pressed="campus===null" @click="emit('switch',null)">单个企业</button>
      <button type="button" :aria-pressed="campus!==null" @click="emit('switch',campuses[0]?.id??'')">零碳园区</button>
    </div>
    <template v-if="campus!==null">
      <template v-for="part in sections" :key="part.title">
      <h3 v-if="!part.sample||part.campuses.length">{{part.sample?part.title:'我的园区'}}</h3>
      <EnergySignIn v-if="!part.sample&&signedOut()" compact />
      <p v-else-if="!part.sample&&!part.campuses.length" class="empty">暂无园区，请在配置管理中新增。</p>
      <button v-for="p in part.campuses" :key="p.id" type="button" :aria-current="p.id===campus?'true':undefined" @click="emit('switch',p.id)">
       <span>{{p.name}}<small>{{p.members.length}} 家企业</small></span>
      </button>
      </template>
    </template>
    <template v-else>
    <template v-for="part in localName?[]:sections" :key="part.title">
    <h3 v-if="!part.sample||part.parks.length">{{part.title}}</h3>
    <EnergySignIn v-if="!part.sample&&signedOut()" compact />
    <div v-else-if="!part.sample&&!part.parks.length" class="empty">
      <p>还没有自己的企业</p>
      <button type="button" data-create-own @click="emit('create')">新建企业</button>
    </div>
    <div v-for="group in part.parks" :key="group.key" class="group">
      <button type="button" data-park-group :aria-expanded="!closed.has(group.key)"
        :class="{ selected: group.key === activePark }" @click="openPark(group.key, group.entries)">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m5 2 6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
        <b>{{group.name}}</b><small>{{group.entries.length}} 家</small>
      </button>
      <div v-show="!closed.has(group.key)" class="enterprises">
        <button v-for="entry in group.entries" :key="entry.plan" type="button"
          :data-park-site="entry.plan" :aria-current="current === entry.plan ? 'true' : undefined"
          @click="emit('select', entry.plan)">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M2 17V8l5-3v4l5-3v4l2-7h3l1 14Zm3-4h2m2 0h2m2 0h2" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>
          <span>{{entry.name}}<small>{{entry.labels.length}} 个计量点 · {{entry.sample?"示例":entry.cloudProject?"云端同步":"仅本机"}}</small></span>
        </button>
      </div>
    </div>
    </template>
    <p v-if="!parks.length && localName" class="local">{{localName}}</p>
    </template>
  </nav>
</template>

<style scoped>
.directory{padding:10px 0;font-size:var(--desktop-font-body,14px);color:#193952;line-height:1.55}
.group+.group{margin-top:10px}
.directory h3{margin:14px 7px 6px;font-size:var(--desktop-font-caption,13px);font-weight:600;color:#5c768f}
.directory button{display:flex;gap:8px;align-items:center;padding:10px 7px;text-align:left;min-height:38px;width:100%;font:inherit;color:inherit;background:transparent;border:0;border-radius:8px;cursor:pointer}
.directory button:hover{background:#e6f0fa}
.directory button:focus-visible{outline:2px solid #1d75bc;outline-offset:-2px}
.directory svg{flex-shrink:0}
.directory b,.directory span{overflow-wrap:anywhere}
.directory button[aria-expanded=true] svg{transform:rotate(90deg)}
.directory small{margin-left:auto;display:block;white-space:nowrap;color:#5c768f;font-weight:400;font-size:var(--desktop-font-caption,12px)}
.enterprises{margin:2px 0 2px 13px;border-left:1px solid #cdddea;padding-left:8px}
.enterprises button{align-items:flex-start;padding:11px 10px;margin:4px 0}
.enterprises svg{margin-top:.13em}
.enterprises small{margin-top:3px}
.directory .selected{color:#0c538f}
.directory [aria-current],.local{background:#e2efff;color:#075699;font-weight:600;box-shadow:inset 3px 0 #1574c8}
.local{padding:12px;border-radius:7px}
.empty{color:#607990;font-size:var(--desktop-font-caption,13px)}
.empty button{color:#075699;background:#e8f1fa;justify-content:center}
.mode{display:grid;grid-template-columns:1fr 1fr;border-radius:9px;padding:3px;background:#e5edf6;margin-bottom:12px;gap:3px}
.mode button{font-size:clamp(12px,.94vw,15px);padding:7px 2px;justify-content:center;text-align:center;font-weight:600}
.mode button[aria-pressed=true]{background:#116dbd;color:white;box-shadow:0 2px 5px #10538d24}
</style>
