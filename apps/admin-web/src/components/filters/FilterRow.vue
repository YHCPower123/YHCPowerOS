<script setup lang="ts">
export type FilterOption = Readonly<{ value: string; label: string; disabled?: boolean; muted?: boolean }>;
defineProps<{ label: string; options: readonly FilterOption[]; modelValue: string; disabled?: boolean; empty?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <div class="filter-row" role="group" :aria-label="label">
    <strong>{{ label }}</strong>
    <div class="chip-list">
      <span v-if="empty && !options.length" role="status">{{ empty }}</span>
      <button v-for="option in options" :key="option.value" type="button" :data-value="option.value" :class="{ muted: option.muted }" :disabled="disabled || option.disabled"
        :aria-pressed="modelValue === option.value" @click="emit('update:modelValue', option.value)">{{ option.label }}</button>
      <slot />
    </div>
  </div>
</template>
