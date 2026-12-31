<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { teams, type Team, type Teams } from '../api/teams';
import { day } from '../lib/displayText';

/** The teams of the team edition. Users open and run their team themselves; here the seats are set. */
const saved = shallowRef<Teams | null>(null), error = ref(''), done = ref(''), busy = ref(false);
const search = ref(''), changing = ref<{ team: Team; steps: number } | null>(null);

async function run(work: () => Promise<Teams>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { saved.value = await work(); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
const load = (page = 1) => run(() => teams.load(search.value.trim(), page));
async function save() {
  const row = changing.value!;
  if (await run(() => teams.seats(row.team.id, row.steps), `已把“${row.team.name}”的名额改为 ${saved.value!.included + saved.value!.step * row.steps} 人。`)) { changing.value = null; search.value = ''; }
}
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
    <section v-else-if="saved" class="card">
      <form class="toolbar-line" @submit.prevent="load()"><input v-model="search" type="search" maxlength="40" placeholder="团队名称或负责人" aria-label="查找团队"><button class="quiet" :disabled="busy">查找</button></form>
      <p v-if="!saved.teams.length" class="muted">{{ search ? '没有找到。' : '还没有团队。用户购买团队版后，在桌面端自己建立团队、邀请成员。' }}</p>
      <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>团队</th><th>负责人</th><th>人数</th><th>团队版</th><th>建立时间</th><th>操作</th></tr></thead>
        <tbody><tr v-for="team in saved.teams" :key="team.id" data-team><td>{{ team.name }}</td><td>{{ team.owner }}</td><td>{{ team.members }} / {{ team.seats }}</td>
          <td>{{ team.active ? '有效' : '已到期，成员暂时用不了团队功能' }}</td><td>{{ day(team.createdAt) }}</td>
          <td><button type="button" class="quiet" data-seats @click="changing = { team, steps: team.extraSteps }; done = error = ''">调整名额</button></td></tr></tbody></table></div>
      <div v-if="saved.page > 1 || saved.more" class="actions"><button type="button" class="quiet" :disabled="busy || saved.page <= 1" @click="load(saved.page - 1)">上一页</button>
        <button type="button" class="quiet" :disabled="busy || !saved.more" @click="load(saved.page + 1)">下一页</button></div>
    </section>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: 1rem; }
small { display: block; color: var(--yhc-text-muted); }
</style>
