// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createPublishedReads, type KeptAnswer } from './publishedReads';

function site() {
  const kept = new Map<string, KeptAnswer>(), state = { sequence: 1, prices: 1, down: false, text: 'first', time: 0, person: 'a' };
  const heads = vi.fn(async () => {
    if (state.down) throw Error('OFFLINE');
    return { sequence: state.sequence, contents: { prices: state.prices }, checkAfterSeconds: 300 };
  });
  const send = vi.fn(async (_path: string, tag: string | null) => tag === `"${state.text}"`
    ? new Response(null, { status: 304, headers: { ETag: tag } }) : new Response(state.text, { headers: { ETag: `"${state.text}"` } }));
  const open = () => createPublishedReads({ heads, send, owner: () => state.person, now: () => state.time, store: {
    get: async key => kept.get(key), put: async (key, value) => { kept.set(key, value); }, clear: async () => kept.clear() } });
  return { state, kept, heads, send, open, reads: open() };
}
const prices = { contents: ['prices'] };

it('asks the server once for an answer, also on the next visit', async () => {
  const { send, open, reads } = site();
  expect(await Promise.all([reads.text('/p', prices), reads.text('/p', prices)])).toEqual(['first', 'first']);
  await reads.text('/p', prices);
  expect(await open().text('/p', prices)).toBe('first');
  expect(send).toHaveBeenCalledTimes(1);
});

it('shows what was published within a minute, and at once after a check', async () => {
  const { state, send, reads } = site(), told = vi.fn();
  reads.onPublished(told);
  await reads.text('/p', prices);
  Object.assign(state, { sequence: 2, prices: 2, text: 'second', time: 61_000 });
  expect(await reads.text('/p', prices)).toBe('first');
  await vi.waitFor(() => expect(told).toHaveBeenCalledWith(['prices']));
  expect(await reads.text('/p', prices)).toBe('second');
  Object.assign(state, { sequence: 3, prices: 3, text: 'third' });
  void reads.check();
  expect(await reads.text('/p', prices)).toBe('third');
  expect(send).toHaveBeenCalledTimes(3);
});

it('keeps an answer that a publication did not change, without its content being sent again', async () => {
  const { state, send, reads } = site();
  await reads.text('/p', prices);
  Object.assign(state, { sequence: 2, prices: 2 });
  await reads.check();
  expect(await reads.text('/p', prices)).toBe('first');
  expect((await send.mock.results[1]!.value).status).toBe(304);
  await reads.text('/p', prices);
  expect(send).toHaveBeenCalledTimes(2);
  // Another content was published: only an answer that follows everything is asked again.
  state.sequence = 3;
  await reads.check();
  await reads.text('/p', prices);
  expect(send).toHaveBeenCalledTimes(2);
});

it('keeps nothing while the counters cannot be read, and nothing for another person', async () => {
  const { state, kept, send, reads } = site();
  state.down = true;
  await reads.text('/p'); await reads.text('/p');
  expect(send).toHaveBeenCalledTimes(2);
  expect(kept.size).toBe(0);
  state.down = false;
  await reads.text('/p');
  state.person = 'b';
  await reads.text('/p');
  expect(send).toHaveBeenCalledTimes(4);
  await reads.clear();
  expect(kept.size).toBe(0);
});

it('reads again when the next publication comes before the last read is done', async () => {
  const { state, send, reads } = site();
  await reads.text('/p', prices);
  Object.assign(state, { sequence: 2, prices: 2, text: 'second' });
  let finish = () => {};
  send.mockImplementationOnce(async () => { await new Promise<void>(done => { finish = done; }); return new Response('second'); });
  await reads.check();
  const slow = reads.text('/p', prices);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  Object.assign(state, { sequence: 3, prices: 3, text: 'third' });
  await reads.check();
  expect(await reads.text('/p', prices)).toBe('third');
  finish();
  expect(await slow).toBe('second');
  expect(await reads.text('/p', prices)).toBe('third');
});

it('does not keep a failed read', async () => {
  const { send, reads } = site();
  send.mockRejectedValueOnce(Error('WEB_HTTP_502'));
  await expect(reads.text('/p')).rejects.toThrow('WEB_HTTP_502');
  await expect(reads.text('/p')).resolves.toBe('first');
});
