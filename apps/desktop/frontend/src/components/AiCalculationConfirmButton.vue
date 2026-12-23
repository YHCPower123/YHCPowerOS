<script setup lang="ts">
import type {ModelCode} from '../application/couplingTypes';
const props=defineProps<{disabled?:boolean;reviewRequestId?:number|undefined;tiers?:Partial<Record<ModelCode,string>>|undefined}>();
const emit=defineEmits<{confirm:[tiers?:Partial<Record<ModelCode,string>>,reviewRequestId?:number]}>();
// This keyed button owns the request rendered with it, including after removal.
const requestId=props.reviewRequestId;
</script>
<template><button class="primary" type="button" :disabled="disabled" @click="emit('confirm',tiers,requestId)"><slot /></button></template>
