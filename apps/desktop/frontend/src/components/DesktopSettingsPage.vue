<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { defaults, validConfig, configKey, energyKey, type Config } from "../features/tools/energyLab";
import ProductionSetup from "../features/tools/ProductionSetup.vue";
import {plantDefaults,productionError} from "../features/tools/production";
import PlantMeterBoard from "../features/tools/PlantMeterBoard.vue";
const plantScope=ref(false);

import CampusSettings from '../features/tools/CampusSettings.vue'
import {companyError} from '../features/tools/enterpriseSettings'
import {configureEnterprise,directoryKey,saved as directory,directoryFault,valid,discover} from '../features/tools/campusDirectory'
import type {Station} from '../features/tools/plantReceiver'
import {accountKey,signedOut} from '../features/tools/energyOwner'
import {merge} from '../features/tools/energyWorkspace'
import EnergySignIn from '../features/tools/EnergySignIn.vue'
directory.value=discover(directory.value,[])
const orgDraft=ref(discover(directory.value,[]))
// Changes that arrive from the account while this page is open keep the edits made here.
watch(directory,(next,old)=>{orgDraft.value=merge(old,orgDraft.value,next)},{flush:'sync'})
function found(sites:Station[]){directory.value=discover(directory.value,sites)}
const orgDirty=computed(()=>JSON.stringify(directory.value)!==JSON.stringify(orgDraft.value))

import EnergySyncSetup from "../features/tools/EnergySyncSetup.vue";
import {bookKey,bookError,freshBook,readBook,connectionProblem,validChannels} from "../features/tools/deviceAccess";
import AlarmSetup from "../features/tools/AlarmSetup.vue";
import EnergySetup from "../features/tools/EnergySetup.vue";
import type { ScreenId } from "../app/screen";
import { guardPreview, isWebEdition, webGuideKey } from "../application/webEdition";
import WebPreviewNotice from "./WebPreviewNotice.vue";
import { accessNotice, accessTo, accountAccessKey, missingAccess } from "../application/accountAccess";
import { defaultOrder, normalizeOrder, preferenceKey, fontPreferenceKey, type FontSize, type NavEntry } from "../app/desktopNavigation";

const props = defineProps<{
  items: readonly NavEntry[];
  visible: readonly ScreenId[];
  size: FontSize;
  initialDevices?: boolean;
}>();
const emit = defineEmits<{ save: [order: ScreenId[], size: FontSize]; leave: [target?: ScreenId]; 'access-needed': [screen: ScreenId] }>();

const webEdition = isWebEdition();
const openWebGuide = inject(webGuideKey, () => {});
function guardSettings(event: Event) {
  if (webEdition) guardPreview(event, () => openWebGuide("配置管理"));
}
const lab = inject(energyKey)!;
const copyConfig=():Config=>JSON.parse(JSON.stringify(lab.config.value));
const draft=ref(copyConfig());
const labDirty=computed(()=>JSON.stringify(draft.value)!==JSON.stringify(lab.config.value));
const bookFailure=ref(false);
const savedBook=ref(freshBook());
try{savedBook.value=readBook()}catch{bookFailure.value=true}
const cloneBook=()=>JSON.parse(JSON.stringify(savedBook.value)) as typeof savedBook.value;
const book=ref(cloneBook());
const bookDirty=computed(()=>JSON.stringify(book.value)!==JSON.stringify(savedBook.value));
const sections = [
  { id:"order", label:"导航排序", icon:"M4 5h16M4 12h16M4 19h16", hint:"使用箭头调整快捷入口在左栏中的显示顺序。" },
  { id:"regular", label:"常驻入口", icon:"M3 4h18v16H3zM9 4v16", hint:"选择保留在桌面左栏的常用入口。隐藏后仍可从这里打开。" },
  { id:"plugins", label:"工具插件", icon:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", hint:"按需添加工具快捷入口。隐藏快捷入口不影响工具库中的原功能。" },
  { id:"display", label:"显示设置", icon:"M4 6V4h16v2M12 4v16m-4 0h8", hint:"调整当前设备上的桌面字号，与工作区顶部的字体选择同步。" },
  { id:"devices", label:"设备接入", icon:"M3 4h18v6H3zM3 14h18v6H3zM6 7h2M6 17h2", hint:"查看工厂接入状态、采集周期和各电表最近一次读数。" },
  { id:"production",label:"生产工艺",icon:"M3 20V9l6 4V9l6 4V4h5v16zM7 17h1m4 0h1m4 0h1",hint:"设置产品的工序、设备、原材料、运输和报废回收。只统计已启用的企业。" },
  {id:"points",label:"点位管理",icon:"M4 6h16M4 12h16M4 18h16M7 4v4m9 2v4m-6 2v4",hint:"管理设备的采集点、数据类型和工程单位。工厂电表按接入点表自动更新。"},
  {id:"sync",label:"云端同步",icon:"M7 18H6a5 5 0 1 1 1-10 6 6 0 0 1 11 1 4.5 4.5 0 0 1 0 9h-2M9 15l3-3 3 3m-3-3v9",hint:"选择要同步的设备并试算费用。目前不会开通服务，也不会上传设备和读数。企业和园区会随账号保存。"},
  {id:"alarms",label:"告警管理",icon:"M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM9 20q3 4 6 0",hint:"设置每个点位的告警上下限，保存后对新读数生效。"}, 
  {id:"campus",label:"园区管理",icon:"M3 21V3h10v18M13 9h8v12M1 21h22M6 7h4M6 11h4M6 15h4",hint:"编辑园区和成员企业。"},
  {id:"companies",label:"企业管理",icon:"M3 21V4h13v17M7 9h5M7 14h5M16 12h5v9H1",hint:"选择企业后，设置各类能源的设备、点位和排放因子。"},
  {id:"receiver",label:"采集服务",icon:"M2 12h4l4-8 4 16 4-8h4",hint:"管理数据采集。企业设备请在企业管理中设置。"}
] as const;
const sizes = [{id:"small",label:"小"},{id:"medium",label:"中"},{id:"large",label:"大"}] as const;
const selectedCompany=ref(props.initialDevices?configureEnterprise.value:'')
const revision=ref(0)
const section = ref<(typeof sections)[number]>(props.initialDevices ? (lab.configureProduction.value ? sections[5] : sections[10]) : sections[0]);
const initialProduct=props.initialDevices&&lab.configureProduction.value?lab.configureProduct.value:0;
const points=computed(()=>section.value.id==="points");
const sync=computed(()=>section.value.id==="sync");
const energyCategory=computed(()=>["devices","points","production","sync","alarms","campus","companies","receiver"].includes(section.value.id));
const directoryMode=computed(()=>section.value.id==='companies'||section.value.id==='campus')
// The settings of energy management follow the same rule as its page.
const access=inject(accountAccessKey,computed(()=>null));
const energyMissing=computed(()=>webEdition?null:missingAccess(access.value,"iot-operations"));
const energyNotice=computed(()=>energyMissing.value&&accessNotice("能碳管理",energyMissing.value.need));
const menuOrder=computed(()=>[...sections.slice(0,4),...accessTo(access.value,"iot-operations").level==="HIDE"?[]:[sections[10],sections[9],sections[11],sections[8],sections[5],sections[7]]]);
const alarms=computed(()=>section.value.id==="alarms");
const alarmForm=ref<InstanceType<typeof AlarmSetup>>();
const busy=computed(()=>!!alarmForm.value?.saving);
const production=computed(()=>section.value.id==="production");
const devices = computed(()=>section.value.id==="devices");
const itemsById = computed(() => new Map(props.items.map(item => [item.id, item])));
const order = ref([...props.visible]);
const size = ref(props.size);
const heading = ref<HTMLElement>();
const body = ref<HTMLElement>();
const message = ref("");
const error = ref("");
const filter = ref("");
const ordered = computed(() => section.value.id === "order");
const appearance = computed(() => section.value.id === "display");
const navDirty = computed(() => order.value.join() !== props.visible.join());
const dirty = computed(() => orgDirty.value || !!alarmForm.value?.dirty || bookDirty.value || labDirty.value || navDirty.value || size.value !== props.size);
const rowList = computed(() => {
  if (ordered.value) return order.value.flatMap(id => itemsById.value.get(id) ?? []);
  if (section.value.id === "regular") return defaultOrder.flatMap(id => itemsById.value.get(id) ?? []);
  const q = filter.value.trim().toLowerCase();
  return props.items.filter(item => item.tool && (item.label + item.short).toLowerCase().includes(q));
});
watch([order, size, draft, book, orgDraft], () => { message.value = ""; error.value = ""; }, {deep:true, flush:"sync"});
function select(item: typeof section.value) {
  if (busy.value) return;
  if ((item.id==="alarms")!==alarms.value && dirty.value) {
    error.value="请先保存或取消当前修改，再切换告警设置。";return;
  }
  if(item.id==="alarms"||alarms.value){error.value="";message.value=""}
  section.value = (item.id==='devices'||item.id==='points')?sections[10]:item;
  filter.value = "";
  if (body.value) body.value.scrollTop = 0;
}
function move(index: number, delta: -1 | 1) {
  const id = order.value[index];
  if (!id || index < 0 || index+delta < 0 || index+delta >= order.value.length) return;
  order.value.splice(index, 1);
  order.value.splice(index + delta, 0, id);
}
function toggle(id: ScreenId) {
  const i = order.value.indexOf(id);
  if (i >= 0) order.value.splice(i,1);
  else order.value.push(id);
}
function cancel() {
  if (busy.value) return;
  if (alarms.value){alarmForm.value?.cancel();error.value="";message.value="已取消本次修改";return}
  orgDraft.value=discover(directory.value,[]);revision.value++;
  draft.value=copyConfig();book.value=cloneBook();
  order.value = [...props.visible];
  size.value = props.size;
  message.value = "已取消本次修改";
}
function reset() {
  if (busy.value) return;
  if(alarms.value){alarmForm.value?.reset();error.value=""}
  else if(sync.value){delete book.value.plannedPacks;book.value.mode="local";book.value.selected=[];book.value.includeHost=false;book.value.includeSeries=false}
  else if(points.value)delete draft.value.channels;
  else if(production.value) draft.value.production=plantDefaults(draft.value.target);
  else if(devices.value) draft.value={...defaults(),production:draft.value.production??plantDefaults()};
  else if (appearance.value) size.value = "medium";
  else order.value = normalizeOrder(null, props.items);
  message.value = dirty.value ? "默认值已载入，请保存更改" : "当前已是默认设置";
}
// Only persist changed preferences. Never publish a new in-memory layout after a failed write.
function saveChanges(leaveAfter=false,target?:ScreenId) {
  if(busy.value)return;
  if(!alarms.value){
    if(save()&&leaveAfter) emit("leave",target);
    return;
  }
  const form=alarmForm.value;
  if(!form)return;
  void form.save().then(why=>{
    error.value=why;
    if(!why){
      message.value="告警规则已保存到本机";
      if(leaveAfter)emit("leave",target);
    }
  });
}
watch(()=>alarmForm.value?.dirty,()=>{if(alarms.value){error.value="";message.value=""}});
function save() {
  const next = normalizeOrder(order.value, props.items);
  if(signedOut()&&(orgDirty.value||bookDirty.value||labDirty.value)){error.value='请先登录，再保存能碳管理的设置。';return false}
  const writes: [string,string][] = [];
  if(orgDirty.value||bookDirty.value){
    // Source directories may contain namesakes. Block only newly introduced conflicts.
    const duplicate=(items:{id:string;name:string}[],old:{id:string;name:string}[])=>items.some(item=>
      !old.some(v=>v.id===item.id&&v.name===item.name)&&items.some(v=>v.id!==item.id&&v.name.trim()===item.name.trim()))
    if(duplicate(orgDraft.value.companies.filter(c=>!c.hidden),directory.value.companies.filter(c=>!c.hidden))||
       duplicate(orgDraft.value.parks,directory.value.parks)){error.value='企业或园区名称已存在。';return false}
    const problem=companyError(orgDraft.value,book.value)
    if(problem||directoryFault){error.value=problem||'企业信息无法读取，原资料没有改动。';return false}
  }
  // Persist the owner even if its row came from discovery, so it survives an offline restart.
  if(orgDirty.value||(bookDirty.value&&[...book.value.devices,...book.value.gateways??[]].some(d=>d.enterpriseId))){
    if(directoryFault||!valid(orgDraft.value)){error.value='企业与园区信息无法保存，已保留原设置。';return false}
    writes.push([accountKey(directoryKey),JSON.stringify(orgDraft.value)])
  }
  if(bookDirty.value){
    const reason=bookFailure.value?"原有设备资料读取失败，为避免丢失，暂不能保存。":bookError(book.value);
    if(reason){
      select(connectionProblem(book.value.devices,book.value.gateways)?sections[4]:sections[7]);error.value=reason;return false;
    }
    writes.push([accountKey(bookKey),JSON.stringify(book.value)]);
  }
  if(labDirty.value){
    if(!validChannels(draft.value)){select(sections[11]);error.value="请填写有效的点位别名和大于 0 且不超过 1000 的倍率，SOC 固定为 1。";return false}
    if(lab.background.value?.desired||lab.checking.value){
      error.value="请先在采集服务中停止后台采集，再保存。当前修改已保留。";
      return false;
    }
    const why=draft.value.production?productionError(draft.value.production):"";
    if(why){select(sections[5]); error.value=why; return false}
    if(lab.warning.value || !validConfig(draft.value)){
      select(sections[11]);
      error.value=lab.warning.value || "请核对设备名称（最多 24 字）及燃气因子（大于 0 且不超过 10）";
      return false;
    }
    writes.push([accountKey(configKey), JSON.stringify(draft.value)]);
  }
  if (navDirty.value) writes.push([preferenceKey, JSON.stringify({ version:1, visible:next })]);
  if (size.value !== props.size) writes.push([fontPreferenceKey,size.value]);
  const previous: [string,string|null][] = [];
  try {
    for (const [key,value] of writes) {
      const old = localStorage.getItem(key);
      localStorage.setItem(key,value);
      previous.push([key,old]);
    }
  } catch {
    try {
      for (const [key,old] of previous.reverse()) {
        if (old === null) localStorage.removeItem(key);
        else localStorage.setItem(key,old);
      }
      error.value = "没有保存成功，原设置不变。请检查电脑空间后重试。";
    } catch { error.value = "可能只保存了部分设置，请检查后重新保存。"; }
    return false;
  }
  if(orgDirty.value)directory.value=discover(orgDraft.value,[]);
  if(bookDirty.value){savedBook.value=JSON.parse(JSON.stringify(book.value));lab.refreshPoints?.()}
  if(labDirty.value) lab.apply(draft.value);
  emit("save",next,size.value);
  error.value = "";
  message.value = "已保存到本机";
  return true;
}

const pending = ref<{target: ScreenId | undefined}>();
const confirm = ref<HTMLDialogElement>();
function leave(target?: ScreenId) {
  if (busy.value)return;
  if (!dirty.value) return emit("leave",target);
  pending.value = {target};
  nextTick(() => confirm.value?.showModal?.());
}
function resolve(action: "stay"|"discard"|"save") {
  const target = pending.value?.target;
  confirm.value?.close?.();
  pending.value = undefined;
  if (action === "stay") return;
  if (action === "save")return saveChanges(true,target);
  emit("leave",target);
}
function beforeExit(event: BeforeUnloadEvent) {
  if (dirty.value) { event.preventDefault(); event.returnValue = true; }
}
onMounted(() => {
  configureEnterprise.value='';lab.configureProduction.value=false;
  heading.value?.focus();
  window.addEventListener("beforeunload",beforeExit);
});
onUnmounted(() => window.removeEventListener("beforeunload",beforeExit));
</script>

<template>
  <div class="settings" data-settings-page @keydown.esc="!pending && leave()">
    <aside class="categories">
      <div class="identity">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h4m4 0h8M4 12h9m4 0h3M4 18h3m4 0h9"/><circle cx="10" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/></svg>
        <strong>配置管理</strong>
      </div>
      <nav aria-label="配置分类">
        <template v-for="item in menuOrder" :key="item.id">
          <span v-if="item.id==='companies'" class="group">能碳管理</span>
          <span v-if="item.id==='order' || item.id==='display'" class="group">{{ item.id==='order' ? '桌面导航' : '外观' }}</span>
          <button type="button" :data-category="item.id" :aria-current="section.id===item.id?'page':undefined" @click="select(item)">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="item.icon"/></svg>{{ item.label }}
          </button>
        </template>
      </nav>
      <div v-if="!webEdition" class="local-note">设置保存在本机<br>离线也可使用</div>
    </aside>
    <main aria-label="配置管理" class="settings-workspace" @click.capture="guardSettings" @mousedown.capture="guardSettings" @keydown.capture="guardSettings">
      <header class="utility">
        <span>配置管理 <i>/</i> {{ energyCategory ? '能碳管理' : appearance ? '外观' : '桌面导航' }}</span>
        <slot name="drag" />
        <button type="button" data-return-desktop @click="leave()"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M10 5l-7 7 7 7M4 12h17"/></svg>返回桌面</button>
        <slot name="caption" />
      </header>
      <div class="page-body" ref="body">
        <WebPreviewNotice v-if="webEdition" text="网页端展示配置管理的页面样式，实际配置请到桌面端。" @open="openWebGuide('配置管理')" />
        <section class="page-inner" aria-labelledby="config-heading">
          <h1 id="config-heading" tabindex="-1" ref="heading">{{section.label}}</h1>
          <p class="help">{{section.hint}}</p>
          <p v-if="energyCategory && bookFailure" role="alert">设备资料读取失败，原资料没有改动。其他设备不受影响。</p>
          <EnergySignIn v-if="energyCategory && signedOut()" />
          <WebPreviewNotice v-else-if="energyCategory && energyNotice" data-access-notice :text="energyNotice.text" :action="energyNotice.action" @open="emit('access-needed', 'iot-operations')" />
          <CampusSettings v-else-if="directoryMode" :key="revision" :park="section.id==='campus'" :locked="bookFailure||directoryFault" v-model="orgDraft" v-model:devices="book" v-model:config="draft" v-model:selected="selectedCompany" @discovered="found"/>
          <template v-else-if="section.id==='receiver'">
           <PlantMeterBoard setup-mode :locked="bookFailure" @profile="plantScope=$event" />
           <EnergySetup v-if="!plantScope||lab.background.value||lab.active.value||book.park" v-model="draft" :routed="!!book.park" :dirty="labDirty||bookDirty" />
          </template>
          <AlarmSetup v-else-if="alarms" ref="alarmForm"/>
          <EnergySyncSetup v-else-if="sync" v-model="book" :locked="bookFailure" @go="select(sections[4])"/>
          <ProductionSetup v-else-if="production" :book="book" :locked="bookFailure" :running="!!lab.background.value?.desired" v-model="draft" :initial-product="initialProduct"/>
          <div v-else-if="appearance" class="panel appearance">
            <h2>桌面字号</h2>
            <div role="group" aria-label="桌面字号" class="sizes">
              <button v-for="option in sizes" :key="option.id" type="button" :data-setting-size="option.id" :aria-pressed="size===option.id" @click="size=option.id">
                <span :class="option.id">Aa</span>{{option.label}}
              </button>
            </div>
            <div class="sample" :class="size">字号预览　园区用电量　1,250 kWh</div>
          </div>
          <div v-else class="panel">
            <div class="list-head">
              <strong>{{ ordered ? '左栏顺序' : '入口名称' }} <em>{{ rowList.length }}</em></strong>
              <input v-if="section.id==='plugins'" v-model="filter" type="search" aria-label="搜索工具插件" placeholder="搜索工具插件" />
              <span v-else>{{ ordered ? '顺序　 /　显示' : '在左栏显示' }}</span>
            </div>
            <p v-if="!rowList.length" class="no-matches">{{ ordered ? "尚未添加快捷入口" : "未找到匹配的工具" }}</p>
            <div v-for="(item,index) in rowList" :key="item.id" :data-nav-item="item.id" class="row">
              <span v-if="ordered" class="number">{{ String(index+1).padStart(2,'0') }}</span>
              <span class="row-name">{{item.label}}</span>
              <div v-if="ordered" class="arrows">
                <button type="button" data-up :aria-label="'上移'+item.label" :disabled="index===0" @click="move(index,-1)"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 11l6-6 6 6m-6-6v14"/></svg></button>
                <button type="button" data-down :aria-label="'下移'+item.label" :disabled="index===order.length-1" @click="move(index,1)"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 13l6 6 6-6m-6 6V5"/></svg></button>
              </div>
              <button v-else type="button" class="jump" :data-open-nav="item.id" :aria-label="'打开'+item.label" @click="leave(item.id)">打开</button>
              <label class="switch">
                <input type="checkbox" :aria-label="'在左栏显示'+item.label" :checked="order.includes(item.id)" @change="toggle(item.id)" />
              </label>
            </div>
          </div>
          <p v-if="ordered" class="tip">如需添加入口，请前往“常驻入口”或“工具插件”。</p>
        </section>
      </div>
      <footer class="actions">
        <button type="button" v-if="!directoryMode&&section.id!=='receiver'" class="reset" data-reset-nav @click="reset">{{alarms?'恢复默认告警':sync?'恢复仅本机':points?'恢复默认点位':production?'恢复示例工艺':devices?'恢复默认设备':appearance?'恢复默认字号':'恢复默认导航'}}</button>
        <span v-if="error" role="alert">{{ error }}</span>
        <span v-else role="status">{{ message || (dirty ? '更改尚未保存' : '') }}</span>
        <button type="button" data-cancel-nav :disabled="!dirty" @click="cancel">取消更改</button>
        <button type="button" class="primary" data-save-nav :disabled="!dirty||busy" @click="saveChanges()">保存更改</button>
      </footer>
    </main>
    <dialog v-if="pending" ref="confirm" role="alertdialog" aria-labelledby="leave-title" @cancel.prevent="resolve('stay')" @keydown.esc.stop>
      <h2 id="leave-title">配置有未保存的更改</h2>
      <p>离开前要保存本次修改吗？</p>
      <div>
        <button type="button" data-continue-settings autofocus @click="resolve('stay')">继续编辑</button>
        <button type="button" data-discard-settings @click="resolve('discard')">放弃更改</button>
        <button type="button" class="primary" data-save-leave @click="resolve('save')">保存并离开</button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.settings { display:grid; grid-template-columns:224px minmax(0,1fr); width:100%; height:100dvh; flex:1 1 auto; min-height:0; color:#193654; background:#f3f6fa; font-size:var(--desktop-font-body); }
.settings button,.settings input { font:inherit; }
.settings button { display:inline-flex; justify-content:center; align-items:center; gap:7px; border:1px solid #cfdbe7; border-radius:6px; padding:0 14px; min-height:35px; background:white; color:#224461; line-height:1.25; }
.settings button:enabled:hover { background:#eff6ff; border-color:#88b4e2; color:#075da8; }
.settings button.primary { color:white; border-color:#0d64b8; background:#0d64b8; }
.settings button.primary:enabled:hover { background:#074c90; }
.settings svg { width:18px; height:18px; stroke:currentColor; fill:none; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; flex-shrink:0; }
.categories { background:linear-gradient(170deg,#0b2039,#113758); color:#eaf3ff; display:flex; flex-direction:column; padding:22px 14px; overflow:auto; }
.identity { display:flex; align-items:center; gap:12px; padding:0 10px 23px; border-bottom:1px solid #ffffff24; font-size:1.15rem; }
.identity svg { width:30px; height:30px; padding:4px; border-radius:7px; background:#267bce; }
.group { display:block; color:#9ebad3; margin:26px 12px 10px; font-size:var(--desktop-font-caption); }
.categories nav button { justify-content:flex-start; width:100%; padding:0 13px; border:0; min-height:43px; gap:12px; background:none; color:#d7e6f4; margin-bottom:4px; }
.categories nav button:enabled:hover { background:#ffffff15; color:white; }
.categories nav button[aria-current=page] { color:white; background:#1069bd; font-weight:600; }
.local-note { margin-top:auto; padding:19px 13px 0; color:#abc3dc; font-size:var(--desktop-font-caption); line-height:1.8; }
.settings-workspace { min-width:0; min-height:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto; }
.utility,.actions { display:flex; align-items:center; padding:12px clamp(14px,3vw,44px); gap:10px; background:white; }
.utility { border-bottom:1px solid #d9e2ec; justify-content:space-between; color:#526c86; }
.utility i { color:#a1b4c6; margin:0 9px; font-style:normal; }
.page-body { min-height:0; overflow:auto; scrollbar-gutter:stable; padding:clamp(14px,3vw,38px); }
.page-inner { margin-inline:auto; max-width:1040px; }
#config-heading { margin:0; font-size:1.48rem; outline:none; }
.help,.tip,.no-matches { color:#506880; line-height:1.65; }
.help { margin:7px 0 22px; }
.no-matches { padding:26px; text-align:center; }
.panel { background:white; border:1px solid #dae4ef; border-radius:10px; box-shadow:0 2px 5px #13395d05; }
.list-head,.row { display:flex; align-items:center; gap:14px; padding:10px 22px; }
.list-head { justify-content:space-between; background:#f8fafd; color:#496079; min-height:46px; border-radius:10px 10px 0 0; }
.list-head em { margin-left:6px; font-size:var(--desktop-font-caption); font-style:normal; color:#20629d; background:#e2effc; border-radius:5px; padding:2px 6px; }
.list-head input { width:min(240px,55%); padding:7px 11px; border-radius:5px; border:1px solid #cbd9e7; }
.row { border-top:1px solid #e7edf4; min-height:56px; }
.row:hover { background:#f7fbff; }
.number { color:#708aa4; font-variant-numeric:tabular-nums; }
.row-name { flex:1; font-weight:500; overflow-wrap:anywhere; }
.arrows { display:flex; gap:6px; margin-right:12px; }
.arrows button { padding:0; min-height:31px; width:32px; border-color:#dae3ed; }
.arrows button:disabled { opacity:.36; }
.row .jump,.actions .reset { background:none; border-color:transparent; color:#095ea8; }
.switch { display:grid; min-height:34px; align-items:center; }
.switch input { margin:0; appearance:none; display:block; width:36px; height:20px; background:#91a5b8; padding:3px; border:0; border-radius:10px; cursor:pointer; }
.switch input::before { content:""; display:block; width:14px; height:14px; background:white; border-radius:50%; }
.switch input:checked { background:#146cc0; }
.switch input:checked::before { transform:translateX(16px); }
.switch input:disabled { cursor:not-allowed; }
.actions { border-top:1px solid #d9e2ec; }
.actions .reset { margin-right:auto; padding-inline:2px; }
.actions span { color:#55728d; }
.actions span[role=alert] { color:#aa3029; }
.appearance { padding:24px; }
.appearance h2,dialog h2 { margin:0; }
.sizes { display:flex; gap:12px; margin:20px 0; }
.sizes button { width:115px; flex-direction:column; padding:15px 0; }
.sizes button[aria-pressed=true] { background:#eef7ff; color:#095ea8; border-color:#146cc0; }
.sample { padding:22px 16px; background:#f5f8fb; border-radius:7px; }
.small { font-size:11px; }.medium { font-size:13px; }.large { font-size:15px; }
.sizes span { font-weight:600; line-height:1.25; }
dialog { max-width:calc(100% - 30px); border:none; border-radius:12px; padding:24px; color:#183554; box-shadow:0 14px 70px #062b5344; }
dialog::backdrop { background:#071f3f66; }
dialog > div { display:flex; gap:8px; flex-wrap:wrap; margin-top:22px; }
@media(max-width:850px){
 .settings { grid-template-columns:172px minmax(0,1fr); }
 .categories { padding:16px 9px; }
 .list-head,.row { padding:8px 14px; gap:10px; }
 .actions { flex-wrap:wrap; }
 .actions span:not(:empty) { order:-1; width:100%; }
 .actions span:empty { display:none; }
}
@media(max-width:690px){
 .settings { grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr); }
 .identity,.group,.local-note { display:none; }
 .categories { padding:5px 7px; }
 .categories nav { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); }
 .categories nav button { padding:0 1px; margin:0; justify-content:center; font-size:12px; min-height:36px; }
 .categories svg { display:none; }
 .utility,.actions { padding:7px 11px; gap:5px; font-size:12px; }
 .utility i { margin:0 2px; }
 .settings .utility button,.actions button { padding:0 8px; }
 .row,.list-head { padding:7px 10px; gap:7px; }
 .row .jump { padding:0 5px; }
 .arrows { gap:3px; margin-right:2px; }
  .page-body { padding:13px 10px; scrollbar-gutter:auto; }
 .appearance { padding:14px; }
 .help { margin-bottom:12px; }
}
</style>

<style scoped>.local-options{color:#23587c;cursor:pointer;background:white;padding:10px 18px;border:1px solid #c5d9e9;border-radius:6px;margin:8px 0;font-size:15px}</style>
