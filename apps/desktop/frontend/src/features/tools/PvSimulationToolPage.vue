<script setup lang="ts">
import CouplingWorkspace from '../coupling/CouplingWorkspace.vue';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';
import type {ProjectWorkspaceState} from '../../application/projectCouplingContract';
import type {ProjectInputPackageExport} from '../../application/projectInputWorkbook';
import type { PvTrialInput } from '../../application/pvAssistantIntake';
defineProps<{countryCode:string;contextKey:string;countries:readonly {code:string;label:string}[];ports:CouplingWorkspacePorts;parameterRevision?:number;trialInput?:PvTrialInput|null;trialSaving?:boolean;inputExport?:ProjectInputPackageExport|undefined}>();
defineEmits<{back:[];countryChange:[country:string];saveTrial:[state:ProjectWorkspaceState]}>();
</script>
<template><CouplingWorkspace single-model="PV"  :title="trialInput ? '光伏临时初测' : '光伏模拟仿真'" :trial-input="trialInput ?? null" :input-export="inputExport" :trial-saving="trialSaving===true" @save-trial="$emit('saveTrial',$event)" :country-code="countryCode" :context-key="contextKey" :countries="countries" :ports="ports" :parameter-revision="parameterRevision" @back="$emit('back')" @country-change="$emit('countryChange',$event)"/></template>
