<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { LocalProject } from "../../infrastructure/desktopBridge";
import {
  availableProposalGroups, capacitySummary, proposalFormats, proposalIrr, proposalLevels, proposalName, proposalPayback,
  proposalPort, readProposalTemplateDefault, saveProposalTemplateDefault,
  type ProposalCatalog, type ProposalEntry, type ProposalSummary,
} from "./proposalModels";
import PersonalCompanyTools from "./PersonalCompanyTools.vue";
const props=defineProps<{kind:"templates"|"companies";countryCode:string;accountId?:string|null;projects?:readonly LocalProject[];backLabel?:string}>();
const emit=defineEmits<{back:[];projects:[];openProposal:[projectId:string, entry:ProposalEntry]}>();
const chooser = ref<{templateId:string; mode:"view"|"use"}|null>(null);
const projectId = ref("");
const proposalId = ref("");
const history = shallowRef<ProposalSummary[]>([]);
const historyBusy = ref(false);
const historyError = ref("");
const preferenceError = ref("");
const defaultTemplate = ref(readProposalTemplateDefault(props.countryCode, props.accountId));
const projects = computed(() => (props.projects ?? []).filter(project => project.workspaceKind === "COUPLED" &&
  (!project.countryCode || project.countryCode === props.countryCode)));
let historyRequest = 0;

function choose(templateId:string, mode:"view"|"use") {
  projectId.value = "";
  chooser.value = {templateId, mode};
}

async function loadHistory() {
  const ticket = ++historyRequest;
  history.value = [];
  proposalId.value = "";
  historyError.value = "";
  historyBusy.value = false;
  if (!projectId.value || chooser.value?.mode !== "view") return;
  historyBusy.value = true;
  try {
    const rows = await proposalPort.list(projectId.value);
    if (ticket !== historyRequest) return;
    history.value = [...rows].sort((a,b) => b.number - a.number);
    proposalId.value = history.value[0]?.proposalId ?? "";
  } catch {
    if (ticket === historyRequest) historyError.value = "已保存方案读取失败。";
  } finally {
    if (ticket === historyRequest) historyBusy.value = false;
  }
}

function openSelected() {
  const selection = chooser.value;
  if (!selection || !projects.value.some(row => row.projectId === projectId.value)) return;
  if (selection.mode === "view" && !history.value.some(row => row.proposalId === proposalId.value)) return;
  emit("openProposal", projectId.value, selection.mode === "view"
    ? { templateId: selection.templateId, proposalId: proposalId.value }
    : { templateId: selection.templateId });
}

function setDefault(templateId:string) {
  preferenceError.value = "";
  try {
    saveProposalTemplateDefault(props.countryCode, props.accountId, templateId);
    defaultTemplate.value = templateId;
  } catch { preferenceError.value = "无法保存默认模板，请重试。"; }
}

watch([projectId, chooser], loadHistory, {flush:"sync"});
watch([() => props.countryCode, () => props.accountId], () => {
  chooser.value = null;
  defaultTemplate.value = readProposalTemplateDefault(props.countryCode, props.accountId);
});
onBeforeUnmount(() => { request++; historyRequest++; });
const companyView=ref<"personal"|"platform">("personal");
const data=shallowRef<ProposalCatalog|null>(null);
const error=ref("");
const busy=ref(false);
let request=0;
async function load(){
  const token=++request;data.value=null;error.value="";
  if(props.kind==="companies" && companyView.value==="personal"){busy.value=false;return;}
  busy.value=true;
  try{const found=await proposalPort.catalog(props.countryCode);if(token===request)data.value=found;}
  catch{if(token===request){data.value=null;error.value="请登录并联网后查看。";}}
  finally{if(token===request)busy.value=false;}
}
onMounted(load);watch([()=>props.countryCode,()=>props.kind,companyView],load);
</script>
<template>
  <section class="proposal-catalog-tools">
    <button type="button" @click="emit('back')">{{backLabel??'返回工具库'}}</button>
    <h2>{{kind==='templates'?'方案输出模板':'企业信息及名片管理'}}</h2>
    <nav v-if="kind==='companies'" class="company-tabs" aria-label="企业来源">
      <button type="button" :aria-pressed="companyView==='personal'" @click="companyView='personal'">我的企业</button>
      <button type="button" :aria-pressed="companyView==='platform'" @click="companyView='platform'">平台企业</button>
    </nav>
    <PersonalCompanyTools v-if="kind==='companies' && companyView==='personal'" :country-code="countryCode" />
    <p v-else-if="busy" role="status">正在读取…</p>
    <p v-else-if="error" role="status">{{error}} <button type="button" @click="load">重新读取</button></p>
    <template v-else-if="kind==='templates'">
      <article v-for="t in availableProposalGroups(data)" :key="t.id" class="template-row">
        <div><h3>{{t.name}}</h3><p>{{t.variants.map(v=>proposalLevels[v.level]+' '+proposalFormats[v.format]).join('、')}}</p></div>
        <div class="template-actions">
          <button type="button" data-proposal-view @click="choose(t.id, 'view')">查看</button>
          <button type="button" class="primary" data-proposal-use @click="choose(t.id, 'use')">使用</button>
          <button type="button" data-proposal-default :disabled="defaultTemplate===t.id" @click="setDefault(t.id)">{{defaultTemplate===t.id?'已设为默认':'设为默认'}}</button>
        </div>
      </article>
      <p v-if="preferenceError" role="alert">{{preferenceError}}</p>
      <section v-if="chooser" class="template-chooser" aria-labelledby="proposal-chooser-title">
        <h3 id="proposal-chooser-title">{{chooser.mode==='view'?'查看已保存方案':'选择项目使用模板'}}</h3>
        <label>项目<select v-model="projectId" data-proposal-project><option value="">请选择项目</option><option v-for="project in projects" :key="project.projectId" :value="project.projectId">{{project.displayName || '未命名项目'}}</option></select></label>
        <p v-if="!projects.length">没有可打开的项目。</p>
        <template v-if="chooser.mode==='view' && projectId">
          <p v-if="historyBusy" role="status">正在读取已保存方案…</p>
          <p v-else-if="historyError" role="alert">{{historyError}} <button type="button" @click="loadHistory">重试</button></p>
          <p v-else-if="!history.length">该项目暂无已保存方案。</p>
          <label v-else>已保存方案<select v-model="proposalId"><option v-for="row in history" :key="row.proposalId" :value="row.proposalId">{{proposalName(row)}} · {{capacitySummary(row)}} · IRR {{proposalIrr(row)}} · 回收期 {{proposalPayback(row)}}</option></select></label>
        </template>
        <div class="template-actions">
          <button type="button" class="primary" data-proposal-open :disabled="!projectId || (chooser.mode==='view' && !proposalId)" @click="openSelected">打开方案页面</button>
          <button type="button" @click="chooser=null">取消</button>
        </div>
      </section>
      <button type="button" @click="emit('projects')">打开项目库</button>
    </template>
    <template v-else>
      <p v-if="!data?.companies.length">暂无平台企业。</p>
      <article v-for="c in data?.companies" :key="c.id"><h3>{{c.name}}</h3>
        <p>{{c.introduction}}</p><p>{{[c.address,c.website,c.phone].filter(Boolean).join(' · ')}}</p>
        <p v-for="(contact,i) in c.contacts" :key="i">{{contact.name}} · {{contact.phone}}</p>
      </article>
    </template>
  </section>
</template>
<style scoped>
.proposal-catalog-tools{display:grid;gap:.75rem}
.company-tabs{display:flex;gap:.5rem;flex-wrap:wrap}
.company-tabs [aria-pressed=true]{color:#fff;background:var(--yhc-blue-action,#155b93);border-color:transparent}
h2,h3,p{margin:0}article{display:grid;gap:.4rem;background:#fff;border:1px solid var(--approved-line,#dce6ee);padding:1rem;border-radius:.7rem}
button{justify-self:start;font:inherit;color:#155b93;background:#fff;border:1px solid var(--approved-line,#dce6ee);border-radius:.5rem;padding:.45rem .7rem;cursor:pointer}
.template-row{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.8rem}
.template-row p{margin-top:.35rem;line-height:1.5}
.template-actions{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.template-actions .primary{background:var(--yhc-blue-action,#155b93);color:#fff}
button:disabled{cursor:default;opacity:.6}
button:focus-visible,select:focus-visible{outline:2px solid var(--yhc-blue-action,#155b93);outline-offset:2px}
.template-chooser{display:grid;gap:.75rem;background:#fff;border:1px solid var(--approved-line,#dce6ee);padding:1rem;border-radius:.7rem}
.template-chooser label{display:grid;gap:.35rem}
.template-chooser select{width:100%;max-width:42rem;min-width:0;font:inherit;color:inherit;padding:.45rem .7rem;border:1px solid var(--approved-line,#dce6ee);border-radius:.5rem;background:#fff}
@media(max-width:850px){.template-row{grid-template-columns:1fr}}
</style>
