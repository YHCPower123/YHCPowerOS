<script setup lang="ts">
import { computed, inject } from 'vue';
import type { VisualRule } from '../api/models3d';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { useCalculationRule } from '../lib/calculationRuleDraft';

const emit = defineEmits<{ guard: [value: boolean] }>();
const open = inject<(key: string) => void>('openAdminPage', () => undefined);
const copy = (value: VisualRule): VisualRule => ({ ...value });
const rule = useCalculationRule('VISUAL_3D', copy, copy, value => emit('guard', value),
  { drafted: '发布后才生效。', published: '用户下次打开 AI效果图 时按新的设置。' });
const form = computed(() => rule.form as VisualRule | null);
const hours = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const light = (hour: number) => hour < 9 ? '清晨，影子长' : hour < 11 ? '上午，明暗清楚' : hour < 14 ? '中午，影子短' : hour < 17 ? '下午，明暗清楚' : '傍晚，影子长';
</script>

<template>
  <div class="rule-panel" data-visual-3d>
    <RuleStatus :rule="rule" />
    <template v-if="rule.state && form">
      <fieldset class="card settings" :disabled="rule.busy">
        <label class="check"><input v-model="form.generate" type="checkbox" data-generate><span><b>开放 AI 生成</b><small>关闭后，用户仍然可以摆放和保存 3D 场景，只是不能生成图片。</small></span></label>
        <label>打开时的光线<select v-model.number="form.hour" data-hour><option v-for="hour in hours" :key="hour" :value="hour">{{ hour }} 点（{{ light(hour) }}）</option></select></label>
        <label>项目周围怎么画<select v-model="form.surroundings" data-surroundings><option value="NONE">只画项目本身，周围留白</option><option value="BLOCKS">加少量淡蓝色的示意建筑，画面更完整</option></select><small>只影响“角度”视角的图片。</small></label>
        <label>对画面的补充要求（选填）<textarea v-model="form.extra" maxlength="300" rows="3" placeholder="例如：天空用多云，光线柔和一些。" data-extra /><small>会加到每一张图片的生成要求里，用户看不到。请不要要求改变建筑、组件的位置和数量。</small></label>
      </fieldset>
      <p class="muted">每张图片收多少源力点，在<button type="button" class="link" @click="open('billing')">套餐与收费</button>里设置。</p>
      <RuleActions :rule="rule" effect="发布后，用户下次打开 AI效果图 时按新的设置。已生成的图片不变。" />
    </template>
  </div>
</template>

<style scoped>
.settings { display: grid; gap: 1.1rem; max-width: 46rem; border: 1px solid var(--yhc-line); }
.settings > label:not(.check) { display: grid; gap: .4rem; }
.settings .check { align-items: start; }
.settings .check input { margin-top: .3rem; }
small { display: block; color: var(--yhc-text-muted); }
.link { padding: 0 .2rem; color: var(--yhc-blue-action); font: inherit; background: none; border: 0; cursor: pointer; text-decoration: underline; }
</style>
