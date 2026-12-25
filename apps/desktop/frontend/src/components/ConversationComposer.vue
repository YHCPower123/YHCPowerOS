<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { requestsSiteDesign } from "../application/homeConversation";
import { isBillArchive, isBillDocument } from "../application/billZipIntake";
import { isWebEdition } from "../application/webEdition";
import { startVoice, voiceAvailable, voiceSupported, VOICE_SECONDS, type VoiceRecording } from "../infrastructure/voiceInput";
import { MAX_PROJECT_FILE_BYTES, MAX_PROJECT_FILE_MIB } from "../infrastructure/projectFiles";

const props = defineProps<{ attachmentOwner?:string|null; attachmentReset?:number; objective: string; draftAvailable: boolean; draftBusy: boolean; conversationBusy?: boolean; allowDraftWhileBusy?:boolean; aiAvailable?: boolean; billArchives?: boolean; billOnly?: boolean; siteDesign?: boolean; compact?:boolean; materialLabel?:string; label: string; placeholder: string }>();
const emit = defineEmits<{ "update:objective": [value: string]; send: []; inspectArchives: [files: File[], accept: () => void]; inspectSiteImage: [file: File, accept: () => void] }>();
const filePicker = ref<HTMLInputElement | null>(null);
const attachments = ref<{ id: number; file: File; thumbnail: string | null; type: string }[]>([]);
const attachmentMessage = ref("");
// A transient preview belongs to this composer. Only the owner's acceptance
// consumes the draft. Do not append a conversation turn or resubmit here.
const pendingAttachment=ref<string|null>(null);
let submission=0;
watch(()=>props.conversationBusy,busy=>{if(!busy)pendingAttachment.value=null;});
let boundAttachmentOwner=props.attachmentOwner??null;
function clearAttachments(){
 submission++;pendingAttachment.value=null;
 for(const item of attachments.value)if(item.thumbnail)URL.revokeObjectURL(item.thumbnail);
 attachments.value=[];attachmentMessage.value='';
}
watch(()=>props.attachmentOwner,owner=>{
 if(!owner)return;
 if(boundAttachmentOwner&&boundAttachmentOwner!==owner)clearAttachments();
 boundAttachmentOwner=owner;
});
watch(()=>props.attachmentReset,()=>{clearAttachments();boundAttachmentOwner=props.attachmentOwner??null;});
const maxAttachments = 8;
const maxFileSize = 20 * 1024 * 1024;
const imageExtension = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/iu;
const documentExtension = /\.(?:pdf|xlsx?|docx?|pptx?)$/iu;
const acceptedFiles = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.pdf,.xls,.xlsx,.doc,.docx,.ppt,.pptx";
const billAcceptedFiles = "image/png,image/jpeg,image/webp,.pdf,.xls,.xlsx,.zip";
const busy = computed(() => pendingAttachment.value!==null || props.draftBusy || !!props.conversationBusy);
const siteRequest = computed(() => props.siteDesign && !!attachments.value.length &&
  (requestsSiteDesign(props.objective) || /底图/u.test(props.objective)));
const siteImage = computed(() => {
  if (!siteRequest.value || attachments.value.length !== 1) return undefined;
  const file = attachments.value[0]!.file;
  return /^image\/(?:png|jpeg)$/iu.test(file.type) || (!file.type && /\.(?:png|jpe?g)$/iu.test(file.name))
    ? file : undefined;
});
const billFiles = computed(() => !siteRequest.value && (props.billArchives || props.billOnly) && attachments.value.length > 0 &&
  (attachments.value.every(item => isBillArchive(item.file)) ||
    (attachments.value.length === 1 && isBillDocument(attachments.value[0]!.file)) ||
    (props.billArchives && !props.billOnly && attachments.value.length === 2 &&
      attachments.value.filter(item => isBillArchive(item.file)).length === 1 &&
      attachments.value.every(item => isBillArchive(item.file) || isBillDocument(item.file))))
  ? attachments.value.map(item => item.file) : []);
const submittedBusy = computed(() => pendingAttachment.value!==null || !!props.conversationBusy && (!!props.objective.trim() || attachments.value.length>0));
const canSend = computed(() => props.draftAvailable && !busy.value &&
  (!!siteImage.value || billFiles.value.length > 0 || (!props.billOnly && !attachments.value.length && !!props.objective.trim())));
let nextAttachmentId = 0;

function addFiles(files: readonly File[]) {
  attachmentMessage.value = "";
  for (const file of files) {
    if (props.billOnly && !isBillArchive(file) && !isBillDocument(file)) {
      attachmentMessage.value = "请添加图片、PDF、Excel 或 ZIP 电费单。";
      continue;
    }
    const isImage = /^image\/(?:png|jpeg|webp|gif|bmp|avif)$/iu.test(file.type) || imageExtension.test(file.name);
    if (!isImage && !documentExtension.test(file.name) && !((props.billArchives || props.billOnly) && (isBillArchive(file) || isBillDocument(file)))) {
      attachmentMessage.value = props.billArchives ? "支持图片、PDF、Excel 和 ZIP 电费单。" : "支持图片、PDF、Excel、Word 和 PPT 附件。";
      continue;
    }
    const archive = props.billArchives && isBillArchive(file);
    if (file.size > (archive ? MAX_PROJECT_FILE_BYTES : maxFileSize)) {
      attachmentMessage.value = archive ? `单个 ZIP 资料最大 ${MAX_PROJECT_FILE_MIB} MiB。` : "单个附件最大 20 MB。";
      continue;
    }
    if (attachments.value.length >= maxAttachments) {
      attachmentMessage.value = "一次最多预览 8 个附件。";
      break;
    }
    attachments.value.push({
      id: ++nextAttachmentId,
      file,
      type: isImage ? "图片" : file.name ? file.name.split(".").at(-1)!.toUpperCase() : "附件",
      thumbnail: isImage ? URL.createObjectURL(file) : null,
    });
  }
}

function pasteFiles(event: ClipboardEvent) {
  const clipboard = event.clipboardData;
  if (!clipboard || busy.value) return;
  const clipboardFiles = Array.from(clipboard.files);
  const files = clipboardFiles.length ? clipboardFiles
    : Array.from(clipboard.items).flatMap(item => {
      const file = item.kind === "file" ? item.getAsFile() : null;
      return file ? [file] : [];
    });
  if (!files.length) return;
  event.preventDefault();
  addFiles(files);
}

function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  addFiles(Array.from(input.files ?? []));
  input.value = "";
}

function removeAttachment(id: number) {
  const item = attachments.value.find(attachment => attachment.id === id);
  if (item?.thumbnail) URL.revokeObjectURL(item.thumbnail);
  attachments.value = attachments.value.filter(attachment => attachment.id !== id);
  attachmentMessage.value = "";
}

// Voice input belongs to the browser edition, where the server passes the recording on for recognition.
const voice = ref<"off" | "ready" | "starting" | "recording" | "sending">("off");
const voiceMessage = ref("");
let recording: VoiceRecording | null = null, voiceTurn = 0;
if (isWebEdition() && !props.billOnly && voiceSupported()) void voiceAvailable().then(yes => { if (yes && alive) voice.value = "ready"; });
function endVoice(message = "") { voiceTurn++; recording?.cancel(); recording = null; voice.value = "ready"; voiceMessage.value = message; }
async function toggleVoice() {
  if (voice.value === "recording") { recording?.stop(); return; }
  if (voice.value !== "ready") return;
  const turn = ++voiceTurn;
  voice.value = "starting";
  voiceMessage.value = "请允许浏览器使用麦克风。";
  try {
    const started = await startVoice(seconds => { if (turn === voiceTurn) voiceMessage.value = `正在听，说完后再点一次麦克风（${seconds} / ${VOICE_SECONDS} 秒）`; });
    if (turn !== voiceTurn) { started.cancel(); return; }
    recording = started;
    voice.value = "recording";
    await started.finished;
    if (turn !== voiceTurn) return;
    voice.value = "sending";
    voiceMessage.value = "正在转成文字…";
    const text = await started.text();
    if (turn !== voiceTurn) return;
    if (text) {
      const draft = props.objective;
      emit("update:objective", ((draft && !/\s$/u.test(draft) ? `${draft} ` : draft) + text).slice(0, 2000));
    }
    endVoice(text ? "" : "没有听清，请再说一次。");
  } catch (error) {
    if (turn === voiceTurn) endVoice(error instanceof Error ? error.message : "没有识别成功，请重新录音。");
  }
}

let alive=true;
onBeforeUnmount(() => {
  alive=false;
  voiceTurn++;
  recording?.cancel();
  for (const item of attachments.value) if (item.thumbnail) URL.revokeObjectURL(item.thumbnail);
});

function submittedAcceptance(){
 const ticket=++submission;
 const ids=new Set(attachments.value.map(item=>item.id)),objective=props.objective;
 return()=>{
  if(ticket!==submission)return;
  submission++;
  pendingAttachment.value=null;
  for(const item of attachments.value)if(ids.has(item.id)&&item.thumbnail)URL.revokeObjectURL(item.thumbnail);
  attachments.value=attachments.value.filter(item=>!ids.has(item.id));
  attachmentMessage.value='';
  if(alive&&props.objective===objective)emit('update:objective','');
 };
}
function send() {
 if(!canSend.value)return;
 const accept=submittedAcceptance();
 if(siteImage.value)emit('inspectSiteImage',siteImage.value,accept);
 else if(billFiles.value.length){
  // Synchronously exclude a second click or Enter, even before the parent
  // has rendered its busy state. A synchronous rejection never sets busy.
  const ticket=submission;
  pendingAttachment.value=props.objective.trim();
  emit('inspectArchives',billFiles.value,accept);
  void nextTick(()=>{
   if(ticket===submission&&!props.conversationBusy)pendingAttachment.value=null;
  });
 }
 else emit('send');
}

function handleKey(event: KeyboardEvent) {
  if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
      event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  send();
}
</script>

<template>
  <div class="approved-composer" :class="{'composer-question-open':compact}">
    <ul v-if="attachments.length" class="composer-attachments" aria-label="附件预览">
      <li v-for="item in attachments" :key="item.id">
        <img v-if="item.thumbnail" :src="item.thumbnail" alt="" />
        <span v-else class="attachment-kind" aria-hidden="true">{{ item.type }}</span>
        <span class="attachment-name" :title="item.file.name">{{ item.file.name || item.type }}</span>
        <button type="button" :aria-label="'移除 ' + (item.file.name || item.type)" :disabled="pendingAttachment!==null" @click="removeAttachment(item.id)">×</button>
      </li>
    </ul>
    <div v-if="pendingAttachment!==null" data-pending-attachment role="status" class="pending-attachment">
      <p v-if="pendingAttachment">{{ pendingAttachment }}</p>
      <span>附件处理中…</span>
    </div>
    <textarea v-show="pendingAttachment===null" :aria-label="props.label" :rows="compact?2:4" maxlength="2000" :value="props.objective" :disabled="busy&&!props.allowDraftWhileBusy"
      @input="emit('update:objective', ($event.target as HTMLTextAreaElement).value)" :placeholder="props.placeholder"
      enterkeyhint="send" @keydown="handleKey" @paste="pasteFiles" />
    <p v-if="voiceMessage" class="attachment-notice voice-notice" role="status">{{ voiceMessage }}
      <button v-if="voice!=='ready'" type="button" @click="endVoice()">取消</button></p>
    <p v-if="attachmentMessage" class="attachment-notice" role="status">{{ attachmentMessage }}</p>
    <p v-else-if="siteRequest && !siteImage" class="attachment-notice" role="status">场地底图请添加一张 PNG 或 JPEG 图片。</p>
    <div class="approved-composer-actions">
      <input ref="filePicker" type="file" multiple :accept="billOnly ? billAcceptedFiles : acceptedFiles + (billArchives ? ',.zip' : '')" hidden @change="selectFiles" />
      <button type="button" data-material-picker :disabled="busy" @click="filePicker?.click()">{{materialLabel??'＋ 添加资料'}}</button>
      <div class="approved-composer-submit">
        <button v-if="!billOnly" type="button" class="voice-action" :class="{recording:voice==='recording'}" :aria-label="voice==='recording'?'结束录音':'语音输入'"
          :title="voice==='off'?undefined:'语音输入，由腾讯云转成文字'" :disabled="busy||voice==='off'||voice==='starting'||voice==='sending'" @click="toggleVoice">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <rect x="9" y="3" width="6" height="12" rx="3" />
            <path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6" />
          </svg>
        </button>
        <button type="button" class="send-action" :disabled="!canSend"
          :title="siteImage ? '打开场地设计并载入底图' : billFiles.length ? '在本机读取电费单' : attachments.length ? '可发送单张图片、PDF、Excel 电费单，也可发送 ZIP 电费单' : 'Enter 发送，Shift+Enter 换行。'"
          @click="send">{{ submittedBusy ? '处理中…' : billOnly ? '发送并识别' : '发送' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pending-attachment{box-sizing:border-box;flex:1 1 100%;width:fit-content;max-width:100%;margin:0 0 8px auto;padding:8px 12px;border-radius:11px 11px 3px 11px;background:#d1e5fa;color:#203a53}
.pending-attachment p{margin:0;max-height:6em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}
.pending-attachment span{display:block;color:#1d4f85;font-size:var(--desktop-font-caption);text-align:right}
.approved-composer{transition:padding 140ms ease,border-radius 140ms ease}
.composer-question-open{display:flex;flex-wrap:wrap;align-items:flex-end;gap:6px 10px;padding:8px 10px;border-radius:8px 8px 13px 13px}
.composer-question-open textarea{flex:1 1 260px;width:auto;height:calc(var(--desktop-font-body,16px) * 3.2);min-height:calc(var(--desktop-font-body,16px) * 3.2);margin:0}
.composer-question-open .approved-composer-actions{flex:0 0 auto;align-self:flex-end;margin:0}
.composer-question-open .composer-attachments{flex-basis:100%;width:100%;max-height:min(130px,20vh)}
.composer-question-open .attachment-notice{flex-basis:100%;margin:0}
@media(prefers-reduced-motion:reduce){.approved-composer{transition:none}}
.composer-attachments {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr));
  gap: 8px;
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
  max-height: min(195px, 26vh);
  overflow-y: auto;
}
.composer-attachments li {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 56px;
  padding: 6px 36px 6px 8px;
  border: 1px solid var(--approved-line);
  border-radius: 9px;
  background: var(--yhc-surface-tint, #eff5f9);
}
.composer-attachments img {
  width: 52px;
  height: 44px;
  object-fit: cover;
  border-radius: 4px;
}
.attachment-kind {
  border-radius: 4px;
  padding: 4px;
  color: var(--approved-blue);
  font-size: var(--desktop-font-caption);
  font-weight: 650;
}
.attachment-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--desktop-font-small); }
.composer-attachments button {
  position: absolute;
  inset-inline-end: 3px;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 6px;
  color: var(--approved-blue);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.composer-attachments button:hover { background: #dcecf8; }
.approved-composer-submit .voice-action.recording { color: #a12d42; border-color: #d9a0aa; background: #fff1f3; }
.voice-notice button { margin-inline-start: 8px; padding: 0 8px; border: 0; color: var(--approved-blue); background: none; font: inherit; text-decoration: underline; cursor: pointer; }
.attachment-notice { margin: 0 0 7px; color: var(--approved-muted); font-size: var(--desktop-font-small); }
</style>
