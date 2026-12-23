<script setup lang="ts">
import CouplingWorkspace from '../coupling/CouplingWorkspace.vue';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';
defineProps<{countryCode:string;contextKey:string;countries:readonly {code:string;label:string}[];ports:CouplingWorkspacePorts;parameterRevision?:number}>();
defineEmits<{back:[];countryChange:[country:string]}>();
</script>
<template><CouplingWorkspace single-model="CHARGING" title="充电桩模拟仿真" :country-code="countryCode" :context-key="contextKey" :countries="countries" :ports="ports" :parameter-revision="parameterRevision" @back="$emit('back')" @country-change="$emit('countryChange',$event)"/></template>
