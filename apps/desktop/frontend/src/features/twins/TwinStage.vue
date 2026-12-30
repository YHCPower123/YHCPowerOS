<script setup lang="ts">
import { computed } from 'vue';
import TwinPicture from '../../../../../../packages/ui-components/src/model3d/TwinPicture.vue';
import type { TwinFlows, TwinFocus } from '../../../../../../packages/ui-components/src/model3d/twins';
import { twinOf, twinView, type TwinCompany, type TwinDevice } from './twins';

/**
 * The digital twin of a project or park with its readings. Shows nothing when there is none: ask `hasTwin` first.
 * `flows` in kilowatts: storage positive while it discharges, grid positive while it supplies. Leave a kind out when the project does not have it.
 * `pick` gives the id of a device or company, or a kind such as `pv`.
 */
const props = withDefaults(defineProps<{ project: string; devices?: readonly TwinDevice[]; companies?: readonly TwinCompany[]; flows?: TwinFlows; focus?: TwinFocus; inset?: readonly number[]; night?: boolean; selected?: string }>(),
  { devices: () => [], companies: () => [], flows: () => ({}), focus: '', inset: () => [0, 0, 0, 0], night: false, selected: '' });
const emit = defineEmits<{ pick: [id: string]; failed: [] }>();
const twin = computed(() => twinOf(props.project));
const view = computed(() => twin.value && twinView(twin.value, props));
</script>
<template>
  <TwinPicture v-if="twin && view" :site="twin.site" :labels="view.labels" :flows="view.flows" :count="view.count" :focus="view.focus" :inset="inset" :night="night" :selected="selected"
    @pick="emit('pick', $event)" @failed="emit('failed')" />
</template>
