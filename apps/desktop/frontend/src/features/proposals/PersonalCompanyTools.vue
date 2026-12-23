<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ProductAccountStatus } from "../../application/productAccount";
import { getAccountState, personalCompanyPort, type PersonalCompany, type PersonalCompanyDraft } from "./personalCompanies";

const props = defineProps<{countryCode: string}>();
const imageLimit = 2 * 1024 * 1024;
const emptyCompany = (): PersonalCompanyDraft => ({
  name: "", introduction: "", address: "", website: "", phone: "", cases: [], contacts: [],
});
const account = ref<ProductAccountStatus | null>(null);
const companies = ref<PersonalCompany[]>([]);
const editing = ref<{id: string; revision: number} | null>(null);
const draft = ref<PersonalCompanyDraft | null>(null);
const confirming = ref(false);
const loading = ref(true);
const writing = ref(false);
const imageReading = ref(false);
const notice = ref("");
const error = ref("");
let generation = 0;

function clearEditor() {
  editing.value = null;
  draft.value = null;
  confirming.value = false;
  imageReading.value = false;
}
function sameAccount(a: ProductAccountStatus | null, b: ProductAccountStatus) {
  return a?.epoch === b.epoch && a.user?.userId === b.user?.userId;
}
function showError(cause: unknown) {
  const code = String(cause);
  if (code.includes("ACCOUNT_STALE_OPERATION")) return "账号已切换，请重新读取。";
  if (code.includes("ACCOUNT_REQUIRED")) return "请先登录桌面账号。";
  if (code.includes("REVISION_CONFLICT")) return "这条资料已变化，请重新打开后操作。";
  if (code.includes("IMAGE_INVALID")) return "请选择 2 MB 以内的有效 PNG 或 JPEG 图片。";
  if (code.includes("PERSONAL_COMPANY_INVALID")) return "请核对企业名称、网址、案例和业务员信息。";
  return "暂时无法完成，请重新读取后再试。";
}

async function refresh() {
  const ticket = ++generation;
  const country = props.countryCode;
  loading.value = true;
  error.value = "";
  try {
    const state = await getAccountState();
    if (ticket !== generation) return;
    if (!sameAccount(account.value, state)) {
      clearEditor();
      companies.value = [];
      notice.value = "";
    }
    account.value = state;
    if (!state.user) return;
    const records = await personalCompanyPort.list(country, state.epoch);
    const checked = await getAccountState();
    if (ticket !== generation) return;
    if (!sameAccount(state, checked)) {
      account.value = checked;
      companies.value = [];
      clearEditor();
      error.value = "账号已切换，请重新读取。";
      return;
    }
    companies.value = records;
  } catch (cause) {
    if (ticket !== generation) return;
    account.value = null;
    companies.value = [];
    clearEditor();
    error.value = showError(cause);
  } finally {
    if (ticket === generation) loading.value = false;
  }
}

function openEditor(company?: PersonalCompany) {
  if (writing.value || loading.value || !account.value?.user) return;
  clearEditor();
  error.value = "";
  notice.value = "";
  if (!company) {
    draft.value = emptyCompany();
    return;
  }
  const {id, revision, version: _version, cases, contacts, ...rest} = company;
  editing.value = {id, revision};
  draft.value = {...rest, cases: cases.map(row => ({...row})), contacts: contacts.map(row => ({...row}))};
}

async function imageChanged(event: Event, field: "logo" | "qrCode") {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  const form = draft.value;
  if (!file || !form) return;
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > imageLimit) {
    error.value = "请选择 2 MB 以内的 PNG 或 JPEG 图片。";
    return;
  }
  imageReading.value = true;
  error.value = "";
  try {
    const reader = new FileReader();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("IMAGE_INVALID"));
      reader.onerror = () => reject(new Error("IMAGE_INVALID"));
      reader.readAsDataURL(file);
    });
    if (form === draft.value) form[field] = dataUrl;
  } catch {
    if (form === draft.value) error.value = "图片读取失败，请重新选择。";
  } finally {
    if (form === draft.value) imageReading.value = false;
  }
}

async function write(mode: "save" | "remove") {
  const state = account.value;
  const form = draft.value;
  const target = editing.value;
  if (!state?.user || !form || writing.value || imageReading.value || loading.value) return;
  if (mode === "remove" && (!target || !confirming.value)) return;
  if (mode === "save" && !form.name.trim()) {
    error.value = "请填写企业名称。";
    return;
  }
  const ticket = generation;
  const country = props.countryCode;
  writing.value = true;
  error.value = "";
  notice.value = "";
  try {
    if (mode === "remove" && target) {
      await personalCompanyPort.remove(country, state.epoch, target.id, target.revision);
    } else {
      await personalCompanyPort.save(country, state.epoch, target?.id ?? null, target?.revision ?? null, {
        ...form,
        name: form.name.trim(),
        website: form.website.trim(),
        cases: form.cases.map(row => ({...row})),
        contacts: form.contacts.map(row => ({...row})),
      });
    }
    if (ticket !== generation) return;
    clearEditor();
    await refresh();
    if (!error.value && sameAccount(account.value, state)) notice.value = mode === "remove" ? "已删除企业资料。" : "已保存企业资料。";
  } catch (cause) {
    if (ticket !== generation) return;
    if (String(cause).includes("ACCOUNT_STALE_OPERATION")) await refresh();
    error.value = showError(cause);
  } finally {
    writing.value = false;
  }
}

function onFocus() {
  if (!writing.value) void refresh();
}
onMounted(() => {
  window.addEventListener("focus", onFocus);
  void refresh();
});
onBeforeUnmount(() => {
  ++generation;
  window.removeEventListener("focus", onFocus);
});
watch(() => props.countryCode, () => {
  clearEditor();
  companies.value = [];
  notice.value = "";
  void refresh();
});
</script>

<template>
  <section class="personal-companies" aria-label="我的企业">
    <header>
      <div><h3>我的企业</h3><p>为项目方案保存公司资料和业务员名片。</p></div>
      <button v-if="!loading && account?.user" type="button" class="primary" :disabled="writing" @click="openEditor()">新增企业</button>
    </header>
    <p v-if="notice" class="success" role="status">{{ notice }}</p>
    <p v-if="error" class="error" role="alert">{{ error }} <button type="button" :disabled="writing" @click="refresh">重新读取</button></p>
    <p v-if="loading" role="status">正在核对账号并读取企业资料…</p>
    <p v-else-if="!account?.user && !error">请在桌面账号中登录，再维护个人企业。</p>
    <template v-else-if="account?.user">
      <p class="account">{{ account.user.displayName }}</p>
      <div class="company-workspace" :class="{ 'has-editor': draft }">
        <div class="company-list">
          <p v-if="!companies.length" class="empty">暂无企业。新增企业后，可在项目方案中选用。</p>
          <button v-for="company in companies" :key="company.id" type="button" class="company-row"
            :aria-pressed="editing?.id === company.id" :disabled="writing" @click="openEditor(company)">
            <img v-if="company.logo" :src="company.logo" alt="" />
            <span><strong>{{ company.name }}</strong><small>{{ company.contacts.length }} 位业务员</small></span>
          </button>
        </div>
        <form v-if="draft" class="editor" @submit.prevent="write('save')">
          <h4>{{ editing ? '编辑企业' : '新增企业' }}</h4>
          <fieldset :disabled="writing || confirming">
            <label>企业名称 <input v-model="draft.name" maxlength="120" required /></label>
            <label>简介 <textarea v-model="draft.introduction" maxlength="4000" rows="3" /></label>
            <label>地址 <input v-model="draft.address" maxlength="500" /></label>
            <div class="form-grid">
              <label>网址 <input v-model="draft.website" type="url" maxlength="500" placeholder="https://" /></label>
              <label>电话 <input v-model="draft.phone" type="tel" maxlength="80" /></label>
            </div>
            <div class="form-grid">
              <div class="asset"><label>Logo <input type="file" accept="image/png,image/jpeg" :disabled="imageReading" @change="imageChanged($event, 'logo')" /></label>
                <img v-if="draft.logo" :src="draft.logo" alt="企业 Logo" />
                <button v-if="draft.logo" type="button" @click="delete draft.logo">移除 Logo</button>
              </div>
              <div class="asset"><label>二维码 <input type="file" accept="image/png,image/jpeg" :disabled="imageReading" @change="imageChanged($event, 'qrCode')" /></label>
                <img v-if="draft.qrCode" :src="draft.qrCode" alt="企业二维码" />
                <button v-if="draft.qrCode" type="button" @click="delete draft.qrCode">移除二维码</button>
              </div>
            </div>
            <section class="repeated" aria-label="案例">
              <div class="row-title"><h5>案例</h5><button type="button" :disabled="draft.cases.length >= 20" @click="draft.cases.push({name:'', description:''})">添加案例</button></div>
              <div v-for="(item, index) in draft.cases" :key="index" class="repeated-entry">
                <label>案例名称 <input v-model="item.name" maxlength="120" required /></label>
                <label>说明 <textarea v-model="item.description" maxlength="2000" rows="2" /></label>
                <button type="button" @click="draft.cases.splice(index,1)">移除此案例</button>
              </div>
            </section>
            <section class="repeated" aria-label="业务员">
              <div class="row-title"><h5>业务员</h5><button type="button" :disabled="draft.contacts.length >= 20" @click="draft.contacts.push({name:'', phone:''})">添加业务员</button></div>
              <div v-for="(item, index) in draft.contacts" :key="index" class="repeated-entry">
                <div class="form-grid">
                  <label>姓名 <input v-model="item.name" maxlength="120" required /></label>
                  <label>联系电话 <input v-model="item.phone" type="tel" maxlength="80" /></label>
                </div>
                <button type="button" @click="draft.contacts.splice(index,1)">移除此业务员</button>
              </div>
            </section>
          </fieldset>
          <div v-if="confirming" class="confirm" role="group" aria-label="删除企业确认">
            <p>确认从当前账号删除「{{ companies.find(company=>company.id===editing?.id)?.name }}」？</p>
            <button type="button" class="danger" :disabled="writing" @click="write('remove')">确认删除</button>
            <button type="button" :disabled="writing" @click="confirming=false">保留企业</button>
          </div>
          <div v-else class="actions">
            <button class="primary" type="submit" :disabled="writing || imageReading">{{ writing ? '保存中…' : '保存企业' }}</button>
            <button type="button" :disabled="writing" @click="clearEditor">取消</button>
            <button v-if="editing" type="button" class="danger" :disabled="writing" @click="confirming=true">删除企业</button>
          </div>
        </form>
      </div>
    </template>
  </section>
</template>

<style scoped>
.personal-companies, .editor, fieldset, .company-list, .repeated, .repeated-entry { display: grid; gap: .75rem; }
.personal-companies { color: var(--yhc-text, #233746); }
h3, h4, h5, p { margin: 0; }
header, .row-title, .actions, .confirm { display: flex; flex-wrap: wrap; gap: .55rem; align-items: center; }
header, .row-title { justify-content: space-between; }
header p, .account, small { color: var(--yhc-muted, #536775); }
.company-workspace { display: grid; gap: 1rem; align-items: start; }
.has-editor { grid-template-columns: minmax(180px, .75fr) minmax(300px, 1.7fr); }
.editor, .company-row, .empty { border: 1px solid var(--approved-line, #dce6ee); border-radius: .65rem; background: var(--yhc-surface, #fff); padding: .9rem; }
.company-row { display: flex; align-items: center; gap: .65rem; text-align: left; width: 100%; }
.company-row span, label, .asset { display: grid; gap: .3rem; }
.company-row[aria-pressed=true] { border-color: var(--yhc-blue-action, #155b93); background: var(--yhc-surface-accent, #edf6ff); }
.company-row img, .asset img { width: 64px; height: 48px; object-fit: contain; }
fieldset { border: 0; padding: 0; min-width: 0; margin: 0; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem; }
.repeated-entry { border-top: 1px solid var(--approved-line, #dce6ee); padding-top: .55rem; }
.repeated-entry button, .asset button { justify-self: start; }
input, textarea, button { font: inherit; border: 1px solid var(--approved-line, #dce6ee); border-radius: .45rem; padding: .45rem .6rem; min-width: 0; }
input, textarea { width: 100%; box-sizing: border-box; background: var(--yhc-surface, #fff); color: inherit; }
button { cursor: pointer; background: var(--yhc-surface, #fff); color: var(--yhc-blue-action, #155b93); min-height: 36px; }
button:disabled { opacity: .6; cursor: default; }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--yhc-focus-color, #14649b); outline-offset: 2px; }
.primary { background: var(--yhc-blue-action, #155b93); border-color: transparent; color: #fff; }
.danger, .error { color: var(--yhc-danger, #9e292d); }
.confirm p { flex-basis: 100%; }
.success { color: var(--yhc-success, #236446); }
@media (max-width: 760px) { .has-editor, .form-grid { grid-template-columns: 1fr; } }
</style>
