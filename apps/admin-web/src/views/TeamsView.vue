<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue';
import { teams, type Team, type TeamPointLine, type TeamPoints, type Teams } from '../api/teams';
import { day } from '../lib/displayText';

/** The teams of the team edition. Users open and run their team themselves; here the seats are set and points are entered into the wallet of a team. */
const saved = shallowRef<Teams | null>(null), error = ref(''), done = ref(''), busy = ref(false);
const search = ref(''), changing = ref<{ team: Team; steps: number } | null>(null);

const wallet = shallowRef<{ team: Team; points: TeamPoints } | null>(null);
const entry = reactive({ id: '', way: 'ADD' as 'ADD' | 'TAKE', points: '' as number | '', note: '', sure: false });
const signed = computed(() => (entry.way === 'ADD' ? 1 : -1) * Number(entry.points || 0));
const number = (value: number) => value.toLocaleString('zh-CN');
const kinds: Record<TeamPointLine['kind'], string> = { PURCHASE: '购买或续费团队版', ADMIN: '后台登记', SPEND: '成员使用' };

async function run<T>(work: () => Promise<T>, said = '', then: (value: T) => void = value => { saved.value = value as Teams; }) {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { then(await work()); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
const load = (page = 1) => run(() => teams.load(search.value.trim(), page));
async function save() {
  const row = changing.value!;
  if (await run(() => teams.seats(row.team.id, row.steps), `已把“${row.team.name}”的名额改为 ${saved.value!.included + saved.value!.step * row.steps} 人。`)) { changing.value = null; search.value = ''; }
}
const fresh = () => Object.assign(entry, { id: crypto.randomUUID(), way: 'ADD', points: '', note: '', sure: false });
async function openWallet(team: Team) {
  fresh();
  await run(() => teams.points(team.id), '', points => { wallet.value = { team, points }; });
}
async function enter() {
  if (!entry.sure) { entry.sure = true; return; }
  const { team } = wallet.value!, points = signed.value;
  if (await run(() => teams.enterPoints(team.id, { entryId: entry.id, points, note: entry.note.trim() }), `已给“${team.name}”${points > 0 ? '增加' : '扣减'} ${number(Math.abs(points))} 点。`, value => { wallet.value = { team, points: value }; })) fresh();
  else entry.sure = false;
}
async function leaveWallet() { wallet.value = null; await load(saved.value?.page ?? 1); }
onMounted(() => load());
</script>

<template>
  <div class="rule-panel" data-teams>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <form v-if="changing && saved" class="card" data-seats-form @submit.prevent="save">
      <h3>{{ changing.team.name }}的名额</h3>
      <p class="muted">团队版自带 {{ saved.included }} 人，每加一档多 {{ saved.step }} 人。现在团队里有 {{ changing.team.members }} 人。</p>
      <div class="fields"><label>加几档<input v-model.number="changing.steps" type="number" min="0" max="100" required><small>共 {{ saved.included + saved.step * (changing.steps || 0) }} 人</small></label></div>
      <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" :disabled="busy" @click="changing = null">取消</button></div>
    </form>
    <template v-else-if="wallet">
      <section class="card" data-team-points>
        <h3>{{ wallet.team.name }}的团队源力点：<b data-balance>{{ number(wallet.points.balance) }}</b></h3>
        <p class="muted">团队钱包和负责人自己的源力点是分开的。登记后马上生效，并留下记录；登记错了，用“扣减”更正。</p>
        <form data-points-form @submit.prevent="enter">
          <div class="fields">
            <label>做什么<select v-model="entry.way" :disabled="entry.sure"><option value="ADD">增加</option><option value="TAKE">扣减</option></select></label>
            <label>多少点<input v-model.number="entry.points" type="number" min="1" max="1000000000" step="1" required :disabled="entry.sure"></label>
            <label>原因<input v-model="entry.note" maxlength="200" required :disabled="entry.sure" placeholder="例如：补登老用户的团队源力点"><small>团队负责人和管理员在明细里能看到</small></label>
          </div>
          <div class="actions">
            <template v-if="entry.sure"><span>确定给“{{ wallet.team.name }}”{{ signed > 0 ? '增加' : '扣减' }} {{ number(Math.abs(signed)) }} 点吗？</span><button class="primary" :disabled="busy" data-points-sure>确定</button><button type="button" class="quiet" :disabled="busy" @click="entry.sure = false">改一下</button></template>
            <template v-else><button class="primary" :disabled="busy">登记</button><button type="button" class="quiet" :disabled="busy" data-back @click="leaveWallet">返回团队列表</button></template>
          </div>
        </form>
      </section>
      <section class="card"><h3>最近明细</h3>
        <p v-if="!wallet.points.lines.length" class="muted">还没有记录。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>时间</th><th>事项</th><th>成员或登记人</th><th>源力点</th><th>余额</th><th>原因</th></tr></thead>
          <tbody><tr v-for="line in wallet.points.lines" :key="line.id" data-point-line><td>{{ new Date(line.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</td><td>{{ kinds[line.kind] }}</td><td>{{ line.member ?? line.staff ?? '—' }}</td>
            <td>{{ line.points > 0 ? '+' : '' }}{{ number(line.points) }}</td><td>{{ number(line.balance) }}</td><td>{{ line.note ?? '' }}</td></tr></tbody></table></div>
      </section>
    </template>
    <section v-else-if="saved" class="card">
      <form class="toolbar-line" @submit.prevent="load()"><input v-model="search" type="search" maxlength="40" placeholder="团队名称或负责人" aria-label="查找团队"><button class="quiet" :disabled="busy">查找</button></form>
      <p v-if="!saved.teams.length" class="muted">{{ search ? '没有找到。' : '还没有团队。用户购买团队版后，在桌面端自己建立团队、邀请成员。' }}</p>
      <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>团队</th><th>负责人</th><th>人数</th><th>团队源力点</th><th>团队版</th><th>建立时间</th><th>操作</th></tr></thead>
        <tbody><tr v-for="team in saved.teams" :key="team.id" data-team><td>{{ team.name }}</td><td>{{ team.owner }}</td><td>{{ team.members }} / {{ team.seats }}</td><td>{{ number(team.points) }}</td>
          <td>{{ team.active ? '有效' : '已到期，成员暂时用不了团队功能' }}</td><td>{{ day(team.createdAt) }}</td>
          <td><button type="button" class="quiet" data-seats @click="changing = { team, steps: team.extraSteps }; done = error = ''">调整名额</button> <button type="button" class="quiet" data-points :disabled="busy" @click="openWallet(team)">登记源力点</button></td></tr></tbody></table></div>
      <div v-if="saved.page > 1 || saved.more" class="actions"><button type="button" class="quiet" :disabled="busy || saved.page <= 1" @click="load(saved.page - 1)">上一页</button>
        <button type="button" class="quiet" :disabled="busy || !saved.more" @click="load(saved.page + 1)">下一页</button></div>
    </section>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: 1rem; }
small { display: block; color: var(--yhc-text-muted); }
</style>
