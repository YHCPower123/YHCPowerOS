<script setup lang="ts">
import { onUnmounted, reactive, ref, shallowRef, watch } from 'vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { consumptionNames } from './consumptionNames';

/** 团队钱包 (server: teams/wallet.py). Members see the balance and their own use; who manages the team everybody's. */
interface Use { used: number; limit: number | null; left: number | null }
interface Member extends Use { id: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER'; ownLimit: boolean }
interface Line { id: string; kind: 'PURCHASE' | 'ADMIN' | 'SPEND'; points: number; balance: number; member: string | null; operation: string | null; note: string | null; at: string }
interface Wallet { balance: number; me: Use; lines: Line[]; defaultLimit?: number | null; members?: Member[] }
type Mode = 'DEFAULT' | 'FREE' | 'MOST' | 'NONE';

const props = defineProps<{ epoch: number; role: Member['role']; /** Reads again when somebody came or left. */ people: string }>();
const wallet = shallowRef<Wallet | null>(null), busy = ref(false), fault = ref(''), done = ref('');
/** `who`: '' for everybody. */
const changing = reactive<{ who: string | null; mode: Mode; points: number | '' }>({ who: null, mode: 'FREE', points: '' });
let turn = 0;
onUnmounted(() => { turn++; });
const number = (value: number) => value.toLocaleString('zh-CN');
const limitText = (limit: number | null) => limit === null ? '不限' : limit === 0 ? '不能用团队的' : `每月最多 ${number(limit)} 点`;
const lineText = (line: Line) => line.kind === 'PURCHASE' ? '团队版自带' : line.kind === 'ADMIN' ? `平台登记：${line.note ?? ''}` : consumptionNames[line.operation ?? ''] ?? '平台服务';
const mayChange = (member: Member) => member.role === 'MEMBER' || member.role === 'ADMIN' && props.role === 'OWNER';

async function call(method: string, tail = '', body?: object, said = '') {
  if (busy.value) return false;
  const own = turn;
  busy.value = true; fault.value = done.value = '';
  try {
    const answer = await invokeDesktopCommand<{ wallet: Wallet }>('account_team', { accountEpoch: props.epoch, method, tail: `/wallet${tail}`, body: body ?? null });
    if (own !== turn) return false;
    wallet.value = answer.wallet; done.value = said;
    return true;
  } catch (reason) {
    if (own === turn) fault.value = String(reason).includes('TEAM_NOT_ALLOWED') ? '上限由团队负责人和管理员设置。' : String(reason).includes('TEAM_MEMBER_UNKNOWN') ? '这位成员的上限您不能改，或对方已不在团队里。' : '没有成功，请稍后再试。';
    return false;
  } finally { if (own === turn) busy.value = false; }
}
function change(member?: Member) {
  const limit = member ? member.limit : wallet.value!.defaultLimit!;
  Object.assign(changing, { who: member?.id ?? '', points: limit || '', mode: member && !member.ownLimit ? 'DEFAULT' : limit === null ? 'FREE' : limit ? 'MOST' : 'NONE' });
  fault.value = done.value = '';
}
async function save() {
  const limit = changing.mode === 'MOST' ? Number(changing.points) : changing.mode === 'NONE' ? 0 : null;
  if (changing.who ? await call('PUT', `/members/${changing.who}`, { own: changing.mode !== 'DEFAULT', limit }, '已保存。') : await call('PUT', '', { limit }, '已保存。')) changing.who = null;
}
watch(() => [props.epoch, props.people, props.role], () => { turn++; busy.value = false; changing.who = null; void call('GET'); }, { immediate: true });
</script>

<template>
  <section class="team-card" data-team-wallet>
    <h3>团队钱包</h3>
    <p v-if="fault" class="fault" role="alert">{{ fault }}</p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <template v-if="wallet">
      <dl class="numbers">
        <div><dt>团队源力点</dt><dd data-team-balance>{{ number(wallet.balance) }}</dd></div>
        <div><dt>我本月用了</dt><dd>{{ number(wallet.me.used) }}</dd></div>
        <div><dt>我本月还能用</dt><dd data-team-left>{{ wallet.me.left === null ? '不限' : number(Math.min(wallet.me.left, wallet.balance)) }}</dd></div>
      </dl>
      <p class="hint">用 AI 等需要源力点的功能时，先用团队的；到了每月上限，或团队的用完了，再用自己的。每月 1 日重新计算。</p>

      <template v-if="wallet.members">
        <h4>每人每月上限</h4>
        <ul class="team-list">
          <li><span><b>默认上限</b><small>没有单独设置的人都按这个</small></span><span class="actions">{{ limitText(wallet.defaultLimit ?? null) }}<button type="button" class="secondary" :disabled="busy" data-team-default @click="change()">修改</button></span></li>
          <li v-for="member in wallet.members" :key="member.id" data-team-use><span><b>{{ member.name }}</b><small>本月用了 {{ number(member.used) }} 点</small></span>
            <span class="actions">{{ member.role === 'OWNER' ? '负责人，不限' : `${member.ownLimit ? '' : '默认：'}${limitText(member.limit)}` }}<button v-if="mayChange(member)" type="button" class="secondary" :disabled="busy" @click="change(member)">修改</button></span></li>
        </ul>
        <form v-if="changing.who !== null" class="limit actions" data-team-limit @submit.prevent="save">
          <b>{{ wallet.members.find(member => member.id === changing.who)?.name ?? '默认上限' }}</b>
          <select v-model="changing.mode" aria-label="上限"><option v-if="changing.who" value="DEFAULT">按默认上限</option><option value="FREE">不限</option><option value="MOST">每月最多</option><option value="NONE">不能用团队的</option></select>
          <label v-if="changing.mode === 'MOST'"><input v-model.number="changing.points" type="number" min="1" max="100000000" step="1" required aria-label="每月最多多少点" /> 点</label>
          <button type="submit" class="primary" :disabled="busy">保存</button><button type="button" class="secondary" @click="changing.who = null">取消</button>
        </form>
      </template>

      <details v-if="wallet.lines.length" data-team-lines><summary>{{ wallet.members ? '团队明细' : '我的使用明细' }}（最近 {{ wallet.lines.length }} 条）</summary>
        <div class="scroll"><table><thead><tr><th>时间</th><th>事项</th><th v-if="wallet.members">成员</th><th>源力点</th><th v-if="wallet.members">余额</th></tr></thead>
          <tbody><tr v-for="line in wallet.lines" :key="line.id"><td>{{ new Date(line.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}</td><td class="what">{{ lineText(line) }}</td><td v-if="wallet.members">{{ line.member ?? '—' }}</td>
            <td>{{ line.points > 0 ? '+' : '' }}{{ number(line.points) }}</td><td v-if="wallet.members">{{ number(line.balance) }}</td></tr></tbody></table></div>
      </details>
    </template>
    <p v-else-if="busy" role="status">正在读取…</p>
    <button v-else type="button" class="secondary" @click="call('GET')">重新读取</button>
  </section>
</template>

<style scoped src="./teamCards.css"></style>
<style scoped>
.numbers { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 10px; margin: 0; }
.numbers div { padding: 10px 12px; border: 1px solid var(--approved-line); border-radius: 8px; background: #fff; }
dt { color: var(--approved-muted); }
dd { margin: 2px 0 0; font-size: 1.35rem; font-weight: 700; font-variant-numeric: tabular-nums; }
h4 { margin: 0; font-size: 1rem; }
summary { cursor: pointer; color: var(--approved-blue); }
.scroll { overflow-x: auto; margin-top: 8px; }
table { width: 100%; border-collapse: collapse; text-align: start; }
th, td { padding: 6px 8px; border-bottom: 1px solid var(--approved-line); text-align: start; white-space: nowrap; }
.what { white-space: normal; min-width: 8rem; }
</style>
