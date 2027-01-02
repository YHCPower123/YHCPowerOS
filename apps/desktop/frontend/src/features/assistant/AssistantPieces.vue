<script setup lang="ts">
import type { Piece } from '../../application/assistant/answer';
defineProps<{ pieces: readonly Piece[] }>();
const emit = defineEmits<{ source: [step: string] }>();
</script>
<template><template v-for="(piece, i) in pieces" :key="i"><button v-if="'figure' in piece" type="button" class="as-figure" :title="`${piece.label}，来自${piece.source}。点一下看来源`" @click="emit('source', piece.step)">{{ piece.text }}</button><span v-else-if="'doubt' in piece" class="as-doubt" title="没有找到这个数字的来源，请核实">{{ piece.doubt }}</span><strong v-else-if="piece.strong">{{ piece.text }}</strong><template v-else>{{ piece.text }}</template></template></template>
