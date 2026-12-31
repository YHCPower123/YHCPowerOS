<script setup lang="ts">
import { inject, watch } from 'vue';
import { hall, hallPortKey, readHall } from '../../application/projectHall';
import HallStory from './HallStory.vue';
import RealHall from './RealHall.vue';

/** The hall itself for accounts that were let in, the six-step story for everybody else. */
const port = inject(hallPortKey, null);
watch(() => port?.value ?? null, now => { void readHall(now); }, { immediate: true });
</script>
<template>
 <p v-if="port && hall.state==='ASKING'" role="status">正在打开项目大厅…</p>
 <p v-else-if="hall.state==='FAILED' && !hall.overview" role="alert">项目大厅暂时打不开，请检查网络。<button type="button" @click="readHall(port)">重试</button></p>
 <RealHall v-else-if="hall.overview && port && hall.page!=='story'" :key="port.epoch" :port="port"/>
 <HallStory v-else/>
</template>
