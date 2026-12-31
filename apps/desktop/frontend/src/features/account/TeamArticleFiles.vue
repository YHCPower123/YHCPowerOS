<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { bytesText } from '../../application/buildRecords';
import { teamLibrary, teamLibraryFault, type TeamFile } from '../../infrastructure/teamLibrary';

/** The pictures and files of an article of the team. */
const props = defineProps<{ epoch: number; article: string; files: readonly TeamFile[]; canRemove?: boolean; busy?: boolean }>();
defineEmits<{ remove: [file: TeamFile] }>();
const seen = reactive(new Map<string, string>()), fault = ref(''), asking = ref('');
const pictures = computed(() => props.files.filter(file => file.mime.startsWith('image/')));
let turn = 0;
function forget() { turn++; for (const url of seen.values()) URL.revokeObjectURL(url); seen.clear(); }
onUnmounted(forget);
const load = async (file: TeamFile) => URL.createObjectURL(new Blob([await teamLibrary.readFile(props.epoch, props.article, file.id)], { type: file.mime }));
watch(() => [props.epoch, props.article], forget, { flush: 'sync' });
watch(() => [props.epoch, props.article, props.files], async () => {
  const own = ++turn;
  fault.value = '';
  for (const file of pictures.value) {
    if (seen.has(file.id)) continue;
    try {
      const url = await load(file);
      if (own !== turn) { URL.revokeObjectURL(url); return; }
      seen.set(file.id, url);
    } catch (reason) { if (own !== turn) return; fault.value = teamLibraryFault(reason); }
  }
}, { immediate: true });
async function download(file: TeamFile) {
  fault.value = '';
  try {
    const url = await load(file), link = document.createElement('a');
    link.href = url; link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) { fault.value = teamLibraryFault(reason); }
}
</script>

<template>
  <section v-if="files.length" class="team-files" data-team-files aria-label="图片和文件">
    <h3>图片和文件</h3>
    <p v-if="fault" role="alert">{{ fault }}</p>
    <ul>
      <li v-for="file in files" :key="file.id" :class="{ picture: file.mime.startsWith('image/') }">
        <img v-if="seen.has(file.id)" :src="seen.get(file.id)" :alt="file.name" />
        <span><b>{{ file.name }}</b><small>{{ bytesText(file.bytes) }}</small></span>
        <span class="actions"><button type="button" @click="download(file)">下载</button>
          <template v-if="canRemove"><button v-if="asking !== file.id" type="button" @click="asking = file.id">删除</button>
            <template v-else>确定删除吗？<button type="button" :disabled="busy" data-team-file-sure @click="asking = ''; $emit('remove', file)">确定</button><button type="button" @click="asking = ''">取消</button></template></template></span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.team-files { margin-top: 18px; }
h3 { margin: 0 0 8px; font-size: 1rem; }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); align-items: start; gap: 10px; margin: 0; padding: 0; list-style: none; }
li { display: grid; align-content: end; gap: 6px; padding: 10px; border: 1px solid var(--approved-line); border-radius: 8px; min-width: 0; }
img { display: block; width: 100%; max-height: 420px; object-fit: contain; background: #f0f5f8; border-radius: 6px; }
b { overflow-wrap: anywhere; font-weight: 500; }
small { display: block; color: var(--approved-muted); }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
button { min-height: 32px; padding: 4px 10px; border: 1px solid var(--approved-line); border-radius: 8px; background: #fff; color: var(--approved-blue); font: inherit; cursor: pointer; }
</style>
