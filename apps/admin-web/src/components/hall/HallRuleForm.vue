<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { hallFlow, hallMissing, type HallRule, type HallRuleState } from '../../api/hallFlow';
import { percent, toFen } from '../../api/settlement';
import { fen, minute } from '../../lib/displayText';

/** 大厅规则: who gets which part of the 居间费, what the platform keeps, and our bank account. Nothing is filled in by the program. */
const emit = defineEmits<{ guard: [value: boolean]; state: [text: string, todo: boolean] }>();
const saved = shallowRef<HallRuleState>(), error = ref(''), done = ref(''), busy = ref(false);
type Form = { roles: { key: string; name: string; share: string }[]; fallback: string; upTo: string[]; rates: string[]; payDays: number | ''; bank: string; name: string; number: string };
const form = ref<Form | null>(null), dropping = ref(false);
const shown = computed(() => saved.value?.draft ?? saved.value?.published ?? null);
const text = (value: number | null) => value === null ? '' : String(value / 100);
const sum = computed(() => form.value?.roles.reduce((total, role) => total + (toFen(role.share) ?? 0), 0) ?? 0);
watch([form, busy], () => emit('guard', !!form.value || busy.value));
watch(saved, value => { if (value) emit('state', value.draft ? '有还没发布的修改' : value.published ? `已发布，${value.published.roles.length} 个角色` : '还没有填写', !!value.draft || !value.published); });

async function run(work: () => Promise<HallRuleState>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { saved.value = await work(); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
onMounted(() => run(hallFlow.rule));
function edit() {
  const rule = shown.value ?? saved.value!.empty;
  form.value = { roles: rule.roles.map(role => ({ key: role.key, name: role.name, share: text(role.bps) })), fallback: rule.fallback, upTo: rule.bands.upToFen.map(text), rates: rule.bands.bps.map(text), payDays: rule.payDays ?? '', ...rule.account };
}
/** A role of one's own gets a key that never changes, so that its name can. */
function addRole() {
  const used = new Set(form.value!.roles.map(role => role.key));
  let letter = 0;
  while (used.has(`OWN_${String.fromCharCode(65 + letter)}`)) letter++;
  form.value!.roles.push({ key: `OWN_${String.fromCharCode(65 + letter)}`, name: '', share: '' });
}
function drop(index: number) { const [gone] = form.value!.roles.splice(index, 1); if (form.value!.fallback === gone?.key) form.value!.fallback = 'OPERATOR'; }
async function save() {
  const now = form.value!, number = (value: string) => value.trim() === '' ? null : toFen(value);
  if (now.roles.some(role => !role.name.trim())) { error.value = '每个角色都要有名称，不用的请删除。'; return; }
  if ([...now.roles.map(role => role.share), ...now.upTo, ...now.rates].some(value => value.trim() !== '' && toFen(value) === null)) { error.value = '比例和金额请填数字。'; return; }
  const rule: HallRule = { roles: now.roles.map(role => ({ key: role.key, name: role.name.trim(), bps: number(role.share) })), fallback: now.fallback, bands: { upToFen: now.upTo.map(number), bps: now.rates.map(number) },
    payDays: now.payDays === '' ? null : now.payDays, account: { bank: now.bank.trim(), name: now.name.trim(), number: now.number.trim() } };
  if (await run(() => hallFlow.saveRule(rule), '草稿已保存，发布后才生效。')) form.value = null;
}
const bandNames = (rule: HallRule) => { const [low, high] = rule.bands.upToFen; return [`不超过 ${fen(low)}`, `超过 ${fen(low)}，不超过 ${fen(high)}`, `超过 ${fen(high)}`]; };
</script>

<template>
  <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved && !busy" type="button" class="quiet" @click="run(hallFlow.rule)">重新读取</button></p>
  <p v-if="done" class="notice" role="status">{{ done }}</p>
  <section v-if="saved && !form" class="card" data-hall-rule>
    <h3>居间费怎么分 <span v-if="saved.draft" class="tag">草稿，还没发布</span></h3>
    <p v-if="!shown" class="muted">还没有填写。角色名称已经列好，比例、费率和收款账户请按您定的填，程序里不带任何数字。</p>
    <template v-else>
      <div class="table-scroll" tabindex="0"><table><thead><tr><th>角色</th><th>比例</th></tr></thead><tbody>
        <tr v-for="role in shown.roles" :key="role.key"><td>{{ role.name }}<small v-if="role.key === shown.fallback">兜底：没人担任的角色，份额归它</small></td><td>{{ role.bps === null ? '没有填' : percent(role.bps) }}</td></tr></tbody></table></div>
      <h3>技术服务费（分配前先扣）</h3>
      <div class="table-scroll" tabindex="0"><table><thead><tr><th>这一单的居间费</th><th>费率</th></tr></thead><tbody>
        <tr v-for="(name, index) in bandNames(shown)" :key="index"><td>{{ name }}</td><td>{{ shown.bands.bps[index] == null ? '没有填' : percent(shown.bands.bps[index]!) }}</td></tr></tbody></table></div>
      <dl><dt>付款期限</dt><dd>到账后 {{ shown.payDays ?? '—' }} 天内付给各角色</dd><dt>收款账户</dt><dd>{{ [shown.account.name, shown.account.bank, shown.account.number].filter(Boolean).join('，') || '没有填' }}</dd>
        <template v-if="saved.publishedAt"><dt>最近发布</dt><dd>{{ minute(saved.publishedAt) }}，{{ saved.publishedBy }}</dd></template></dl>
      <template v-if="saved.draft && saved.missing.length"><p>发布前还要：</p><ul data-missing><li v-for="key in saved.missing" :key="key">{{ hallMissing[key] ?? key }}</li></ul></template>
    </template>
    <div class="actions"><button type="button" class="primary" data-edit-hall-rule @click="edit">{{ shown ? '修改' : '填写规则' }}</button>
      <button v-if="saved.draft" type="button" data-publish-hall-rule :disabled="busy || !!saved.missing.length" @click="run(hallFlow.publishRule, '已发布。之后签约的项目按这份规则分配，已签约的不变。')">发布</button></div>
  </section>
  <form v-else-if="form" class="card" data-hall-rule-form @submit.prevent="save">
    <h3>居间费怎么分</h3>
    <div class="table-scroll" tabindex="0"><table><thead><tr><th>角色</th><th>比例（%）</th><th>兜底</th><th>操作</th></tr></thead><tbody>
      <tr v-for="(role, index) in form.roles" :key="role.key" data-role><td><input v-model="role.name" maxlength="20" :aria-label="`第 ${index + 1} 个角色的名称`"></td><td><input v-model="role.share" inputmode="decimal" :aria-label="`${role.name}的比例`"></td>
        <td><input v-model="form.fallback" type="radio" name="fallback" :value="role.key" :aria-label="`${role.name}兜底`"></td>
        <td><button v-if="role.key !== 'OPERATOR'" type="button" class="danger" @click="drop(index)">删除</button><span v-else class="muted">固定是本公司</span></td></tr></tbody></table></div>
    <p role="status" :class="{ muted: sum === 10000 }" data-sum>合计 {{ sum / 100 }}%{{ sum === 10000 ? '' : '，要正好 100% 才能发布' }}</p>
    <p class="muted">没人担任的角色，它的份额归选了“兜底”的角色。</p>
    <div class="actions"><button v-if="form.roles.length < 20" type="button" class="quiet" data-add-role @click="addRole">加一个角色</button></div>
    <fieldset><legend>技术服务费</legend><p class="muted">按这一单居间费的总额选一档，每次到账先扣，再分给各角色。</p>
      <div class="fields"><label>第一条分界线（元）<input v-model="form.upTo[0]" inputmode="decimal" name="up-1"></label><label>第二条分界线（元）<input v-model="form.upTo[1]" inputmode="decimal" name="up-2"></label><span />
        <label>不超过第一条的费率（%）<input v-model="form.rates[0]" inputmode="decimal" name="rate-1"></label><label>两条之间的费率（%）<input v-model="form.rates[1]" inputmode="decimal" name="rate-2"></label><label>超过第二条的费率（%）<input v-model="form.rates[2]" inputmode="decimal" name="rate-3"></label></div></fieldset>
    <fieldset><legend>收款账户（保证金和居间费都只打到这里）</legend>
      <div class="fields"><label>户名<input v-model="form.name" maxlength="80" name="account-name"></label><label>开户行<input v-model="form.bank" maxlength="80" name="account-bank"></label><label>账号<input v-model="form.number" maxlength="80" name="account-number"></label></div></fieldset>
    <div class="fields"><label>到账后几天内付给各角色<input v-model.number="form.payDays" type="number" min="1" max="90"></label></div>
    <div class="actions"><button class="primary" :disabled="busy">保存草稿</button><button type="button" class="quiet" :disabled="busy" @click="form = null">取消</button></div>
  </form>
  <section v-if="saved && !form" class="card" data-hall-samples>
    <h3>示例项目</h3>
    <p class="muted">生成 5 个虚构的项目，分别在待核实、已上架、已签约和已完工几个状态，用来演示。它们到处都标着“示例”，按已发布的规则计算，随时能删除。</p>
    <div v-if="dropping" class="actions"><span>示例项目和里面登记的钱都会删除。</span><button type="button" class="danger" :disabled="busy" data-drop-samples @click="run(() => hallFlow.samples(false), '示例项目已删除。').then(() => { dropping = false; })">确认删除</button><button type="button" class="quiet" @click="dropping = false">取消</button></div>
    <div v-else class="actions"><button v-if="!saved.samples" type="button" class="quiet" :disabled="busy || !saved.published" data-make-samples @click="run(() => hallFlow.samples(true), '已生成示例项目。')">生成示例项目</button>
      <button v-else type="button" class="danger" @click="dropping = true">删除 {{ saved.samples }} 个示例项目</button><span v-if="!saved.published" class="muted">请先发布规则。</span></div>
  </section>
</template>

<style scoped>
dl { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0 0 1rem; } dt { color: var(--yhc-text-muted); } dd { margin: 0; overflow-wrap: anywhere; }
</style>
