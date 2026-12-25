<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { listen } from '@tauri-apps/api/event';
import type { ProductOemEdition, ProductOemGrant } from '../../application/productAccount';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';

type Brand = { displayName: string; logoBase64: string };
type Action = 'deploy' | 'package';
const props = defineProps<{ epoch: number; grants: ProductOemGrant[] }>();
const emit = defineEmits<{ deployed: [] }>();
const name = ref('');
const logo = ref('');
const ready = ref(false);
const error = ref('');
const busy = ref<Action | null>(null);
const output = ref('');
const progress = ref<{ step: string; percent: number } | null>(null);
const cancelling = ref(false);
const cancelled = ref(false);
const retry = ref(false);
const busyText = computed(() => busy.value === 'deploy' ? '正在部署专属品牌…'
  : cancelling.value ? '正在取消…'
  : !progress.value ? '请选择保存位置…'
  : progress.value.step === 'PACKING' ? `正在打包 ${progress.value.percent}%` : '正在核对权益…');
const deployed = ref(false);
const shortcuts = ref<string[]>([]);
const shortcutPath = ref('');
const entitlementPriority: ProductOemEdition[] = ['TEAM', 'PERSONAL', 'PERSONAL_MONTHLY'];
const organizationId = computed(() =>
  entitlementPriority.map(edition => props.grants.find(grant => grant.edition === edition)?.organizationId)
    .find(Boolean) ?? '',
);
const maxLogo = 4 * 1024 * 1024;
let context = 0;

watch(() => [organizationId.value, props.epoch] as const, async ([id, epoch]) => {
  const current = ++context;
  ready.value = false;
  deployed.value = false;
  shortcuts.value = [];
  shortcutPath.value = '';
  busy.value = null;
  cancelled.value = retry.value = false;
  name.value = logo.value = error.value = output.value = '';
  if (!id) return;
  try {
    const value = await invokeDesktopCommand<Brand | null>('product_oem_brand', { accountEpoch: epoch, organizationId: id });
    if (current === context) {
      name.value = value?.displayName ?? '';
      logo.value = value?.logoBase64 ?? '';
      ready.value = true;
    }
  } catch {
    if (current === context) error.value = '暂时无法读取品牌设置，请重新打开专属版本后重试。';
  }
}, { immediate: true });
onBeforeUnmount(() => { ++context; });

async function choose(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.item(0);
  input.value = '';
  if (!file) return;
  error.value = output.value = '';
  if (file.type !== 'image/png' || file.size > maxLogo) {
    error.value = '请选择不超过 4 MB 的 PNG Logo。';
    return;
  }
  const current = context;
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    if (current === context) logo.value = url.slice('data:image/png;base64,'.length);
  } catch {
    if (current === context) error.value = '暂时无法读取所选 Logo。';
  }
}

async function apply(action: Action) {
  const displayName = name.value.trim();
  if (busy.value || !ready.value || !displayName || !logo.value) return;
  if (action === 'deploy' && shortcuts.value.length && !shortcutPath.value) return;
  busy.value = action;
  deployed.value = false;
  error.value = output.value = '';
  progress.value = null;
  cancelling.value = cancelled.value = retry.value = false;
  const current = context;
  let stopListening = () => {};
  const args = { accountEpoch: props.epoch, organizationId: organizationId.value,
    brand: { displayName, logoBase64: logo.value } satisfies Brand };
  try {
    if (action === 'package') {
      const destination = await invokeDesktopCommand<string | null>('select_product_oem_package_directory');
      if (!destination || current !== context) return;
      progress.value = { step: 'CHECKING', percent: 0 };
      // Without the events the package is still made; only the percentage stays out.
      stopListening = await listen<{ step: string; percent: number }>('product-oem-package', ({ payload }) => {
        if (current === context) progress.value = payload;
      }).catch(() => () => {});
      const result = await invokeDesktopCommand<{ path: string }>('generate_product_oem_package', { ...args, destination });
      if (current === context) output.value = result.path;
    } else {
      const result = await invokeDesktopCommand<{ deployed: boolean; shortcuts?: string[] }>('deploy_product_oem_brand', {
        ...args, ...(shortcutPath.value ? { shortcutPath: shortcutPath.value } : {}),
      });
      if (current !== context) return;
      shortcuts.value = result.shortcuts ?? [];
      shortcutPath.value = '';
      if (result.deployed) {
        deployed.value = true;
        emit('deployed');
      }
    }
  } catch (cause) {
    if (current === context && cause === 'OEM_PACKAGE_CANCELLED') {
      cancelled.value = true;
    } else if (current === context) {
      retry.value = action === 'package';
      error.value = cause === 'OEM_LOGO_INVALID' ? '请选择不超过 1024×1024 像素的有效 PNG Logo。'
        : cause === 'OEM_BRAND_NAME_INVALID' ? '请填写 1 至 80 个字符的品牌名称。'
        : cause === 'OEM_ORGANIZATION_NOT_FOUND' ? 'OEM 权益已到期或不可用，请续费后重试。'
        : cause === 'ACCOUNT_NETWORK_FAILED' ? '网络没有连上，请检查网络后重试。'
        : cause === 'OEM_DISK_FULL' ? '磁盘空间不够，请清理或换一个保存位置后重试。'
        : cause === 'OEM_PACKAGE_KIT_MISSING' || cause === 'OEM_INSTALLER_REFUSED' ? '这个软件需要更新，请用最新的安装包重新安装，再生成专属安装包。'
        : cause === 'OEM_PROGRAM_FILES_CHANGED' ? '软件文件有缺少或改动，请重新安装软件，再生成专属安装包。'
        : cause === 'OEM_PACKAGE_RUNNING' ? '上一个专属安装包还没有结束，请稍后重试。'
        : cause === 'OEM_INSTALLER_UNAVAILABLE' ? '专属安装包暂时没有开放，请稍后重试。'
        : cause === 'OEM_BRAND_SIGNATURE_INVALID' ? '品牌资料没有通过检查，请更新软件后重试。'
        : action === 'deploy' ? '暂时无法部署专属品牌，请检查 OEM 权限后重试。'
        : '暂时无法生成安装包，请换一个保存位置后重试。';
      if (action === 'deploy') {
        shortcuts.value = [];
        shortcutPath.value = '';
      }
    }
  } finally {
    stopListening();
    if (current === context) busy.value = null;
  }
}

async function cancelPackage() {
  cancelling.value = true;
  await invokeDesktopCommand('cancel_product_oem_package').catch(() => { cancelling.value = false; });
}

async function openOutput() {
  if (!output.value) return;
  const current = context;
  try {
    error.value = '';
    await invokeDesktopCommand('open_product_oem_package_directory', { path: output.value });
  } catch {
    if (current === context) error.value = '暂时无法打开，请检查安装包是否还在原来的位置。';
  }
}
</script>

<template>
  <section class="brand-panel" aria-labelledby="oem-brand-title">
    <h2 id="oem-brand-title">专属版本</h2>
    <form v-if="ready" @submit.prevent="apply('deploy')">
      <div class="brand-fields">
        <img v-if="logo" :src="'data:image/png;base64,' + logo" alt="品牌 Logo 预览" />
        <label>品牌名称<input v-model="name" maxlength="80" required :disabled="Boolean(busy)" /></label>
        <label>品牌 Logo <small>PNG，最大 4 MB 和 1024×1024 像素</small>
          <input type="file" accept="image/png" :disabled="Boolean(busy)" @change="choose" />
        </label>
      </div>
      <div class="brand-generation">
        <div>
          <h3>专属版本生成</h3>
          <p>安装包使用您的名称和 Logo，发给对方，解压后双击「双击绿色安装」即可安装。部署只更新本机快捷方式。</p>
        </div>
        <div class="brand-actions">
          <button type="submit" :disabled="Boolean(busy || !name.trim() || !logo || (shortcuts.length && !shortcutPath))">部署专属品牌</button>
          <button type="button" :disabled="Boolean(busy || !name.trim() || !logo)" @click="apply('package')">专属安装包</button>
        </div>
        <label v-if="shortcuts.length">选择要更新的桌面快捷方式
          <select v-model="shortcutPath" :disabled="Boolean(busy)" required>
            <option value="" disabled>请选择快捷方式</option>
            <option v-for="path in shortcuts" :key="path" :value="path">{{ path }}</option>
          </select>
        </label>
      </div>
    </form>
    <p v-else-if="!error">正在读取品牌设置…</p>
    <div v-if="busy" class="working">
      <p role="status">{{ busyText }}</p>
      <template v-if="busy === 'package' && progress">
        <progress max="100" :value="progress.percent" aria-label="打包进度" />
        <button type="button" :disabled="cancelling" @click="cancelPackage">取消</button>
      </template>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="retry" type="button" @click="apply('package')">重试</button>
    <p v-if="cancelled" role="status">已取消，没有留下文件。</p>
    <p v-if="deployed" role="status">专属品牌已部署。</p>
    <p v-if="output" class="output" role="status">已完成，专属安装包保存在 {{ output }}</p>
    <button v-if="output" type="button" @click="openOutput">打开所在文件夹</button>
  </section>
</template>

<style scoped>
.brand-panel{margin:20px 0;padding:20px;border:1px solid var(--approved-line);border-radius:16px;background:#fff}
form,label{display:grid;gap:6px}
form{gap:14px}
.brand-fields,.brand-generation{display:flex;align-items:center;gap:14px 20px;flex-wrap:wrap}
.brand-generation{justify-content:space-between;border-top:1px solid var(--approved-line);padding-top:14px}
.brand-generation h3,.brand-generation p{margin:0}
.brand-generation h3{font-size:inherit}
.brand-generation p{color:var(--approved-muted);line-height:1.6}
.brand-generation label{flex-basis:100%}
.brand-actions{display:flex;gap:8px;flex-wrap:wrap}
input,select,button{font:inherit;padding:8px;border:1px solid var(--approved-line);border-radius:8px;background:#fff;color:var(--approved-ink);min-width:0;max-width:100%}
button{color:var(--approved-blue);cursor:pointer}
button:disabled{opacity:.55;cursor:default}
img{display:block;max-width:144px;max-height:96px;object-fit:contain}
.working{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.working p{min-width:9em}
progress{flex:1;min-width:160px;accent-color:var(--approved-blue)}
.output{overflow-wrap:anywhere}
</style>
