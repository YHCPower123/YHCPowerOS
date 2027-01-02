import { expect, it, vi } from 'vitest';
import { createWebAssistant, readLines } from './webAssistant';

const lines = (...parts: string[]) => new Response(new ReadableStream({ start(out) { for (const part of parts) out.enqueue(new TextEncoder().encode(part)); out.close(); } }), { headers: { 'content-type': 'application/x-ndjson' } });

it('puts an answer together from lines that arrive in pieces', async () => {
  const heard: string[] = [];
  expect(await readLines(lines('{"text":"一', '号"}\n{"text":"厂房"}\n{"do', 'ne":{"text":"一号厂房","calls":[]},"sourcePointsLow":true}\n'), text => heard.push(text))).toEqual({ text: '一号厂房', calls: [], sourcePointsLow: true });
  expect(heard).toEqual(['一号', '厂房']);
});
it('reports a fault by its code, and an answer that breaks off', async () => {
  await expect(readLines(lines('{"error":"AI_PROVIDER_LIMIT"}\n'), () => {})).rejects.toThrow('AI_PROVIDER_LIMIT');
  await expect(readLines(lines('{"error":"<b>odd</b>"}\n'), () => {})).rejects.toThrow('AI_REQUEST_FAILED');
  await expect(readLines(lines('{"text":"一"}\n'), () => {})).rejects.toThrow('AI_NETWORK_FAILED');
});
it('stops a request, also when the stop comes first', async () => {
  const send = vi.fn((_path: string, init?: RequestInit) => new Promise<Response>((_, reject) => { const stop = () => reject(new DOMException('', 'AbortError')); if (init!.signal!.aborted) stop(); init!.signal!.addEventListener('abort', stop); }));
  const { commands } = createWebAssistant({ send, owner: () => 'u' });
  const ask = (requestId: string) => commands.ask_assistant!({ requestId, body: {}, onText: () => {} }) as Promise<unknown>;
  const open = ask('1'); void commands.stop_assistant!({ requestId: '1' });
  await expect(open).rejects.toThrow('AI_STOPPED');
  void commands.stop_assistant!({ requestId: '2' });
  await expect(ask('2')).rejects.toThrow('AI_STOPPED');
});
