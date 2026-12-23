<script setup lang="ts">
import LoadInputDialog from './LoadInputDialog.vue';
import type {HourlyImport} from '../../application/couplingImports';
defineProps<{open:boolean;period:{start:string;endExclusive:string};retainFile?:((file:File)=>Promise<void>)|undefined}>();
const emit=defineEmits<{cancel:[];confirm:[value:HourlyImport,confirmedMissing:boolean]}>();
</script>
<template><LoadInputDialog :open="open" :period="period" :retain-file="retainFile" kind="CLIMATE" @cancel="emit('cancel')" @confirm="(value,confirmed)=>emit('confirm',value,confirmed)"/></template>
