<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { mainId, type AnswerEntry, type Desk, type EventEntry, type Conversation } from '../../application/assistant/desk';
import type { Attachment, Target } from '../../application/assistant/registry';
import { isBillArchive, isBillDocument } from '../../application/billZipIntake';
import AssistantAnswer from './AssistantAnswer.vue';
import AssistantCard from './AssistantCard.vue';
import AssistantBoard from './AssistantBoard.vue';
import AssistantFlow from './AssistantFlow.vue';
import ConversationList from './ConversationList.vue';
import { clock } from './figures';
import { readAnswer } from '../../application/assistant/answer';
import { daysText } from '../../application/buildRecords';
import { sizeText, type Due, type ProjectRecord } from '../../application/projectRecords';
import { sourcesOf } from './sources';
import { useVoice } from './useVoice';
import './assistant.css';

const props = defineProps<{ desk: Desk; stage?: string | undefined; calculations: readonly { id: string; name: string }[]; /** Also the projects without a conversation yet. */ list?: readonly Conversation[]; /** Words from another page for the input. */ draft?: string; projects?: readonly ProjectRecord[]; dues?: readonly Due[]; /** The account cannot have bills read. */ noBills?: boolean }>();
const emit = defineEmits<{ open: [target: Target]; select: [id: string]; old: []; memory: [] }>();
const view = computed(() => props.desk.view), current = computed(() => view.value.conversations.find(row => row.id === view.value.open));
const main = computed(() => view.value.open === mainId);
const flow = computed(() => current.value && props.desk.flowOf(current.value)), waiting = computed(() => view.value.entries.some(row => row.kind === 'ANSWER' && row.steps.some(step => step.state === 'WAITING')));
const drafts = ref<Record<string, string>>({}), files = ref<Attachment[]>([]), notice = ref(''), listOpen = ref(false), asking = ref(false);
const text = computed({ get: () => drafts.value[view.value.open] ?? '', set: value => { drafts.value[view.value.open] = value.slice(0, 2000); } });
const scroll = ref<HTMLElement>(), box = ref<HTMLTextAreaElement>(), picker = ref<HTMLInputElement>();
const voice = useVoice(heard => { text.value = `${text.value}${text.value && !/\s$/u.test(text.value) ? ' ' : ''}${heard}`; });
const { state: voiceState, message: voiceText } = voice;
const canSend = computed(() => !view.value.busy && (!!text.value.trim() || files.value.length > 0));
/** SHEET: one document from top to bottom. BOARD: the conversation beside the state of the project and its results. */
type Look = 'SHEET' | 'BOARD';
const look = ref<Look>((() => { try { return localStorage.getItem('yhc-assistant-look') === 'SHEET' ? 'SHEET' : 'BOARD'; } catch { return 'BOARD'; } })());
watch(look, next => { try { localStorage.setItem('yhc-assistant-look', next); } catch { /* Only for this visit then. */ } });
const record = computed(() => props.projects?.find(row => row.id === current.value?.project));
const dues = computed(() => (props.dues ?? []).filter(due => main.value || due.project === record.value?.id).slice().sort((a, b) => a.days - b.days));
const active = computed(() => (props.projects ?? []).filter(row => !row.retiredOn));
/** The head of the sheet: what one wants to know before asking anything. */
const facts = computed<readonly (readonly [string, string])[]>(() => main.value
  ? active.value.length ? [['项目', `${active.value.length} 个`], ['要办的事', `${dues.value.length} 项`], ['已过期', `${dues.value.filter(due => due.days < 0).length} 项`]] : []
  : record.value ? [['编号', record.value.code], ['阶段', props.stage ?? '还没有'], ['容量', sizeText(record.value) || '未填写'], ['地址', record.value.place || '未填写'], ['最近要办', dues.value[0] ? `${dues.value[0].title}，${daysText(dues.value[0].days)}` : '没有']] : []);
const ideas = computed<readonly (readonly [string, string])[]>(() => main.value
  ? [['查项目', '有哪些事快到期了？'], ['建项目', '在东莞建一个厂房光伏储能项目'], ['做测算', '帮我测算一下，再出一份方案'], ['查资料', '温度高的时候光伏会少发电吗？'], ['记习惯', '记住：方案先写收益，再写技术']]
  : [['看现状', '这个项目现在到哪一步了？'], ['看待办', '还有哪些事要办？'], ['看测算', '看看测算结果'], ['做测算', '帮我测算一下光伏加储能']]);
/** Whose results the board shows: the one picked, or the newest that has any. */
const picked = ref('');
const onBoard = computed(() => { const all = view.value.entries.filter((row): row is AnswerEntry => row.kind === 'ANSWER' && row.steps.some(step => step.cards.length > 0)); return all.find(row => row.id === picked.value) ?? all.at(-1); });
const boardMarks = computed(() => { const entry = onBoard.value; return entry ? Object.fromEntries(sourcesOf(entry, readAnswer(entry.text, entry.figures, new Set(entry.known))).map((row, i) => [row.step, i + 1])) : {}; });

const rows = computed(() => { let day = ''; return view.value.entries.map(entry => { const date = new Date(entry.at), own = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`, first = own !== day; day = own; return { entry, day: first ? own : '' }; }); });
watch(() => view.value.entries.length, () => { picked.value = ''; });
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
  if (given.length && props.noBills) { notice.value = '您的账号还没有开通电费单识别。'; return; }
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
  <section class="as-page" :data-look="look" aria-label="AI 对话" data-assistant>
    <header class="as-head">
      <button type="button" class="as-open-list" :aria-expanded="listOpen" @click="listOpen = !listOpen">对话</button>
      <h1>{{ main ? '主对话' : current?.title }}</h1>
      <label v-if="!main && calculations.length" class="as-link">测算<select :value="current?.calculation ?? ''" aria-label="关联的测算项目" @change="link"><option value="">还没有关联</option><option v-for="row in calculations" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
      <label class="as-link">版面<select v-model="look" aria-label="版面"><option value="BOARD">项目看板</option><option value="SHEET">工作台账</option></select></label>
      <div class="as-tools"><button type="button" @click="emit('memory')">AI 记忆</button><button v-if="view.entries.length" type="button" :disabled="view.busy" @click="asking = true">清空</button><button v-if="main" type="button" @click="emit('old')">旧版对话</button></div>
    </header>
    <div v-if="asking" class="as-asking" role="alertdialog" aria-label="清空对话"><p>清空这个对话？内容会从这台电脑删除，不能恢复。项目和记忆不受影响。</p><button type="button" class="danger" @click="clear">清空</button><button type="button" @click="asking = false">不清空</button></div>
    <div v-if="listOpen" class="as-drawer" @click.self="listOpen = false"><ConversationList :conversations="list ?? view.conversations" :open="view.open" @open="emit('select', $event)" @create="emit('select', mainId); text = '新建一个项目：'; listOpen = false" /></div>

    <AssistantFlow v-if="flow" :flow="flow.flow" :run="flow.run" :busy="view.busy" :waiting="waiting" @stop="desk.stopFlow()" @go="send('继续')" />
    <div class="as-work"><div class="as-talk">
    <div ref="scroll" class="as-scroll" tabindex="0" aria-label="对话内容" @scroll.passive="scrolled">
      <div class="as-stream">
        <dl v-if="facts.length" class="as-facts"><div v-for="[label, text] in facts" :key="label"><dt>{{ label }}</dt><dd>{{ text }}</dd></div></dl>
        <section v-if="view.ready && !view.entries.length" class="as-empty"><h2>{{ main ? '可以办的事' : '这个项目可以办的事' }}</h2>
          <table><tbody><tr v-for="[what, say] in ideas" :key="say"><th scope="row">{{ what }}</th><td><button type="button" @click="send(say)">{{ say }}</button></td></tr></tbody></table>
          <p>查看直接给结果。新建和改动先列出内容，您确认后才执行。</p></section>
        <template v-for="({ entry, day }, i) in rows" :key="entry.id">
          <p v-if="day" class="as-day"><span>{{ day }}</span></p>
          <div v-if="entry.kind === 'USER'" class="as-user"><time>{{ clock(entry.at) }}</time><div><p>{{ entry.text }}</p><ul v-if="entry.files?.length"><li v-for="file in entry.files" :key="file.id">附件：{{ file.name }}</li></ul><small v-if="entry.source !== 'PC'">{{ entry.source === 'PHONE' ? '手机发来' : '外部工具发来' }}</small></div></div>
          <AssistantAnswer v-else-if="entry.kind === 'ANSWER'" :entry="entry" :last="i === rows.length - 1" :busy="view.busy" :confirm="confirm" :undo="id => desk.undo(id)" :shown="look === 'BOARD' ? onBoard?.id === entry.id : undefined"
            @open="emit('open', $event)" @cancel="desk.cancel($event)" @ask="send" @retry="desk.retry()" @memory="emit('memory')" @show="picked = entry.id" />
          <div v-else class="as-event"><time>{{ clock(entry.at) }}</time><AssistantCard :card="(entry as EventEntry).card" line @open="emit('open', $event)" /></div>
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
        <div><input ref="picker" type="file" hidden multiple accept="image/png,image/jpeg,image/webp,.pdf,.xls,.xlsx,.zip" @change="pick"><button v-if="!noBills" type="button" class="as-add" :disabled="view.busy" @click="picker?.click()">＋ 电费单</button>
          <button v-if="voiceState !== 'off'" type="button" class="as-mic" :class="{ on: voiceState === 'recording' }" :disabled="view.busy || voiceState === 'starting' || voiceState === 'sending'" :aria-label="voiceState === 'recording' ? '结束录音' : '语音输入'" title="语音输入，由腾讯云转成文字" @click="voice.toggle()"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3" /></svg></button>
          <button v-if="view.busy" type="button" class="as-stop" @click="desk.stop()">停止</button><button v-else type="button" class="as-send" :disabled="!canSend" title="Enter 发送，Shift+Enter 换行" @click="send()">发送</button></div>
      </div>
      <small class="as-where">对话只保存在这台设备上。重要的数字请按来源核对。</small>
    </div></div>
    <AssistantBoard v-if="look === 'BOARD'" :project="current?.project ?? null" :projects="projects ?? []" :dues="dues" :calculation="calculations.find(row => row.id === current?.calculation)?.name" :entry="onBoard" :marks="boardMarks" @open="emit('open', $event)" /></div>
  </section>
</template>
