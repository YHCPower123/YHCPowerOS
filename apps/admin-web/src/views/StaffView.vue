<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { fetchStaff, saveStaff, type StaffMember } from '../api/adminStaff';
import { productApi, type AccountPublicRow } from '../api/products';
import { adminMenu, roleTitles, type AdminRole } from '../lib/adminMenu';
import { acceptanceProfile } from '../lib/acceptanceSession';
import { chooseTrialIdentity } from '../lib/trialIdentity';

const emit = defineEmits<{ guard: [value: boolean] }>();
const pages = adminMenu.flatMap(group => group.pages);
const roles = (Object.keys(roleTitles) as AdminRole[]).map(role => ({ role, title: roleTitles[role], pages: pages.filter(page => page.role === role).map(page => page.title).join('、') }));
const roleName = (role: AdminRole) => roles.find(row => row.role === role)?.title ?? '';
const people = shallowRef<readonly StaffMember[]>([]), loaded = ref(false), busy = ref(false), error = ref(''), message = ref('');
const adding = ref(false), search = ref(''), accounts = shallowRef<readonly AccountPublicRow[] | null>(null);
const editing = ref<{ userId: string; account: string; displayName: string; roles: AdminRole[]; active: boolean } | null>(null);
const local = import.meta.env.DEV && !acceptanceProfile.value;
const candidates = computed(() => accounts.value?.filter(row => !people.value.some(person => person.userId === row.userId)) ?? []);
watch([editing, busy], () => emit('guard', !!editing.value || busy.value), { flush: 'sync' });

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const load = () => run(async () => { people.value = await fetchStaff(); loaded.value = true; });
const find = () => run(async () => { accounts.value = (await productApi('CN').accounts({ search: search.value.trim(), status: '', brand: '', offset: 0 })).items; });
function choose(row: AccountPublicRow) { editing.value = { userId: row.userId, account: row.displayName, displayName: row.displayName, roles: [], active: true }; }
function edit(row: StaffMember) { adding.value = false; editing.value = { ...row, account: row.displayName, roles: [...row.roles] }; }
const save = () => run(async () => {
  const { userId, displayName, roles: chosen, active } = editing.value!;
  people.value = await saveStaff(userId, { displayName, roles: chosen, active });
  message.value = active ? `已保存。${displayName}用自己的微信扫码就能登录后台。` : `已停用，${displayName}不能再登录后台。`;
  editing.value = null; adding.value = false; accounts.value = null;
});
const day = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '还没有登录过';
onMounted(load);
</script>

<template>
  <div class="rule-panel" data-staff>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <section class="card">
      <div class="toolbar-line"><h3>人员</h3><button type="button" data-add-staff :disabled="busy || !!editing" @click="adding = !adding">添加人员</button></div>
      <div v-if="adding && !editing" class="picker">
        <form class="toolbar-line" @submit.prevent="find"><label>用户名称或账号<input v-model="search" name="staff-search" maxlength="120"></label><button :disabled="busy">查找</button></form>
        <p v-if="!accounts" class="muted">请对方先用微信小程序注册一个用户账号，再在这里查找并添加。</p>
        <p v-else-if="!candidates.length" class="muted">没有找到可以添加的用户账号。</p>
        <ul class="history"><li v-for="row in candidates" :key="row.userId"><span>{{ row.displayName }}</span><button type="button" class="quiet" @click="choose(row)">选择</button></li></ul>
      </div>
      <form v-if="editing" class="editor-form" data-staff-editor @submit.prevent="save">
        <div class="fields"><label>姓名<input v-model="editing.displayName" name="staff-name" maxlength="40" required></label></div>
        <fieldset><legend>可以打开的菜单</legend>
          <label v-for="row in roles" :key="row.role" class="check"><input v-model="editing.roles" type="checkbox" :value="row.role"><span><b>{{ row.title }}</b><small>{{ row.pages }}</small></span></label>
        </fieldset>
        <label class="check"><input v-model="editing.active" type="checkbox">可以登录后台</label>
        <div class="actions"><button :disabled="busy || !editing.displayName.trim() || !editing.roles.length">保存</button><button type="button" class="quiet" :disabled="busy" @click="editing = null">取消</button></div>
      </form>
      <div v-if="people.length" class="table-scroll" tabindex="0"><table>
        <thead><tr><th>姓名</th><th>可以打开的菜单</th><th>状态</th><th>最近登录</th><th /></tr></thead>
        <tbody><tr v-for="row in people" :key="row.userId"><td>{{ row.displayName }}</td><td>{{ row.roles.map(roleName).join('、') }}</td>
          <td>{{ row.active ? '使用中' : '已停用' }}</td><td>{{ day(row.lastLoginAt) }}</td>
          <td class="actions"><button type="button" class="quiet" :disabled="busy || !!editing" @click="edit(row)">修改</button>
            <button v-if="local && row.active" type="button" class="quiet" data-try-staff :disabled="busy || !!editing" @click="chooseTrialIdentity(row.userId)">试用这个身份</button></td></tr></tbody>
      </table></div>
      <p v-else-if="loaded && !adding" class="muted">还没有添加业务人员，目前只有负责人能登录后台。</p>
    </section>
  </div>
</template>

<style scoped>
fieldset { display: grid; gap: .8rem; margin: 1rem 0; padding: 1rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
.check small { display: block; color: var(--yhc-text-muted); }
.toolbar-line h3 { flex: 1; margin: 0; }
.picker, .editor-form { margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--yhc-line); }
</style>
