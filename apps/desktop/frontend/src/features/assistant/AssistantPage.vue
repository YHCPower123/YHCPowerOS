<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { mainId, type Desk, type EventEntry, type Conversation } from '../../application/assistant/desk';
import type { Attachment, Target } from '../../application/assistant/registry';
import { isBillArchive, isBillDocument } from '../../application/billZipIntake';
import AssistantAnswer from './AssistantAnswer.vue';
import AssistantCard from './AssistantCard.vue';
import ConversationList from './ConversationList.vue';
import { useVoice } from './useVoice';
import './assistant.css';

const props = defineProps<{ desk: Desk; name?: string | undefined; stage?: string | undefined; calculations: readonly { id: string; name: string }[]; /** Also the projects without a conversation yet. */ list?: readonly Conversation[]; /** Words from another page for the input. */ draft?: string }>();
const emit = defineEmits<{ open: [target: Target]; select: [id: string]; old: []; memory: [] }>();
const view = computed(() => props.desk.view), current = computed(() => view.value.conversations.find(row => row.id === view.value.open));
const main = computed(() => view.value.open === mainId);
const drafts = ref<Record<string, string>>({}), files = ref<Attachment[]>([]), notice = ref(''), listOpen = ref(false), asking = ref(false);
const text = computed({ get: () => drafts.value[view.value.open] ?? '', set: value => { drafts.value[view.value.open] = value.slice(0, 2000); } });
const scroll = ref<HTMLElement>(), box = ref<HTMLTextAreaElement>(), picker = ref<HTMLInputElement>();
const voice = useVoice(heard => { text.value = `${text.value}${text.value && !/\s$/u.test(text.value) ? ' ' : ''}${heard}`; });
const { state: voiceState, message: voiceText } = voice;
const canSend = computed(() => !view.value.busy && (!!text.value.trim() || files.value.length > 0));
const ideas = computed(() => main.value
  ? ['有哪些事快到期了？', '在东莞建一个厂房光伏储能项目', '温度高的时候光伏会少发电吗？', '记住：方案先写收益，再写技术']
  : ['这个项目现在到哪一步了？', '还有哪些事要办？', '看看测算结果', '我要做光伏加储能的测算']);

const rows = computed(() => { let day = ''; return view.value.entries.map(entry => { const date = new Date(entry.at), own = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`, first = own !== day; day = own; return { entry, day: first ? own : '' }; }); });
// Follows the answer as long as the reader has not scrolled away from its end.
let follow = true;
const scrolled = () => { const at = scroll.value; if (at) follow = at.scrollHeight - at.scrollTop - at.clientHeight < 80; };
const toEnd = async () => { await nextTick(); if (follow && scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight; };
watch(() => { const last = view.value.entries.at(-1); return [view.value.entries.length, last?.kind === 'ANSWER' ? last.text.length + last.steps.length * 100_000 : 0, last?.kind === 'ANSWER' && last.state]; }, toEnd);
watch(() => view.value.open, () => { files.value = []; notice.value = ''; follow = true; listOpen.value = false; asking.value = false; void toEnd(); });
onMounted(toEnd);
const grow = () => { const at = box.value; if (at) { at.style.height = 'auto'; at.style.height = `${Math.min(at.scrollHeight, 200)}px`; } };
watch([text, () => view.value.open], () => void nextTick(grow));
watch(() => props.draft, draft => { if (draft) text.value = draft; }, { immediate: true });

async function send(said = text.value) {
  if (view.value.busy || !said.trim() && !files.value.length) return;
  const given = files.value, id = view.value.open;
  if (said === text.value) { drafts.value[id] = ''; files.value = []; }
  notice.value = ''; follow = true;
  await props.desk.send(said, given);
}
function key(event: KeyboardEvent) { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } }
function add(given: readonly File[]) {
  notice.value = '';
  for (const file of given) {
    if (!isBillArchive(file) && !isBillDocument(file)) { notice.value = '现在可以添加电费单：图片、PDF、Excel 或 ZIP。'; continue; }
    if (file.size > 20 * 1024 * 1024) { notice.value = '单个文件最大 20 MB。'; continue; }
    if (files.value.length >= 4) { notice.value = '一次最多添加 4 份。'; break; }
    files.value.push({ id: `f${Date.now().toString(36)}${files.value.length}`, name: file.name || '电费单', size: file.size, file });
  }
}
function pick(event: Event) { const input = event.target as HTMLInputElement; add(Array.from(input.files ?? [])); input.value = ''; }
function paste(event: ClipboardEvent) { const given = Array.from(event.clipboardData?.files ?? []); if (given.length) { event.preventDefault(); add(given); } }
async function confirm(id: string) { const next = await props.desk.confirm(id); if (next) emit('select', next); }
const link = (event: Event) => void props.desk.link(view.value.open, (event.target as HTMLSelectElement).value || undefined);
async function clear() { asking.value = false; await props.desk.clearConversation(view.value.open); }
</script>
<template>
  <section class="as-page" aria-label="AI 对话" data-assistant>
    <header class="as-head">
      <button type="button" class="as-open-list" :aria-expanded="listOpen" @click="listOpen = !listOpen">对话</button>
      <div class="as-title"><h1>{{ main ? '主对话' : current?.title }}</h1><span v-if="stage" class="as-stage">{{ stage }}</span></div>
      <label v-if="!main && calculations.length" class="as-link">测算<select :value="current?.calculation ?? ''" aria-label="关联的测算项目" @change="link"><option value="">还没有关联</option><option v-for="row in calculations" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
      <div class="as-tools"><button type="button" @click="emit('memory')">AI 记忆</button><button v-if="view.entries.length" type="button" :disabled="view.busy" @click="asking = true">清空</button><button v-if="main" type="button" @click="emit('old')">旧版对话</button></div>
    </header>
    <div v-if="asking" class="as-asking" role="alertdialog" aria-label="清空对话"><p>清空这个对话？内容会从这台电脑删除，不能恢复。项目和记忆不受影响。</p><button type="button" class="danger" @click="clear">清空</button><button type="button" @click="asking = false">不清空</button></div>
    <div v-if="listOpen" class="as-drawer" @click.self="listOpen = false"><ConversationList :conversations="list ?? view.conversations" :open="view.open" @open="emit('select', $event)" @create="emit('select', mainId); text = '新建一个项目：'; listOpen = false" /></div>

    <div ref="scroll" class="as-scroll" tabindex="0" aria-label="对话内容" @scroll.passive="scrolled">
      <div class="as-stream">
        <section v-if="view.ready && !view.entries.length" class="as-empty"><h2>{{ main ? `${name ? `${name}，` : ''}今天想办什么？` : `${current?.title}` }}</h2>
          <p>{{ main ? '说一句就行。我会查您的项目、测算和知识库；要新建或改动时，先给您核对，您点确认才执行。' : '这个项目的事都在这里说：资料、测算、到期的事项。' }}</p>
          <div><button v-for="idea in ideas" :key="idea" type="button" @click="send(idea)">{{ idea }}</button></div></section>
        <template v-for="({ entry, day }, i) in rows" :key="entry.id">
          <p v-if="day" class="as-day"><span>{{ day }}</span></p>
          <div v-if="entry.kind === 'USER'" class="as-user"><div><p>{{ entry.text }}</p><ul v-if="entry.files?.length"><li v-for="file in entry.files" :key="file.id">{{ file.name }}</li></ul></div><small v-if="entry.source !== 'PC'">{{ entry.source === 'PHONE' ? '手机发来' : '外部工具发来' }}</small></div>
          <AssistantAnswer v-else-if="entry.kind === 'ANSWER'" :entry="entry" :last="i === rows.length - 1" :busy="view.busy" :confirm="confirm" :undo="id => desk.undo(id)"
            @open="emit('open', $event)" @cancel="desk.cancel($event)" @ask="send" @retry="desk.retry()" @memory="emit('memory')" />
          <div v-else class="as-event"><small>系统消息</small><AssistantCard :card="(entry as EventEntry).card" compact @open="emit('open', $event)" /></div>
        </template>
      </div>
    </div>

    <div class="as-foot">
      <p v-if="view.fault" class="as-note warn" role="alert">{{ view.fault }}</p>
      <p v-if="view.pointsLow" class="as-note warn" role="status">源力点快用完了，用完后 AI 会停止回答。</p>
      <div class="as-composer" :class="{ busy: view.busy }" @dragover.prevent @drop.prevent="add(Array.from($event.dataTransfer?.files ?? []))">
        <ul v-if="files.length"><li v-for="file in files" :key="file.id"><span>{{ file.name }}</span><button type="button" :aria-label="`移除 ${file.name}`" @click="files = files.filter(row => row.id !== file.id)">×</button></li></ul>
        <textarea ref="box" v-model="text" rows="1" maxlength="2000" :placeholder="main ? '说说要办的事，或者问一个问题' : `关于“${current?.title}”，想了解或办理什么？`" aria-label="输入内容" enterkeyhint="send" @keydown="key" @paste="paste" />
        <p v-if="voiceText || notice" role="status">{{ voiceText || notice }}<button v-if="voiceText && voiceState !== 'ready'" type="button" @click="voice.cancel()">取消</button></p>
        <div><input ref="picker" type="file" hidden multiple accept="image/png,image/jpeg,image/webp,.pdf,.xls,.xlsx,.zip" @change="pick"><button type="button" class="as-add" :disabled="view.busy" @click="picker?.click()">＋ 电费单</button>
          <button v-if="voiceState !== 'off'" type="button" class="as-mic" :class="{ on: voiceState === 'recording' }" :disabled="view.busy || voiceState === 'starting' || voiceState === 'sending'" :aria-label="voiceState === 'recording' ? '结束录音' : '语音输入'" title="语音输入，由腾讯云转成文字" @click="voice.toggle()"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3" /></svg></button>
          <button v-if="view.busy" type="button" class="as-stop" @click="desk.stop()"><i aria-hidden="true" />停止</button><button v-else type="button" class="as-send" :disabled="!canSend" title="Enter 发送，Shift+Enter 换行" @click="send()">发送</button></div>
      </div>
      <small class="as-where">对话只保存在这台设备上。重要的数字请点开来源核对。</small>
    </div>
  </section>
</template>
