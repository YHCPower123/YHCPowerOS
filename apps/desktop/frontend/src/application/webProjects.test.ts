import { expect, it } from 'vitest';
import type { CloudProjectState } from '../infrastructure/projectFiles';
import { expiringSoon, expiryText, keepText } from './webProjects';

const now = '2026-12-22T00:00:00Z';
const entry = (hours: number, status = 'ACTIVE') =>
  ({ projectId: String(hours), status, expiresAt: new Date(Date.parse(now) + hours * 3_600_000).toISOString() });
const state = (...entries: unknown[]) => ({ temporaryRelayEnabled: true, serverTime: now, temporaryProjects: entries }) as unknown as CloudProjectState;
const text = (value: ReturnType<typeof entry> | undefined, elapsed = 0) => expiryText(value as never, state(), elapsed);

it('counts down on the server clock', () => {
  expect(text(entry(15 * 24))).toBe('约 15 天后清除');
  expect(text(entry(5))).toBe('不足 1 天后清除');
  expect(text(entry(5), 6 * 3_600_000)).toBe('已到期，云端正在清除');
  expect(text(entry(100, 'ACKED'))).toBe('已在桌面端保存');
  expect(text(undefined)).toBe('长期保存');
  expect(keepText({ ...state(), retentionDays: 30 })).toBe('保存 30 天');
  expect(keepText({ ...state(), retentionDays: null })).toBe('长期保存');
  expect(keepText(state())).toBe('保存 15 天');
  expect(text({ ...entry(1), expiresAt: 'bad' })).toBe('到期时间暂不可读');
});

it('warns only about active projects within three days', () => {
  expect(expiringSoon(state(entry(48), entry(24 * 10), entry(10, 'ACKED'), entry(-1)))).toBe(1);
  expect(expiringSoon({ ...state(entry(48)), temporaryRelayEnabled: false })).toBe(0);
  expect(expiringSoon(null)).toBe(0);
});
