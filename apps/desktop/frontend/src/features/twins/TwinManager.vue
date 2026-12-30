<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import TwinPicture from '../../../../../../packages/ui-components/src/model3d/TwinPicture.vue';
import { exampleReadings, kindNames, sampleProjects, twinPicture, twinSite, type TwinSite } from '../../../../../../packages/ui-components/src/model3d/twins';
import { models3d } from '../../infrastructure/models3dBridge';
import { saved } from '../tools/campusDirectory';
import { devicesOf, movedTo, placedKinds, placesFor, placesOf, sitesFor, suggestedSite, twinOf, type TwinDevice } from './twins';

/** Where users choose the twins of their own projects. With `project` it is about that one only, so that it can stand in the project's settings. */
const props = withDefaults(defineProps<{ project?: string; devices?: Record<string, readonly TwinDevice[]> }>(), { project: '', devices: () => ({}) });
const emit = defineEmits<{ projects: [] }>();

interface Place { id: string; name: string; park: boolean; example: boolean }
const own = computed((): Place[] => [
  ...saved.value.companies.filter(row => !row.hidden && !row.sample).map(row => ({ id: row.id, name: row.name, park: false, example: false })),
  ...saved.value.parks.filter(row => !row.sample).map(row => ({ id: row.id, name: row.name, park: true, example: false }))]);
const examples = computed((): Place[] => sampleProjects.filter(row => twinOf(row.id)).map(row => ({ id: row.id, name: row.name, park: !!row.park, example: true })));
const groups = computed(() => [{ title: '我的项目和园区', rows: own.value }, { title: '平台示例', rows: examples.value }]);
const chosen = ref(props.project), place = computed(() => [...own.value, ...examples.value].find(row => row.id === chosen.value));
watch(() => props.project, value => { chosen.value = value; });

type Form = { name: string; site: TwinSite; units: Record<string, number> };
const devices = computed(() => props.devices[chosen.value] ?? []);
const mine = computed(() => models3d.ownTwins.value.find(twin => twin.projects.includes(chosen.value)));
const start = (): Form => {
  const twin = mine.value ?? twinOf(chosen.value);
  return { name: twin?.name ?? `${place.value?.name ?? ''}`.slice(0, 60), site: twin?.site ?? suggestedSite(!!place.value?.park, devices.value), units: { ...twin?.units } };
};
/** While the devices of a kind are arranged, the picture shows their names at their places. */
const look = ref<'' | 'pv' | 'storage' | 'charger'>('');
const form = ref<Form>(start()), before = ref(''), saving = ref(false), sure = ref(false), failed = ref(false), problem = ref(''), message = ref('');
function cancel() { form.value = start(); before.value = JSON.stringify(form.value); sure.value = false; problem.value = ''; }
watch([chosen, () => mine.value?.id], () => { cancel(); failed.value = false; look.value = ''; }, { immediate: true });
const dirty = computed(() => !!place.value && !place.value.example && JSON.stringify(form.value) !== before.value);
watch(dirty, value => { if (value) message.value = ''; });

const sites = computed(() => sitesFor(!!place.value?.park));
const readings = computed(() => {
  const group = arranged.value.find(item => item.kind === look.value), example = exampleReadings(form.value.site);
  return !group ? { ...example, focus: '' as const, count: {} } : { flows: example.flows, focus: group.kind, count: { [group.kind]: group.most },
    labels: group.list.flatMap(device => group.places.has(device.id) ? [{ id: device.id, kind: group.kind, index: group.places.get(device.id)!, title: device.name, value: `第 ${group.places.get(device.id)! + 1} 个` }] : []) };
});
/** The devices that have a place on this site, kind by kind. */
const arranged = computed(() => placedKinds.flatMap(kind => {
  const list = devicesOf(devices.value, kind), most = placesOf(form.value.site, kind);
  return list.length && most ? [{ kind, most, list, places: placesFor(list, form.value.units, most) }] : [];
}));
const missing = computed(() => placedKinds.filter(kind => devicesOf(devices.value, kind).length && !placesOf(form.value.site, kind)).map(kind => kindNames[kind]).join('、'));
function put(kind: string, most: number, id: string, event: Event) {
  look.value = kind as typeof look.value;
  form.value.units = movedTo(devicesOf(devices.value, kind), form.value.units, most, id, Number((event.target as HTMLSelectElement).value));
}
function open(id: string) { message.value = ''; chosen.value = id; }

async function change(action: () => Promise<void>, done: string) {
  if (saving.value) return false;
  saving.value = true; problem.value = '';
  try { await action(); message.value = done; cancel(); return true; } catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    problem.value = code.includes('LIMIT_REACHED') ? '孪生图的数量已经到上限，请先删除不用的。'
      : code.includes('SESSION_REQUIRED') || code.includes('STALE') ? '登录状态已改变，请重新登录后再保存。' : '没有保存成功，请检查网络后重试。';
    return false;
  } finally { saving.value = false; }
}
function save() {
  const name = form.value.name.trim(), known = new Set(devices.value.map(device => device.id));
  if (!name) { problem.value = '请填写名称。'; return Promise.resolve(false); }
  // Devices that were removed from the project need no place any more.
  const units = Object.fromEntries(Object.entries(form.value.units).filter(([id]) => known.has(id)));
  return change(() => models3d.changeOwnTwin(mine.value?.id ?? crypto.randomUUID(), { name, site: form.value.site, projects: mine.value?.projects ?? [chosen.value], units }), '已保存，数据大屏会使用这个孪生图。');
}
const remove = () => change(() => models3d.changeOwnTwin(mine.value!.id, null), '已删除，数据大屏改用 3D 示意图。');
defineExpose({ dirty, saving, save, cancel });
</script>

<template>
  <div class="twins" data-twin-manager>
    <template v-if="!place">
      <section v-for="group in groups" :key="group.title">
        <h2>{{ group.title }}</h2>
        <p v-if="!group.rows.length" class="empty">{{ group.title === '平台示例' ? '还没有示例。' : '还没有自己的项目。' }}<button v-if="group.title !== '平台示例'" type="button" @click="emit('projects')">去新建项目</button></p>
        <ul v-else>
          <li v-for="row in group.rows" :key="row.id"><button type="button" class="tile" :data-twin-project="row.id" @click="open(row.id)">
            <img v-if="twinOf(row.id)" :key="twinPicture(twinOf(row.id)!.site)" :src="twinPicture(twinOf(row.id)!.site)" alt="" width="512" height="320" loading="lazy" @error="($event.currentTarget as HTMLElement).style.visibility = 'hidden'">
            <span v-else class="none">还没有孪生图</span>
            <strong>{{ row.name }}</strong><small>{{ twinOf(row.id) ? twinSite(twinOf(row.id)!.site)?.text : '点击选择场地' }}</small>
          </button></li>
        </ul>
      </section>
    </template>
    <template v-else>
      <header><button v-if="!project" type="button" data-twin-back :disabled="dirty || saving" @click="open('')">返回全部项目</button><h2>{{ place.name }}</h2></header>
      <div class="stage"><p v-if="failed" role="alert">画面没有打开，请稍后重试。</p>
        <TwinPicture v-else :site="form.site" :labels="readings.labels" :flows="readings.flows" :focus="readings.focus" :count="readings.count" @failed="failed = true" /></div>
      <p class="note">{{ readings.focus ? "图上是设备现在的位置。" : "图上的读数是示例。" }}拖动可以转动，滚轮可以放大。</p>
      <p v-if="place.example" class="note">这是平台提供的示例，由平台维护。</p>
      <form v-else class="panel" @submit.prevent="save">
        <fieldset :disabled="saving">
          <label class="name">名称<input v-model="form.name" maxlength="60" data-twin-name></label>
          <div v-if="sites.length > 1" class="field"><span id="twin-site">场地</span>
            <div class="sites" role="radiogroup" aria-labelledby="twin-site">
              <label v-for="site in sites" :key="site.id" :class="{ on: form.site === site.id }"><input v-model="form.site" type="radio" name="twin-site" :value="site.id">
                <img :key="twinPicture(site.id)" :src="twinPicture(site.id)" alt="" width="512" height="320" @error="($event.currentTarget as HTMLElement).style.visibility = 'hidden'"><strong>{{ site.name }}</strong><small>{{ site.text }}</small></label>
            </div>
          </div>
          <p v-if="missing" class="note">这个场地上没有{{ missing }}的位置，大屏的其他区域仍会显示它们的读数。</p>
          <div v-if="arranged.length" class="field"><span>设备位置</span>
            <p class="note">选择每台设备对应画面中的第几个位置。选到已占用的位置时，两台设备互换。</p>
            <div v-for="group in arranged" :key="group.kind" class="devices"><h3>{{ kindNames[group.kind] }}<button type="button" class="plain" :data-look="group.kind" @click="look = look === group.kind ? '' : group.kind">{{ look === group.kind ? '看整个场地' : '在图上查看' }}</button></h3>
              <label v-for="device in group.list" :key="device.id"><span>{{ device.name }}</span>
                <select :value="group.places.get(device.id) ?? ''" :data-twin-device="device.id" @change="put(group.kind, group.most, device.id, $event)">
                  <option v-if="!group.places.has(device.id)" value="" disabled>放不下，只计入合计</option>
                  <option v-for="n in group.most" :key="n" :value="n - 1">第 {{ n }} 个</option></select></label>
            </div>
          </div>
        </fieldset>
        <p v-if="problem" role="alert">{{ problem }}</p><p v-else-if="message" role="status">{{ message }}</p>
        <div class="buttons">
          <button type="submit" class="primary" data-twin-save :disabled="saving || !!mine && !dirty">{{ mine ? '保存' : '使用这个孪生图' }}</button>
          <button v-if="dirty" type="button" :disabled="saving" @click="cancel">取消修改</button>
          <button v-if="mine && !sure" type="button" class="danger" data-twin-remove :disabled="saving" @click="sure = true">删除孪生图</button>
          <template v-if="mine && sure"><span>删除后，大屏改用 3D 示意图。</span><button type="button" class="danger" data-twin-remove-sure :disabled="saving" @click="remove">确认删除</button><button type="button" @click="sure = false">不删除</button></template>
        </div>
      </form>
    </template>
  </div>
</template>

<style scoped>
.twins { display: grid; gap: 22px; color: #102a43; }
.twins :is(h2, h3, p) { margin: 0; }
.twins h2 { font-size: 1.1rem; }
.twins h3 { margin-bottom: 8px; font-size: 1em; }
.twins button { font: inherit; padding: 7px 14px; color: #0d64b8; background: #fff; border: 1px solid #dbe5ee; border-radius: 6px; cursor: pointer; }
.twins button:disabled { opacity: .5; cursor: default; }
.twins button.primary { color: #fff; background: #0d64b8; border-color: #0d64b8; }
.twins button.danger { color: #b3261e; }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); gap: 14px; margin: 12px 0 0; padding: 0; list-style: none; }
.twins .tile { display: grid; gap: 4px; align-content: start; justify-content: stretch; width: 100%; height: 100%; padding: 0 0 12px; overflow: hidden; color: inherit; text-align: left; border-radius: 10px; }
.twins .tile:hover { border-color: #0d64b8; }
.tile > :is(strong, small) { padding: 0 12px; }
.tile > :is(img, .none) { width: 100%; height: auto; aspect-ratio: 8 / 5; margin-bottom: 8px; background: #eef2f7; }
.tile .none { display: grid; place-items: center; color: #566f86; }
small, .note, .empty { color: #566f86; font-size: var(--desktop-font-caption, 13px); line-height: 1.6; }
.empty { display: flex; gap: 12px; align-items: center; margin-top: 12px !important; }
header { display: flex; gap: 14px; align-items: center; }
.stage { height: min(56vh, 520px); overflow: hidden; background: linear-gradient(#dfeaf6, #f1f6fb); border: 1px solid #dbe5ee; border-radius: 10px; }
.stage > p { padding: 24px; }
.stage + .note { margin-top: -14px; }
.panel { padding: 20px; background: #fff; border: 1px solid #dbe5ee; border-radius: 10px; }
fieldset { display: grid; gap: 18px; min-width: 0; margin: 0 0 16px; padding: 0; border: 0; }
.name, .field { display: grid; gap: 8px; }
.twins :is(input:not([type=radio]), select) { font: inherit; padding: 7px 10px; color: inherit; background: #fff; border: 1px solid #c4d3e0; border-radius: 6px; }
.name input { max-width: 420px; }
.sites { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.sites label { position: relative; display: grid; gap: 3px; align-content: start; padding-bottom: 10px; overflow: hidden; border: 1px solid #dbe5ee; border-radius: 8px; cursor: pointer; }
.sites label.on { border-color: #0d64b8; box-shadow: 0 0 0 1px #0d64b8; }
.sites input { position: absolute; opacity: 0; }
.sites label:focus-within { outline: 2px solid #0d64b8; outline-offset: 2px; }
.sites img { width: 100%; height: auto; background: #eef2f7; }
.sites :is(strong, small) { padding: 0 10px; }
.devices { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px 20px; }
.twins button.plain { margin-left: 10px; padding: 0; border: 0; font-weight: 400; background: none; }
.devices h3 { grid-column: 1 / -1; margin: 6px 0 0; }
.devices label { display: flex; gap: 10px; align-items: center; justify-content: space-between; }
.devices label span { min-width: 0; overflow-wrap: anywhere; }
.buttons { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
[role=alert] { color: #b3261e; }
</style>
