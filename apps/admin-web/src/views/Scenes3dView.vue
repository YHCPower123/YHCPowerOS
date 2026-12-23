<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { answerInsides } from '../../../../packages/ui-components/src/model3d/insideAnswers';
import { fetchModelInterior } from '../api/models3d';
import type { SceneRule } from '../api/models3d';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { useCalculationRule } from '../lib/calculationRuleDraft';

const emit = defineEmits<{ guard: [value: boolean] }>();
/** Where each scene opens. The scenes themselves are part of the applications. */
const pages: Readonly<Record<string, string>> = {
  'typical-house': 'typical-scenes.html?scene=house',
  'typical-house-storage': 'typical-scenes.html?scene=house-storage',
  'commercial-lv': 'typical-scenes.html?scene=roof',
  'storage-ci-cabinet': 'typical-scenes.html?scene=ci-storage',
  'charge-depot': 'typical-scenes.html?scene=charge',
  'pv-assets': 'typical-scenes.html?scene=field',
  'storage-flow': 'typical-scenes.html?scene=big-storage',
  'wind-farm': 'typical-scenes.html?scene=wind',
  'microgrid-grid-pv-storage-ev': 'typical-scenes.html?scene=grid-solar',
  'microgrid-grid-wind-pv-storage': 'typical-scenes.html?scene=grid-wind',
  'typical-island': 'typical-scenes.html?scene=island',
  'microgrid-grid-wind-pv-storage-ev': 'typical-scenes.html?scene=smart',
  'ci-cabinet-interior': 'typical-scenes.html?scene=cabinet',
  'ev-vehicle-dc': 'typical-scenes.html?scene=charging',
  'wind-exterior': 'typical-scenes.html?scene=turbine',
  'pv-grid-guide': 'typical-scenes.html?scene=connect',
};
const copy = (value: SceneRule): SceneRule => ({ scenes: value.scenes.map(row => ({ ...row })) });
const rule = useCalculationRule('SCENES_3D', copy, copy, value => emit('guard', value),
  { drafted: '发布后用户才能看到。', published: '用户下次打开知识库时按新的显示。' });
const scenes = computed(() => (rule.form as SceneRule | null)?.scenes ?? []);
const open = ref(''), frame = ref<HTMLIFrameElement | null>(null);
onBeforeUnmount(answerInsides(() => frame.value, async product => {
  const shipped = await (await fetch('/models3d/library.json')).json() as { models: { id: string; interior?: string }[] };
  const file = shipped.models.find(model => model.id === product)?.interior;
  return file ? fetchModelInterior(file) : null;
}));
function move(index: number, by: number) { const list = scenes.value, [row] = list.splice(index, 1); list.splice(index + by, 0, row!); }
</script>

<template>
  <div class="rule-panel" data-scenes-3d>
    <RuleStatus :rule="rule" />
    <template v-if="rule.state && rule.form">
      <section v-if="open" class="card">
        <div class="stage-head"><h3>{{ scenes.find(row => row.id === open)?.name }}</h3><button type="button" class="quiet" @click="open = ''">关闭</button></div>
        <iframe ref="frame" :key="open" :src="`/visual-v62/${pages[open]}`" :title="scenes.find(row => row.id === open)?.name" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" />
      </section>
      <fieldset class="card" :disabled="rule.busy">
        <ul class="scenes">
          <li v-for="(row, index) in scenes" :key="row.id" :data-scene="row.id" :class="{ off: row.hidden }">
            <button type="button" class="picture" :aria-label="`打开${row.name}`" @click="open = row.id"><img :src="`/visual-v62/previews/${row.id}.webp`" alt="" width="256" height="160" loading="lazy"></button>
            <input v-model="row.name" maxlength="60" required :aria-label="`第 ${index + 1} 个场景的名称`">
            <div class="line"><label class="check"><input type="checkbox" :checked="!row.hidden" @change="row.hidden = !($event.target as HTMLInputElement).checked">给用户看</label>
              <span><button type="button" class="quiet" :disabled="index === 0" :aria-label="`${row.name}往前移`" @click="move(index, -1)">前移</button>
                <button type="button" class="quiet" :disabled="index === scenes.length - 1" :aria-label="`${row.name}往后移`" @click="move(index, 1)">后移</button></span></div>
          </li>
        </ul>
      </fieldset>
      <RuleActions :rule="rule" effect="发布后，用户下次打开知识库时按新的名称和顺序显示。" />
    </template>
  </div>
</template>

<style scoped>
fieldset { border: 1px solid var(--yhc-line); }
.scenes { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 1rem; margin: 0; padding: 0; list-style: none; }
.scenes li { display: grid; gap: .5rem; padding: .7rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); }
.rule-panel .scenes .picture { padding: 0; overflow: hidden; background: #eef3f5; border: 0; }
.scenes img { display: block; width: 100%; height: auto; }
.off img { opacity: .4; }
.line { display: flex; gap: .5rem; align-items: center; justify-content: space-between; }
.line span { display: flex; gap: .35rem; }
.rule-panel .line button { min-height: 0; padding: .25rem .6rem; }
.stage-head { display: flex; justify-content: space-between; align-items: start; }
iframe { display: block; width: 100%; height: min(70vh, 40rem); border: 1px solid var(--yhc-line); border-radius: 8px; }
</style>
