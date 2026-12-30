<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import TwinPicture from '../../../../packages/ui-components/src/model3d/TwinPicture.vue';
import { exampleReadings, sampleProjects, twinPicture, twinSite, twinSites, type TwinChange } from '../../../../packages/ui-components/src/model3d/twins';
import { fetchUserTwins, type TwinRule, type UserTwin } from '../api/models3d';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { useCalculationRule } from '../lib/calculationRuleDraft';
import { usePageParts } from '../lib/pageParts';

const emit = defineEmits<{ guard: [value: boolean] }>();
const copy = (value: TwinRule): TwinRule => ({ twins: value.twins.map(row => ({ ...row, projects: [...row.projects] })) });
const rule = useCalculationRule('TWINS_3D', copy, copy, value => emit('guard', value),
  { drafted: '发布后数据大屏才会换成新的。', published: '桌面端会自动更新，数据大屏下次打开时按新的显示。' });
const twins = computed(() => (rule.form as TwinRule | null)?.twins ?? []);
const nameOf = (id: string) => sampleProjects.find(project => project.id === id)?.name ?? '';
const uses = (twin: TwinChange) => twin.projects.map(nameOf).filter(Boolean).join('、');
const { part, openPart } = usePageParts(() => twins.value.map(twin => ({ key: twin.id, title: twin.name, icon: 'scene' as const, text: uses(twin) || '还没有指定项目' })));
const editing = computed(() => twins.value.find(twin => twin.id === part.value));
const readings = computed(() => editing.value && exampleReadings(editing.value.site));
const failed = ref(false), night = ref(false), sure = ref(false);
watch(() => [part.value, editing.value?.site], () => { failed.value = false; sure.value = false; });
/** Another shown twin that already stands for the project. */
const taken = (project: string) => twins.value.find(twin => twin !== editing.value && !twin.hidden && twin.projects.includes(project));
function assign(project: string, on: boolean) {
  const twin = editing.value!;
  // Choosing it here takes the project from the other twin, so that every project keeps one.
  if (on) for (const other of twins.value) other.projects = other.projects.filter(id => id !== project);
  twin.projects = on ? [...twin.projects, project] : twin.projects.filter(id => id !== project);
}
function add() {
  const id = `twin-${crypto.randomUUID().slice(0, 8)}`, count = twins.value.length + 1;
  (rule.form as TwinRule).twins.push({ id, name: `新孪生图 ${count}`, site: 'factory', projects: [], hidden: false });
  openPart(id);
}
function remove() { const list = twins.value; list.splice(list.indexOf(editing.value!), 1); openPart(''); }

const users = ref<UserTwin[] | null>(null), problem = ref('');
async function loadUsers() {
  problem.value = '';
  try { users.value = await fetchUserTwins(); } catch (reason) { problem.value = reason instanceof Error ? reason.message : '暂时无法读取，请稍后重试。'; }
}
onMounted(loadUsers);
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
</script>

<template>
  <div class="rule-panel" data-twins-3d>
    <RuleStatus :rule="rule" />
    <template v-if="rule.state && rule.form">
      <section v-if="!editing" class="card">
        <div class="toolbar-line"><h3>平台示例</h3><button type="button" class="quiet" data-add-twin :disabled="rule.busy" @click="add">新增孪生图</button></div>
        <ul class="twins">
          <li v-for="twin in twins" :key="twin.id" :class="{ off: twin.hidden }">
            <button type="button" class="tile" :data-twin="twin.id" @click="openPart(twin.id)">
              <img :key="twinPicture(twin.site)" :src="twinPicture(twin.site)" alt="" width="512" height="320" loading="lazy" @error="($event.currentTarget as HTMLElement).style.visibility = 'hidden'">
              <strong>{{ twin.name }}</strong><span class="muted">{{ twinSite(twin.site)?.text }}</span>
              <span>{{ twin.hidden ? '不给用户看' : uses(twin) ? `用于：${uses(twin)}` : '还没有指定项目' }}</span>
            </button>
          </li>
        </ul>
        <p v-if="!twins.length" class="empty">还没有孪生图。</p>
      </section>
      <template v-else>
        <section class="card">
          <div class="toolbar-line"><h3>画面</h3><label class="check"><input v-model="night" type="checkbox">夜间</label></div>
          <p v-if="failed" role="alert">画面没有打开，请刷新页面后重试。</p>
          <div v-else class="stage" :class="{ night }"><TwinPicture :site="editing.site" :labels="readings!.labels" :flows="readings!.flows" :night="night" @failed="failed = true" /></div>
          <p class="hint">图上的读数是示例。拖动可以转动，滚轮可以放大。</p>
        </section>
        <fieldset class="card" :disabled="rule.busy">
          <h3>设置</h3>
          <div class="fields">
            <label>名称<input v-model.trim="editing.name" maxlength="60" required data-twin-name></label>
            <label>场地<select v-model="editing.site" data-twin-site><option v-for="site in twinSites" :key="site.id" :value="site.id">{{ site.name }}（{{ site.text }}）</option></select></label>
            <label class="check"><input type="checkbox" :checked="!editing.hidden" @change="editing.hidden = !($event.target as HTMLInputElement).checked">给用户看</label>
          </div>
          <h4>用于这些项目</h4>
          <div class="projects">
            <label v-for="project in sampleProjects" :key="project.id" class="check"><input type="checkbox" :value="project.id" :checked="editing.projects.includes(project.id)" @change="assign(project.id, ($event.target as HTMLInputElement).checked)">
              <span>{{ project.name }}<small v-if="taken(project.id)">现在用“{{ taken(project.id)!.name }}”，选中后换成这一个</small></span></label>
          </div>
          <div class="actions">
            <button v-if="!sure" type="button" class="danger" data-remove-twin @click="sure = true">删除这个孪生图</button>
            <template v-else><span>删除后，这些项目在大屏里改用 3D 示意图。</span><button type="button" class="danger" data-confirm-remove @click="remove">确认删除</button><button type="button" class="quiet" @click="sure = false">取消</button></template>
          </div>
        </fieldset>
      </template>
      <RuleActions :rule="rule" effect="发布后，桌面端会自动更新，指定的项目在数据大屏里用新的孪生图。" />
    </template>
    <section v-if="!editing" class="card" data-user-twins>
      <div class="toolbar-line"><h3>用户自己的孪生图</h3><button type="button" class="quiet" @click="loadUsers">重新读取</button></div>
      <p v-if="problem" role="alert">{{ problem }}</p>
      <p v-else-if="!users" role="status">正在读取…</p>
      <p v-else-if="!users.length" class="empty">还没有用户建立孪生图。用户在桌面端的“配置管理”里建立后，会显示在这里。</p>
      <div v-else class="table-scroll" tabindex="0"><table>
        <thead><tr><th>名称</th><th>场地</th><th>用户</th><th>更新时间</th></tr></thead>
        <tbody><tr v-for="(row, index) in users" :key="index"><td>{{ row.name }}</td><td>{{ twinSite(row.site)?.name }}</td><td>{{ row.user }}</td><td>{{ time(row.updatedAt) }}</td></tr></tbody>
      </table></div>
    </section>
  </div>
</template>

<style scoped>
.twins { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); gap: 1rem; margin: 0; padding: 0; list-style: none; }
.rule-panel .card .twins .tile { display: grid; gap: .35rem; align-content: start; width: 100%; height: 100%; padding: 0 0 .8rem; overflow: hidden; color: var(--yhc-text); font-weight: 400; text-align: left; background: var(--yhc-surface); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); }
.rule-panel .card .twins .tile:hover { border-color: var(--yhc-blue-600); }
.tile > :not(img) { padding: 0 .8rem; }
.tile img { display: block; width: 100%; height: auto; margin-bottom: .35rem; background: var(--yhc-paper); }
.off img { opacity: .4; }
.stage { height: min(62vh, 36rem); overflow: hidden; background: linear-gradient(#dfeaf6, #f1f6fb); border-radius: var(--yhc-radius-control); }
.stage.night { background: linear-gradient(#0e2036, #1c3450); }
.projects { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: .5rem 1rem; }
</style>
