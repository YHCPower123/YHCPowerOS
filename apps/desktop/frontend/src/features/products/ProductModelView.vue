<script setup lang="ts">
/** The model of a product: outside and topology for everybody, inside for members. */
import { inject, ref, watch } from 'vue';
import ModelSides from '../../../../../../packages/ui-components/src/model3d/ModelSides.vue';
import { sizeText } from '../../../../../../packages/ui-components/src/model3d/library';
import { modelProblem, type ProductModel } from '../../application/models3d';
import { membershipKey, needsMembership } from '../../application/membership';
import { models3d } from '../../infrastructure/models3dBridge';
import { contentArrivals } from '../../infrastructure/siteContent';

const props = defineProps<{ model: ProductModel }>();
/** The file is not on this computer yet; asked again when the user wants to. */
const missing = ref(''), attempt = ref(0);
watch(() => props.model.key, retry);
watch(contentArrivals, () => { if (missing.value) retry(); });
function retry() { missing.value = ''; attempt.value++; }
async function failed() {
  const ticket = attempt.value, here = await models3d.load(props.model).then(() => true, () => false);
  if (ticket === attempt.value) missing.value = here ? '这台电脑现在不能显示 3D 画面。' : '3D 模型还没有下载到这台电脑，请联网后再试。';
}
const sides = ref<InstanceType<typeof ModelSides> | null>(null);
const askMembership = inject(membershipKey, null);
/** Asked once more after the membership was opened; a second refusal is told, not asked about again. */
let retried = false;
function problem(error: unknown) {
  if (askMembership && !retried && needsMembership(error)) {
    askMembership({ feature: '内部结构', done: () => { retried = true; void sides.value?.choose('inside').finally(() => { retried = false; }); } });
    return '';
  }
  if (error instanceof Error && error.message.includes('NOT_FOUND')) return '这个产品暂时没有内部结构。';
  return modelProblem(error).replace('没有保存成功', '内部结构没有打开');
}
</script>

<template>
  <section class="product-model">
    <div v-if="missing" class="missing" role="status"><p>{{ missing }}</p><button type="button" @click="retry">重新打开</button></div>
    <ModelSides v-else :key="attempt" ref="sides" :model-key="model.key" :label="model.name" :load="() => models3d.load(model)" :interior="model.interior" :load-interior="models3d.interior"
      :topology="model.topology" :section="model.section" :problem="problem" @failed="failed" />
    <p class="size">宽 × 高 × 深：{{ sizeText(model.size) }}。外形供参考，以厂家资料为准。</p>
  </section>
</template>

<style scoped>
.product-model { display: grid; gap: .6rem; margin: 10px 0; }
.missing { display: grid; justify-items: center; gap: .6rem; padding: 2.5rem 1rem; color: var(--approved-muted); background: var(--approved-paper); border-radius: 10px; }
.missing p { margin: 0; }
.missing button { padding: .4rem 1rem; font: inherit; color: #17597d; background: #fff; border: 1px solid #bfd0da; border-radius: 8px; cursor: pointer; }
.size { margin: 0; color: var(--approved-muted); font-size: .875rem; text-align: center; }
</style>
