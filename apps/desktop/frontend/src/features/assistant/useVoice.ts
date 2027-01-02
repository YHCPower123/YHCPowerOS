import { onBeforeUnmount, ref } from 'vue';
import { isWebEdition } from '../../application/webEdition';
import { startVoice, voiceAvailable, voiceSupported, VOICE_SECONDS, type VoiceRecording } from '../../infrastructure/voiceInput';

/** Speaking instead of typing, in the browser edition: the server passes the recording on for recognition. */
export function useVoice(heard: (text: string) => void) {
  const state = ref<'off' | 'ready' | 'starting' | 'recording' | 'sending'>('off'), message = ref('');
  let recording: VoiceRecording | null = null, turn = 0, alive = true;
  if (isWebEdition() && voiceSupported()) void voiceAvailable().then(yes => { if (yes && alive) state.value = 'ready'; });
  function end(text = '') { turn++; recording?.cancel(); recording = null; state.value = 'ready'; message.value = text; }
  async function toggle() {
    if (state.value === 'recording') { recording?.stop(); return; }
    if (state.value !== 'ready') return;
    const own = ++turn;
    state.value = 'starting'; message.value = '请允许浏览器使用麦克风。';
    try {
      const started = await startVoice(seconds => { if (own === turn) message.value = `正在听，说完后再点一次麦克风（${seconds} / ${VOICE_SECONDS} 秒）`; });
      if (own !== turn) { started.cancel(); return; }
      recording = started; state.value = 'recording';
      await started.finished;
      if (own !== turn) return;
      state.value = 'sending'; message.value = '正在转成文字…';
      const text = await started.text();
      if (own !== turn) return;
      if (text) heard(text);
      end(text ? '' : '没有听清，请再说一次。');
    } catch (reason) { if (own === turn) end(reason instanceof Error ? reason.message : '没有识别成功，请重新录音。'); }
  }
  onBeforeUnmount(() => { alive = false; turn++; recording?.cancel(); });
  return { state, message, toggle, cancel: () => end() };
}
