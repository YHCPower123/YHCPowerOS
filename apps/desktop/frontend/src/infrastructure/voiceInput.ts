// Records speech in the browser and lets the website turn it into text.
const path = '/api/v2/account/web-login/voice';
const RATE = 16_000;
export const VOICE_SECONDS = 30;

export interface VoiceRecording {
  stop(): void;
  cancel(): void;
  /** Settles when the recording ended, by hand or at the time limit. */
  finished: Promise<void>;
  text(): Promise<string>;
}

export function voiceSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
    && typeof MediaRecorder !== 'undefined' && typeof OfflineAudioContext !== 'undefined';
}

let available: Promise<boolean> | null = null;
export function voiceAvailable(): Promise<boolean> {
  available ??= fetch(path, { credentials: 'same-origin', cache: 'no-store' })
    .then(async response => response.ok && (await response.json() as { available?: unknown }).available === true)
    .catch(() => false);
  return available;
}

/** 16-bit mono WAV, the form the recognition service takes from every browser. */
export function waveFile(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2), view = new DataView(buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const value = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, value < 0 ? value * 32768 : value * 32767, true);
  });
  return buffer;
}

async function asWave(parts: Blob[]): Promise<ArrayBuffer> {
  const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob(parts).arrayBuffer());
  const length = Math.min(Math.floor(decoded.duration * RATE), VOICE_SECONDS * RATE);
  if (length < RATE / 2) throw Error('时间太短了，请再说一次。');
  const target = new OfflineAudioContext(1, length, RATE), source = target.createBufferSource();
  source.buffer = decoded;
  source.connect(target.destination);
  source.start();
  return waveFile((await target.startRendering()).getChannelData(0));
}

const reasons: Record<number, string> = { 401: '登录后可以使用语音输入。', 429: '用得太频繁了，请稍后再试。' };

export async function startVoice(progress: (seconds: number) => void): Promise<VoiceRecording> {
  // Told before speaking, not after.
  const session = await fetch('/api/v2/account/web-login/session', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
  if (session?.status === 401) throw Error(reasons[401]);
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }); }
  catch (error) {
    throw Error(error instanceof DOMException && error.name === 'NotAllowedError'
      ? '没有允许使用麦克风，请在浏览器地址栏里打开后重试。' : '没有找到可用的麦克风。');
  }
  const recorder = new MediaRecorder(stream), parts: Blob[] = [], abort = new AbortController();
  let timer = 0;
  const finished = new Promise<void>(resolve => {
    recorder.addEventListener('dataavailable', event => { if (event.data.size) parts.push(event.data); });
    recorder.addEventListener('stop', () => {
      window.clearInterval(timer);
      stream.getTracks().forEach(track => track.stop());
      resolve();
    }, { once: true });
  });
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const started = performance.now();
  recorder.start();
  progress(0);
  timer = window.setInterval(() => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    if (seconds >= VOICE_SECONDS) stop(); else progress(seconds);
  }, 250);
  return {
    stop, finished,
    cancel() { abort.abort(); stop(); },
    async text() {
      const body = await asWave(parts);
      const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'audio/wav' }, body, signal: abort.signal });
      if (!response.ok) throw Error(reasons[response.status] ?? '没有识别成功，请重新录音。');
      return String((await response.json() as { text?: unknown }).text ?? '').trim();
    },
  };
}
