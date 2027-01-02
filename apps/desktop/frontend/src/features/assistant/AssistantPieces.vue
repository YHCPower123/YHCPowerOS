<script setup lang="ts">
import type { Piece } from '../../application/assistant/answer';
/** `marks`: the number of each source in this answer, as in a report. */
defineProps<{ pieces: readonly Piece[]; marks?: Readonly<Record<string, number>> }>();
const emit = defineEmits<{ source: [step: string] }>();
</script>
<template><template v-for="(piece, i) in pieces" :key="i"><span v-if="'figure' in piece" class="as-figure">{{ piece.text }}<button v-if="marks?.[piece.step]" type="button" :title="`${piece.label}，来自${piece.source}`" :aria-label="`来源 ${marks[piece.step]}：${piece.source}`" @click="emit('source', piece.step)">{{ marks[piece.step] }}</button></span><span v-else-if="'doubt' in piece" class="as-doubt" title="没有找到这个数字的来源，请核实">{{ piece.doubt }}</span><strong v-else-if="piece.strong">{{ piece.text }}</strong><template v-else>{{ piece.text }}</template></template></template>
