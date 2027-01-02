<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Memories, Memory } from '../../application/assistant/memory';
import './assistant.css';
const props = defineProps<{ memories: Memories; /** Changes whenever something was kept or removed. */ revision: number; projectName: (id: string) => string }>();
const editing = ref(''), text = ref(''), fault = ref(''), asking = ref(false);
const off = computed(() => (void props.revision, props.memories.off));
const groups = computed(() => { void props.revision; const map = new Map<string, Memory[]>(); for (const row of props.memories.rows) map.set(row.project ?? '', [...map.get(row.project ?? '') ?? [], row]);
  return [...map].sort(([a], [b]) => a ? b ? 0 : 1 : -1).map(([project, rows]) => ({ project, title: project ? props.projectName(project) : '所有项目都适用', rows })); });
const hows = { SAID: '您让我记的', SUMMARY: '从对话里整理的', REPEATED: '您多次这样说' } as const;
async function act(task: () => Promise<unknown>) { fault.value = ''; try { await task(); return true; } catch (reason) { fault.value = reason instanceof Error && /[\u4e00-\u9fff]/u.test(reason.message) ? reason.message : '没有保存成功，请再试一次。'; return false; } }
const begin = (row: Memory) => { editing.value = row.id; text.value = row.text; };
const save = async () => { if (await act(() => props.memories.edit(editing.value, text.value))) editing.value = ''; };
const clear = async () => { asking.value = false; await act(() => props.memories.clear()); };
const day = (at: string) => { const date = new Date(at); return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`; };
</script>
<template>
  <section class="as-memory" data-assistant-memory>
    <header><div><h2>AI 记忆</h2><p>AI 记下的您的习惯和项目约定，只保存在这台设备上。回答时，用得上的几条会随问题发给 AI。电价、电量、收益每次都从正式资料里读。</p></div>
      <label class="as-switch"><input type="checkbox" role="switch" :checked="!off" @change="act(() => memories.switch(!off))">使用记忆</label></header>
    <p v-if="off" class="as-note warn">记忆已关闭：不会记新的，回答时也不会用已有的。</p>
    <p v-if="fault" class="as-note warn" role="alert">{{ fault }}</p>
    <p v-if="!groups.length" class="as-none">还没有记下内容。在对话里说“记住……”就可以。</p>
    <section v-for="group in groups" :key="group.project"><h3>{{ group.title }}</h3><ul><li v-for="row in group.rows" :key="row.id">
      <template v-if="editing === row.id"><textarea v-model="text" rows="2" maxlength="120" aria-label="修改内容" /><div><button type="button" class="primary" @click="save">保存</button><button type="button" @click="editing = ''">取消</button></div></template>
      <template v-else><p>{{ row.text }}</p><small>{{ day(row.at) }}，{{ hows[row.how] }}，来自“{{ row.from.title }}”</small><div><button type="button" @click="begin(row)">修改</button><button type="button" @click="act(() => memories.remove(row.id))">删除</button></div></template></li></ul></section>
    <footer v-if="groups.length"><template v-if="asking"><span>全部删除后不能恢复。</span><button type="button" class="danger" @click="clear">全部删除</button><button type="button" @click="asking = false">不删除</button></template><button v-else type="button" @click="asking = true">清空全部记忆</button></footer>
  </section>
</template>
