<script setup lang="ts">
/** The model of a product: outside and topology for everybody, inside for members. */
import { inject, ref } from 'vue';
import ModelSides from '../../../../../../packages/ui-components/src/model3d/ModelSides.vue';
import { sizeText } from '../../../../../../packages/ui-components/src/model3d/library';
import { modelProblem, type ProductModel } from '../../application/models3d';
import { membershipKey, needsMembership } from '../../application/membership';
import { models3d } from '../../infrastructure/models3dBridge';

defineProps<{ model: ProductModel }>();
const emit = defineEmits<{ failed: [] }>();
const sides = ref<InstanceType<typeof ModelSides> | null>(null);
const askMembership = inject(membershipKey, null);
/** Asked once more after the membership was opened; a second refusal is told, not asked about again. */
let retried = false;
function problem(error: unknown) {
  if (askMembership && !retried && needsMembership(error)) {
    askMembership({ feature: '内部结构', done: () => { retried = true; void sides.value?.choose('inside').finally(() => { retried = false; }); } });
    return '';
  }
  return modelProblem(error).replace('没有保存成功', '内部结构没有打开');
}
</script>

<template>
  <section class="product-model">
    <ModelSides ref="sides" :model-key="model.key" :label="model.name" :load="() => models3d.load(model)" :interior="model.interior" :load-interior="models3d.interior"
      :topology="model.topology" :section="model.section" :problem="problem" @failed="emit('failed')" />
    <p class="size">宽 × 高 × 深：{{ sizeText(model.size) }}。外形供参考，以厂家资料为准。</p>
  </section>
</template>

<style scoped>
.product-model { display: grid; gap: .6rem; margin: 10px 0; }
.size { margin: 0; color: var(--approved-muted); font-size: .875rem; text-align: center; }
</style>
