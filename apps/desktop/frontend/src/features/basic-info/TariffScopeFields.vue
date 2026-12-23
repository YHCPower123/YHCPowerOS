<script setup lang="ts">
const props = defineProps<{
  modelValue: { voltageLevel: string; userCategory: string; userType: string; billingMode: string; taxIncluded: string };
  options: { voltageLevel: string[]; userCategory: string[]; userType: string[]; billingMode: string[] };
  disabled: boolean;
  industrialFields?: boolean;
  categoryDisabled?: boolean;
}>();
const emit = defineEmits<{ change: [field: "voltageLevel" | "userCategory" | "userType" | "billingMode" | "taxIncluded", value: string] }>();
</script>

<template>
  <div class="project-tariff-fields" aria-label="电价适用条件">
    <label>用电分类<select data-tariff-user-category :value="props.modelValue.userCategory" :disabled="props.categoryDisabled ?? props.disabled" @change="emit('change', 'userCategory', ($event.target as HTMLSelectElement).value)"><option value="">请选择用电分类</option><option v-for="item in props.options.userCategory" :key="item" :value="item">{{ item }}</option></select></label>
    <template v-if="props.industrialFields !== false">
    <label>电压等级<select data-tariff-voltage :value="props.modelValue.voltageLevel" :disabled="props.disabled" @change="emit('change', 'voltageLevel', ($event.target as HTMLSelectElement).value)"><option value="">请选择电压等级</option><option v-for="item in props.options.voltageLevel" :key="item" :value="item">{{ item }}</option></select></label>
    <label>用电类型<select data-tariff-user-type :value="props.modelValue.userType" :disabled="props.disabled" @change="emit('change', 'userType', ($event.target as HTMLSelectElement).value)"><option value="">请选择用电类型</option><option v-for="item in props.options.userType" :key="item" :value="item">{{ item }}</option></select></label>
    <label>计费方式<select data-tariff-billing-mode :value="props.modelValue.billingMode" :disabled="props.disabled" @change="emit('change', 'billingMode', ($event.target as HTMLSelectElement).value)"><option value="">请选择计费方式</option><option v-for="item in props.options.billingMode" :key="item" :value="item">{{ item }}</option></select></label>
    <label>是否含税<select data-tariff-tax :value="props.modelValue.taxIncluded" :disabled="props.disabled" @change="emit('change', 'taxIncluded', ($event.target as HTMLSelectElement).value)"><option value="">请选择</option><option value="true">含税</option><option value="false">未税</option></select></label>
    </template>
  </div>
</template>
