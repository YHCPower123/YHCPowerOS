<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import TeamLibrary from './TeamLibrary.vue';
import TeamWallet from './TeamWallet.vue';

/** The team of the team edition: its owner opens it and invites people; members use the team edition while they are in it. */
interface Member { id: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER'; joinedAt: string; me: boolean }
interface Invite { id: string; madeAt: string; expiresAt: string; used: number }
interface Team { id: string; name: string; role: Member['role']; seats: number; active: boolean; members: Member[]; invites: Invite[] }
interface Answer { team: Team | null; canCreate: boolean; invite?: { code: string; expiresAt: string } }

const props = defineProps<{ epoch: number; connected: boolean }>();
const emit = defineEmits<{ plan: [] }>();
const answer = ref<Answer | null>(null), busy = ref(false), error = ref(''), done = ref('');
const name = ref(''), code = ref(''), shown = ref<{ code: string; expiresAt: string } | null>(null), renaming = ref(false), asking = ref('');
let generation = 0;
onUnmounted(() => { generation++; });

const team = computed(() => answer.value?.team ?? null);
const manages = computed(() => team.value?.role === 'OWNER' || team.value?.role === 'ADMIN');
const roles = { OWNER: '负责人', ADMIN: '管理员', MEMBER: '成员' } as const;
const reasons: Record<string, string> = {
  TEAM_EDITION_REQUIRED: '开通团队版后才能建立团队。',
  TEAM_ALREADY_IN_ONE: '您已经在一个团队里了。一个账号只能加入一个团队。',
  TEAM_INVITE_UNKNOWN: '邀请码不对或已过期，请向团队负责人要一个新的。',
  TEAM_FULL: '这个团队的名额已满，请联系团队负责人。',
  TEAM_NOT_ALLOWED: '这一项由团队负责人或管理员操作。',
  TEAM_TOO_MANY_INVITES: '有效的邀请码太多了，请先收回不用的。',
  TEAM_MEMBER_UNKNOWN: '没有找到这位成员，请刷新后再试。',
  TEAM_OWNER_STAYS: '负责人不能退出自己的团队。',
  TEAM_NOT_EMPTY: '团队里还有其他成员，请先移出再解散。',
  TEAM_NONE: '您现在不在团队里。',
};
const day = (value: string) => value.slice(0, 10);

async function call(method: string, tail = '', body?: Record<string, string>, said = '') {
  if (!props.connected || busy.value) return false;
  const current = generation;
  busy.value = true; error.value = ''; done.value = '';
  try {
    const next = await invokeDesktopCommand<Answer>('account_team', { accountEpoch: props.epoch, method, tail, body: body ?? null });
    if (current !== generation) return false;
    answer.value = next; done.value = said; asking.value = '';
    return true;
  } catch (reason) {
    if (current === generation) error.value = Object.entries(reasons).find(([key]) => String(reason).includes(key))?.[1] ?? '没有成功，请稍后再试。';
    return false;
  } finally {
    if (current === generation) busy.value = false;
  }
}
const create = async () => { if (await call('POST', '', { name: name.value.trim() }, '团队已建立。现在可以邀请成员了。')) name.value = ''; };
const rename = async () => { if (await call('PUT', '', { name: name.value.trim() }, '已改名。')) renaming.value = false; };
const join = async () => { if (await call('POST', '/join', { code: code.value.trim() }, '已加入团队。')) code.value = ''; };
async function invite() {
  shown.value = null;
  if (await call('POST', '/invites')) shown.value = answer.value?.invite ?? null;
}
const copy = () => { if (shown.value) void navigator.clipboard?.writeText(shown.value.code).then(() => { done.value = '已复制邀请码。'; }).catch(() => {}); };

watch(() => [props.epoch, props.connected], () => {
  generation++; busy.value = false; answer.value = null; shown.value = null; error.value = done.value = '';
  void call('GET');
}, { immediate: true });
</script>

<template>
  <div class="team" data-team>
    <p v-if="!connected">登录后可以查看和管理团队。</p>
    <p v-else-if="!answer && !error" role="status">正在读取…</p>
    <p v-if="error" class="team-error" role="alert">{{ error }}</p>
    <p v-if="done" class="team-done" role="status">{{ done }}</p>

    <template v-if="answer && !team">
      <form v-if="answer.canCreate" class="team-form" data-team-create @submit.prevent="create">
        <p>您已开通团队版，可以建立自己的团队，邀请同事一起使用。</p>
        <label>团队名称<input v-model="name" required minlength="2" maxlength="40" placeholder="一般填公司名称" /></label>
        <button type="submit" class="primary" :disabled="busy">建立团队</button>
      </form>
      <p v-else>您现在不在团队里。开通团队版后可以建立团队；也可以用同事给的邀请码加入他们的团队。
        <button type="button" class="secondary" data-team-plan @click="emit('plan')">了解团队版</button></p>
      <form class="team-form" data-team-join @submit.prevent="join">
        <label>邀请码<input v-model="code" required minlength="8" maxlength="20" autocomplete="off" placeholder="向团队负责人或管理员要" /></label>
        <button type="submit" class="secondary" :disabled="busy">加入团队</button>
      </form>
    </template>

    <template v-else-if="team">
      <form v-if="renaming" class="team-form" @submit.prevent="rename">
        <label>团队名称<input v-model="name" required minlength="2" maxlength="40" /></label>
        <button type="submit" class="primary" :disabled="busy">保存</button><button type="button" class="secondary" @click="renaming = false">取消</button>
      </form>
      <dl v-else class="team-facts">
        <div><dt>团队</dt><dd>{{ team.name }} <button v-if="manages" type="button" class="secondary" @click="name = team.name; renaming = true">改名</button></dd></div>
        <div><dt>我的身份</dt><dd>{{ roles[team.role] }}</dd></div>
        <div><dt>人数</dt><dd>{{ team.members.length }} / {{ team.seats }}</dd></div>
      </dl>
      <p v-if="!team.active" class="team-error">团队版已到期，成员暂时用不了团队功能。负责人续费后恢复。团队源力点和团队知识库都会保留。</p>

      <TeamWallet :epoch="epoch" :role="team.role" :people="team.members.map(member => member.id + member.role).join()" />
      <TeamLibrary :key="team.role" :epoch="epoch" />

      <h3>成员</h3>
      <ul class="team-list">
        <li v-for="member in team.members" :key="member.id" data-team-member>
          <span><strong>{{ member.name }}</strong>{{ member.me ? '（我）' : '' }}<small>{{ roles[member.role] }} · {{ day(member.joinedAt) }} 加入</small></span>
          <span v-if="asking === member.id" class="team-actions" data-team-asking>确定{{ member.me ? '退出团队' : '移出这位成员' }}吗？{{ member.me ? '退出后，您共享给团队的项目会留在团队，由负责人接手。没有共享的项目仍归您。' : '移出后，这位成员共享给团队的项目会留在团队，由负责人接手。没有共享的项目仍归对方。' }}
            <button type="button" class="secondary" :disabled="busy" data-team-sure @click="call('DELETE', `/members/${member.id}`, undefined, member.me ? '已退出团队。' : '已移出。')">确定</button>
            <button type="button" class="secondary" @click="asking = ''">取消</button></span>
          <span v-else-if="member.role !== 'OWNER'" class="team-actions">
            <button v-if="team.role === 'OWNER'" type="button" class="secondary" :disabled="busy"
              @click="call('PUT', `/members/${member.id}`, { role: member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN' }, '已调整。')">{{ member.role === 'ADMIN' ? '取消管理员' : '设为管理员' }}</button>
            <button v-if="member.me || team.role === 'OWNER' || (team.role === 'ADMIN' && member.role === 'MEMBER')" type="button" class="secondary" data-team-remove
              @click="asking = member.id">{{ member.me ? '退出团队' : '移出' }}</button></span>
        </li>
      </ul>

      <template v-if="manages">
        <h3>邀请成员</h3>
        <p>把邀请码发给同事，对方在“我的团队”里输入后加入。一个邀请码 7 天内有效，可以给多人使用。也可以在微信小程序“用户管理 → 我的团队”里点“邀请同事”，把邀请卡片发给微信好友，对方点开确认后加入。</p>
        <p v-if="shown" class="team-code" data-team-code><strong>{{ shown.code }}</strong><button type="button" class="secondary" @click="copy">复制</button>
          <small>{{ day(shown.expiresAt) }} 前有效。离开这个页面后不再显示，请现在发给同事。</small></p>
        <button type="button" class="primary" :disabled="busy || team.members.length >= team.seats" data-team-invite @click="invite">生成邀请码</button>
        <small v-if="team.members.length >= team.seats">名额已满。需要更多名额请联系平台。</small>
        <ul v-if="team.invites.length" class="team-list">
          <li v-for="item in team.invites" :key="item.id"><span>{{ day(item.madeAt) }} 生成的邀请码<small>{{ day(item.expiresAt) }} 前有效，已有 {{ item.used }} 人使用</small></span>
            <button type="button" class="secondary" :disabled="busy" @click="call('DELETE', `/invites/${item.id}`, undefined, '已收回。')">收回</button></li>
        </ul>
      </template>
      <p v-if="team.role === 'OWNER' && team.members.length === 1" class="team-actions">
        <template v-if="asking === 'close'">确定解散团队吗？团队知识库会一起删除，不能恢复；剩下的团队源力点不会转到个人。<button type="button" class="secondary" :disabled="busy" @click="call('DELETE', '', undefined, '团队已解散。')">确定</button>
          <button type="button" class="secondary" @click="asking = ''">取消</button></template>
        <button v-else type="button" class="secondary" @click="asking = 'close'">解散团队</button></p>
    </template>
  </div>
</template>

<style scoped>
.team { display: grid; gap: 12px; }
.team p, .team h3 { margin: 0; }
.team h3 { font-size: 1rem; }
.team-form { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.team-form p { flex-basis: 100%; }
.team-form label { display: grid; gap: 4px; }
.team-form input { min-height: 36px; min-width: 16rem; padding: 0 10px; border: 1px solid var(--approved-line); border-radius: 8px; font: inherit; }
.team-facts { display: grid; gap: 6px; margin: 0; }
.team-facts div { display: flex; gap: 12px; align-items: baseline; }
.team-facts dt { min-width: 5em; color: var(--approved-muted); }
.team-facts dd { margin: 0; }
.team-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.team-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid var(--approved-line); border-radius: 8px; }
.team-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.team small { display: block; color: var(--approved-muted); }
.team-code strong { margin-right: 10px; font-size: 1.3rem; letter-spacing: .12em; font-variant-numeric: tabular-nums; }
.team-error { color: #b42318; }
.team-done { color: #1b6b3a; }
button:is(.primary, .secondary) { min-height: 36px; padding: 4px 14px; border: 1px solid #155b93; border-radius: 8px; background: #155b93; color: #fff; font: inherit; cursor: pointer; }
button.secondary { background: #fff; color: #155b93; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible { outline: 3px solid #278acb; outline-offset: 2px; }
</style>
