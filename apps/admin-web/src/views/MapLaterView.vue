<script setup lang="ts">
/** What the map will hold once the authority has said what it may hold. Said plainly, so that nobody looks for a button. */
defineProps<{ what: 'sections' | 'contributions' }>();
</script>

<template>
  <section v-if="what === 'sections'" class="card" data-map-later>
    <h3>还没有开放</h3>
    <p>断面限额和主变容量属于电力设施的重要数据，按地图管理的规定，不能标在地图上，能不能保存在网站里也要先问清楚。得到主管部门的答复以前，这里不收集数据。</p>
    <p>开放以后，每条数据都要填写所在省、断面或节点名称、数值、资料日期和公开来源，只在大储、集中式光伏和风电的测算里作接入参考，不标在地图上。</p>
    <p>现有的实时电价照常使用，在“基础数据”的“实时电价”里维护。</p>
  </section>
  <section v-else class="card" data-map-later>
    <h3>还没有开放</h3>
    <p>让用户提交电站和标注位置，可能需要测绘资质。向主管部门问清楚以后再开放。</p>
    <p>开放以后，用户提交的电站、更正和公司资料先到这里。您或同事对照证明材料，选择通过、退回补充或不采用，并写明原因。通过的内容随下一次发布进入地图。</p>
    <p>现在收到合作方或用户给的资料，可以在“数据更新和展示范围”里用表格导入，许可类别选“合作方提供”或“用户贡献”。</p>
  </section>
</template>
