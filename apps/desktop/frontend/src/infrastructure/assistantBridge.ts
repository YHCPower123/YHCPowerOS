/** The assistant's ways out of the page: to the model, and to where its conversations are kept. The same on the desktop and in a browser. */
import { Channel } from '@tauri-apps/api/core';
import type { ModelPort, StepReply } from '../application/assistant/desk';
import { memoryStore, type DocumentStore } from '../application/assistant/store';
import type { HomeAiAnswer } from '../application/homeConversation';
import { isWebEdition } from '../application/webEdition';
import { invokeDesktopCommand } from './desktopBridge';

/** Everything of one sign-in; another sign-in is refused by the epoch. */
export function assistantStore(accountEpoch: number): DocumentStore {
  const store: DocumentStore = {
    list: (kind, scope) => invokeDesktopCommand('list_assistant_documents', { accountEpoch, kind, scope }),
    // A plain copy, taken now: a browser cannot keep the live objects of the page.
    put: (kind, scope, id, value) => invokeDesktopCommand('put_assistant_document', { accountEpoch, kind, scope, id, value: JSON.parse(JSON.stringify(value)) as unknown }),
    remove: (kind, scope, id) => invokeDesktopCommand('remove_assistant_documents', { accountEpoch, kind, scope, id }),
    clear: (kind, scope) => invokeDesktopCommand('remove_assistant_documents', { accountEpoch, kind, scope, id: null }),
  };
  if (!isWebEdition()) return store;
  // A browser that keeps nothing, as in a private window, still holds a conversation as long as the page is open.
  const spare = memoryStore();
  let use: Promise<DocumentStore> | undefined;
  const chosen = () => use ??= store.list('setting', 'memory').then(() => store, () => spare);
  return { list: async (...args) => (await chosen()).list(...args), put: async (...args) => (await chosen()).put(...args), remove: async (...args) => (await chosen()).remove(...args), clear: async (...args) => (await chosen()).clear(...args) };
}

async function ask<T>(accountEpoch: number, body: object, heard: (text: string) => void = () => {}, signal?: AbortSignal): Promise<T> {
  const requestId = crypto.randomUUID();
  const stop = () => { void invokeDesktopCommand('stop_assistant', { requestId }); };
  let onText: unknown = heard;
  if (!isWebEdition()) { const channel = new Channel<string>(); channel.onmessage = heard; onText = channel; }
  if (signal?.aborted) throw signal.reason;
  signal?.addEventListener('abort', stop, { once: true });
  try { return await invokeDesktopCommand<T>('ask_assistant', { accountEpoch, requestId, body, onText }); }
  catch (reason) { if (signal?.aborted) throw signal.reason; throw reason; }
  finally { signal?.removeEventListener('abort', stop); }
}
export const assistantModel = (accountEpoch: number): ModelPort => ({
  ask: (request, heard, signal) => ask<StepReply>(accountEpoch, { task: 'ASSISTANT_STEP', ...request }, heard, signal),
  remember: async request => (await ask<{ entries: { layer: 'USER' | 'PROJECT'; text: string }[] }>(accountEpoch, { task: 'ASSISTANT_MEMORY', ...request })).entries,
});
/** 办事流程 that the platform published. Costs nothing; a server that does not know them yet refuses, and the built-in ones stay. */
export const assistantFlows = (accountEpoch: number, country: string) => ask<unknown>(accountEpoch, { task: 'ASSISTANT_FLOWS', country });
/** The library answers with its own rules about what it may cite. */
export const askLibrary = (accountEpoch: number, message: string, signal: AbortSignal) => ask<HomeAiAnswer>(accountEpoch, { message, history: [] }, undefined, signal);
