// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { openKernel } from './webKernel';
// @ts-expect-error a build script without types
import { sourceIdentity } from '../../../load-engine/native/web-kernel/build.mjs';

const folder = new URL('../../../load-engine/native/web-kernel/', import.meta.url);
const file = (name: string) => readFileSync(new URL(name, folder));
const wasm = file('web_kernel.wasm'), module = new WebAssembly.Module(wasm);
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const read = (reply: Uint8Array | null) => JSON.parse(new TextDecoder().decode(reply!));

it('ships the kernel that its record names, built from the current source', () => {
  const record = JSON.parse(file('web_kernel.json').toString());
  expect(createHash('sha256').update(wasm).digest('hex')).toBe(record.sha256);
  expect(sourceIdentity()).toBe(record.sourceIdentity);
});

it('answers like the desktop library: version, rejected input and unknown handles', () => {
  const kernel = openKernel(module);
  expect(kernel.version()).toBe(4);
  expect(kernel.create(bytes({}))).toBe(0);
  expect(read(kernel.run(77, bytes({ operation: 'session.generation' }))).ok).toBe(false);
  expect(kernel.close(77)).toBe(false);
  expect(kernel.failed()).toBe(false);
});

it('refuses further calls after a fault', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const kernel = openKernel(module);
  // Longer than the memory can ever be: the allocation faults inside the kernel.
  expect(() => kernel.create({ length: 0xffff0000 } as Uint8Array)).toThrow('ABI_PANIC');
  expect(kernel.failed()).toBe(true);
  expect(() => kernel.version()).toThrow('COUPLED_KERNEL_CLOSED');
  log.mockRestore();
});
